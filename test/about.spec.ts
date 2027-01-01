import { devices, expect, test } from '@playwright/test'

// The landing page says what the app is and links its privacy policy (Google's OAuth verification checks both).

const ABOUT = 'gif.rbw.sh turns videos into GIFs, or extracts and trims their audio (or audio files\'), entirely in your browser: trim, crop, pan and zoom, resize, speed, loop. Files from your device never leave it.'
const GPHOTOS = 'From Google Photos opens Google’s picker: the app can read only the videos you pick there, to convert them here.'
const LINKS = 'Privacy · Source'

test('desktop: what the app is, what it does with Google Photos, and the privacy policy', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.about p')).toHaveText([ABOUT, GPHOTOS, LINKS])
  await page.locator('.about a', { hasText: 'Privacy' }).click()
  await expect(page).toHaveURL(/\/privacy$/)
  await expect(page.locator('h1')).toHaveText('Privacy')
  await expect(page.locator('h2')).toHaveText(['Files from your device', 'Google Photos', 'Settings', 'Visit counts', 'Hosting', 'Contact'])
})

test('Android: no Google Photos button, so no word about it', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Pixel 7'] })
  const page = await context.newPage()
  await page.goto('/')
  await expect(page.locator('.about p')).toHaveText([ABOUT, LINKS])
  await context.close()
})
