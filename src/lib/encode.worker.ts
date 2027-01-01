/// <reference lib="webworker" />
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input, VideoSampleSink, type InputVideoTrack } from 'mediabunny'
import { GIFEncoder, quantize } from 'gifenc'
import { PaletteMapper } from './dither'
import type { EncodeOptions, EncodeRequest, Phase, WorkerMsg } from './encode'
import { cropPx, outputSize, type Crop, type Rect } from './geometry'
import { cropAt, widest } from './keyframes'
import { frameDelays, frameOrder, sampleTimes } from './timing'

declare const self: DedicatedWorkerGlobalScope

// Decoded RGBA frames are kept for the second (mapping) pass while they fit in this budget, and the palette is sampled
// from all of them. Past it, the palette is sampled from `PALETTE_FRAMES` frames spread over the range (decoded first),
// and the second pass decodes the video.
const FRAME_CACHE_BYTES = 192 << 20
const PALETTE_FRAMES = 32
// Pixels sampled (evenly across frames) to build the global palette.
const PALETTE_SAMPLES = 1 << 20
// Size estimates encode this many runs of this many consecutive output frames, spread over the trim range.
const RUNS = 3
const RUN = 4

const post = (msg: WorkerMsg, transfer: Transferable[] = []) => self.postMessage(msg, transfer)

self.onmessage = async ({ data }: MessageEvent<EncodeRequest>) => {
  try {
    if (data.estimate) post({ type: 'estimate', bytes: await estimate(data.file, data.opts) })
    else await encode(data.file, data.opts)
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) })
  }
}

/**
 * The video track, output size, and one forward pass's frames: source timestamps, and the crop (display pixels) of
 * each.
 */
async function open(file: File, opts: EncodeOptions) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  const track = await input.getPrimaryVideoTrack()
  if (!track) throw new Error('No video track found')
  if (!await track.canDecode()) {
    throw new Error(`This browser can't decode this video's codec (${await track.getCodec() ?? 'unknown'})`)
  }
  const W = await track.getDisplayWidth()
  const H = await track.getDisplayHeight()
  const { keys } = opts
  // Keyframed crops move smoothly, so they stay fractional; a fixed crop snaps to whole pixels.
  const rect = (c: Crop): Rect => keys.length ? { left: c.x * W, top: c.y * H, width: c.w * W, height: c.h * H } : cropPx(c, W, H)
  // Sized for the widest view, which then isn't upscaled.
  const px = cropPx(widest(keys, opts.crop), W, H)
  const { width, height } = outputSize(px.width, px.height, opts.size)
  const t0 = await track.getFirstTimestamp()
  const at = sampleTimes(opts.start, opts.end, opts.fps, opts.speed)
  const frames = at.map(t => ({ time: t + t0, crop: rect(keys.length ? cropAt(keys, t) : opts.crop) }))
  return { track, width, height, frames }
}

type Frame = Awaited<ReturnType<typeof open>>['frames'][number]

/**
 * `PALETTE_FRAMES` of `frames`, spread evenly, to sample the palette from without decoding every frame. Each moves to
 * the keyframe at or before it, if that's in range and not already taken: a keyframe decodes alone, while another frame
 * needs every frame back to its keyframe. Phone video has a keyframe every second or two, so a long clip's palette
 * costs a few dozen decodes; at worst (few keyframes), about one pass over the range.
 */
async function paletteFrames(track: InputVideoTrack, frames: Frame[]): Promise<Frame[]> {
  const packets = new EncodedPacketSink(track)
  const n = frames.length
  const k = Math.min(n, PALETTE_FRAMES)
  const picked = new Map<number, Frame>()
  for (let i = 0; i < k; i++) {
    const f = frames[Math.floor((i + 0.5) * n / k)]
    const key = await packets.getKeyPacket(f.time, { metadataOnly: true })
    const time = key && key.timestamp >= frames[0].time && !picked.has(key.timestamp) ? key.timestamp : f.time
    picked.set(time, { ...f, time })
  }
  return [...picked.values()].sort((a, b) => a.time - b.time)
}

