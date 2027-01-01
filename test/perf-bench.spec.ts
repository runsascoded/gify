import { existsSync } from 'node:fs'
import { expect, test } from '@playwright/test'

// Wall-clock times on a phone-sized clip (see read-bench.spec.ts for generating it): the spectrogram, copying the
// audio out, and a 10s GIF at the default settings. Opt-in via `BENCH=1`.
const CLIP = process.env.CLIP ?? 'tmp/bench/big-chunked.mp4'
test.skip(!process.env.BENCH || !existsSync(CLIP), `set BENCH=1 and generate ${CLIP}`)
test.setTimeout(600_000)

test('perf: spectrogram, audio copy, GIF', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(CLIP)
  await page.evaluate(() => document.querySelector('video')!.pause())
  await page.getByRole('radio', { name: 'Audio', exact: true }).click()
  const spec = page.locator('canvas.spectrogram[data-done]')
  await expect(spec).toBeVisible({ timeout: 300_000 })
  console.log(`spectrogram: ${await spec.getAttribute('data-ms')}ms`)

  await page.getByRole('button', { name: 'Extract audio' }).click()
  const meta = page.locator('.result-meta')
  await expect(meta).toBeVisible({ timeout: 300_000 })
  console.log(`audio: ${await meta.innerText()}`)

  await page.getByRole('radio', { name: 'GIF', exact: true }).click()
  const elapsed = page.locator('.result .elapsed')
  // 10s (150 frames of 480×270: they fit the frame cache) and 30s (450 frames: they don't). Home puts the end at start +
  // minimum, then each Shift+→ adds a second.
  for (const secs of [10, 30]) {
    await page.getByRole('slider', { name: 'Trim end' }).focus()
    await page.keyboard.press('Home')
    for (let i = 0; i < secs; i++) await page.keyboard.press('Shift+ArrowRight')
    await page.getByRole('button', { name: 'Make GIF' }).click()
    await expect(page.locator('.result:not(.stale) .elapsed')).toBeVisible({ timeout: 300_000 })
    console.log(`gif ${secs}s: ${await meta.innerText()} ${await elapsed.getAttribute('data-timing')}`)
  }
})
