import { mkdir, readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { parseGif } from './gif'
import { FIXTURES, OUT } from './helpers'

type Row = { name: string, detail: string, current: boolean }

const rows = (page: Page): Promise<Row[]> => page.locator('.queue li').evaluateAll(lis => lis.map(li => ({
  name: li.querySelector('.name')!.textContent!,
  detail: li.querySelector('.detail')!.textContent!,
  current: li.classList.contains('on'),
})))

/** Chrome's own error text varies by version; keep the app's part. */
const note = async (page: Page) => (await page.locator('.stage-note').textContent())!.replace(/: format or codec not supported: .*?\. /, ': format or codec not supported: <reason>. ')

test("a video the browser can't play or decode: says so, and the rest of the queue still works", async ({ page }) => {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles([`${FIXTURES}/h264-landscape.mp4`, `${FIXTURES}/mpeg4.mp4`])
  await expect(page.locator('.plan .frames')).toHaveText('480×270 · 90 frames · 6.00s')
  await page.getByRole('button', { name: /^mpeg4\.mp4/ }).click()
  await expect.poll(() => note(page)).toBe("This browser can't play this video: format or codec not supported: <reason>. It can't decode it to make a GIF either.")
  await expect.poll(() => rows(page)).toEqual([
    { name: 'h264-landscape.mp4', detail: '2.21 MB · 0:06.00 · 1280×720', current: false },
    { name: 'mpeg4.mp4', detail: '350 KB · 0:03.00 · 320×240', current: true },
  ])
  // Back to a playable video: the preview and editor return.
  await page.getByRole('button', { name: /^h264-landscape\.mp4/ }).click()
  await expect(page.locator('.plan .frames')).toHaveText('480×270 · 90 frames · 6.00s')
  await expect(page.locator('.stage-note')).toHaveCount(0)
})

test("a video <video> can't load, but WebCodecs can decode: trim and make the GIF without a live preview", async ({ page }) => {
  // Every <video> source fails to load (as a codec Chrome's media element lacks would), while the file itself stays
  // decodable through WebCodecs.
  await page.addInitScript(() => {
    const set = Element.prototype.setAttribute
    HTMLMediaElement.prototype.setAttribute = function (name: string, value: string) {
      set.call(this, name, name === 'src' ? 'data:video/mp4;base64,AAAA' : value)
    }
  })
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/h264-landscape.mp4`)
  await expect.poll(() => note(page)).toBe("This browser can't play this video (avc1.64001f): format or codec not supported: <reason>. No live preview, but trimming, cropping and making a GIF still work.")
  await expect.poll(() => rows(page)).toEqual([{ name: 'h264-landscape.mp4', detail: '2.21 MB · 0:06.00 · 1280×720', current: true }])
  await expect(page.locator('.plan .frames')).toHaveText('480×270 · 90 frames · 6.00s')
  // The filmstrip's thumbnails stand in for the preview.
  await expect(page.locator('.stage .poster')).toHaveAttribute('src', /^data:image\/jpeg;base64,/)
  await expect(page.getByRole('button', { name: '▶' })).toBeDisabled()

  // Trim to [1, 4]: the playhead still moves (without media, `currentTime` is the default start position).
  for (const [t, key] of [[1, '['], [4, ']']] as const) {
    await page.evaluate(t => { document.querySelector('video')!.currentTime = t }, t)
    await page.keyboard.press(key)
  }
  await expect(page.locator('.plan .frames')).toHaveText('480×270 · 45 frames · 3.00s')

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Make GIF' }).click()
  await page.getByRole('link', { name: 'Download', exact: true }).click()
  await mkdir(OUT, { recursive: true })
  const path = `${OUT}/no-preview.gif`
  await (await download).saveAs(path)
  const gif = parseGif(new Uint8Array(await readFile(path)))
  expect({ width: gif.width, height: gif.height, frames: gif.frames.length }).toEqual({ width: 480, height: 270, frames: 45 })
})
