import { expect, test, type Page } from '@playwright/test'
import { FIXTURES } from './helpers'

/** What the OS share sheet does for an installed PWA: a multipart POST navigation to the manifest's action. */
async function shareTo(page: Page, files: string[]) {
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await page.evaluate(() => {
    const form = Object.assign(document.createElement('form'), { method: 'post', enctype: 'multipart/form-data', action: '/share' })
    form.append(Object.assign(document.createElement('input'), { type: 'file', name: 'video', multiple: true }))
    document.body.append(form)
  })
  await page.locator('form[action="/share"] input').setInputFiles(files.map(f => `${FIXTURES}/${f}`))
  await page.evaluate(() => document.querySelector<HTMLFormElement>('form[action="/share"]')!.submit())
}

/** Keys left in the share stash. */
const stashed = (page: Page) => page.evaluate(async () => (await (await caches.open('gify-share')).keys()).map(r => new URL(r.url).pathname))

test('share target: a video POSTed to /share opens in the editor', async ({ page }) => {
  await shareTo(page, ['hevc-portrait.mov'])
  await expect(page.locator('.plan .frames')).toHaveText('270×480 · 75 frames · 5.00s')
  // The `?shared=1` marker is stripped, and the stashed copy is gone (a reload doesn't re-open it).
  expect(new URL(page.url()).search).toBe('')
  expect(await stashed(page)).toEqual([])
})

test('share target: several videos open as a queue', async ({ page }) => {
  await shareTo(page, ['hevc-portrait.mov', 'h264-aac.mp4'])
  await expect(page.locator('.queue .name')).toHaveText(['hevc-portrait.mov', 'h264-aac.mp4'])
  await expect(page.getByRole('button', { name: 'Make 2 GIFs' })).toBeVisible()
  expect(new URL(page.url()).search).toBe('')
  expect(await stashed(page)).toEqual([])
})
