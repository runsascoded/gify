import { expect, test, type Page } from '@playwright/test'
import { FIXTURES } from './helpers'

/** The times under the timeline: trim start, length, end. */
const times = (page: Page) => page.locator('.tk-kf-times span').allTextContents()

test('trim handles move by keys: a frame per arrow, a second with Shift, Home and End as far as they go', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/h264-landscape.mp4`)
  await expect(page.locator('.plan .frames')).toHaveText('480×270 · 90 frames · 6.00s')
  const start = page.getByRole('slider', { name: 'Trim start' })
  for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'Shift+ArrowRight']) await start.press(key)
  await expect.poll(() => times(page)).toEqual(['0:01.10', '4.90s', '0:06.00'])
  await expect(start).toHaveAttribute('aria-valuetext', '0:01.10')
  const end = page.getByRole('slider', { name: 'Trim end' })
  await end.press('Shift+ArrowLeft')
  await expect.poll(() => times(page)).toEqual(['0:01.10', '3.90s', '0:05.00'])
  // The end can come no closer than 0.1s to the start
  await end.press('Home')
  await expect.poll(() => times(page)).toEqual(['0:01.10', '0.10s', '0:01.20'])
  await end.press('End')
  await start.press('Home')
  await expect.poll(() => times(page)).toEqual(['0:00.00', '6.00s', '0:06.00'])
})
