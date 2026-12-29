import { readFile } from 'node:fs/promises'
import { expect, test, type BrowserContext, type Page, type Request, type Route } from '@playwright/test'
import { proxyMedia } from '../server/gphotos-media'
import { FIXTURES } from './helpers'

// Google Photos Picker flow, against a fake Google: sign-in, picker session, polling, listing, download.

const TOKEN = 'tok-123'
const API = 'https://photospicker.googleapis.com/v1'
const MEDIA = 'https://lh3.googleusercontent.com/ppa/vid1'
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, DELETE' }

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) })

/** A fake Google, recording what the app asked of it: `METHOD path` per API call, and the sign-ins. */
async function fakeGoogle(context: BrowserContext) {
  const calls: string[] = []
  const auths: URLSearchParams[] = []
  let polls = 0
  // Sign-in: approve at once, back to the app's redirect URI with a token.
  await context.route('https://accounts.google.com/o/oauth2/v2/auth?*', route => {
    const q = new URL(route.request().url()).searchParams
    auths.push(q)
    return route.fulfill({ status: 302, headers: { location: `${q.get('redirect_uri')}#access_token=${TOKEN}&token_type=Bearer&expires_in=3599&state=${q.get('state')}&scope=${encodeURIComponent(q.get('scope')!)}` } })
  })
  // The picker: the user picks right away (see `polls`); it's just a page here.
  await context.route('https://photos.google.com/picker/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Picker</p>' }))
  await context.route(`${API}/**`, async route => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
    expect(req.headers().authorization).toBe(`Bearer ${TOKEN}`)
    const { pathname, search } = new URL(req.url())
    calls.push(`${req.method()} ${pathname.replace('/v1', '')}${search}`)
    if (req.method() === 'POST') return json(route, { id: 's1', pickerUri: 'https://photos.google.com/picker/s1', pollingConfig: { pollInterval: '0.1s', timeoutIn: '60s' } })
    if (req.method() === 'DELETE') return json(route, {})
    if (pathname.endsWith('/sessions/s1')) return json(route, { id: 's1', mediaItemsSet: ++polls >= 2 })
    return json(route, {
      mediaItems: [
        { id: 'v1', type: 'VIDEO', mediaFile: { baseUrl: MEDIA, mimeType: 'video/mp4', filename: 'PXL_clip.mp4', mediaFileMetadata: { videoMetadata: { processingStatus: 'READY' } } } },
        { id: 'p1', type: 'PHOTO', mediaFile: { baseUrl: 'https://lh3.googleusercontent.com/ppa/photo1', mimeType: 'image/jpeg', filename: 'PXL_photo.jpg' } },
      ],
    })
  })
  return { calls, auths, resetPolls: () => { polls = 0 } }
}

/** The media proxy (tested on its own below), answering with a fixture. */
async function fakeProxy(page: Page) {
  const seen: { url: string | null, auth: string | undefined }[] = []
  const body = await readFile(`${FIXTURES}/h264-landscape.mp4`)
  await page.route('**/api/gphotos-media?*', route => {
    const req = route.request()
    seen.push({ url: new URL(req.url()).searchParams.get('url'), auth: req.headers().authorization })
    return route.fulfill({ status: 200, headers: { 'content-type': 'video/mp4', 'content-length': String(body.length) }, body })
  })
  return seen
}

test('pick a video from Google Photos: sign in, pick, download into the editor', async ({ page, context }) => {
  const google = await fakeGoogle(context)
  const proxied = await fakeProxy(page)
  await page.goto('/')
  const popup = context.waitForEvent('page')
  await page.getByRole('button', { name: 'From Google Photos' }).click()
  const win = await popup
  await expect(page.locator('.input-info .name')).toHaveText('PXL_clip.mp4')
  await expect(page.locator('.input-info > span:not(.name)')).toHaveText('2.21 MB · 0:06.00 · 1280×720')
  await expect(page.getByRole('status')).toHaveText('Skipped 1 that isn’t a video (or is still processing)')
  await expect(page.getByRole('button', { name: 'Make GIF' })).toBeVisible()
  await expect.poll(() => win.isClosed()).toBe(true)

  expect(google.auths.map(q => Object.fromEntries([...q].filter(([k]) => k !== 'state')))).toEqual([{
    client_id: '502779975172-krtgejvi96bi427diidh1g8esenl7hbr.apps.googleusercontent.com',
    redirect_uri: 'http://localhost:3482/oauth.html',
    response_type: 'token',
    scope: 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly',
    include_granted_scopes: 'true',
  }])
  expect(google.calls).toEqual([
    'POST /sessions',
    'GET /sessions/s1',
    'GET /sessions/s1',
    'GET /mediaItems?sessionId=s1&pageSize=100',
    'DELETE /sessions/s1',
  ])
  expect(proxied).toEqual([{ url: `${MEDIA}=dv`, auth: `Bearer ${TOKEN}` }])

  // Again, adding to the queue: the token's still good, so no sign-in; the picker opens straight away.
  google.resetPolls()
  const popup2 = context.waitForEvent('page')
  await page.getByRole('button', { name: '+ Google Photos' }).click()
  await (await popup2).waitForURL('https://photos.google.com/picker/s1/autoclose')
  await expect(page.locator('.queue li .name')).toHaveText(['PXL_clip.mp4', 'PXL_clip.mp4'])
  expect(google.auths.length).toBe(1)
  expect(proxied.length).toBe(2)
})

