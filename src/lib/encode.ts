import type { Dither } from './dither'
import type { Crop } from './geometry'
import type { Key } from './keyframes'
import type { Direction } from './timing'

export type EncodeOptions = {
  /** Trim range, in seconds from the start of the video. */
  start: number
  end: number
  /** The crop, unless there are keyframes. */
  crop: Crop
  /** Keyframed crops (same aspect ratio), each easing into the next; empty: `crop` throughout. */
  keys: Key[]
  /** Max output long side in px; 0 = original. */
  size: number
  fps: number
  speed: number
  colors: number
  dither: Dither
  /** Temporal tolerance (0–255, ≈ per-channel RMS): still pixels within it keep their previous color. 0 = exact. */
  lossy: number
  loop: boolean
  direction: Direction
}

/** Make the GIF, or (`estimate`) just estimate its size. */
export type EncodeRequest = { file: File, opts: EncodeOptions, estimate?: boolean }

/** Decoding every frame (to sample the palette, and keep for encoding); decoding a sample of them (for the palette,
 * when they don't all fit in memory); mapping frames to the palette and encoding them (decoding them, if not kept). */
export type Phase = 'decode' | 'sample' | 'encode'

export type EncodeResult = {
  blob: Blob
  width: number
  height: number
  frames: number
  /** Total playback duration of one loop, in ms. */
  duration: number
  /** Wall-clock encode time, in ms. */
  elapsed: number
  timing: Timing
}

/** Where the time went, in ms: the first pass (decoding every frame if they're `cached`, else a sample), building the
 * palette, and the second (mapping and encoding; decoding too unless `cached`). */
export type Timing = { decode: number, palette: number, encode: number, cached: boolean }

export type WorkerMsg =
  | { type: 'progress', phase: Phase, done: number, total: number, frac: number }
  | { type: 'done', bytes: ArrayBuffer, width: number, height: number, frames: number, duration: number, timing: Timing }
  | { type: 'estimate', bytes: number }
  | { type: 'error', message: string }

export type EncodeJob = {
  result: Promise<EncodeResult>
  cancel: () => void
}

export function encodeGif(
  file: File,
  opts: EncodeOptions,
  /** `frac`: of the whole job. */
  onProgress: (phase: Phase, done: number, total: number, frac: number) => void,
): EncodeJob {
  const worker = new Worker(new URL('./encode.worker.ts', import.meta.url), { type: 'module' })
  const t0 = performance.now()
  let reject: (e: Error) => void = () => {}
  const result = new Promise<EncodeResult>((res, rej) => {
    reject = rej
    worker.onmessage = ({ data }: MessageEvent<WorkerMsg>) => {
      switch (data.type) {
        case 'progress':
          onProgress(data.phase, data.done, data.total, data.frac)
          break
        case 'done': {
          const { bytes, width, height, frames, duration, timing } = data
          worker.terminate()
          res({ blob: new Blob([bytes], { type: 'image/gif' }), width, height, frames, duration, timing, elapsed: performance.now() - t0 })
          break
        }
        case 'error':
          worker.terminate()
          rej(new Error(data.message))
          break
      }
    }
    worker.onerror = e => {
      worker.terminate()
      rej(new Error(e.message || 'Encoder worker failed'))
    }
  })
  worker.postMessage({ file, opts } satisfies EncodeRequest)
  return {
    result,
    cancel: () => {
      worker.terminate()
      reject(new DOMException('Cancelled', 'AbortError'))
    },
  }
}

/** Estimated GIF size in bytes (see the worker's `estimate`); cancel terminates the worker, leaving `result` pending. */
export function estimateGif(file: File, opts: EncodeOptions): { result: Promise<number>, cancel: () => void } {
  const worker = new Worker(new URL('./encode.worker.ts', import.meta.url), { type: 'module' })
  const result = new Promise<number>((res, rej) => {
    worker.onmessage = ({ data }: MessageEvent<WorkerMsg>) => {
      if (data.type === 'estimate') res(data.bytes)
      else if (data.type === 'error') rej(new Error(data.message))
      else return
      worker.terminate()
    }
    worker.onerror = e => {
      worker.terminate()
      rej(new Error(e.message || 'Encoder worker failed'))
    }
  })
  worker.postMessage({ file, opts, estimate: true } satisfies EncodeRequest)
  return { result, cancel: () => worker.terminate() }
}
