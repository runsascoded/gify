const { cos, sin, PI, log10, max, min, round, floor, sqrt } = Math

/** Window (FFT) size, in samples. */
export const N = 2048
/** Displayed level range, in dBFS per band: a full-scale sine is ~0 dB in its band. */
export const FLOOR_DB = -100
export const CEIL_DB = -20
/** Lowest displayed frequency, in Hz; the highest is min(16 kHz, Nyquist). */
const F_MIN = 50
const F_MAX = 16_000

/** In-place radix-2 complex FFT of length `re.length` (a power of 2). */
export function fft(re: Float32Array, im: Float32Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * PI / len
    const wr = cos(ang)
    const wi = sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * cr - im[b] * ci
        const ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
        const nr = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = nr
      }
    }
  }
}

/** Per band (`rows` of them, log-spaced from F_MIN to F_MAX): the FFT bins it averages, or the fractional bin to interpolate at, if it's narrower than one. */
function bands(rows: number, sampleRate: number): ({ lo: number, hi: number } | { at: number })[] {
  const nyq = sampleRate / 2
  const fMax = min(F_MAX, nyq)
  const binHz = sampleRate / N
  const f = (r: number) => F_MIN * (fMax / F_MIN) ** (r / rows)
  return Array.from({ length: rows }, (_, r) => {
    const lo = Math.ceil(f(r) / binHz)
    const hi = floor(f(r + 1) / binHz)
    return hi >= lo ? { lo, hi } : { at: sqrt(f(r) * f(r + 1)) / binHz }
  })
}

/**
 * The level (dBFS) of `rows` log-spaced frequency bands, lowest first, in an `N`-sample window of mono audio
 * (Hann-windowed here).
 */
export class Levels {
  readonly rows: number
  private readonly win: Float32Array
  private readonly winSum: number
  private readonly bands: ReturnType<typeof bands>
  private readonly re = new Float32Array(N)
  private readonly im = new Float32Array(N)
  private readonly power = new Float32Array(N / 2 + 1)

  constructor(rows: number, sampleRate: number) {
    this.rows = rows
    this.win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * cos(2 * PI * i / N))
    this.winSum = this.win.reduce((s, w) => s + w, 0)
    this.bands = bands(rows, sampleRate)
  }

  /** Levels of the window whose `i`th sample is `sample(i)`. */
  of(sample: (i: number) => number): Float32Array {
    const { re, im, power, win } = this
    for (let i = 0; i < N; i++) {
      re[i] = sample(i) * win[i]
      im[i] = 0
    }
    fft(re, im)
    // Amplitude scaled so a full-scale sine reads 1 (0 dB) at its bin.
    const scale = 2 / this.winSum
    for (let b = 0; b <= N / 2; b++) power[b] = (re[b] * re[b] + im[b] * im[b]) * scale * scale
    const db = new Float32Array(this.rows)
    this.bands.forEach((band, r) => {
      let p: number
      if ('at' in band) {
        const b0 = min(floor(band.at), N / 2 - 1)
        const t = band.at - b0
        p = power[b0] * (1 - t) + power[b0 + 1] * t
      } else {
        // Sum: a band's level is the total power in it, so a tone reads the same in narrow and wide bands.
        p = 0
        for (let b = band.lo; b <= min(band.hi, N / 2); b++) p += power[b]
      }
      db[r] = 10 * log10(max(p, 1e-20))
    })
    return db
  }
}

/**
 * Streaming short-time spectra: `cols` columns, evenly spaced over `[0, duration)` seconds, each the `Levels` of an
 * `N`-sample window centered on the column's time. `push` mono samples in order, starting at sample `first` (from the
 * stream's first timestamp); columns are reported as they're completed.
 */
export class Spectra {
  readonly cols: number
  readonly rows: number
  private readonly rate: number
  private readonly duration: number
  private readonly levels: Levels
  private buf = new Float32Array(4 * N)
  /** Sample index of `buf[0]`. */
  private bufStart = 0
  private bufLen = 0
  private next = 0

