import {
  ALL_FORMATS, BufferTarget, Conversion, ConversionCanceledError, CustomSource, Input, Mp4OutputFormat, Output,
  WavOutputFormat, type DiscardedTrack,
} from 'mediabunny'
import { exactSource } from './source'
import { copies, MIME, type AudioOptions } from './audio'

const REASONS: Partial<Record<DiscardedTrack['reason'], string>> = {
  unknown_source_codec: "This video's audio codec isn't recognized",
  undecodable_source_codec: "This browser can't decode this video's audio",
  no_encodable_target_codec: "This browser can't encode that format: try WAV",
}

/** Cancellation handle: `convert` sets `cancel` once there's something to cancel; the caller sets `canceled`. */
export type Ctl = { canceled: boolean, cancel: () => void }

const abort = () => new DOMException('Cancelled', 'AbortError')

/**
 * AAC → M4A copies the encoded packets (pre-roll packets land at negative timestamps, trimmed by an edit list), so it's
 * fast and bit-exact; anything else is decoded and re-encoded.
 */
export async function convert(
  file: File,
  { start, end, format }: AudioOptions,
  onProgress: (frac: number) => void,
  ctl: Ctl,
): Promise<{ blob: Blob, copied: boolean }> {
  const input = new Input({ source: exactSource(CustomSource, file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) throw new Error('This video has no audio track')
    const target = new BufferTarget()
    const output = new Output({ format: format === 'm4a' ? new Mp4OutputFormat() : new WavOutputFormat(), target })
    const conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      video: { discard: true },
      audio: { codec: format === 'm4a' ? 'aac' : 'pcm-s16' },
      trim: { start, end },
      showWarnings: false,
    })
    if (ctl.canceled) throw abort()
    ctl.cancel = () => void conversion.cancel()
    if (!conversion.isValid) {
      const reason = conversion.discardedTracks.find(d => d.track.type === 'audio')?.reason
      throw new Error((reason && REASONS[reason]) ?? "Couldn't extract this video's audio")
    }
    conversion.onProgress = p => onProgress(p)
    await conversion.execute()
    if (!target.buffer) throw new Error('Audio extraction produced no output')
    return { blob: new Blob([target.buffer], { type: MIME[format] }), copied: copies(format, track.codec) }
  } catch (e) {
    if (ctl.canceled || e instanceof ConversionCanceledError) throw abort()
    throw e
  } finally {
    input.dispose()
  }
}
