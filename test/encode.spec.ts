import { spawnSync } from 'node:child_process'
import { expect, test } from '@playwright/test'
import type { Gif } from './gif'
import { FIXTURES, makeGif, OUT } from './helpers'

/** The parts of a GIF's structure these tests pin down. */
function summarize(g: Gif) {
  const [first, ...rest] = g.frames
  return {
    width: g.width,
    height: g.height,
    loop: g.loop,
    delays: g.frames.map(f => f.delay),
    // Every frame is full-size, uses the global palette, and is kept on screen (dispose 1) for the next to
    // draw over; frames after the first mark unchanged pixels with one shared transparent index.
    allFullFrame: g.frames.every(f => f.rect.join() === `0,0,${g.width},${g.height}` && !f.localPalette),
    disposes: [...new Set(g.frames.map(f => f.dispose))],
    firstTransparent: first.transparentIndex,
    restTransparent: new Set(rest.map(f => f.transparentIndex)).size,
  }
}

const cycle = (pattern: number[], n: number) => Array.from({ length: n }, (_, i) => pattern[i % pattern.length])

const structure = { allFullFrame: true, disposes: [1], firstTransparent: null, restTransparent: 1 }

test('H.264 MP4, default settings', async ({ page }) => {
  const gif = await makeGif(page, 'h264-defaults', 'h264-landscape.mp4')
  // 1280x720 → 480 long side; 6s at 15fps = 90 frames of 6.67cs, rounded cumulatively (7, 6, 7, …).
  expect(summarize(gif)).toEqual({ width: 480, height: 270, loop: 0, delays: cycle([7, 6, 7], 90), ...structure })
})

test('HEVC MOV with 90° rotation metadata', async ({ page }) => {
  const gif = await makeGif(page, 'hevc-portrait', 'hevc-portrait.mov')
  // Stored 1280x720, displayed 720x1280: output must be portrait.
  expect(summarize(gif)).toEqual({ width: 270, height: 480, loop: 0, delays: cycle([7, 6, 7], 75), ...structure })
})

test('size, fps, play-once, bounce', async ({ page }) => {
  const gif = await makeGif(page, 'h264-bounce', 'h264-landscape.mp4', [
    ['Size', '320'], ['FPS', '10'], ['Loop', 'Once'], ['Play', '↔'],
  ])
  // 60 forward frames, then 58 back (endpoints not repeated); no NETSCAPE loop extension.
  expect(summarize(gif)).toEqual({ width: 320, height: 180, loop: null, delays: cycle([10], 118), ...structure })
})

test('square crop, 2× speed', async ({ page }) => {
  const gif = await makeGif(page, 'h264-square-2x', 'h264-landscape.mp4', [
    ['Crop', '1:1'], ['FPS', '25'], ['Speed', '2×'],
  ])
  // Centered 720x720 crop → 480x480; 6s of source at 2× = 3s = 75 frames of 4cs.
  expect(summarize(gif)).toEqual({ width: 480, height: 480, loop: 0, delays: cycle([4], 75), ...structure })
})

/** Mean PSNR (dB, 1 decimal) of a GIF's frames against the source's at `fps`, scaled to the GIF's size. */
function psnr(gif: string, src: string, fps: number, width: number, height: number): number {
  const { stderr } = spawnSync('ffmpeg', [
    '-v', 'info', '-nostats', '-i', gif, '-i', src, '-lavfi',
    `[0:v]setpts=N/${fps}/TB[g];[1:v]fps=${fps},scale=${width}:${height},setpts=N/${fps}/TB[r];[g][r]psnr`, '-f', 'null', '-',
  ], { encoding: 'utf8' })
  const m = stderr.match(/PSNR .* average:([\d.]+)/)
  if (!m) throw new Error(`No PSNR in ffmpeg output:\n${stderr}`)
  return Math.round(Number(m[1]) * 10) / 10
}

test('full size: too many frames to keep, so the palette comes from a sample, and the video decodes once', async ({ page }) => {
  const gif = await makeGif(page, 'h264-full', 'h264-landscape.mp4', [['Size', 'Full']])
  // 90 frames of 1280×720 RGBA (332 MB) is past the 192 MB frame cache.
  expect(summarize(gif)).toEqual({ width: 1280, height: 720, loop: 0, delays: cycle([7, 6, 7], 90), ...structure })
  const timing = JSON.parse(await page.locator('.result .elapsed').getAttribute('data-timing') ?? 'null') as { cached: boolean }
  expect(timing.cached).toBe(false)
  // As close to the source as with a palette from every frame (22.2 dB, when this clip's frames were all decoded first).
  expect(psnr(`${OUT}/h264-full.gif`, `${FIXTURES}/h264-landscape.mp4`, 15, 1280, 720)).toBeGreaterThanOrEqual(22)
})
