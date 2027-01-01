// `/bench`: how fast this browser reads a picked file, demuxes it, and decodes its audio and video, step by step, to
// tell slow reads from slow decoding on a given device.
import { ALL_FORMATS, BlobSource, CustomSource, EncodedPacketSink, Input, VideoSampleSink, type EncodedPacket } from 'mediabunny'
import { fmtBytes } from './lib/format'
import { exactSource } from './lib/source'

const { floor, random, round } = Math
const KiB = 1024
const MiB = KiB * KiB
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const input = $<HTMLInputElement>('input')
const out = $<HTMLTableSectionElement>('out')
const fullBtn = $<HTMLButtonElement>('full')
const copyBtn = $<HTMLButtonElement>('copy')
const lines: string[] = []
let file: File | null = null

function row(label: string, value: string) {
  const tr = out.insertRow()
  tr.insertCell().textContent = label
  tr.insertCell().textContent = value
  lines.push(`${label}: ${value}`)
}
const ms = (t: number) => `${round(t)}ms`
const rate = (bytes: number, t: number) => `${(bytes / MiB / (t / 1000)).toFixed(1)} MiB/s`
const quant = (xs: number[], q: number) => [...xs].sort((a, b) => a - b)[floor(q * (xs.length - 1))]

async function time<T>(f: () => Promise<T>): Promise<[T, number]> {
  const t0 = performance.now()
  const r = await f()
  return [r, performance.now() - t0]
}
const read = (f: Blob, start: number, len: number) => f.slice(start, start + len).arrayBuffer()

/** Read a slice via `stream()`, discarding it; returns bytes read. */
async function streamRead(blob: Blob) {
  let n = 0
  const reader = blob.stream().getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return n
    n += value.byteLength
  }
}

/** Counts reads and bytes through `exactSource`. */
function countingSource(f: File) {
  const stats = { reads: 0, bytes: 0, ms: 0 }
  const counted = new Proxy(f, {
    get(target, p) {
      if (p === 'slice') {
        return (s: number, e: number) => {
          const blob = target.slice(s, e)
          return { arrayBuffer: async () => {
            const t0 = performance.now()
            const b = await blob.arrayBuffer()
            stats.reads++
            stats.bytes += b.byteLength
            stats.ms += performance.now() - t0
            return b
          } }
        }
      }
      const v = Reflect.get(target, p, target)
      return typeof v === 'function' ? v.bind(target) : v
    },
  })
  return { source: exactSource(CustomSource, counted), stats }
}

