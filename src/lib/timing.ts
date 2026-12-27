export type Direction = 'forward' | 'reverse' | 'bounce'

/** GIF delays are whole centiseconds, and browsers bump 0–1cs delays to 10cs, so 50fps (2cs) is the ceiling. */
export const MAX_FPS = 50

/**
 * Source times (seconds) to sample for one forward pass over `[start, end)`.
 * Each output frame covers `speed / fps` seconds of source.
 */
export function sampleTimes(start: number, end: number, fps: number, speed: number): number[] {
  const step = speed / fps
  const n = Math.max(1, Math.floor((end - start) / step + 1e-6))
  return Array.from({ length: n }, (_, i) => start + i * step)
}

/** Order in which the forward pass's frames are written. */
export function frameOrder(n: number, direction: Direction): number[] {
  const fwd = Array.from({ length: n }, (_, i) => i)
  switch (direction) {
    case 'forward': return fwd
    case 'reverse': return fwd.reverse()
    // Endpoints aren't repeated, so the loop seam is as smooth as every other step.
    case 'bounce': return n <= 2 ? fwd : [...fwd, ...fwd.slice(1, -1).reverse()]
  }
}

/**
 * Per-frame delays in centiseconds. `100 / fps` is usually fractional (30fps = 3.33cs), so round the
 * cumulative time rather than each delay: individual delays alternate (3, 3, 4, …) but the total stays exact.
 */
export function frameDelays(count: number, fps: number): number[] {
  const cs = 100 / fps
  return Array.from({ length: count }, (_, i) => Math.round((i + 1) * cs) - Math.round(i * cs))
}
