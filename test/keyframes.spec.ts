import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { cropAt, EASES, KEY_EPS, reshape, setKey, type Ease, type Key } from '../src/lib/keyframes'
import type { Crop } from '../src/lib/geometry'
import { parseGif } from './gif'
import { FIXTURES, OUT } from './helpers'

const FULL: Crop = { x: 0, y: 0, w: 1, h: 1 }
const TOP_LEFT: Crop = { x: 0, y: 0, w: 0.5, h: 0.5 }

/** Round a crop's fields to 4 places, for exact comparison. */
const r4 = (c: Crop) => Object.fromEntries(Object.entries(c).map(([k, v]) => [k, Math.round(v * 1e4) / 1e4]))

test('eases start at 0 and end at 1, with their own pace in between', () => {
  const at = (u: number) => Object.fromEntries((Object.keys(EASES) as Ease[]).map(e => [e, Math.round(EASES[e](u) * 1e4) / 1e4]))
  expect(at(0)).toEqual({ linear: 0, smooth: 0, in: 0, out: 0, hold: 0 })
  expect(at(0.25)).toEqual({ linear: 0.25, smooth: 0.0625, in: 0.0156, out: 0.5781, hold: 0 })
  expect(at(0.5)).toEqual({ linear: 0.5, smooth: 0.5, in: 0.125, out: 0.875, hold: 0 })
  expect(at(1)).toEqual({ linear: 1, smooth: 1, in: 1, out: 1, hold: 1 })
})

test('crop between keyframes: center moves linearly, size scales geometrically', () => {
  const keys: Key[] = [{ t: 0, crop: FULL }, { t: 2, crop: TOP_LEFT }]
  expect(cropAt(keys, 'linear', -1)).toEqual(FULL)
  expect(cropAt(keys, 'linear', 0)).toEqual(FULL)
  expect(cropAt(keys, 'linear', 2)).toEqual(TOP_LEFT)
  expect(cropAt(keys, 'linear', 3)).toEqual(TOP_LEFT)
  // Halfway: size √(1 · 0.5) = 0.7071, centered at (0.5 + 0.25) / 2 = 0.375.
  expect(r4(cropAt(keys, 'linear', 1))).toEqual({ x: 0.0214, y: 0.0214, w: 0.7071, h: 0.7071 })
  // A quarter of the way, smooth has moved 1/16 of the way: size 0.5^(1/16).
  expect(r4(cropAt(keys, 'smooth', 0.5))).toEqual({ x: 0.0056, y: 0.0056, w: 0.9576, h: 0.9576 })
  expect(cropAt(keys, 'hold', 1.99)).toEqual(FULL)
})

test('setKey inserts in time order, or replaces the keyframe at that time', () => {
  const a: Key = { t: 0, crop: FULL }
  const b: Key = { t: 2, crop: TOP_LEFT }
  const mid: Crop = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }
  expect(setKey([a, b], 1, mid)).toEqual([a, { t: 1, crop: mid }, b])
  // Within `KEY_EPS` of an existing keyframe: that one, keeping its time.
  expect(setKey([a, b], 2 - KEY_EPS / 2, mid)).toEqual([a, { t: 2, crop: mid }])
})

test('reshape keeps center and area, fitting the frame', () => {
  expect(r4(reshape({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 2))).toEqual({ x: 0.1464, y: 0.3232, w: 0.7071, h: 0.3536 })
  // The full frame at 2:1 would overflow: shrunk to fit, then centered.
  expect(r4(reshape(FULL, 2))).toEqual({ x: 0, y: 0.25, w: 1, h: 0.5 })
})

type Quads = { red: number, lime: number, blue: number, white: number }
const COLORS: [keyof Quads, number[]][] = [['red', [255, 0, 0]], ['lime', [0, 255, 0]], ['blue', [0, 0, 255]], ['white', [255, 255, 255]]]
const round2 = (q: Quads): Quads => ({ red: Math.round(q.red * 100) / 100, lime: Math.round(q.lime * 100) / 100, blue: Math.round(q.blue * 100) / 100, white: Math.round(q.white * 100) / 100 })

/** Fraction of frame `n`'s pixels nearest each quadrant color (ffmpeg composites the GIF's frames). */
function colorFractions(path: string, n: number): Quads {
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-vf', `select=eq(n\\,${n})`, '-fps_mode', 'passthrough', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
  const counts: Quads = { red: 0, lime: 0, blue: 0, white: 0 }
  for (let p = 0; p < rgb.length; p += 3) {
    let best = COLORS[0][0]
    let dist = Infinity
    for (const [name, [r, g, b]] of COLORS) {
      const d = (rgb[p] - r) ** 2 + (rgb[p + 1] - g) ** 2 + (rgb[p + 2] - b) ** 2
      if (d < dist) [best, dist] = [name, d]
    }
    counts[best]++
  }
  const px = rgb.length / 3
  return round2({ red: counts.red / px, lime: counts.lime / px, blue: counts.blue / px, white: counts.white / px })
}

/** What a crop shows of the quadrants `layout` (top-left, top-right, bottom-left, bottom-right) lays out. */
function expectedFractions(c: Crop, layout: (keyof Quads)[]): Quads {
  const span = (lo: number, hi: number) => Math.max(0, Math.min(hi, c.x + c.w) - Math.max(lo, c.x))
  const spanY = (lo: number, hi: number) => Math.max(0, Math.min(hi, c.y + c.h) - Math.max(lo, c.y))
  const area = c.w * c.h
  const q: Quads = { red: 0, lime: 0, blue: 0, white: 0 }
  q[layout[0]] += span(0, 0.5) * spanY(0, 0.5) / area
  q[layout[1]] += span(0.5, 1) * spanY(0, 0.5) / area
  q[layout[2]] += span(0, 0.5) * spanY(0.5, 1) / area
  q[layout[3]] += span(0.5, 1) * spanY(0.5, 1) / area
  return round2(q)
}

/** Pause and move the playhead to `t`. */
const seek = (page: Page, t: number) => page.evaluate(async t => {
  const v = document.querySelector('video')!
  v.pause()
  v.currentTime = t
  await new Promise(r => v.addEventListener('seeked', r, { once: true }))
}, t)

/** The `<video>`'s quadrant colors, as displayed (rotation applied): top-left, top-right, bottom-left, bottom-right. */
const displayedLayout = (page: Page) => page.evaluate(names => {
  const v = document.querySelector('video')!
  const ctx = Object.assign(document.createElement('canvas'), { width: v.videoWidth, height: v.videoHeight }).getContext('2d')!
  ctx.drawImage(v, 0, 0)
  return [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]].map(([fx, fy]) => {
    const [r, g, b] = ctx.getImageData(Math.floor(fx * v.videoWidth), Math.floor(fy * v.videoHeight), 1, 1).data
    return names[(r > 128 ? 4 : 0) + (g > 128 ? 2 : 0) + (b > 128 ? 1 : 0)]
  })
}, { 4: 'red', 2: 'lime', 1: 'blue', 7: 'white' } as Record<number, keyof Quads>) as Promise<(keyof Quads)[]>

