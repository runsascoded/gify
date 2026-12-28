import type { AudioCodec } from 'mediabunny'
import { exactSource } from './source'

export type AudioFormat = 'm4a' | 'wav'

export type AudioInfo = { codec: AudioCodec | null, channels: number, sampleRate: number }

export type AudioOptions = {
  /** Trim range, in seconds from the start of the video. */
  start: number
  end: number
  format: AudioFormat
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

/** Whether `format` can carry `codec` without re-encoding. */
export const copies = (format: AudioFormat, codec: AudioCodec | null) => format === 'm4a' && codec === 'aac'

export async function probeAudio(file: File): Promise<AudioInfo | null> {
  const { ALL_FORMATS, CustomSource, Input } = await import('mediabunny')
  const input = new Input({ source: exactSource(CustomSource, file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    return track ? { codec: track.codec, channels: track.numberOfChannels, sampleRate: track.sampleRate } : null
  } finally {
    input.dispose()
  }
}

/**
 * Extract the primary audio track over `[start, end]`. The conversion code (mediabunny's muxers, encoders and
 * `Conversion`: ~120 KB the editor doesn't otherwise need) is a separate chunk, loaded on first use.
 */
export function extractAudio(file: File, opts: AudioOptions, onProgress: (frac: number) => void): AudioJob {
  const t0 = performance.now()
  const ctl = { canceled: false, cancel: () => {} }
  const result = import('./audio-convert')
    .then(({ convert }) => convert(file, opts, onProgress, ctl))
    .then(({ blob, copied }) => ({ blob, format: opts.format, copied, elapsed: performance.now() - t0 }))
  return {
    result,
    cancel: () => {
      ctl.canceled = true
      ctl.cancel()
    },
  }
}
