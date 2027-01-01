import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { expect, test, type Download, type Page } from '@playwright/test'
import { parseGif } from './gif'
import { FIXTURES, OUT } from './helpers'

/** A queue row: `action`, its make / download / stop button's name (none when there's nothing to make). */
type Row = { name: string, status: string, action: string | null, current: boolean, stale?: true }

/** The queue's rows, output sizes normalized. */
const rows = (page: Page): Promise<Row[]> => page.locator('.queue li').evaluateAll(lis => lis.map(li => ({
  name: li.querySelector('.name')!.textContent!,
  status: li.querySelector('.status')!.textContent!.replace(/^✓ [\d.]+ [KM]?B$/, '✓ <size>'),
  action: li.querySelector('.act')?.getAttribute('aria-label') ?? null,
  current: li.classList.contains('on'),
  ...li.querySelector('.status.stale') && { stale: true as const },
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
    { name: 'h264-landscape.mp4', status: '', action: 'Make and download h264-landscape.gif', current: true },
    { name: 'hevc-portrait.mov', status: '', action: 'Make and download hevc-portrait.gif', current: false },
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
    { name: 'h264-landscape.mp4', status: '✓ <size>', action: 'Download h264-landscape.gif', current: true },
    { name: 'hevc-portrait.mov', status: '✓ <size>', action: 'Download hevc-portrait.gif', current: false },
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
    { name: 'h264-aac.mp4', status: '', action: 'Make and download h264-aac.m4a', current: true },
    { name: 'h264-landscape.mp4', status: 'no audio', action: null, current: false },
    { name: 'mono-aac.mp4', status: '', action: 'Make and download mono-aac.m4a', current: false },
  ])
  await page.getByRole('button', { name: 'Extract audio from 2 videos' }).click()
  await expect.poll(() => rows(page)).toEqual([
    { name: 'h264-aac.mp4', status: '✓ <size>', action: 'Download h264-aac.m4a', current: true },
    { name: 'h264-landscape.mp4', status: 'no audio', action: null, current: false },
    { name: 'mono-aac.mp4', status: '✓ <size>', action: 'Download mono-aac.m4a', current: false },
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

test('add and remove files; the queue shows even for one', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/h264-aac.mp4`)
  await expect.poll(() => rows(page)).toEqual([
    { name: 'h264-aac.mp4', status: '', action: 'Make and download h264-aac.gif', current: true },
  ])
  // The header's Add: the picker's selection joins the queue.
  await page.getByRole('button', { name: 'Add files', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/mono-aac.mp4`)
  await expect.poll(() => rows(page)).toEqual([
    { name: 'h264-aac.mp4', status: '', action: 'Make and download h264-aac.gif', current: true },
    { name: 'mono-aac.mp4', status: '', action: 'Make and download mono-aac.gif', current: false },
  ])
  await expect(page.getByRole('button', { name: 'Make 2 GIFs' })).toBeVisible()
  // Removing the current file selects the next.
  await page.getByRole('button', { name: 'Remove h264-aac.mp4' }).click()
  await expect.poll(() => rows(page)).toEqual([
    { name: 'mono-aac.mp4', status: '', action: 'Make and download mono-aac.gif', current: true },
  ])
  await expect(page.locator('.queue li .detail')).toHaveText(/^[\d.]+ KB · 0:03\.00 · 320×240$/)
  await expect(page.locator('.queue-actions button')).toHaveText(['+ Add files', '+ Google Photos'])
  await expect(page.getByRole('button', { name: 'Make GIF' })).toBeVisible()
  // Removing the last returns to the start page.
  await page.getByRole('button', { name: 'Remove mono-aac.mp4' }).click()
  await expect(page.getByRole('button', { name: /^Choose videos/ })).toBeVisible()
})

test("one row's ⬇ makes and downloads just that one; changed settings make outputs stale", async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(['h264-aac.mp4', 'mono-aac.mp4'].map(f => `${FIXTURES}/${f}`))
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Make and download mono-aac.gif' }).click()
  expect((await download).suggestedFilename()).toBe('mono-aac.gif')
  await expect.poll(() => rows(page)).toEqual([
    { name: 'h264-aac.mp4', status: '', action: 'Make and download h264-aac.gif', current: true },
    { name: 'mono-aac.mp4', status: '✓ <size>', action: 'Download mono-aac.gif', current: false },
  ])
  // Only the other one's left to make.
  await expect(page.getByRole('button', { name: 'Make 1 GIF' })).toBeVisible()
  // Another frame rate: the made GIF no longer matches, so it's stale, and the main button includes it again.
  await page.getByRole('radiogroup', { name: 'FPS' }).getByRole('radio', { name: '10', exact: true }).click()
  await expect.poll(() => rows(page)).toEqual([
    { name: 'h264-aac.mp4', status: '', action: 'Make and download h264-aac.gif', current: true },
    { name: 'mono-aac.mp4', status: '✓ <size>', action: 'Make and download mono-aac.gif', current: false, stale: true },
  ])
  await expect(page.getByRole('button', { name: 'Make 2 GIFs' })).toBeVisible()
  // Back to 15 fps: up to date again.
  await page.getByRole('radiogroup', { name: 'FPS' }).getByRole('radio', { name: '15', exact: true }).click()
  await expect.poll(() => rows(page)).toEqual([
    { name: 'h264-aac.mp4', status: '', action: 'Make and download h264-aac.gif', current: true },
    { name: 'mono-aac.mp4', status: '✓ <size>', action: 'Download mono-aac.gif', current: false },
  ])
})

test('stop a queued file: the rest still get made', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(['h264-landscape.mp4', 'h264-aac.mp4', 'mono-aac.mp4'].map(f => `${FIXTURES}/${f}`))
  await page.getByRole('button', { name: 'Make 3 GIFs' }).click()
  // Queued (or, if it's already started, running): either way, stopping it leaves it unmade.
  await page.getByRole('button', { name: 'Stop mono-aac.mp4' }).click()
  await expect.poll(() => rows(page), { timeout: 60_000 }).toEqual([
    { name: 'h264-landscape.mp4', status: '✓ <size>', action: 'Download h264-landscape.gif', current: true },
    { name: 'h264-aac.mp4', status: '✓ <size>', action: 'Download h264-aac.gif', current: false },
    { name: 'mono-aac.mp4', status: '', action: 'Make and download mono-aac.gif', current: false },
  ])
  await expect(page.getByRole('button', { name: 'Make 1 GIF' })).toBeVisible()
})

test('auto-download: each file downloads as soon as it is made (and the choice persists)', async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(['h264-aac.mp4', 'mono-aac.mp4'].map(f => `${FIXTURES}/${f}`))
  await page.getByRole('checkbox', { name: 'Auto-download' }).check()
  const names: string[] = []
  page.on('download', d => names.push(d.suggestedFilename()))
  await page.getByRole('button', { name: 'Make 2 GIFs' }).click()
  await expect.poll(() => names).toEqual(['h264-aac.gif', 'mono-aac.gif'])
  await page.reload()
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/h264-aac.mp4`)
  await expect(page.getByRole('checkbox', { name: 'Auto-download' })).toBeChecked()
})
