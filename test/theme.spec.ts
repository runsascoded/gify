import { expect, test, type Page } from '@playwright/test'

const DARK = 'rgb(13, 17, 23)'
const LIGHT = 'rgb(250, 250, 250)'

/** What the page shows and remembers: [stored choice, `data-theme` on <html>, page background, browser-chrome color]. */
const state = (page: Page) => page.evaluate(() => [
  localStorage.getItem('gify:theme'),
  document.documentElement.dataset.theme ?? null,
  getComputedStyle(document.body).backgroundColor,
  document.querySelector('meta[name="theme-color"]')!.getAttribute('content'),
])

const choose = (page: Page, name: string) => page.getByRole('radio', { name, exact: true }).click()

test('dark by default, even when the OS is light', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await expect(page.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true')
  expect(await state(page)).toEqual([null, null, DARK, DARK])
})

test('light: applied, remembered, and set before first paint on the next visit', async ({ page }) => {
  await page.goto('/')
  await choose(page, 'Light')
  expect(await state(page)).toEqual(['light', 'light', LIGHT, LIGHT])
  // The inline script in index.html applies it before the app loads: no dark flash.
  await page.route('**/src/main.tsx', r => r.abort())
  await page.route('**/assets/*.js', r => r.abort())
  await page.reload()
  expect(await page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor])).toEqual(['light', LIGHT])
})

test('system: follows the OS, live', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await choose(page, 'System')
  expect(await state(page)).toEqual(['system', 'system', LIGHT, LIGHT])
  await page.emulateMedia({ colorScheme: 'dark' })
  // The browser-chrome color follows on the media query's `change` event, a task later.
  await expect.poll(() => state(page)).toEqual(['system', 'system', DARK, DARK])
  // Back to the default: nothing stored.
  await choose(page, 'Dark')
  expect(await state(page)).toEqual([null, null, DARK, DARK])
})