/**
 * Keyframe the full frame at 0, then at `t2` drag the crop box's bottom-right corner to the frame's center (the
 * top-left quadrant), make the GIF, and return its path.
 */
async function zoomToTopLeft(page: Page, clip: string, t2: number): Promise<string> {
  await page.goto('/')
  await page.locator('input[type=file]').setInputFiles(`${FIXTURES}/${clip}`)
  await expect(page.getByRole('button', { name: 'Make GIF' })).toBeVisible()
  await seek(page, 0)
  await page.getByRole('button', { name: '◇ Add keyframe' }).click()
  await expect(page.getByRole('button', { name: '◆ Remove keyframe' })).toBeVisible()

  await seek(page, t2)
  await expect(page.getByRole('button', { name: '◇ Add keyframe' })).toBeVisible()
  const stage = (await page.locator('.stage').boundingBox())!
  // Grab just inside the corner (the handle straddles it, and the stage clips the outside half).
  const [x, y] = [stage.x + stage.width - 4, stage.y + stage.height - 4]
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - stage.width / 2, y - stage.height / 2, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByRole('button', { name: '◆ Remove keyframe' })).toBeVisible()

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Make GIF' }).click()
  await page.getByRole('link', { name: 'Download' }).click()
  await mkdir(OUT, { recursive: true })
  const path = `${OUT}/keyframes-${clip}.gif`
  await (await download).saveAs(path)
  return path
}

test('keyframed zoom: each frame shows the interpolated crop', async ({ page }) => {
  const path = await zoomToTopLeft(page, 'quads.mp4', 1.9)
  await expect(page.locator('.key-mark')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Keyframe at 0:00.00' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Keyframe at 0:01.90' })).toBeVisible()
  await expect(page.locator('.motion-row').getByRole('radio', { name: 'Smooth' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.locator('.plan .frames')).toHaveText('480×270 · 30 frames · 2.00s')

  const gif = parseGif(new Uint8Array(await readFile(path)))
  expect({ width: gif.width, height: gif.height, frames: gif.frames.length }).toEqual({ width: 480, height: 270, frames: 30 })
  const keys: Key[] = [{ t: 0, crop: FULL }, { t: 1.9, crop: TOP_LEFT }]
  const layout: (keyof Quads)[] = ['red', 'lime', 'blue', 'white']
  // 15fps: frame n samples t = n / 15.
  for (const n of [0, 8, 15, 22, 29]) {
    const expected = expectedFractions(cropAt(keys, 'smooth', n / 15), layout)
    const actual = colorFractions(path, n)
    for (const k of Object.keys(expected) as (keyof Quads)[]) expect(Math.abs(actual[k] - expected[k]), `frame ${n} ${k}: ${JSON.stringify({ actual, expected })}`).toBeLessThanOrEqual(0.02)
  }
})

test('keyframed zoom on a rotated video crops what the preview shows', async ({ page }) => {
  const path = await zoomToTopLeft(page, 'quads-rotated.mov', 1.9)
  const layout = await displayedLayout(page)
  const gif = parseGif(new Uint8Array(await readFile(path)))
  expect({ width: gif.width, height: gif.height, frames: gif.frames.length }).toEqual({ width: 270, height: 480, frames: 30 })
  expect(colorFractions(path, 0)).toEqual(expectedFractions(FULL, layout))
  expect(colorFractions(path, 29)).toEqual(expectedFractions(TOP_LEFT, layout))
})