/** Collects `~PALETTE_SAMPLES` pixels, evenly across `n` frames of `px` pixels, for building the palette. */
function paletteSampler(px: number, n: number) {
  const perFrame = Math.max(1, Math.min(px, Math.floor(PALETTE_SAMPLES / n)))
  const stride = px / perFrame
  const samples = new Uint8ClampedArray(perFrame * n * 4)
  let s = 0
  return {
    add(rgba: Uint8ClampedArray) {
      for (let k = 0; k < perFrame; k++) {
        const p = Math.floor(k * stride) * 4
        samples[s++] = rgba[p]
        samples[s++] = rgba[p + 1]
        samples[s++] = rgba[p + 2]
        samples[s++] = 255
      }
    },
    // One palette slot is reserved as the "unchanged from previous frame" transparent index.
    palette: (colors: number) => quantize(samples.subarray(0, s), colors - 1),
  }
}

/**
 * A GIF being written from palette-indexed frames: the first in full, later ones with the pixels identical to what's
 * already on screen made transparent, so they compress to long runs.
 */
function gifWriter(width: number, height: number, palette: number[][], loop: boolean) {
  const gif = GIFEncoder()
  const px = width * height
  const T = palette.length
  const gifPalette = [...palette, [0, 0, 0]]
  const prev = new Uint8Array(px)
  const diff = new Uint8Array(px)
  let written = 0
  return {
    gif,
    /** Append a frame shown for `delay` centiseconds; returns the GIF's size so far, in bytes. */
    write(idx: Uint8Array, delay: number): number {
      if (written === 0) {
        gif.writeFrame(idx, width, height, { palette: gifPalette, delay: delay * 10, repeat: loop ? 0 : -1, dispose: 1 })
      } else {
        for (let i = 0; i < px; i++) diff[i] = idx[i] === prev[i] ? T : idx[i]
        gif.writeFrame(diff, width, height, { delay: delay * 10, transparent: true, transparentIndex: T, dispose: 1 })
      }
      prev.set(idx)
      written++
      return gif.bytesView().length
    },
  }
}

async function encode(file: File, opts: EncodeOptions) {
  const t0 = performance.now()
  const { track, width, height, frames } = await open(file, opts)
  const n = frames.length
  const px = width * height
  /** Progress through `phase`, as `[from, to]` of the whole job. */
  const progress = (phase: Phase, from: number, to: number) => (done: number, total: number) =>
    post({ type: 'progress', phase, done, total, frac: from + (to - from) * done / total })

  // Pass 1: the palette, from every frame if they all fit in memory (keeping them for pass 2), else from a sample.
  const cache: Uint8ClampedArray[] | null = px * 4 * n <= FRAME_CACHE_BYTES ? [] : null
  const sample = cache ? frames : await paletteFrames(track, frames)
  const sampler = paletteSampler(px, sample.length)
  let sampled = 0
  for await (const rgba of decodeFrames(track, sample, width, height, cache ? progress('decode', 0, 0.5) : progress('sample', 0, 0.1))) {
    sampler.add(rgba)
    cache?.push(rgba)
    sampled++
  }
  if (sampled === 0) throw new Error('No frames decoded in the selected range')
  const t1 = performance.now()

  const palette = sampler.palette(opts.colors)
  const t2 = performance.now()
  const mapper = new PaletteMapper(palette, width)
  const { gif, write } = gifWriter(width, height, palette, opts.loop)
  // Delays round cumulatively, so the first `f` of `n` frames' delays are `f` frames' delays.
  const forward = frameDelays(n, opts.fps)
  const onEncode = cache ? progress('encode', 0.5, 1) : progress('encode', 0.1, 1)

  // Pass 2: map each frame to the palette. Forward output streams straight into the encoder; reverse and bounce keep
  // the (1 byte/px) indexed frames, then write them in order.
  const indexed: Uint8Array[] = []
  let f = 0
  for await (const rgba of cache ?? decodeFrames(track, frames, width, height, null)) {
    const idx = mapper.map(rgba, opts.dither, opts.lossy, new Uint8Array(px))
    if (opts.direction === 'forward') write(idx, forward[f])
    else indexed.push(idx)
    onEncode(++f, cache?.length ?? n)
  }
  const order = frameOrder(f, opts.direction)
  const delays = frameDelays(order.length, opts.fps)
  if (opts.direction !== 'forward') order.forEach((i, k) => write(indexed[i], delays[k]))

  gif.finish()
  const bytes = gif.bytes()
  const duration = delays.reduce((a, b) => a + b, 0) * 10
  const timing = { decode: t1 - t0, palette: t2 - t1, encode: performance.now() - t2, cached: !!cache }
  post({ type: 'done', bytes: bytes.buffer as ArrayBuffer, width, height, frames: order.length, duration, timing }, [bytes.buffer as ArrayBuffer])
}