  constructor(cols: number, rows: number, sampleRate: number, duration: number) {
    this.cols = cols
    this.rows = rows
    this.rate = sampleRate
    this.duration = duration
    this.levels = new Levels(rows, sampleRate)
  }

  /** First sample index of column `c`'s window. */
  private windowStart(c: number) {
    return round((c + 0.5) / this.cols * this.duration * this.rate) - N / 2
  }

  /** Add samples starting at sample index `at`; calls `onColumn` for each column completed. */
  push(at: number, samples: Float32Array, onColumn: (c: number, db: Float32Array) => void) {
    if (!this.bufLen) this.bufStart = at
    // Gaps (or overlaps) in the stream: treat as contiguous from where the buffer ends.
    this.append(samples)
    while (this.next < this.cols && this.windowStart(this.next) + N <= this.bufStart + this.bufLen) {
      onColumn(this.next, this.column(this.windowStart(this.next)))
      this.next++
      if (this.next < this.cols) this.discard(this.windowStart(this.next))
    }
  }

  /** Complete the remaining columns, with silence past the end of the stream. */
  finish(onColumn: (c: number, db: Float32Array) => void) {
    for (; this.next < this.cols; this.next++) onColumn(this.next, this.column(this.windowStart(this.next)))
  }

  private column(from: number): Float32Array {
    return this.levels.of(i => {
      const k = from + i - this.bufStart
      return k >= 0 && k < this.bufLen ? this.buf[k] : 0
    })
  }

  private append(samples: Float32Array) {
    const len = samples.length
    if (this.bufLen + len > this.buf.length) {
      const grown = new Float32Array(max(2 * this.buf.length, this.bufLen + len))
      grown.set(this.buf.subarray(0, this.bufLen))
      this.buf = grown
    }
    this.buf.set(samples, this.bufLen)
    this.bufLen += len
  }

  private discard(before: number) {
    const drop = min(this.bufLen, before - this.bufStart)
    if (drop <= 0) return
    this.buf.copyWithin(0, drop, this.bufLen)
    this.bufStart += drop
    this.bufLen -= drop
  }
}

/** Slot order for filling `n` (a power of 2) slots coarse to fine: 0, n/2, n/4, 3n/4, … (bit-reversed indices). */
export function coarseToFine(n: number): number[] {
  const bits = Math.log2(n)
  return Array.from({ length: n }, (_, i) => {
    let r = 0
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b)
    return r
  })
}

/** Magma-like colormap stops (black → purple → red-orange → pale yellow), for 0…1. */
const STOPS: [number, number, number][] = [
  [0, 0, 4], [28, 16, 68], [79, 18, 123], [129, 37, 129], [181, 54, 122], [229, 80, 100], [251, 135, 97], [254, 194, 135], [252, 253, 191],
]
/** 256-entry RGB lookup table. */
export const LUT: Uint8Array = (() => {
  const lut = new Uint8Array(256 * 3)
  for (let i = 0; i < 256; i++) {
    const x = i / 255 * (STOPS.length - 1)
    const s = min(floor(x), STOPS.length - 2)
    const t = x - s
    for (let c = 0; c < 3; c++) lut[i * 3 + c] = round(STOPS[s][c] * (1 - t) + STOPS[s + 1][c] * t)
  }
  return lut
})()

/** Write column `c`'s levels into an RGBA image `cols` wide and `db.length` tall, high frequencies at the top. */
export function paint(rgba: Uint8ClampedArray, cols: number, c: number, db: Float32Array) {
  const rows = db.length
  for (let r = 0; r < rows; r++) {
    const v = (db[r] - FLOOR_DB) / (CEIL_DB - FLOOR_DB)
    const i = round(max(0, min(1, v)) * 255) * 3
    const o = ((rows - 1 - r) * cols + c) * 4
    rgba[o] = LUT[i]
    rgba[o + 1] = LUT[i + 1]
    rgba[o + 2] = LUT[i + 2]
    rgba[o + 3] = 255
  }
}
