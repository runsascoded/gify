import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { expect, test, type Download, type Page } from '@playwright/test'
import { parseGif } from './gif'
import { FIXTURES, OUT } from './helpers'

type Row = { name: string, status: string, current: boolean }

/** The queue's rows, output sizes normalized. */
const rows = (page: Page): Promise<Row[]> => page.locator('.queue li').evaluateAll(lis => lis.map(li => ({
  name: li.querySelector('.name')!.textContent!,
  status: li.querySelector('.status')!.textContent!.replace(/^✓ [\d.]+ [KM]?B$/, '✓ <size>'),
  current: li.classList.contains('on'),
})))

/** Click "Download all", and save the `n` downloads it starts. */
async function downloadAll(page: Page, name: string, n: number): Promise<Record<string, string>> {
  const downloads: Download[] = []
  page.on('download', d => downloads.push(d))
  await page.getByRole('button', { name: `Download all (${n})` }).click()
  await expect.poll(() => downloads.length).toBe(n)
  await mkdir(OUT, { recursive: true })
  const paths: Record<string, string> = {}
  for (const d of downloads) {
    const path = `${OUT}/${name}-${d.suggestedFilename()}`
    await d.saveAs(path)
    paths[d.suggestedFilename()] = path
  }
  return paths
}

/** Pause and move the playhead to `t`, then press `key` (`[` / `]`: set trim start / end). */
async function trimAt(page: Page, t: number, key: string) {
  await page.evaluate(t => {
    const v = document.querySelector('video')!
    v.pause()
    v.currentTime = t
  }, t)
  await page.keyboard.press(key)
}

test('GIFs from two videos, each with its own trim', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles([`${FIXTURES}/h264-landscape.mp4`, `${FIXTURES}/hevc-portrait.mov`])
  await expect.poll(() => rows(page)).toEqual([
    { name: 'h264-landscape.mp4', status: '', current: true },
    { name: 'hevc-portrait.mov', status: '', current: false },
  ])
  // Trim the second video to [1, 3]; the first keeps its full 6s.
  await page.getByRole('button', { name: /^hevc-portrait\.mov/ }).click()
  await expect(page.locator('.plan .frames')).toHaveText('270×480 · 75 frames · 5.00s')
  await trimAt(page, 1, '[')
  await trimAt(page, 3, ']')
  await expect(page.locator('.plan .frames')).toHaveText('270×480 · 30 frames · 2.00s')
  await page.getByRole('button', { name: /^h264-landscape\.mp4/ }).click()
  await expect(page.locator('.plan .frames')).toHaveText('480×270 · 90 frames · 6.00s')

  await page.getByRole('button', { name: 'Make 2 GIFs' }).click()
  await expect.poll(() => rows(page), { timeout: 60_000 }).toEqual([
    { name: 'h264-landscape.mp4', status: '✓ <size>', current: true },
    { name: 'hevc-portrait.mov', status: '✓ <size>', current: false },
  ])
  const paths = await downloadAll(page, 'batch', 2)
  const summary = async (path: string) => {
    const g = parseGif(new Uint8Array(await readFile(path)))
    return { width: g.width, height: g.height, frames: g.frames.length }
  }
  expect({
    'h264-landscape.gif': await summary(paths['h264-landscape.gif']),
    'hevc-portrait.gif': await summary(paths['hevc-portrait.gif']),
  }).toEqual({
    'h264-landscape.gif': { width: 480, height: 270, frames: 90 },
    'hevc-portrait.gif': { width: 270, height: 480, frames: 30 },
  })
})

/** Codec, channels, rate and duration (ms) of a file's first audio stream. */
function probe(path: string) {
  const out = execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name,channels,sample_rate:format=duration', '-of', 'json', path,
  ], { encoding: 'utf8' })
  const { streams: [s], format } = JSON.parse(out) as { streams: { codec_name: string, channels: number, sample_rate: string }[], format: { duration: string } }
  return { codec: s.codec_name, channels: s.channels, sampleRate: Number(s.sample_rate), duration: Number(format.duration).toFixed(3) }
}

test('audio from several videos skips those without audio', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(['h264-aac.mp4', 'h264-landscape.mp4', 'mono-aac.mp4'].map(f => `${FIXTURES}/${f}`))
  await page.getByRole('radio', { name: 'Audio', exact: true }).click()
  await expect.poll(() => rows(page)).toEqual([
    { name: 'h264-aac.mp4', status: '', current: true },
    { name: 'h264-landscape.mp4', status: 'no audio', current: false },
    { name: 'mono-aac.mp4', status: '', current: false },
  ])
  await page.getByRole('button', { name: 'Extract audio from 2 videos' }).click()
  await expect.poll(() => rows(page)).toEqual([
    { name: 'h264-aac.mp4', status: '✓ <size>', current: true },
    { name: 'h264-landscape.mp4', status: 'no audio', current: false },
    { name: 'mono-aac.mp4', status: '✓ <size>', current: false },
  ])
  const paths = await downloadAll(page, 'batch', 2)
  expect({
    'h264-aac.m4a': probe(paths['h264-aac.m4a']),
    'mono-aac.m4a': probe(paths['mono-aac.m4a']),
  }).toEqual({
    'h264-aac.m4a': { codec: 'aac', channels: 2, sampleRate: 48000, duration: '4.011' },
    // Copies end on whole AAC frames: 3s at 44.1kHz is 129.2 frames, so 130 (133120 samples).
    'mono-aac.m4a': { codec: 'aac', channels: 1, sampleRate: 44100, duration: '3.019' },
  })
})

test('add and remove videos', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/h264-aac.mp4`)
  await expect(page.locator('.input-info')).toBeVisible()
  // The picker's next selection joins the queue.
  await page.getByRole('button', { name: 'Add videos' }).click()
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/mono-aac.mp4`)
  await expect.poll(() => rows(page)).toEqual([
    { name: 'h264-aac.mp4', status: '', current: true },
    { name: 'mono-aac.mp4', status: '', current: false },
  ])
  await expect(page.getByRole('button', { name: 'Make 2 GIFs' })).toBeVisible()
  // Removing the current video selects the next; one left drops back to the single-video layout.
  await page.getByRole('button', { name: 'Remove h264-aac.mp4' }).click()
  await expect(page.locator('.queue')).toHaveCount(0)
  await expect(page.locator('.input-info')).toHaveText(/^mono-aac\.mp4[\d.]+ KB · 0:03\.00 · 320×240$/)
  await expect(page.locator('.queue-actions button')).toHaveText(['+ Add videos', '+ Google Photos'])
  await expect(page.getByRole('button', { name: 'Make GIF' })).toBeVisible()
})
