import { stat } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { makeGif } from './helpers'

// Output-size comparison across dither × lossy settings; prints sizes. Opt-in via `BENCH=1`.
test.skip(!process.env.BENCH, 'set BENCH=1 to run')

const CLIPS: [clip: string, frames: number][] = [['noisy-static.mp4', 60], ['h264-landscape.mp4', 90]]
const DITHERS = ['Off', 'Pattern', 'Diffuse']
const LOSSY = ['Off', 'Low', 'Med', 'High']

for (const [clip, frames] of CLIPS) {
  for (const dither of DITHERS) {
    for (const lossy of LOSSY) {
      const name = `bench-${clip.replace(/\..*/, '')}-${dither}-${lossy}`.toLowerCase()
      test(name, async ({ page }) => {
        const gif = await makeGif(page, name, clip, [['Dither', dither], ['Lossy', lossy]])
        expect(gif.frames.length).toBe(frames)
        const { size } = await stat(`tmp/out/${name}.gif`)
        console.log(`BENCH ${clip} dither=${dither} lossy=${lossy}: ${(size / 1024).toFixed(0)} KB`)
      })
    }
  }
}
