import { mkdir } from 'node:fs/promises'
import { devices, expect, test } from '@playwright/test'
import { FIXTURES } from './helpers'

// Phone-width screenshots of the main states into tmp/shots/. Opt-in via `SHOTS=1`.
test.skip(!process.env.SHOTS, 'set SHOTS=1 to run')

const { viewport, deviceScaleFactor, isMobile, hasTouch, userAgent } = devices['Pixel 7']
test.use({ viewport, deviceScaleFactor, isMobile, hasTouch, userAgent })

test('phone layout', async ({ page }) => {
  await mkdir('tmp/shots', { recursive: true })
  await page.goto('/')
  await page.screenshot({ path: 'tmp/shots/phone-empty.png' })
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/h264-landscape.mp4`)
  await expect(page.getByRole('button', { name: 'Make GIF' })).toBeVisible()
  await page.waitForTimeout(1000)
  await page.screenshot({ path: 'tmp/shots/phone-loaded.png', fullPage: true })
  await page.getByRole('button', { name: 'Make GIF' }).click()
  await expect(page.getByRole('link', { name: 'Download' })).toBeVisible()
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'tmp/shots/phone-result.png', fullPage: true })
})

test('phone layout, audio', async ({ page }) => {
  await mkdir('tmp/shots', { recursive: true })
  await page.goto('/')
  // `AUDIO_CLIP=…` to see the spectrogram of something more interesting than two tones.
  await page.locator('input[type=file]').setInputFiles(process.env.AUDIO_CLIP ?? `${FIXTURES}/h264-aac.mp4`)
  await page.getByRole('radio', { name: 'Audio', exact: true }).click()
  await expect(page.locator('.trim canvas.spectrogram')).toBeVisible()
  await page.getByRole('button', { name: 'Extract audio' }).click()
  await expect(page.getByRole('link', { name: 'Download' })).toBeVisible()
  await page.evaluate(() => document.querySelector('video')!.pause())
  await page.screenshot({ path: 'tmp/shots/phone-audio.png', fullPage: true })
})

test('phone layout, batch', async ({ page }) => {
  await mkdir('tmp/shots', { recursive: true })
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(['h264-aac.mp4', 'h264-landscape.mp4', 'mono-aac.mp4'].map(f => `${FIXTURES}/${f}`))
  await page.getByRole('radio', { name: 'Audio', exact: true }).click()
  await page.getByRole('button', { name: 'Extract audio from 2 videos' }).click()
  await expect(page.getByRole('button', { name: 'Download all (2)' })).toBeVisible()
  await page.evaluate(() => document.querySelector('video')!.pause())
  await page.screenshot({ path: 'tmp/shots/phone-batch.png', fullPage: true })
})
