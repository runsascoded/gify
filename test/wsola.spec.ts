import { expect, test } from '@playwright/test'
import { Wsola } from '../src/lib/wsola'

const RATE = 48000

/** Frequency from zero crossings (interpolated), skipping 0.1s at either end. */
function frequency(x: Float32Array): number {
  const crossings: number[] = []
  for (let i = RATE / 10; i < x.length - RATE / 10; i++) {
    if (x[i - 1] < 0 && x[i] >= 0) crossings.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]))
  }
  return Math.round((crossings.length - 1) * RATE / (crossings[crossings.length - 1] - crossings[0]))
}

/** RMS level in dBFS (1 decimal), skipping 0.1s at either end. */
const rms = (x: Float32Array) => {
  const mid = x.subarray(RATE / 10, x.length - RATE / 10)
  return Number((10 * Math.log10(mid.reduce((s, v) => s + v * v, 0) / mid.length)).toFixed(1))
}

function stretch(speed: number, input: Float32Array[], chunk: number): Float32Array[] {
  const ws = new Wsola(input.length, RATE, speed)
  const parts: Float32Array[][] = []
  for (let at = 0; at < input[0].length; at += chunk) parts.push(ws.push(input.map(c => c.subarray(at, at + chunk))))
  parts.push(ws.flush())
  return input.map((_, c) => {
    const out = new Float32Array(parts.reduce((s, p) => s + p[c].length, 0))
    let at = 0
    for (const p of parts) {
      out.set(p[c], at)
      at += p[c].length
    }
    return out
  })
}

// 2s of stereo sines, amplitude 0.5 (RMS −9.0 dBFS): 440Hz left, 660Hz right.
const sine = (f: number) => Float32Array.from({ length: 2 * RATE }, (_, i) => 0.5 * Math.sin(2 * Math.PI * f * i / RATE))
const input = [sine(440), sine(660)]

for (const speed of [0.5, 0.75, 1.25, 1.5, 2]) {
  test(`WSOLA at ${speed}×: exact length, same pitch and level`, () => {
    // Chunks not aligned to anything internal.
    const out = stretch(speed, input, 1000)
    expect({
      lengths: out.map(c => c.length),
      freqs: out.map(frequency),
      rms: out.map(rms),
    }).toEqual({
      lengths: [Math.round(2 * RATE / speed), Math.round(2 * RATE / speed)],
      freqs: [440, 660],
      rms: [-9, -9],
    })
  })
}
