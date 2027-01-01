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
  await page.getByRole('slider', { name: 'Trim end' }).focus()
  // Trim to the first 10s: Home puts the end at start + minimum, then Shift+→ adds seconds.
  await page.keyboard.press('Home')
  for (let i = 0; i < 10; i++) await page.keyboard.press('Shift+ArrowRight')
  await page.getByRole('button', { name: 'Make GIF' }).click()
  const elapsed = page.locator('.result .elapsed')
  await expect(elapsed).toBeVisible({ timeout: 300_000 })
  console.log(`gif: ${await meta.innerText()} ${await elapsed.getAttribute('data-timing')}`)
})
