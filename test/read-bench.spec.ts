import { existsSync } from 'node:fs'
import { expect, test } from '@playwright/test'

// Bytes read from the input file (via `Blob.stream()` / `Blob.arrayBuffer()`) while extracting audio from a
// phone-sized clip: 2min, ~680MB of 45Mbps H.264 interleaved with AAC. Opt-in via `BENCH=1`; generate the clip with:
//   ffmpeg -f lavfi -i testsrc2=s=1920x1080:r=30:d=120 -f lavfi -i sine=f=440:r=48000:d=120 \
//     -f lavfi -i sine=f=660:r=48000:d=120 -filter_complex "[0]noise=alls=20:allf=t[v];[1][2]amerge=inputs=2[a]" \
//     -map "[v]" -map "[a]" -c:v libx264 -preset ultrafast -b:v 45M -maxrate 45M -bufsize 90M -pix_fmt yuv420p \
//     -c:a aac -b:a 192k tmp/bench/big.mp4
// That interleaves audio after every video frame; for phone-style chunks (0.5s), remux it with mediabunny:
//   node test/remux.mjs tmp/bench/big.mp4 tmp/bench/big-chunked.mp4    # then CLIP=tmp/bench/big-chunked.mp4
// `SLICES=1` also logs the read-size distribution.
const CLIP = process.env.CLIP ?? 'tmp/bench/big.mp4'
test.skip(!process.env.BENCH || !existsSync(CLIP), `set BENCH=1 and generate ${CLIP}`)
test.setTimeout(300_000)

test('audio extraction read volume', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { bytesRead: number }
    w.bytesRead = 0
    const { stream, arrayBuffer } = Blob.prototype
    Blob.prototype.stream = function () {
      return stream.call(this).pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, ctl) {
          w.bytesRead += chunk.byteLength
          ctl.enqueue(chunk)
        },
      }))
    }
    const { slice } = Blob.prototype
    const ww = window as unknown as { slices: [number, number][] }
    ww.slices = []
    Blob.prototype.slice = function (start?: number, end?: number, type?: string) {
      if (this.size > 100 * 2 ** 20) ww.slices.push([start ?? 0, end ?? this.size])
      return slice.call(this, start, end, type)
    }
    Blob.prototype.arrayBuffer = async function () {
      const buf = await arrayBuffer.call(this)
      w.bytesRead += buf.byteLength
      return buf
    }
  })
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(CLIP)
  await page.getByRole('radio', { name: 'Audio', exact: true }).click()
  await page.evaluate(() => document.querySelector('video')!.pause())
  const button = page.getByRole('button', { name: 'Extract audio' })
  await expect(button).toBeEnabled()
  // Let the filmstrip and probe finish, then count only the extraction.
  await page.waitForTimeout(5000)
  await page.evaluate(() => {
    const w = window as unknown as { bytesRead: number, slices: unknown[] }
    w.bytesRead = 0
    w.slices = []
  })
  const t0 = Date.now()
  await button.click()
  await expect(page.getByRole('link', { name: 'Download', exact: true })).toBeVisible({ timeout: 280_000 })
  const ms = Date.now() - t0
  const read = await page.evaluate(() => (window as unknown as { bytesRead: number }).bytesRead)
  const meta = await page.locator('.result-meta').innerText()
  if (process.env.SLICES) {
    const slices = await page.evaluate(() => (window as unknown as { slices: [number, number][] }).slices)
    const sizes = slices.map(([a, b]) => b - a).sort((a, b) => a - b)
    const q = (f: number) => sizes[Math.floor(f * (sizes.length - 1))]
    const big = slices.filter(([a, b]) => b - a > 64 * 1024).slice(0, 8).map(([a, b]) => [a, b - a])
    console.log(`${slices.length} slices; size p10/50/90/max: ${q(0.1)}/${q(0.5)}/${q(0.9)}/${q(1)}; first >64K:`, JSON.stringify(big))
  }
  console.log(`extract: ${(ms / 1000).toFixed(1)}s, read ${(read / 2 ** 20).toFixed(1)} MiB · ${meta}`)
})
