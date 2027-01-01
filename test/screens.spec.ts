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
  await expect(page.getByRole('link', { name: 'Download', exact: true })).toBeVisible()
  await page.waitForTimeout(500)
  await page.screenshot({ path: 'tmp/shots/phone-result.png', fullPage: true })
})

test('phone layout, audio', async ({ page }) => {
  await mkdir('tmp/shots', { recursive: true })
  await page.goto('/')
  // `AUDIO_CLIP=…` to see the spectrogram of something more interesting than two tones.
  await page.locator('input[type=file]').setInputFiles(process.env.AUDIO_CLIP ?? `${FIXTURES}/h264-aac.mp4`)
  await page.getByRole('radio', { name: 'Audio', exact: true }).click()
  await expect(page.locator('.tk-kf canvas.spectrogram')).toBeVisible()
  await page.getByRole('button', { name: 'Extract audio' }).click()
  await expect(page.getByRole('link', { name: 'Download', exact: true })).toBeVisible()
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

test('phone layout, keyframes', async ({ page }) => {
  await mkdir('tmp/shots', { recursive: true })
  await page.goto('/')
  // `GIF_CLIP=…` for real footage.
  await page.locator('input[type=file]').setInputFiles(process.env.GIF_CLIP ?? `${FIXTURES}/h264-landscape.mp4`)
  await expect(page.getByRole('button', { name: 'Make GIF' })).toBeVisible()
  const seek = (t: number) => page.evaluate(async t => {
    const v = document.querySelector('video')!
    v.pause()
    v.currentTime = t
    await new Promise(r => v.addEventListener('seeked', r, { once: true }))
  }, t)
  await seek(0.5)
  await page.getByRole('button', { name: '◇ Add keyframe' }).click()
  await seek(4)
  const stage = (await page.locator('.stage').boundingBox())!
  await page.mouse.move(stage.x + 4, stage.y + 4)
  await page.mouse.down()
  await page.mouse.move(stage.x + stage.width * 0.4, stage.y + stage.height * 0.3, { steps: 8 })
  await page.mouse.up()
  await expect(page.locator('.plan .size')).not.toHaveClass(/pending/, { timeout: 30_000 })
  await page.screenshot({ path: 'tmp/shots/phone-keyframes.png', fullPage: true })
})

test.describe('desktop', () => {
  const { userAgent, deviceScaleFactor } = devices['Desktop Chrome']
  test.use({ userAgent, deviceScaleFactor, isMobile: false, hasTouch: false, viewport: { width: 1440, height: 900 } })
  for (const theme of ['dark', 'light'] as const) {
    test(`desktop layout, ${theme}`, async ({ page }) => {
      await mkdir('tmp/shots', { recursive: true })
      await page.goto('/')
      if (theme === 'light') await page.getByRole('radio', { name: 'Light', exact: true }).click()
      await page.screenshot({ path: `tmp/shots/desktop-empty-${theme}.png` })
      await page.locator('input[type=file]').setInputFiles(['h264-landscape.mp4', 'hevc-portrait.mov'].map(f => `${FIXTURES}/${f}`))
      await expect(page.locator('.plan .size')).not.toHaveClass(/pending/, { timeout: 30_000 })
      await page.evaluate(() => document.querySelector('video')!.pause())
      await page.screenshot({ path: `tmp/shots/desktop-${theme}.png` })
    })
  }
})