/**
 * Estimated GIF size, in bytes: encode `RUNS` short runs of consecutive output frames (spread over the trim range)
 * exactly as `encode` would, and extrapolate from their first frames' and later frames' average sizes. Later frames
 * only store what changed, so their size depends on motion, noise and Lossy, which the runs capture.
 */
async function estimate(file: File, opts: EncodeOptions): Promise<number> {
  const { track, width, height, frames } = await open(file, opts)
  const n = frames.length
  const len = Math.min(RUN, n)
  const runs = Math.max(1, Math.min(RUNS, Math.floor(n / len)))
  const firsts = Array.from({ length: runs }, (_, k) => Math.round((n - len) * (k + 0.5) / runs))
  const sample = firsts.flatMap(i => frames.slice(i, i + len))

  const px = width * height
  const sampler = paletteSampler(px, sample.length)
  const decoded: Uint8ClampedArray[] = []
  for await (const rgba of decodeFrames(track, sample, width, height, null)) {
    sampler.add(rgba)
    decoded.push(rgba)
  }
  if (!decoded.length) throw new Error('No frames decoded in the selected range')
  const palette = sampler.palette(opts.colors)

  let first = 0
  let later = 0
  let laters = 0
  for (let r = 0; r * len < decoded.length; r++) {
    const mapper = new PaletteMapper(palette, width)
    const { write } = gifWriter(width, height, palette, opts.loop)
    let size = 0
    decoded.slice(r * len, (r + 1) * len).forEach((rgba, i) => {
      const next = write(mapper.map(rgba, opts.dither, opts.lossy, new Uint8Array(px)), 0)
      if (i === 0) first += next
      else {
        later += next - size
        laters++
      }
      size = next
    })
  }
  first /= Math.ceil(decoded.length / len)
  const total = frameOrder(n, opts.direction).length
  // Plus the trailer byte.
  return Math.round(first + (total - 1) * (laters ? later / laters : first) + 1)
}

/** Each frame's crop of the source, scaled to `width`×`height`, as RGBA. */
async function* decodeFrames(
  track: InputVideoTrack,
  frames: Frame[],
  width: number,
  height: number,
  /** Called after each frame decodes (`done` of `total`). */
  onFrame: ((done: number, total: number) => void) | null,
): AsyncGenerator<Uint8ClampedArray> {
  const sink = new VideoSampleSink(track)
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!
  // Phone video is often 4K: downscaling 8× wants better than bilinear.
  ctx.imageSmoothingQuality = 'high'
  let last: Uint8ClampedArray | null = null
  let done = 0
  for await (const sample of sink.samplesAtTimestamps(frames.map(f => f.time))) {
    if (sample) {
      // In display coordinates: `draw` applies the rotation metadata.
      const { left, top, width: w, height: h } = frames[done].crop
      sample.draw(ctx, left, top, w, h, 0, 0, width, height)
      sample.close()
      last = ctx.getImageData(0, 0, width, height).data
    }
    done++
    onFrame?.(done, frames.length)
    // A timestamp before the first frame yields null; repeat the previous frame (if any) to keep timing.
    if (last) yield last
  }
}
