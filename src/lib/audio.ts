import type { AudioCodec } from 'mediabunny'
import { exactSource } from './source'

export type AudioFormat = 'm4a' | 'wav'

export type AudioInfo = {
  codec: AudioCodec | null
  channels: number
  sampleRate: number
  /** Average, in bits/s, from packet sizes. */
  bitrate: number | null
}

export type AudioOptions = {
  /** Trim range, in seconds from the start of the video. */
  start: number
  end: number
  format: AudioFormat
  /** Tempo factor (pitch kept); anything but 1 re-encodes. */
  speed: number
}

export type AudioResult = {
  blob: Blob
  format: AudioFormat
  /** Whether the source's encoded audio was copied as-is (no re-encode). */
  copied: boolean
  /** Wall-clock extraction time, in ms. */
  elapsed: number
}

export type AudioJob = {
  result: Promise<AudioResult>
  cancel: () => void
}

// `audio/x-m4a`, not `audio/mp4`: Chrome's Web Share allowlist (desktop and Android) only has the former, and rejects
// anything else with "Permission denied", even though `canShare()` says yes.
export const MIME: Record<AudioFormat, string> = { m4a: 'audio/x-m4a', wav: 'audio/wav' }

/** Whether the output can carry the source's encoded audio as-is: AAC → M4A, at 1×. */
export const copies = (format: AudioFormat, codec: AudioCodec | null, speed: number) =>
  format === 'm4a' && codec === 'aac' && speed === 1

/** AAC bitrate when re-encoding: the source's (to the nearest 16 kb/s, within 96–320 kb/s), else 160 kb/s. */
export const encodeBitrate = ({ bitrate }: AudioInfo) =>
  bitrate ? Math.min(320_000, Math.max(96_000, Math.round(bitrate / 16_000) * 16_000)) : 160_000

/**
 * Approximate output size in bytes (media data; containers add ~1%), or null if unknown. Re-encodes assume the
 * encoder hits its target bitrate, as it does for dense audio (speech, music, noise); pure tones come out smaller.
 */
export function estimateSize(info: AudioInfo, { start, end, format, speed }: AudioOptions): number | null {
  const duration = (end - start) / speed
  if (format === 'wav') return 44 + info.channels * info.sampleRate * 2 * duration
  if (copies(format, info.codec, speed)) return info.bitrate && info.bitrate / 8 * duration
  return encodeBitrate(info) / 8 * duration
}

export type VideoInfo = {
  /** Codec string (e.g. `avc1.640033`), else the codec's name, if known. */
  codec: string | null
  /** Display dimensions (rotation applied). */
  width: number
  height: number
  /** Whether WebCodecs can decode it, which making a GIF needs (independent of whether `<video>` can play it). */
  decodable: boolean
}

export type MediaInfo = {
  /** Seconds: the video track's (audio can run a little longer, to a whole AAC frame), else the container's. */
  duration: number
  video: VideoInfo | null
  audio: AudioInfo | null
}

/** Duration, and video and audio track details: metadata only, so cheap even for large files. */
export async function probeMedia(file: File): Promise<MediaInfo> {
  const { ALL_FORMATS, CustomSource, Input } = await import('mediabunny')
  const input = new Input({ source: exactSource(CustomSource, file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryVideoTrack()
    const duration = await (track ?? input).computeDuration()
    const video = track && {
      codec: await track.getCodecParameterString() ?? await track.getCodec(),
      width: await track.getDisplayWidth(),
      height: await track.getDisplayHeight(),
      decodable: await track.canDecode(),
    }
    const audio = await input.getPrimaryAudioTrack()
    if (!audio) return { duration, video, audio: null }
    // Packet metadata only (sizes, timestamps): for MP4 / MOV, a walk over the sample table.
    const { averageBitrate } = await audio.computePacketStats()
    return {
      duration,
      video,
      audio: { codec: audio.codec, channels: audio.numberOfChannels, sampleRate: audio.sampleRate, bitrate: averageBitrate || null },
    }
  } finally {
    input.dispose()
  }
}

/**
 * Extract the primary audio track over `[start, end]`. The conversion code (mediabunny's muxers, encoders and
 * `Conversion`: ~120 KB the editor doesn't otherwise need) is a separate chunk, loaded on first use.
 */
export function extractAudio(
  file: File,
  opts: AudioOptions,
  info: AudioInfo,
  onProgress: (frac: number) => void,
): AudioJob {
  const t0 = performance.now()
  const ctl = { canceled: false, cancel: () => {} }
  const result = import('./audio-convert')
    .then(({ convert }) => convert(file, opts, encodeBitrate(info), onProgress, ctl))
    .then(({ blob, copied }) => ({ blob, format: opts.format, copied, elapsed: performance.now() - t0 }))
  return {
    result,
    cancel: () => {
      ctl.canceled = true
      ctl.cancel()
    },
  }
}
