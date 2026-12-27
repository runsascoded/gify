import type { Palette } from 'gifenc'

export type Dither = 'none' | 'pattern' | 'diffuse'

// Nearest-color lookups are memoized per 6-bit-per-channel bin (2^18 bins, 512KB). Every pixel of every
// frame goes through this, so a palette search (up to 256 colors) per pixel would dominate encode time.
const BITS = 6
const SHIFT = 8 - BITS
const HALF_BIN = 1 << (SHIFT - 1)

// 8×8 Bayer matrix: thresholds 0–63, arranged so that every threshold subset is spread evenly.
const BAYER8 = (() => {
  const m = new Float32Array(64)
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let v = 0
      for (let bit = 0, xb = x, yb = x ^ y; bit < 3; bit++, xb >>= 1, yb >>= 1) {
        v = (v << 2) | ((yb & 1) << 1) | (xb & 1)
      }
      m[y * 8 + x] = (v + 0.5) / 64 - 0.5
    }
  }
  return m
})()

/**
 * Maps a sequence of RGBA frames (of one fixed size) to indices into a fixed palette, optionally
 * dithering, and optionally holding still pixels steady across frames (see `map`).
 */
export class PaletteMapper {
  readonly r: Int32Array
  readonly g: Int32Array
  readonly b: Int32Array
  private readonly cache = new Int16Array(1 << (3 * BITS)).fill(-1)
  // Pattern-dither amplitude: roughly the spacing between neighboring palette colors per channel.
  private readonly spread: number
  private errCur = new Float32Array(0)
  private errNext = new Float32Array(0)
  // Per pixel: the source RGB that produced the index currently on screen.
  private ref = new Uint8ClampedArray(0)
  // The previous frame's output indices (what's on screen), or null before the first frame.
  private shown: Uint8Array | null = null
  private tol2 = -1

  readonly width: number

  constructor(palette: Palette, width: number) {
    this.width = width
    const n = palette.length
    this.r = Int32Array.from(palette, c => c[0])
    this.g = Int32Array.from(palette, c => c[1])
    this.b = Int32Array.from(palette, c => c[2])
    this.spread = 0.6 * 256 / Math.cbrt(n)
  }

  nearest(r: number, g: number, b: number): number {
    const key = ((r >> SHIFT) << (2 * BITS)) | ((g >> SHIFT) << BITS) | (b >> SHIFT)
    let idx = this.cache[key]
    if (idx < 0) {
      // Search from the bin's center, so the result doesn't depend on which pixel filled the bin first.
      idx = this.search((r & ~(HALF_BIN * 2 - 1)) | HALF_BIN, (g & ~(HALF_BIN * 2 - 1)) | HALF_BIN, (b & ~(HALF_BIN * 2 - 1)) | HALF_BIN)
      this.cache[key] = idx
    }
    return idx
  }