async function run(f: File) {
  const size = f.size
  row('file', `${f.name} · ${fmtBytes(size)} · ${f.type || '?'}`)
  row('browser', navigator.userAgent)

  const [, first] = await time(() => read(f, 0, 16 * KiB))
  row('first read, 16 KiB @ 0', ms(first))
  const [, tail] = await time(() => read(f, size - 16 * KiB, 16 * KiB))
  row('16 KiB @ end', ms(tail))
  const [, mid] = await time(() => read(f, floor(size / 2), 16 * KiB))
  row('16 KiB @ 50%', ms(mid))

  const rand: number[] = []
  for (let i = 0; i < 24; i++) {
    const at = floor(random() * (size - 16 * KiB))
    rand.push((await time(() => read(f, at, 16 * KiB)))[1])
  }
  row('24 random 16 KiB reads', `median ${ms(quant(rand, 0.5))} · p90 ${ms(quant(rand, 0.9))} · total ${ms(rand.reduce((a, b) => a + b))}`)

  const seqAt = floor(size * 0.1)
  const seq: number[] = []
  for (let i = 0; i < 16; i++) seq.push((await time(() => read(f, seqAt + i * MiB, MiB)))[1])
  const seqT = seq.reduce((a, b) => a + b)
  row('16 consecutive 1 MiB reads', `${rate(16 * MiB, seqT)} · median ${ms(quant(seq, 0.5))}`)

  const big = Math.min(32 * MiB, size)
  const [, bigT] = await time(() => read(f, floor(size * 0.3), big))
  row(`one ${fmtBytes(big)} read`, `${ms(bigT)} · ${rate(big, bigT)}`)

  const streamLen = Math.min(128 * MiB, size)
  const [n, streamT] = await time(() => streamRead(f.slice(floor(size * 0.5), floor(size * 0.5) + streamLen)))
  row(`stream() ${fmtBytes(streamLen)}`, `${ms(streamT)} · ${rate(n, streamT)}`)

  // Demux: metadata, then every audio packet (the reads the spectrogram and audio copy make).
  const { source, stats } = countingSource(f)
  const mb = new Input({ source, formats: ALL_FORMATS })
  try {
    const [tracks, probeT] = await time(async () => ({
      video: await mb.getPrimaryVideoTrack(),
      audio: await mb.getPrimaryAudioTrack(),
      duration: await mb.computeDuration(),
    }))
    row('probe (metadata)', `${ms(probeT)} · ${stats.reads} reads · ${fmtBytes(stats.bytes)} · duration ${tracks.duration.toFixed(2)}s`)
    const v = tracks.video
    if (v) row('video', `${await v.getCodecParameterString() ?? v.codec} · ${v.displayWidth}×${v.displayHeight}`)
    const a = tracks.audio
    if (a) {
      row('audio', `${await a.getCodecParameterString() ?? a.codec} · ${a.numberOfChannels}ch · ${a.sampleRate} Hz`)
      Object.assign(stats, { reads: 0, bytes: 0, ms: 0 })
      const packets: EncodedPacket[] = []
      const [, demuxT] = await time(async () => {
        for await (const p of new EncodedPacketSink(a).packets()) packets.push(p)
      })
      row('read all audio packets', `${ms(demuxT)} · ${packets.length} packets · ${stats.reads} reads (${ms(stats.ms)} in reads) · ${fmtBytes(stats.bytes)}`)

      const config = await a.getDecoderConfig()
      if (config && packets.length) {
        let frames = 0
        const [, decT] = await time(async () => {
          const dec = new AudioDecoder({ output: d => { frames += d.numberOfFrames; d.close() }, error: e => console.error(e) })
          dec.configure(config)
          for (const p of packets) dec.decode(p.toEncodedAudioChunk())
          await dec.flush()
          dec.close()
        })
        const secs = frames / a.sampleRate
        row('decode all audio (in memory)', `${ms(decT)} · ${secs.toFixed(1)}s of audio · ${(secs / (decT / 1000)).toFixed(0)}× realtime`)
      }
    }
  } finally {
    mb.dispose()
  }

  // Video decode: the first 2 seconds, through mediabunny as the GIF encoder reads it.
  const vin = new Input({ source: new BlobSource(f), formats: ALL_FORMATS })
  try {
    const v = await vin.getPrimaryVideoTrack()
    if (v && await v.canDecode()) {
      const t0 = await v.getFirstTimestamp()
      let frames = 0
      const [, decT] = await time(async () => {
        for await (const s of new VideoSampleSink(v).samples(t0, t0 + 2)) {
          frames++
          s.close()
        }
      })
      row('decode 2s of video', `${ms(decT)} · ${frames} frames · ${(frames / (decT / 1000)).toFixed(1)} fps`)
    } else if (v) row('decode video', "can't decode this codec")
  } finally {
    vin.dispose()
  }
  row('done', '')
}

input.onchange = () => {
  file = input.files?.[0] ?? null
  if (!file) return
  out.replaceChildren()
  lines.length = 0
  fullBtn.disabled = copyBtn.disabled = true
  run(file)
    .catch((e: Error) => row('error', `${e.name}: ${e.message}`))
    .finally(() => { fullBtn.disabled = copyBtn.disabled = false })
}

fullBtn.onclick = async () => {
  if (!file) return
  fullBtn.disabled = true
  try {
    const [n, t] = await time(() => streamRead(file!))
    row('stream() whole file', `${ms(t)} · ${rate(n, t)}`)
  } catch (e) {
    row('error', `${(e as Error).name}: ${(e as Error).message}`)
  } finally {
    fullBtn.disabled = false
  }
}

copyBtn.onclick = async () => {
  await navigator.clipboard.writeText(lines.join('\n'))
  copyBtn.textContent = 'Copied'
  setTimeout(() => { copyBtn.textContent = 'Copy results' }, 1500)
}
