const { cos, floor, PI, round, sqrt, max, min } = Math

/** Decimation factor for the coarse similarity search. */
const D = 4

/**
 * Streaming WSOLA (waveform-similarity overlap-add) time stretching: changes tempo, keeps pitch, like browsers' own
 * `playbackRate` with `preservesPitch`.
 *
 * Output is a sequence of 40ms Hann-windowed frames at a fixed hop (half a frame). Each frame is read from the input
 * near `speed` × its output position, at the offset (within ±12ms) whose first half best matches what naturally
 * followed the previous frame, so the overlap adds in phase. The search runs on a 4× decimated mono mix, then refines
 * at full rate.
 *
 * `push` planar chunks in, get planar chunks out; `flush` at the end. Total output is exactly
 * `round(input frames / speed)` frames.
 */
export class Wsola {
  private readonly n: number
  private readonly hs: number
  private readonly ha: number
  private readonly tol: number
  private readonly win: Float32Array
  /** Input, per channel: `buf[c][i]` is input frame `bufStart + i`. */
  private buf: Float32Array[]
  private bufStart = 0
  private bufLen = 0
  /** Output accumulator, per channel: covers output frames `[k·hs, k·hs + n)`. */
  private readonly acc: Float32Array[]
  /** Next frame index. */
  private k = 0
  /** Input position of the previous frame. */
  private prev = 0
  private inTotal = 0
  private outTotal = 0

  readonly channels: number
  readonly speed: number

  constructor(channels: number, sampleRate: number, speed: number) {
    this.channels = channels
    this.speed = speed
    this.hs = round(sampleRate * 0.02 / D) * D
    this.n = 2 * this.hs
    this.ha = this.hs * speed
    this.tol = round(sampleRate * 0.012 / D) * D
    // Periodic Hann: overlapping by half, shifted copies sum to exactly 1.
    this.win = Float32Array.from({ length: this.n }, (_, i) => 0.5 - 0.5 * cos(2 * PI * i / this.n))
    this.buf = Array.from({ length: channels }, () => new Float32Array(4 * this.n))
    this.acc = Array.from({ length: channels }, () => new Float32Array(this.n))
  }

  push(input: Float32Array[]): Float32Array[] {
    this.append(input)
    this.inTotal += input[0].length
    return this.run(Infinity)
  }

  flush(): Float32Array[] {
    const target = round(this.inTotal / this.speed)
    // Silence past the end, so frames can keep going until the output reaches `target`.
    this.append(Array.from({ length: this.channels }, () => new Float32Array(this.n + this.tol + 2 * this.ha)))
    return this.run(target)
  }

  /** Process frames while there's input for them, up to `limit` total output frames. */
  private run(limit: number): Float32Array[] {
    const out: Float32Array[][] = []
    while (this.outTotal < limit) {
      const frame = this.frame()
      if (!frame) break
      const keep = min(frame[0].length, limit - this.outTotal)
      out.push(keep < frame[0].length ? frame.map(f => f.subarray(0, keep)) : frame)
      this.outTotal += keep
    }
    return Array.from({ length: this.channels }, (_, c) => {
      const len = out.reduce((s, f) => s + f[c].length, 0)
      const joined = new Float32Array(len)
      let at = 0
      for (const f of out) {
        joined.set(f[c], at)
        at += f[c].length
      }
      return joined
    })
  }

  /** Add the next frame, returning the `hs` output frames it completes, or null if there's not enough input yet. */
  private frame(): Float32Array[] | null {
    const { n, hs, tol, k } = this
    const nominal = round(k * this.ha)
    const lo = max(0, nominal - tol)
    const hi = nominal + tol
    const end = this.bufStart + this.bufLen
    if (end < (k === 0 ? n : max(this.prev + n, hi + n))) return null
    const pos = k === 0 ? 0 : this.search(this.prev + hs, lo, hi)
    const o = pos - this.bufStart
    for (let c = 0; c < this.channels; c++) {
      const a = this.acc[c]
      const b = this.buf[c]
      // The first frame has nothing before it to overlap: no fade-in.
      for (let i = 0; i < n; i++) a[i] += (k === 0 && i < hs ? 1 : this.win[i]) * b[o + i]
    }
    const done = this.acc.map(a => a.slice(0, hs))
    for (const a of this.acc) {
      a.copyWithin(0, hs)
      a.fill(0, n - hs)
    }
    this.prev = pos
    this.k++
    // Drop input no later frame needs: the next search starts at `next - tol`, its template at `pos + hs`.
    this.discard(min(round(this.k * this.ha) - tol, pos + hs))
    return done
  }

  /** The input position in `[lo, hi]` whose next `hs` frames best match those at `template` (normalized correlation). */
  private search(template: number, lo: number, hi: number): number {
    const { hs } = this
    const m = hs / D
    const tpl = this.mono(template, m)
    const cand = this.mono(lo, floor((hi - lo) / D) + m)
    let best = lo
    let bestScore = -Infinity
    let energy = 0
    for (let i = 0; i < m; i++) energy += cand[i] * cand[i]
    for (let j = 0; j * D <= hi - lo; j++) {
      if (j > 0) energy += cand[j + m - 1] * cand[j + m - 1] - cand[j - 1] * cand[j - 1]
      let dot = 0
      for (let i = 0; i < m; i++) dot += tpl[i] * cand[j + i]
      const score = dot / sqrt(max(energy, 1e-9))
      if (score > bestScore) {
        bestScore = score
        best = lo + j * D
      }
    }
    // Refine at full rate around the coarse best.
    const coarse = best
    bestScore = -Infinity
    for (let p = max(lo, coarse - D + 1); p <= min(hi, coarse + D - 1); p++) {
      let dot = 0
      let e = 0
      for (let i = 0; i < hs; i++) {
        let x = 0
        let t = 0
        for (let c = 0; c < this.channels; c++) {
          x += this.buf[c][p - this.bufStart + i]
          t += this.buf[c][template - this.bufStart + i]
        }
        dot += x * t
        e += x * x
      }
      const score = dot / sqrt(max(e, 1e-9))
      if (score > bestScore) {
        bestScore = score
        best = p
      }
    }
    return best
  }

  /** `count` samples of the D-decimated mono mix, from input frame `from`. */
  private mono(from: number, count: number): Float32Array {
    const out = new Float32Array(count)
    const o = from - this.bufStart
    for (let j = 0; j < count; j++) {
      let s = 0
      for (let c = 0; c < this.channels; c++) {
        const b = this.buf[c]
        for (let d = 0; d < D; d++) s += b[o + j * D + d]
      }
      out[j] = s
    }
    return out
  }

  private append(input: Float32Array[]) {
    const len = input[0].length
    if (this.bufLen + len > this.buf[0].length) {
      const size = max(2 * this.buf[0].length, this.bufLen + len)
      this.buf = this.buf.map(b => {
        const grown = new Float32Array(size)
        grown.set(b.subarray(0, this.bufLen))
        return grown
      })
    }
    for (let c = 0; c < this.channels; c++) this.buf[c].set(input[c], this.bufLen)
    this.bufLen += len
  }

  private discard(before: number) {
    const drop = min(this.bufLen, before - this.bufStart)
    if (drop <= 0) return
    for (const b of this.buf) b.copyWithin(0, drop, this.bufLen)
    this.bufStart += drop
    this.bufLen -= drop
  }
}