  private search(r: number, g: number, b: number): number {
    const { r: pr, g: pg, b: pb } = this
    let best = 0
    let bestD = Infinity
    for (let i = 0; i < pr.length; i++) {
      const dr = r - pr[i], dg = g - pg[i], db = b - pb[i]
      // Cheap perceptual weighting (green > blue > red), vs. plain Euclidean.
      const d = 2 * dr * dr + 4 * dg * dg + 3 * db * db
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    return best
  }

  /**
   * Map one frame. With a previous frame and `tolerance > 0`, a pixel whose source color is within
   * `tolerance` (≈ per-channel RMS, 0–255) of the source color that produced its current on-screen index
   * keeps that index. Comparing against the producing source (not the previous frame) means slow drift
   * still updates eventually, and dithering doesn't defeat the match. Sensor/codec noise in static areas
   * then freezes instead of shimmering, and those pixels become transparent "unchanged" runs in the GIF.
   */
  map(rgba: Uint8ClampedArray, dither: Dither, tolerance: number, out: Uint8Array): Uint8Array {
    const n = out.length
    if (this.ref.length !== n * 3) {
      this.ref = new Uint8ClampedArray(n * 3)
      this.shown = null
    }
    this.tol2 = this.shown && tolerance > 0 ? 9 * tolerance * tolerance : -1
    switch (dither) {
      case 'none': this.mapPlain(rgba, out); break
      case 'pattern': this.mapPattern(rgba, out); break
      case 'diffuse': this.mapDiffuse(rgba, out); break
    }
    this.shown = out
    return out
  }

  // Index of the previous frame's on-screen color at pixel `i` if the source hasn't moved past the
  // tolerance from the color that produced it; otherwise -1, and the reference becomes the new source.
  private kept(rgba: Uint8ClampedArray, i: number): number {
    const p = i * 4, q = i * 3, ref = this.ref
    if (this.tol2 >= 0) {
      const dr = rgba[p] - ref[q], dg = rgba[p + 1] - ref[q + 1], db = rgba[p + 2] - ref[q + 2]
      if (2 * dr * dr + 4 * dg * dg + 3 * db * db <= this.tol2) return this.shown![i]
    }
    ref[q] = rgba[p]
    ref[q + 1] = rgba[p + 1]
    ref[q + 2] = rgba[p + 2]
    return -1
  }

  private mapPlain(rgba: Uint8ClampedArray, out: Uint8Array) {
    for (let i = 0, p = 0; i < out.length; i++, p += 4) {
      const k = this.kept(rgba, i)
      out[i] = k >= 0 ? k : this.nearest(rgba[p], rgba[p + 1], rgba[p + 2])
    }
  }

  /** Ordered (Bayer) dither: a fixed per-pixel threshold, so static regions stay identical across frames. */
  private mapPattern(rgba: Uint8ClampedArray, out: Uint8Array) {
    const { spread, width } = this
    const height = out.length / width
    for (let y = 0, i = 0; y < height; y++) {
      const row = (y & 7) * 8
      for (let x = 0; x < width; x++, i++) {
        const k = this.kept(rgba, i)
        if (k >= 0) {
          out[i] = k
          continue
        }
        const t = BAYER8[row + (x & 7)] * spread
        const p = i * 4
        out[i] = this.nearest(clamp(rgba[p] + t), clamp(rgba[p + 1] + t), clamp(rgba[p + 2] + t))
      }
    }
  }

  /** Floyd–Steinberg error diffusion, serpentine scan. */
  private mapDiffuse(rgba: Uint8ClampedArray, out: Uint8Array) {
    const { r: pr, g: pg, b: pb, width } = this
    const height = out.length / width
    // One pixel of padding on each side of each error row, 3 channels per pixel.
    const len = (width + 2) * 3
    if (this.errCur.length !== len) {
      this.errCur = new Float32Array(len)
      this.errNext = new Float32Array(len)
    }
    let cur = this.errCur.fill(0)
    let next = this.errNext.fill(0)
    for (let y = 0; y < height; y++) {
      const ltr = (y & 1) === 0
      const dir = ltr ? 3 : -3
      for (let k = 0; k < width; k++) {
        const x = ltr ? k : width - 1 - k
        const i = y * width + x
        const p = i * 4
        const e = (x + 1) * 3
        const r = clamp(rgba[p] + cur[e])
        const g = clamp(rgba[p + 1] + cur[e + 1])
        const b = clamp(rgba[p + 2] + cur[e + 2])
        const kept = this.kept(rgba, i)
        const idx = kept >= 0 ? kept : this.nearest(r, g, b)
        out[i] = idx
        const er = r - pr[idx], eg = g - pg[idx], eb = b - pb[idx]
        cur[e + dir] += er * 7 / 16
        cur[e + dir + 1] += eg * 7 / 16
        cur[e + dir + 2] += eb * 7 / 16
        next[e - dir] += er * 3 / 16
        next[e - dir + 1] += eg * 3 / 16
        next[e - dir + 2] += eb * 3 / 16
        next[e] += er * 5 / 16
        next[e + 1] += eg * 5 / 16
        next[e + 2] += eb * 5 / 16
        next[e + dir] += er / 16
        next[e + dir + 1] += eg / 16
        next[e + dir + 2] += eb / 16
      }
      const t = cur
      cur = next
      next = t.fill(0)
    }
  }
}

function clamp(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0
}
