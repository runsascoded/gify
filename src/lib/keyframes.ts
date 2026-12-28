import type { Crop } from './geometry'

const { abs, max, min, sqrt } = Math

/** The crop at a moment of the source video (seconds, on the `<video>`'s timeline). */
export type Key = { t: number, crop: Crop }

/** How the crop moves between keyframes. */
export type Ease = 'linear' | 'smooth' | 'in' | 'out' | 'hold'

/** Progress (0–1) through a segment → how far the crop has moved (0–1). */
export const EASES: Record<Ease, (u: number) => number> = {
  linear: u => u,
  // An S-curve (cubic ease-in-out): starts and ends at rest.
  smooth: u => u < 0.5 ? 4 * u ** 3 : 1 - (2 - 2 * u) ** 3 / 2,
  in: u => u ** 3,
  out: u => 1 - (1 - u) ** 3,
  // Stays put, then cuts to the next keyframe's crop.
  hold: u => u < 1 ? 0 : 1,
}

/** Keyframes closer than this (seconds) to the playhead are "at" it: under half a frame at 30fps. */
export const KEY_EPS = 0.015

/** Index of the keyframe at time `t`, or -1. */
export const keyAt = (keys: Key[], t: number) => keys.findIndex(k => abs(k.t - t) < KEY_EPS)

/** `keys` with a keyframe at `t` (replacing one already there), in time order. */
export function setKey(keys: Key[], t: number, crop: Crop): Key[] {
  const i = keyAt(keys, t)
  if (i >= 0) return keys.map((k, j) => j === i ? { t: k.t, crop } : k)
  return [...keys, { t, crop }].sort((a, b) => a.t - b.t)
}

/**
 * The crop at time `t`: before the first keyframe and after the last, theirs; between two, the center moves along a
 * straight line and the size scales geometrically (so a zoom looks steady, rather than slowing as it closes in), both
 * at the pace `ease` sets. `keys` must be non-empty, in time order, and share an aspect ratio.
 */
export function cropAt(keys: Key[], ease: Ease, t: number): Crop {
  const j = keys.findIndex(k => k.t > t)
  if (j === 0) return keys[0].crop
  if (j < 0) return keys[keys.length - 1].crop
  const a = keys[j - 1]
  const b = keys[j]
  const e = EASES[ease]((t - a.t) / (b.t - a.t))
  const lerp = (p: number, q: number) => p + (q - p) * e
  const geo = (p: number, q: number) => p ** (1 - e) * q ** e
  const w = geo(a.crop.w, b.crop.w)
  const h = geo(a.crop.h, b.crop.h)
  // Both ends lie inside the frame, so the straight-line path does too; the geometric size is never larger, so
  // clamping only absorbs rounding.
  const cx = lerp(a.crop.x + a.crop.w / 2, b.crop.x + b.crop.w / 2)
  const cy = lerp(a.crop.y + a.crop.h / 2, b.crop.y + b.crop.h / 2)
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h }
}

const clamp = (v: number, lo: number, hi: number) => max(lo, min(hi, v))

/** The widest crop the GIF shows: the keyframes' largest, else `crop`. Output size derives from it. */
export const widest = (keys: Key[], crop: Crop): Crop => keys.reduce((a, k) => k.crop.w > a.w ? k.crop : a, keys[0]?.crop ?? crop)

/**
 * `crop` reshaped to `ratio` (normalized `w / h`): same center and area, shrunk to fit the frame if needed, then
 * moved back inside it.
 */
export function reshape(crop: Crop, ratio: number): Crop {
  const area = crop.w * crop.h
  let w = sqrt(area * ratio)
  let h = sqrt(area / ratio)
  const over = max(w, h, 1)
  w /= over
  h /= over
  const cx = crop.x + crop.w / 2
  const cy = crop.y + crop.h / 2
  return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0, 1 - h), w, h }
}
