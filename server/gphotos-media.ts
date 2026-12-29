// Streams a Google Photos Picker media file to the app. The browser can't fetch it from Google directly: the media host
// requires an `Authorization` header, which it doesn't allow cross-origin. Same-origin here, so the app can. Served by
// functions/api/gphotos-media.ts (Cloudflare Pages) and by the Vite dev / preview servers (vite.config.ts).

/** Picker media URLs are on Google's user-content hosts; anything else is refused, so this isn't an open proxy. */
const MEDIA = /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\//

export async function proxyMedia(req: Request): Promise<Response> {
  const url = new URL(req.url).searchParams.get('url')
  const auth = req.headers.get('authorization')
  if (!url || !MEDIA.test(url) || !auth?.startsWith('Bearer ')) {
    return new Response('Expected ?url=<Google Photos media URL> and a Bearer token\n', { status: 400 })
  }
  const upstream = await fetch(url, { headers: { Authorization: auth } })
  const headers = new Headers({ 'cache-control': 'no-store' })
  const type = upstream.headers.get('content-type')
  if (type) headers.set('content-type', type)
  // `fetch` undoes any content-encoding, so an encoded response's length isn't the body's.
  const length = upstream.headers.get('content-length')
  if (length && !upstream.headers.get('content-encoding')) headers.set('content-length', length)
  return new Response(upstream.body, { status: upstream.status, headers })
}
