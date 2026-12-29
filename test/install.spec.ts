import { devices, expect, test, type Page } from '@playwright/test'

// "Install" in the header: Chromium's install prompt (faked here; it needs real engagement to fire), or how to
// install by hand on iPhone / iPad.

/** Offer a fake `beforeinstallprompt`, whose `prompt()` records that it ran and is answered with `outcome`. */
const offer = (page: Page, outcome: 'accepted' | 'dismissed') => page.evaluate(outcome => {
  const e = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompt: async () => { (window as Window & { prompted?: boolean }).prompted = true },
    userChoice: Promise.resolve({ outcome }),
  })
  window.dispatchEvent(e)
}, outcome)

const prompted = (page: Page) => page.evaluate(() => (window as Window & { prompted?: boolean }).prompted ?? false)

for (const outcome of ['accepted', 'dismissed'] as const) {
  test(`desktop: the browser's install prompt, ${outcome}`, async ({ page }) => {
    await page.goto('/')
    await offer(page, outcome)
    const install = page.locator('header .install')
    await expect(install).toHaveText('Install')
    await install.hover()
    await expect(page.locator('.rtt')).toHaveText('Install this page as an app, in its own window.')
    await install.click()
    expect(await prompted(page)).toBe(true)
    // Either way the used-up prompt's button goes; a dismissed one may be offered again later.
    await expect(install).toHaveCount(0)
  })
}

test('Android: the page says why to install (the share target), and installs from there', async ({ browser }) => {
  const context = await browser.newContext({ ...devices['Pixel 7'] })
  const page = await context.newPage()
  await page.goto('/')
  const pitch = page.locator('.about .install-pitch')
  await expect(pitch).toHaveCount(0)
  await offer(page, 'accepted')
  await expect(pitch).toHaveText('Install this page as an app, then share videos to it from Google Photos or your gallery.')
  await pitch.locator('button').tap()
  expect(await prompted(page)).toBe(true)
  await expect(pitch).toHaveCount(0)
  await expect(page.locator('header .install')).toHaveCount(0)
  await context.close()
})

test('iPad: no install prompt, so Install says how', async ({ browser }) => {
  // iPadOS Safari's user agent says Mac; its touch screen gives it away.
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
    viewport: { width: 820, height: 1180 },
    hasTouch: true,
  })
  await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 }))
  const page = await context.newPage()
  await page.goto('/')
  await page.locator('header .install').tap()
  await expect(page.locator('.rtt')).toHaveText('To install: tap Share, then Add to Home Screen. It then opens full screen, like an app.')
  await context.close()
})
