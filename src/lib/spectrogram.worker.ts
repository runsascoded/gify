/// <reference lib="webworker" />
import { ALL_FORMATS, AudioSampleSink, CustomSource, Input } from 'mediabunny'
import { exactSource } from './source'
import { paint, Spectra } from './spectrogram'

export type SpectrogramRequest = { file: File, duration: number, cols: number, rows: number }
export type SpectrogramMsg =
  | { type: 'image', rgba: Uint8ClampedArray, done: boolean, ms: number }
  | { type: 'none' }
  | { type: 'error', message: string }

const post = (m: SpectrogramMsg, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(m, transfer)

/** How often to send the image so far, in ms. */
const EVERY = 250

self.onmessage = async ({ data: { file, duration, cols, rows } }: MessageEvent<SpectrogramRequest>) => {
  const t0 = performance.now()
  const input = new Input({ source: exactSource(CustomSource, file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track || !await track.canDecode()) return post({ type: 'none' })
    const rate = track.sampleRate
    const spectra = new Spectra(cols, rows, rate, duration)
    const rgba = new Uint8ClampedArray(cols * rows * 4)
    const onColumn = (c: number, db: Float32Array) => paint(rgba, cols, c, db)
    let sent = performance.now()
    let mono = new Float32Array(0)
    for await (const sample of new AudioSampleSink(track).samples()) {
      const frames = sample.numberOfFrames
      const channels = sample.numberOfChannels
      if (mono.length < frames) mono = new Float32Array(frames)
      const out = mono.subarray(0, frames)
      out.fill(0)
      const plane = new Float32Array(frames)
      for (let c = 0; c < channels; c++) {
        sample.copyTo(plane, { planeIndex: c, format: 'f32-planar' })
        for (let i = 0; i < frames; i++) out[i] += plane[i] / channels
      }
      spectra.push(Math.round(sample.timestamp * rate), out, onColumn)
      sample.close()
      if (performance.now() - sent > EVERY) {
        sent = performance.now()
        post({ type: 'image', rgba: rgba.slice(), done: false, ms: performance.now() - t0 })
      }
    }
    spectra.finish(onColumn)
    post({ type: 'image', rgba, done: true, ms: performance.now() - t0 }, [rgba.buffer])
  } catch (e) {
    post({ type: 'error', message: (e as Error).message })
  } finally {
    input.dispose()
  }
}
