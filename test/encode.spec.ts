import { expect, test } from '@playwright/test'
import type { Gif } from './gif'
import { makeGif } from './helpers'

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
