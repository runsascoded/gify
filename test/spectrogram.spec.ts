import { expect, test } from '@playwright/test'
import { fft, LUT, Spectra } from '../src/lib/spectrogram'

const RATE = 48000
const COLS = 20
const ROWS = 96

/** Center frequency of band `r` (log-spaced, 50 Hz to 16 kHz). */
const center = (r: number) => 50 * 320 ** ((r + 0.5) / ROWS)

/** Columns from pushing `x` in chunks of `chunk` samples. */
function spectra(x: Float32Array, chunk: number, cols = COLS): Float32Array[] {
  const s = new Spectra(cols, ROWS, RATE, x.length / RATE)
  const out: Float32Array[] = []
  const on = (c: number, db: Float32Array) => { out[c] = db }
  for (let at = 0; at < x.length; at += chunk) s.push(at, x.subarray(at, at + chunk), on)
  s.finish(on)
  return out
}

const tone = (f: number, a: number, seconds: number, phase = 0) =>
  Float32Array.from({ length: seconds * RATE }, (_, i) => a * Math.sin(2 * Math.PI * f * i / RATE + phase))

const argmax = (db: Float32Array) => db.reduce((m, v, i) => v > db[m] ? i : m, 0)

test('FFT of a unit impulse is flat; of a bin-centered cosine, two spikes', () => {
  const n = 16
  const re = new Float32Array(n)
  const im = new Float32Array(n)
  re[0] = 1
  fft(re, im)
  expect([...re]).toEqual(Array(n).fill(1))
  expect([...im]).toEqual(Array(n).fill(0))
  const cos = Float32Array.from({ length: n }, (_, i) => Math.cos(2 * Math.PI * 3 * i / n))
  fft(cos, im.fill(0))
  expect([...cos].map(v => Math.round(v * 1000) / 1000 || 0)).toEqual([0, 0, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 8, 0, 0])
})

test('a tone lands in its band, at its level; everything far from it is quiet', () => {
  const cols = spectra(tone(1000, 0.5, 2), 1000)
  expect(cols.length).toBe(COLS)
  const peaks = cols.map(argmax)
  const r = peaks[0]
  expect({
    peaks: new Set(peaks).size,
    // The band holding 1 kHz.
    inBand: center(r - 0.5) <= 1000 && 1000 < center(r + 0.5),
    // An amplitude-0.5 sine peaks at −6.0 dBFS in its bin; a band sums its bins' power, and the Hann window spreads
    // a tone's power over ~1.5 bins' worth (up to +1.8 dB), most of which this band catches.
    level: Math.round(cols[0][r] * 10) / 10,
    // Below 500 Hz and above 2 kHz: sidelobes only.
    quiet: cols.every(db => db.every((v, i) => center(i) > 500 && center(i) < 2000 || v < -60)),
  }).toEqual({ peaks: 1, inBand: true, level: -4.5, quiet: true })
})

test('columns follow time: 440 Hz, then 2 kHz', () => {
  const x = new Float32Array(2 * RATE)
  x.set(tone(440, 0.5, 1))
  x.set(tone(2000, 0.5, 1), RATE)
  const peaks = spectra(x, 4096).map(argmax).map(r => Math.round(center(r) / 10) * 10)
  // Bands are ~6% wide: their centers are within 3% of the tone.
  const near = (f: number, g: number) => Math.abs(f - g) / g < 0.03
  expect(peaks.map(f => near(f, 440) ? 440 : near(f, 2000) ? 2000 : f)).toEqual([...Array(10).fill(440), ...Array(10).fill(2000)])
})

test('chunking does not change the result', () => {
  const x = tone(700, 0.3, 1, 0.3)
  const whole = spectra(x, x.length).map(c => [...c])
  expect(spectra(x, 333).map(c => [...c])).toEqual(whole)
})

test('colormap runs dark to light', () => {
  const rgb = (i: number) => [...LUT.subarray(i * 3, i * 3 + 3)]
  expect([rgb(0), rgb(255)]).toEqual([[0, 0, 4], [252, 253, 191]])
  const luma = Array.from({ length: 256 }, (_, i) => 0.2126 * LUT[i * 3] + 0.7152 * LUT[i * 3 + 1] + 0.0722 * LUT[i * 3 + 2])
  expect(luma.every((v, i) => i === 0 || v >= luma[i - 1])).toBe(true)
})
