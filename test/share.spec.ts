import { expect, test } from '@playwright/test'
import { FIXTURES } from './helpers'

test('share target: a video POSTed to /share opens in the editor', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  // What the OS share sheet does for an installed PWA: a multipart POST navigation to the manifest's action.
  await page.evaluate(() => {
    const form = Object.assign(document.createElement('form'), { method: 'post', enctype: 'multipart/form-data', action: '/share' })
    form.append(Object.assign(document.createElement('input'), { type: 'file', name: 'video' }))
    document.body.append(form)
  })
  await page.locator('form[action="/share"] input').setInputFiles(`${FIXTURES}/hevc-portrait.mov`)
  await page.evaluate(() => document.querySelector<HTMLFormElement>('form[action="/share"]')!.submit())
  await expect(page.locator('.plan')).toHaveText('270×480 · 75 frames · 5.00s')
  // The `?shared=1` marker is stripped, and the stashed copy is gone (a reload doesn't re-open it).
  expect(new URL(page.url()).search).toBe('')
  expect(await page.evaluate(async () => Boolean(await (await caches.open('gify-share')).match('/shared-video')))).toBe(false)
})