test('cancel while picking: back to where you were, session deleted, window closed', async ({ page, context }) => {
  const google = await fakeGoogle(context)
  // Never picks.
  await context.route(`${API}/sessions/s1`, (route, req: Request) => req.method() === 'GET'
    ? json(route, { id: 's1', mediaItemsSet: false })
    : route.fallback())
  await page.goto('/')
  const popup = context.waitForEvent('page')
  await page.getByRole('button', { name: 'From Google Photos' }).click()
  const win = await popup
  await expect(page.getByRole('button', { name: 'Pick videos in Google Photos…' })).toBeDisabled()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('button', { name: 'From Google Photos' })).toBeEnabled()
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect.poll(() => win.isClosed()).toBe(true)
  await expect.poll(() => google.calls.at(-1)).toBe('DELETE /sessions/s1')
})

test('sign-in refused: says so', async ({ page, context }) => {
  await context.route('https://accounts.google.com/o/oauth2/v2/auth?*', route => {
    const q = new URL(route.request().url()).searchParams
    return route.fulfill({ status: 302, headers: { location: `${q.get('redirect_uri')}#error=access_denied&state=${q.get('state')}` } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'From Google Photos' }).click()
  await expect(page.getByRole('status')).toHaveText('Google sign-in: access_denied')
  await expect(page.getByRole('button', { name: 'From Google Photos' })).toBeEnabled()
})

test('the sign-in redirect page drops the token from its URL at once', async ({ page }) => {
  // Cloudflare Web Analytics injects its beacon into every page, after this one's own script; the beacon reports
  // the page's URL, which must not carry the token by then.
  await page.goto('/oauth.html#access_token=tok-123&token_type=Bearer&expires_in=3599&state=s1')
  expect(await page.evaluate(() => location.href)).toBe(new URL('/oauth.html', page.url()).href)
})

test.describe('media proxy', () => {
  const realFetch = globalThis.fetch
  test.afterEach(() => { globalThis.fetch = realFetch })

  const call = (url: string, auth?: string) => proxyMedia(new Request(`http://localhost/api/gphotos-media?url=${encodeURIComponent(url)}`, {
    headers: auth ? { authorization: auth } : {},
  }))

  test('refuses other hosts, and requests without a token', async () => {
    const upstream: string[] = []
    globalThis.fetch = (async (u: string) => { upstream.push(u); return new Response('') }) as typeof fetch
    expect((await call('https://example.com/x', 'Bearer t')).status).toBe(400)
    expect((await call('https://lh3.googleusercontent.com.evil.com/x', 'Bearer t')).status).toBe(400)
    expect((await call(`${MEDIA}=dv`)).status).toBe(400)
    expect(upstream).toEqual([])
  })

  test('streams the media with the caller’s token', async () => {
    const upstream: [string, string | null][] = []
    globalThis.fetch = (async (u: string, init: RequestInit) => {
      upstream.push([u, new Headers(init.headers).get('authorization')])
      return new Response('video-bytes', { headers: { 'content-type': 'video/mp4', 'content-length': '11', 'set-cookie': 'x=1' } })
    }) as typeof fetch
    const res = await call(`${MEDIA}=dv`, 'Bearer t')
    expect(upstream).toEqual([[`${MEDIA}=dv`, 'Bearer t']])
    expect([res.status, Object.fromEntries(res.headers), await res.text()]).toEqual([
      200,
      { 'cache-control': 'no-store', 'content-length': '11', 'content-type': 'video/mp4' },
      'video-bytes',
    ])
  })
})
