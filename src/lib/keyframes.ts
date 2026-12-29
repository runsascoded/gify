import type { Crop } from './geometry'

const { abs, max, min, sqrt } = Math

/** How the crop moves from one keyframe to the next. */
export type Ease = 'linear' | 'smooth' | 'in' | 'out' | 'hold'

/**
 * The crop at a moment of the source video (seconds, on the `<video>`'s timeline), and how it moves on to the next
 * keyframe's (unused on the last keyframe).
 */
export type Key = { t: number, crop: Crop, ease: Ease }

export const DEFAULT_EASE: Ease = 'smooth'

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

/**
 * `keys` with a keyframe at `t` (replacing the crop of one already there), in time order. A new keyframe moves on as
 * the segment it lands in did: splitting one, both halves keep its ease; before the first keyframe or after the last,
 * it takes the nearest segment's.
 */
export function setKey(keys: Key[], t: number, crop: Crop): Key[] {
  const i = keyAt(keys, t)
  if (i >= 0) return keys.map((k, j) => j === i ? { ...k, crop } : k)
  const j = keys.findIndex(k => k.t > t)
  const n = j < 0 ? keys.length : j
  const ease = keys[j < 0 ? n - 2 : n - 1]?.ease ?? keys[0]?.ease ?? DEFAULT_EASE
  return [...keys.slice(0, n), { t, crop, ease }, ...keys.slice(n)]
}

/**
 * Index of the segment (keyframe `i` to `i + 1`) that time `t` falls in: at a keyframe, the one leaving it; before the
 * first keyframe, the first segment; at or after the last, the last. -1 without two keyframes.
 */
export function segmentAt(times: number[], t: number): number {
  if (times.length < 2) return -1
  let i = 0
  while (i < times.length - 2 && times[i + 1] <= t + KEY_EPS) i++
  return i
}

/** `keys` with segment `i` (keyframe `i` to `i + 1`) moving by `ease`. */
export const setEase = (keys: Key[], i: number, ease: Ease): Key[] => keys.map((k, j) => j === i ? { ...k, ease } : k)

/**
 * The crop at time `t`: before the first keyframe and after the last, theirs; between two, the center moves along a
 * straight line and the size scales geometrically (so a zoom looks steady, rather than slowing as it closes in), both
 * at the pace the earlier keyframe's ease sets. `keys` must be non-empty, in time order, and share an aspect ratio.
 */
export function cropAt(keys: Key[], t: number): Crop {
  const j = keys.findIndex(k => k.t > t)
  if (j === 0) return keys[0].crop
  if (j < 0) return keys[keys.length - 1].crop
  const a = keys[j - 1]
  const b = keys[j]
  const e = EASES[a.ease]((t - a.t) / (b.t - a.t))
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
