import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { cropAt, EASES, KEY_EPS, reshape, segmentAt, setEase, setKey, type Ease, type Key } from '../src/lib/keyframes'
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

/** Two keyframes, zooming from the full frame at 0s to the top-left quadrant at 2s, by `ease`. */
const zoom = (ease: Ease): Key[] => [{ t: 0, crop: FULL, ease }, { t: 2, crop: TOP_LEFT, ease }]

test('crop between keyframes: center moves linearly, size scales geometrically', () => {
  expect(cropAt(zoom('linear'), -1)).toEqual(FULL)
  expect(cropAt(zoom('linear'), 0)).toEqual(FULL)
  expect(cropAt(zoom('linear'), 2)).toEqual(TOP_LEFT)
  expect(cropAt(zoom('linear'), 3)).toEqual(TOP_LEFT)
  // Halfway: size √(1 · 0.5) = 0.7071, centered at (0.5 + 0.25) / 2 = 0.375.
  expect(r4(cropAt(zoom('linear'), 1))).toEqual({ x: 0.0214, y: 0.0214, w: 0.7071, h: 0.7071 })
  // A quarter of the way, smooth has moved 1/16 of the way: size 0.5^(1/16).
  expect(r4(cropAt(zoom('smooth'), 0.5))).toEqual({ x: 0.0056, y: 0.0056, w: 0.9576, h: 0.9576 })
  expect(cropAt(zoom('hold'), 1.99)).toEqual(FULL)
})

test('each segment moves by its first keyframe\'s ease', () => {
  const mid: Crop = { x: 0.25, y: 0.25, w: 0.5, h: 0.5 }
  // Linear zoom into the center, hold there, then cut to the top-left quadrant at 3s. The last keyframe's ease is
  // unused.
  const keys: Key[] = [{ t: 0, crop: FULL, ease: 'linear' }, { t: 2, crop: mid, ease: 'hold' }, { t: 3, crop: TOP_LEFT, ease: 'in' }]
  expect(r4(cropAt(keys, 1))).toEqual({ x: 0.1464, y: 0.1464, w: 0.7071, h: 0.7071 })
  expect(cropAt(keys, 2)).toEqual(mid)
  expect(cropAt(keys, 2.99)).toEqual(mid)
  expect(cropAt(keys, 3)).toEqual(TOP_LEFT)
  expect(cropAt(keys, 4)).toEqual(TOP_LEFT)
})

test('segmentAt: the segment the playhead is in; at a keyframe, the one leaving it', () => {
  const times = [0, 2, 3]
  expect([-1, 0, 1, 2 - KEY_EPS / 2, 2, 2.5, 3, 4].map(t => segmentAt(times, t))).toEqual([0, 0, 0, 1, 1, 1, 1, 1])
  expect([segmentAt([], 1), segmentAt([1], 1)]).toEqual([-1, -1])
})

test('setEase sets one segment\'s ease', () => {
  expect(setEase(zoom('smooth'), 0, 'hold')).toEqual([{ t: 0, crop: FULL, ease: 'hold' }, { t: 2, crop: TOP_LEFT, ease: 'smooth' }])
})

