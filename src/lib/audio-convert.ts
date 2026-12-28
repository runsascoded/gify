import {
  ALL_FORMATS, AudioSample, AudioSampleSink, AudioSampleSource, BufferTarget, canEncodeAudio, Conversion,
  ConversionCanceledError, CustomSource, Input, Mp4OutputFormat, Output, Quality, WavOutputFormat,
  type DiscardedTrack, type InputAudioTrack,
} from 'mediabunny'
import { copies, MIME, type AudioOptions } from './audio'
import { exactSource } from './source'
import { Wsola } from './wsola'

const { max, min, round } = Math

const REASONS: Partial<Record<DiscardedTrack['reason'], string>> = {
  unknown_source_codec: "This video's audio codec isn't recognized",
  undecodable_source_codec: "This browser can't decode this video's audio",
  no_encodable_target_codec: "This browser can't encode AAC: try WAV",
}

/** Cancellation handle: `convert` sets `cancel` once there's something to cancel; the caller sets `canceled`. */
export type Ctl = { canceled: boolean, cancel: () => void }

const abort = () => new DOMException('Cancelled', 'AbortError')

/**
 * At 1×, a mediabunny `Conversion`: AAC → M4A copies the encoded packets (pre-roll packets land at negative
 * timestamps, trimmed by an edit list), so it's fast and bit-exact; anything else is decoded and re-encoded. Other
 * speeds decode, time-stretch (`Wsola`, pitch kept) and re-encode.
 */
export async function convert(
  file: File,
  opts: AudioOptions,
  bitrate: number,
  onProgress: (frac: number) => void,
  ctl: Ctl,
): Promise<{ blob: Blob, copied: boolean }> {
  const { format, speed } = opts
  const input = new Input({ source: exactSource(CustomSource, file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) throw new Error('This video has no audio track')
    const target = new BufferTarget()
    const output = new Output({ format: format === 'm4a' ? new Mp4OutputFormat() : new WavOutputFormat(), target })
    const copied = copies(format, track.codec, speed)
    if (speed === 1) await convertAt1x(input, output, opts, copied ? undefined : new Quality({ bitrate }), onProgress, ctl)
    else await stretch(track, output, opts, bitrate, onProgress, ctl)
    if (!target.buffer) throw new Error('Audio extraction produced no output')
    return { blob: new Blob([target.buffer], { type: MIME[format] }), copied }
  } catch (e) {
    if (ctl.canceled || e instanceof ConversionCanceledError) throw abort()
    throw e
  } finally {
    input.dispose()
  }
}

async function convertAt1x(
  input: Input,
  output: Output,
  { start, end, format }: AudioOptions,
  quality: Quality | undefined,
  onProgress: (frac: number) => void,
  ctl: Ctl,
) {
  const conversion = await Conversion.init({
    input,
    output,
    tracks: 'primary',
    video: { discard: true },
    // A quality forces a re-encode, so only pass one when not copying.
    audio: format === 'm4a' ? { codec: 'aac', ...(quality && { quality }) } : { codec: 'pcm-s16' },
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
}

/** Decode `[start, end]` exactly (trimming the edge samples), time-stretch, and encode. */
async function stretch(
  track: InputAudioTrack,
  output: Output,
  { start, end, format, speed }: AudioOptions,
  bitrate: number,
  onProgress: (frac: number) => void,
  ctl: Ctl,
) {
  const channels = track.numberOfChannels
  const rate = track.sampleRate
  if (!await track.canDecode()) throw new Error(REASONS.undecodable_source_codec)
  const codec = format === 'm4a' ? 'aac' : 'pcm-s16'
  const quality = new Quality({ bitrate })
  if (codec === 'aac' && !await canEncodeAudio('aac', { numberOfChannels: channels, sampleRate: rate, quality })) {
    throw new Error(REASONS.no_encodable_target_codec)
  }
  const source = new AudioSampleSource({ codec, quality })
  output.addAudioTrack(source)
  await output.start()
  ctl.cancel = () => void output.cancel()

  let written = 0
  const write = async (planes: Float32Array[]) => {
    const frames = planes[0].length
    if (!frames) return
    const data = new Float32Array(frames * channels)
    planes.forEach((p, c) => data.set(p, c * frames))
    const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: channels, sampleRate: rate, timestamp: written / rate })
    written += frames
    await source.add(sample)
    sample.close()
  }

  const wsola = new Wsola(channels, rate, speed)
  for await (const sample of new AudioSampleSink(track).samples(start, end)) {
    if (ctl.canceled) {
      sample.close()
      throw abort()
    }
    const from = max(0, round((start - sample.timestamp) * rate))
    const to = min(sample.numberOfFrames, round((end - sample.timestamp) * rate))
    if (to > from) {
      const planes = Array.from({ length: channels }, (_, c) => {
        const plane = new Float32Array(to - from)
        sample.copyTo(plane, { planeIndex: c, format: 'f32-planar', frameOffset: from, frameCount: to - from })
        return plane
      })
      await write(wsola.push(planes))
    }
    onProgress(min(1, (sample.timestamp + sample.duration - start) / (end - start)))
    sample.close()
  }
  await write(wsola.flush())
  source.close()
  await output.finalize()
}
