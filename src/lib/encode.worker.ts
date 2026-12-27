/// <reference lib="webworker" />
import { ALL_FORMATS, BlobSource, CanvasSink, Input, type InputVideoTrack } from 'mediabunny'
import { GIFEncoder, quantize } from 'gifenc'
import { PaletteMapper } from './dither'
import type { EncodeOptions, EncodeRequest, Phase, WorkerMsg } from './encode'
import { cropPx, outputSize } from './geometry'
import { frameDelays, frameOrder, sampleTimes } from './timing'

declare const self: DedicatedWorkerGlobalScope

// Decoded RGBA frames are kept for the second (mapping) pass while they fit in this budget; past it,
// the video is decoded a second time instead, trading time for memory (which phones have less of).
const FRAME_CACHE_BYTES = 192 << 20
// Pixels sampled (evenly across frames) to build the global palette.
const PALETTE_SAMPLES = 1 << 20

const post = (msg: WorkerMsg, transfer: Transferable[] = []) => self.postMessage(msg, transfer)

self.onmessage = async ({ data }: MessageEvent<EncodeRequest>) => {
  try {
    await encode(data.file, data.opts)
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}

async function encode(file: File, opts: EncodeOptions) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const track = await input.getPrimaryVideoTrack()
  if (!track) throw new Error('No video track found')
  if (!await track.canDecode()) {
    throw new Error(`This browser can't decode this video's codec (${await track.getCodec() ?? 'unknown'})`)
  }

  const W = await track.getDisplayWidth()
  const H = await track.getDisplayHeight()
  const crop = cropPx(opts.crop, W, H)
  const { width, height } = outputSize(crop.width, crop.height, opts.size)
  const t0 = await track.getFirstTimestamp()
  const times = sampleTimes(opts.start, opts.end, opts.fps, opts.speed).map(t => t + t0)
  const n = times.length
  const px = width * height

  const decode = (phase: Phase) => decodeFrames(track, times, { width, height, crop }, phase)

  // Pass 1: decode, sample pixels for the palette, and cache frames if they fit.
  const perFrame = Math.max(1, Math.min(px, Math.floor(PALETTE_SAMPLES / n)))
  const stride = px / perFrame
  const samples = new Uint8ClampedArray(perFrame * n * 4)
  const cache: Uint8ClampedArray[] | null = px * 4 * n <= FRAME_CACHE_BYTES ? [] : null
  let s = 0
  let f = 0
  for await (const rgba of decode('decode')) {
    for (let k = 0; k < perFrame; k++) {
      const p = Math.floor(k * stride) * 4
      samples[s++] = rgba[p]
      samples[s++] = rgba[p + 1]
      samples[s++] = rgba[p + 2]
      samples[s++] = 255
    }
    cache?.push(rgba)
    f++
  }
  if (f === 0) throw new Error('No frames decoded in the selected range')

  // One palette slot is reserved as the "unchanged from previous frame" transparent index.
  const palette = quantize(samples.subarray(0, s), opts.colors - 1)
  const mapper = new PaletteMapper(palette, width)
  const T = palette.length
  const gifPalette = [...palette, [0, 0, 0]]

  const order = frameOrder(f, opts.direction)
  const delays = frameDelays(order.length, opts.fps)
  const gif = GIFEncoder()
  const prev = new Uint8Array(px)
  const diff = new Uint8Array(px)
  let written = 0

  const write = (idx: Uint8Array) => {
    const delay = delays[written] * 10
    if (written === 0) {
      gif.writeFrame(idx, width, height, { palette: gifPalette, delay, repeat: opts.loop ? 0 : -1, dispose: 1 })
    } else {
      // Pixels identical to what's already on screen become transparent, so they compress to long runs.
      for (let i = 0; i < px; i++) diff[i] = idx[i] === prev[i] ? T : idx[i]
      gif.writeFrame(diff, width, height, { delay, transparent: true, transparentIndex: T, dispose: 1 })
    }
    prev.set(idx)
    written++
  }

  // Pass 2: map each frame to the palette. Forward output streams straight into the encoder; reverse
  // and bounce keep the (1 byte/px) indexed frames, then write them in order.
  const indexed: Uint8Array[] = []
  let mapped = 0
  for await (const rgba of cache ?? decode('encode')) {
    const idx = mapper.map(rgba, opts.dither, opts.lossy, new Uint8Array(px))
    if (opts.direction === 'forward') write(idx)
    else indexed.push(idx)
    post({ type: 'progress', phase: 'encode', done: ++mapped, total: f })
  }
  if (opts.direction !== 'forward') for (const i of order) write(indexed[i])

  gif.finish()
  const bytes = gif.bytes()
  const duration = delays.reduce((a, b) => a + b, 0) * 10
  post({ type: 'done', bytes: bytes.buffer as ArrayBuffer, width, height, frames: order.length, duration }, [bytes.buffer as ArrayBuffer])
}

async function* decodeFrames(
  track: InputVideoTrack,
  times: number[],
  { width, height, crop }: { width: number, height: number, crop: ReturnType<typeof cropPx> },
  phase: Phase,
): AsyncGenerator<Uint8ClampedArray> {
  const sink = new CanvasSink(track, { width, height, fit: 'fill', crop, poolSize: 2 })
  let last: Uint8ClampedArray | null = null
  let done = 0
  for await (const wrapped of sink.canvasesAtTimestamps(times)) {
    done++
    if (wrapped) {
      const ctx = wrapped.canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D
      last = ctx.getImageData(0, 0, width, height).data
    }
    if (phase === 'decode') post({ type: 'progress', phase, done, total: times.length })
    // A timestamp before the first frame yields null; repeat the previous frame (if any) to keep timing.
    if (last) yield last
  }
}