test('setKey inserts in time order, or replaces the crop of the keyframe at that time', () => {
  const a: Key = { t: 0, crop: FULL, ease: 'linear' }
  const b: Key = { t: 2, crop: TOP_LEFT, ease: 'out' }
  const mid: Crop = { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }
  // Splitting a segment: both halves keep its ease.
  expect(setKey([a, b], 1, mid)).toEqual([a, { t: 1, crop: mid, ease: 'linear' }, b])
  // Within `KEY_EPS` of an existing keyframe: that one, keeping its time and ease.
  expect(setKey([a, b], 2 - KEY_EPS / 2, mid)).toEqual([a, { t: 2, crop: mid, ease: 'out' }])
  // Past either end: the nearest segment's ease (not the last keyframe's own, which no segment used).
  expect(setKey([a, b], 3, mid)).toEqual([a, b, { t: 3, crop: mid, ease: 'linear' }])
  expect(setKey([b], -1, mid)).toEqual([{ t: -1, crop: mid, ease: 'out' }, b])
  expect(setKey([], 1, mid)).toEqual([{ t: 1, crop: mid, ease: 'smooth' }])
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
 * top-left quadrant).
 */
async function zoomToTopLeft(page: Page, clip: string, t2: number) {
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
}

/** Make the GIF, download it as `name`, and return its path. */
async function makeGif(page: Page, name: string): Promise<string> {
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Make GIF' }).click()
  await page.getByRole('link', { name: 'Download' }).click()
  await mkdir(OUT, { recursive: true })
  const path = `${OUT}/${name}.gif`
  await (await download).saveAs(path)
  return path
}

/** Frames `ns` of the 15fps GIF at `path` show `keys`' crop at their times, to within 2% per color. */
function expectFrames(path: string, keys: Key[], layout: (keyof Quads)[], ns: number[]) {
  for (const n of ns) {
    const expected = expectedFractions(cropAt(keys, n / 15), layout)
    const actual = colorFractions(path, n)
    for (const k of Object.keys(expected) as (keyof Quads)[]) expect(Math.abs(actual[k] - expected[k]), `frame ${n} ${k}: ${JSON.stringify({ actual, expected })}`).toBeLessThanOrEqual(0.02)
  }
}

const QUADS: (keyof Quads)[] = ['red', 'lime', 'blue', 'white']
const motion = (page: Page) => page.locator('.motion-row')

test('keyframed zoom: each frame shows the interpolated crop', async ({ page }) => {
  await zoomToTopLeft(page, 'quads.mp4', 1.9)
  await expect(page.locator('.key-mark')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Keyframe at 0:00.00' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Keyframe at 0:01.90' })).toBeVisible()
  await expect(motion(page).getByRole('radio', { name: 'Smooth' })).toHaveAttribute('aria-checked', 'true')
  // One stretch: no need to say which, or tint it.
  await expect(motion(page).locator('.seg-span')).toHaveCount(0)
  await expect(page.locator('.key-seg')).toHaveCount(0)
  await expect(page.locator('.plan .frames')).toHaveText('480×270 · 30 frames · 2.00s')

  const path = await makeGif(page, 'keyframes-quads.mp4')
  const gif = parseGif(new Uint8Array(await readFile(path)))
  expect({ width: gif.width, height: gif.height, frames: gif.frames.length }).toEqual({ width: 480, height: 270, frames: 30 })
  // 15fps: frame n samples t = n / 15.
  expectFrames(path, [{ t: 0, crop: FULL, ease: 'smooth' }, { t: 1.9, crop: TOP_LEFT, ease: 'smooth' }], QUADS, [0, 8, 15, 22, 29])
})

test('each stretch between keyframes has its own ease, set at the playhead', async ({ page }) => {
  await zoomToTopLeft(page, 'quads.mp4', 1.9)
  // A third keyframe at 1s splits the zoom where it is; then the second stretch holds that crop.
  await seek(page, 1)
  await page.getByRole('button', { name: '◇ Add keyframe' }).click()
  await seek(page, 1.4)
  await expect(motion(page).locator('.seg-span')).toHaveText('0:01.00–0:01.90')
  await motion(page).getByRole('radio', { name: 'Hold' }).click()
  await expect(motion(page).getByRole('radio', { name: 'Hold' })).toHaveAttribute('aria-checked', 'true')
  // The tint spans the playhead's stretch: from the 1s diamond to the 1.9s one.
  const center = async (name: string) => {
    const b = (await page.getByRole('button', { name }).boundingBox())!
    return b.x + b.width / 2
  }
  const tint = (await page.locator('.key-seg').boundingBox())!
  expect(tint.x).toBeCloseTo(await center('Keyframe at 0:01.00'), 0)
  expect(tint.x + tint.width).toBeCloseTo(await center('Keyframe at 0:01.90'), 0)

  // The first stretch is still smooth, and at a keyframe the picker shows the stretch leaving it.
  await seek(page, 0.5)
  await expect(motion(page).locator('.seg-span')).toHaveText('0:00.00–0:01.00')
  await expect(motion(page).getByRole('radio', { name: 'Smooth' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('button', { name: 'Keyframe at 0:01.00' }).dispatchEvent('pointerdown')
  await expect(motion(page).locator('.seg-span')).toHaveText('0:01.00–0:01.90')
  await expect(motion(page).getByRole('radio', { name: 'Hold' })).toHaveAttribute('aria-checked', 'true')

  const path = await makeGif(page, 'keyframes-hold')
  const zoom: Key[] = [{ t: 0, crop: FULL, ease: 'smooth' }, { t: 1.9, crop: TOP_LEFT, ease: 'smooth' }]
  const keys: Key[] = [{ ...zoom[0] }, { t: 1, crop: cropAt(zoom, 1), ease: 'hold' }, zoom[1]]
  expectFrames(path, keys, QUADS, [0, 8, 15, 22, 28, 29])
})

test('keyframed zoom on a rotated video crops what the preview shows', async ({ page }) => {
  await zoomToTopLeft(page, 'quads-rotated.mov', 1.9)
  const path = await makeGif(page, 'keyframes-quads-rotated.mov')
  const layout = await displayedLayout(page)
  const gif = parseGif(new Uint8Array(await readFile(path)))
  expect({ width: gif.width, height: gif.height, frames: gif.frames.length }).toEqual({ width: 270, height: 480, frames: 30 })
  expect(colorFractions(path, 0)).toEqual(expectedFractions(FULL, layout))
  expect(colorFractions(path, 29)).toEqual(expectedFractions(TOP_LEFT, layout))
})
