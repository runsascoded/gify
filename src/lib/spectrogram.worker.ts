/// <reference lib="webworker" />
import { ALL_FORMATS, AudioSampleSink, CustomSource, EncodedPacketSink, Input, type EncodedPacket, type InputAudioTrack } from 'mediabunny'
import { exactSource } from './source'
import { coarseToFine, Levels, N, paint, Spectra } from './spectrogram'

export type SpectrogramRequest = { file: File, duration: number, cols: number, rows: number }
export type SpectrogramMsg =
  | { type: 'image', rgba: Uint8ClampedArray, done: boolean, ms: number }
  | { type: 'none' }
  | { type: 'error', message: string }

const post = (m: SpectrogramMsg, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(m, transfer)

/** How often to send the image so far, in ms. */
const EVERY = 250
/** Columns in the sketch pass. */
const SKETCH = 64
/** Files shorter than this (seconds) skip the sketch: their full pass decodes about as many packets. */
const SKETCH_MIN = 20

/** Average an `AudioData`-like sample's channels into `out` (resized as needed); returns the mono samples. */
function mono(sample: { numberOfFrames: number, numberOfChannels: number, copyTo: (dst: Float32Array, o: { planeIndex: number, format: 'f32-planar' }) => void }, scratch: { out: Float32Array, plane: Float32Array }) {
  const frames = sample.numberOfFrames
  const channels = sample.numberOfChannels
  if (scratch.out.length < frames) {
    scratch.out = new Float32Array(frames)
    scratch.plane = new Float32Array(frames)
  }
  const out = scratch.out.subarray(0, frames)
  const plane = scratch.plane.subarray(0, frames)
  out.fill(0)
  for (let c = 0; c < channels; c++) {
    sample.copyTo(plane, { planeIndex: c, format: 'f32-planar' })
    for (let i = 0; i < frames; i++) out[i] += plane[i] / channels
  }
  return out
}

/**
 * A quick pass alongside the full one: `SKETCH` columns spread over the file, coarse to fine, each from only the few
 * packets around its time (decoded from one packet earlier, for the decoder's pre-roll), each painted across the
 * columns nearest it that the full pass hasn't reached (`real`). So a rough image covers the whole width after a handful
 * of reads, instead of after decoding every packet. Stops once `stop()`.
 */
async function sketch(
  track: InputAudioTrack,
  cols: number,
  rows: number,
  duration: number,
  rgba: Uint8ClampedArray,
  real: Uint8Array,
  stop: () => boolean,
  sent: () => void,
) {
  const config = await track.getDecoderConfig()
  if (!config) return
  const rate = track.sampleRate
  const levels = new Levels(rows, rate)
  const packets = new EncodedPacketSink(track)
  const scratch = { out: new Float32Array(0), plane: new Float32Array(0) }
  let chunks: Float32Array[] = []
  const decoder = new AudioDecoder({
    output: d => {
      chunks.push(mono(d, scratch).slice())
      d.close()
    },
    error: e => console.warn('Spectrogram sketch decoder:', e),
  })
  decoder.configure(config)
  // Which sketch column each image column shows (-1: none yet).
  const shown = new Int16Array(cols).fill(-1)
  const have: (Float32Array | null)[] = Array(SKETCH).fill(null)
  const half = N / 2 / rate
  let seq = 0
  try {
    for (const k of coarseToFine(SKETCH)) {
      if (stop()) return
      // As in `Spectra`: column centers evenly spaced over [0, duration).
      const t = (k + 0.5) / SKETCH * duration
      let p: EncodedPacket | null = await packets.getPacket(t - half) ?? await packets.getFirstPacket()
      if (!p) return
      // One packet of pre-roll.
      const first = await packets.getPacket(p.timestamp - p.duration / 2) ?? p
      chunks = []
      for (p = first; p && p.timestamp < t + half; p = await packets.getNextPacket(p)) {
        // Our own, increasing timestamps: the packets jump around in time, which decoders needn't expect.
        decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: seq++ * 1e5, data: p.data }))
      }
      await decoder.flush()
      const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
      let at = 0
      for (const c of chunks) {
        all.set(c, at)
        at += c.length
      }
      const from = Math.round((t - half - first.timestamp) * rate)
      have[k] = levels.of(i => all[from + i] ?? 0)
      // Each image column shows its nearest sketch column.
      for (let c = 0; c < cols; c++) {
        const slot = (c + 0.5) / cols * SKETCH - 0.5
        const cur = shown[c]
        if (cur < 0 || Math.abs(k - slot) < Math.abs(cur - slot)) {
          shown[c] = k
          if (!real[c]) paint(rgba, cols, c, have[k]!)
        }
      }
      sent()
    }
  } finally {
    if (decoder.state !== 'closed') decoder.close()
  }
}

self.onmessage = async ({ data: { file, duration, cols, rows } }: MessageEvent<SpectrogramRequest>) => {
  const t0 = performance.now()
  const input = new Input({ source: exactSource(CustomSource, file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !await track.canDecode()) return post({ type: 'none' })
    const rate = track.sampleRate
    const rgba = new Uint8ClampedArray(cols * rows * 4)
    let last = performance.now()
    const send = (force = false) => {
      if (!force && performance.now() - last < EVERY) return
      last = performance.now()
      post({ type: 'image', rgba: rgba.slice(), done: false, ms: performance.now() - t0 })
    }

    // Columns the full pass has painted.
    const real = new Uint8Array(cols)
    let full = false
    // The sketch reads through its own input, so the two passes' reads don't evict each other's cached blocks.
    const sketchInput = duration >= SKETCH_MIN && typeof AudioDecoder !== 'undefined'
      ? new Input({ source: exactSource(CustomSource, file), formats: ALL_FORMATS })
      : null
    const sketched = sketchInput && sketchInput.getPrimaryAudioTrack()
      .then(t => t && sketch(t, cols, rows, duration, rgba, real, () => full, send))
      .catch(e => console.warn('Spectrogram sketch failed:', e))
      .finally(() => sketchInput.dispose())

    // The full pass: every packet, in order, painting each column over the sketch as it's completed.
    const spectra = new Spectra(cols, rows, rate, duration)
    const onColumn = (c: number, db: Float32Array) => {
      real[c] = 1
      paint(rgba, cols, c, db)
    }
    const scratch = { out: new Float32Array(0), plane: new Float32Array(0) }
    try {
      for await (const sample of new AudioSampleSink(track).samples()) {
        spectra.push(Math.round(sample.timestamp * rate), mono(sample, scratch), onColumn)
        sample.close()
        send()
      }
      spectra.finish(onColumn)
    } finally {
      full = true
      await sketched
    }
    post({ type: 'image', rgba, done: true, ms: performance.now() - t0 }, [rgba.buffer])
  } catch (e) {
    post({ type: 'error', message: (e as Error).message })
  } finally {
    input.dispose()
  }
}
