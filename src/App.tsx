import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import CropBox from './components/CropBox'
import Segmented, { type Option } from './components/Segmented'
import Tooltip from './components/Tooltip'
import TrimBar from './components/TrimBar'
import { copies, encodeBitrate, estimateSize, extractAudio, probeAudio, type AudioFormat, type AudioInfo, type AudioResult } from './lib/audio'
import type { Dither } from './lib/dither'
import { encodeGif, type EncodeResult } from './lib/encode'
import { fmtBytes, fmtTime } from './lib/format'
import { centeredCrop, cropPx, FULL, outputSize, type Crop } from './lib/geometry'
import { useSettings } from './lib/settings'
import { frameOrder, sampleTimes, type Direction } from './lib/timing'
import { onLaunchFile, takeSharedFile } from './lib/intake'
import { useFilmstrip } from './lib/useFilmstrip'
import './App.sass'

const REPO = 'https://github.com/runsascoded/gify'
const TAGLINE = 'Static, browser-only video → GIF converter (and audio extractor). Your video never leaves your device.'

const SIZES: Option<number>[] = [
  ...[240, 320, 480, 640, 800].map(v => ({ value: v, label: v })),
  { value: 0, label: 'Full' },
]
const FPS: Option<number>[] = [10, 12, 15, 20, 25, 30, 50].map(v => ({ value: v, label: v }))
const SPEEDS: Option<number>[] = [0.5, 1, 1.5, 2, 3, 4].map(v => ({ value: v, label: `${v}×` }))
const COLORS: Option<number>[] = [32, 64, 128, 256].map(v => ({ value: v, label: v }))
const DITHERS: Option<Dither>[] = [
  { value: 'none', label: 'Off', tip: 'Nearest color only: flat areas band, but output is smallest.' },
  { value: 'pattern', label: 'Pattern', tip: 'Ordered (Bayer) dither: smooth gradients, and still areas stay still between frames, which keeps files small.' },
  { value: 'diffuse', label: 'Diffuse', tip: 'Floyd–Steinberg error diffusion: finest gradients, but the noise shimmers frame to frame and costs size.' },
]
const LOSSY: Option<number>[] = [
  { value: 0, label: 'Off', tip: 'Every pixel exactly as mapped: noise in still areas shimmers and bloats the file.' },
  { value: 4, label: 'Low', tip: 'Pixels that barely change keep their previous color: freezes sensor noise in still areas.' },
  { value: 8, label: 'Med', tip: 'Holds more near-still pixels: much smaller, with slight smearing of subtle motion.' },
  { value: 16, label: 'High', tip: 'Holds anything that changes less than ~16 levels: smallest, but low-contrast motion can leave trails.' },
]
const LOOPS: Option<boolean>[] = [{ value: true, label: '∞' }, { value: false, label: 'Once' }]
const DIRECTIONS: Option<Direction>[] = [
  { value: 'forward', label: '→', tip: 'Forward' },
  { value: 'reverse', label: '←', tip: 'Reverse' },
  { value: 'bounce', label: '↔', tip: 'Bounce: forward, then backward' },
]

type Mode = 'gif' | 'audio'
const MODES: Option<Mode>[] = [
  { value: 'gif', label: 'GIF' },
  { value: 'audio', label: 'Audio', tip: "Extract the trimmed range's audio track" },
]
// Listening and file speeds (pitch kept either way).
const AUDIO_SPEEDS: Option<number>[] = [0.5, 0.75, 1, 1.25, 1.5, 2].map(v => ({ value: v, label: `${v}×` }))
const AUDIO_FORMATS: Option<AudioFormat>[] = [
  { value: 'm4a', label: 'M4A', tip: 'AAC audio in an MP4 container. Phone videos are already AAC, so their audio is copied as-is: no quality loss, small, and plays everywhere.' },
  { value: 'wav', label: 'WAV', tip: 'Uncompressed 16-bit PCM: about 10× larger, but every editor and player takes it.' },
]

const CODECS: Partial<Record<string, string>> = { aac: 'AAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis', flac: 'FLAC', ac3: 'AC-3', eac3: 'E-AC-3' }
const codecName = (c: string | null) => !c ? 'Unknown codec' : c.startsWith('pcm') ? 'PCM' : CODECS[c] ?? c.toUpperCase()
const channelsName = (n: number) => n === 1 ? 'mono' : n === 2 ? 'stereo' : `${n}ch`

type Aspect = 'free' | '1:1' | '4:3' | '3:4' | '16:9' | '9:16'
const ASPECTS: Option<Aspect>[] = (['free', '1:1', '4:3', '3:4', '16:9', '9:16'] as Aspect[])
  .map(a => ({ value: a, label: a === 'free' ? 'Free' : a }))
const aspectRatio = (a: Aspect): number | null => {
  if (a === 'free') return null
  const [w, h] = a.split(':').map(Number)
  return w / h
}

type Meta = { duration: number, width: number, height: number }
type Result = EncodeResult & { url: string, name: string }
type AudioOut = AudioResult & { url: string, name: string, duration: number, speed: number }
type Job = { cancel: () => void }
type Progress = { label: string, frac: number }

const isVideo = (f: File) => f.type.startsWith('video/') || /\.(mov|mp4|m4v|webm|mkv)$/i.test(f.name)

function GitHubIcon() {
  return (
    <svg viewBox="0 0 16 16" width="1em" height="1em" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}

export default function App() {
  const [settings, update] = useSettings()
  const [file, setFile] = useState<File | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [meta, setMeta] = useState<Meta | null>(null)
  const [[start, end], setTrimState] = useState<[number, number]>([0, 0])
  const [crop, setCrop] = useState<Crop>(FULL)
  const [aspect, setAspect] = useState<Aspect>('free')
  // The <video> exists whenever `meta` is set; effects key off `meta`, handlers read the ref.
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [mode, setMode] = useState<Mode>('gif')
  const [progress, setProgress] = useState<Progress | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [audio, setAudio] = useState<AudioOut | null>(null)
  const [probe, setProbe] = useState<{ file: File, info: AudioInfo | null } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const job = useRef<Job | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const resultRef = useRef<HTMLElement>(null)

  const setTrim = useCallback((s: number, e: number) => setTrimState([s, e]), [])

  const load = useCallback((f: File) => {
    job.current?.cancel()
    setFile(f)
    setSrc(URL.createObjectURL(f))
    setMeta(null)
    setCrop(FULL)
    setAspect('free')
    setResult(null)
    setAudio(null)
    setError(null)
  }, [])

  // Videos arriving via the share target or an OS "Open with".
  useEffect(() => {
    takeSharedFile()
      .then(f => { if (f) load(f) })
      .catch((e: Error) => setError(`Couldn't open the shared video: ${e.message}`))
    onLaunchFile(load)
  }, [load])

  // Revoke object URLs once they're replaced.
  useEffect(() => () => { if (src) URL.revokeObjectURL(src) }, [src])
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url) }, [result])
  useEffect(() => () => { if (audio) URL.revokeObjectURL(audio.url) }, [audio])

  // Probe the audio track up front, so Audio mode can say what it'll do (or that there's nothing to extract).
  useEffect(() => {
    if (!file) return
    let live = true
    probeAudio(file)
      .then(info => { if (live) setProbe({ file, info }) })
      .catch(() => { if (live) setProbe({ file, info: null }) })
    return () => { live = false }
  }, [file])
  // `undefined` while probing.
  const audioInfo = probe?.file === file ? probe.info : undefined

  // Drop or paste a video anywhere on the page.
  useEffect(() => {
    const fileOf = (list?: FileList | null) => [...(list ?? [])].find(isVideo)
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      setDragging(true)
    }
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDragging(false) }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      setDragging(false)
      const f = fileOf(e.dataTransfer?.files)
      if (f) load(f)
    }
    const paste = (e: ClipboardEvent) => {
      const f = fileOf(e.clipboardData?.files)
      if (f) {
        e.preventDefault()
        load(f)
      }
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    window.addEventListener('paste', paste)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
      window.removeEventListener('paste', paste)
    }
  }, [load])

  // Preview playback: loop within the trim range, muted at the output speed (GIF), or with sound at the listening
  // speed (audio). Either way, pitch is kept.
  useEffect(() => {
    const video = videoRef.current
    if (!video || !meta) return
    video.playbackRate = mode === 'audio' ? settings.listenSpeed : settings.speed
    video.preservesPitch = true
    video.muted = mode !== 'audio'
    let raf = 0
    const tick = () => {
      if (!video.paused && (video.currentTime >= end || video.currentTime < start - 0.05)) video.currentTime = start
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    const onEnded = () => {
      video.currentTime = start
      void video.play()
    }
    video.addEventListener('ended', onEnded)
    return () => {
      cancelAnimationFrame(raf)
      video.removeEventListener('ended', onEnded)
    }
  }, [meta, start, end, settings.speed, settings.listenSpeed, mode])

  const onLoadedMetadata = () => {
    const video = videoRef.current
    if (!video) return
    const m = { duration: video.duration, width: video.videoWidth, height: video.videoHeight }
    setMeta(m)
    setTrimState([0, m.duration])
  }

  // Enough thumbnails to tile the trim bar (48px tall, at most ~720px wide) at the video's aspect ratio.
  const thumbCount = meta ? Math.max(4, Math.min(24, Math.round(Math.min(window.innerWidth, 720) / (48 * meta.width / meta.height)))) : 0
  const thumbs = useFilmstrip(file, thumbCount)

  const ratio = useMemo(() => {
    const ar = aspectRatio(aspect)
    return ar && meta ? ar / (meta.width / meta.height) : null
  }, [aspect, meta])

  const pickAspect = (a: Aspect) => {
    setAspect(a)
    const ar = aspectRatio(a)
    if (ar && meta) setCrop(centeredCrop(ar, meta.width, meta.height))
  }

  // What the current settings will produce.
  const plan = useMemo(() => {
    if (!meta) return null
    const c = cropPx(crop, meta.width, meta.height)
    const dims = outputSize(c.width, c.height, settings.size)
    const n = sampleTimes(start, end, settings.fps, settings.speed).length
    const frames = frameOrder(n, settings.direction).length
    return { ...dims, frames, duration: frames / settings.fps }
  }, [meta, crop, settings, start, end])

  const make = useCallback(() => {
    if (!file || !meta || job.current) return
    setError(null)
    const j = encodeGif(file, { start, end, crop, ...settings }, (phase, done, total) => setProgress({
      label: `${phase === 'decode' ? 'Decoding' : 'Encoding'} ${done}/${total}`,
      frac: total ? done / total : 0,
    }))
    job.current = j
    setProgress({ label: 'Decoding', frac: 0 })
    const name = `${file.name.replace(/\.[^.]+$/, '') || 'video'}.gif`
    j.result
      .then(r => {
        setResult({ ...r, url: URL.createObjectURL(r.blob), name })
        requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
      })
      .catch((e: Error) => { if (e.name !== 'AbortError') setError(e.message) })
      .finally(() => {
        if (job.current === j) job.current = null
        setProgress(null)
      })
  }, [file, meta, start, end, crop, settings])

  const extract = useCallback(() => {
    if (!file || !meta || !audioInfo || job.current) return
    setError(null)
    const { audioFormat: format, audioSpeed: speed } = settings
    const j = extractAudio(file, { start, end, format, speed }, audioInfo, frac => setProgress({ label: `Extracting ${Math.round(frac * 100)}%`, frac }))
    job.current = j
    setProgress({ label: 'Extracting', frac: 0 })
    const name = `${file.name.replace(/\.[^.]+$/, '') || 'video'}${speed === 1 ? '' : `-${speed}x`}.${format}`
    j.result
      .then(r => {
        setAudio({ ...r, url: URL.createObjectURL(r.blob), name, duration: (end - start) / speed, speed })
        requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
      })
      .catch((e: Error) => { if (e.name !== 'AbortError') setError(e.message) })
      .finally(() => {
        if (job.current === j) job.current = null
        setProgress(null)
      })
  }, [file, meta, audioInfo, start, end, settings])

  const go = mode === 'gif' ? make : extract

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) void video.play()
    else video.pause()
  }, [])

  const step = useCallback((dir: number) => {
    const video = videoRef.current
    if (!video) return
    video.pause()
    video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + dir / 30))
  }, [])

  const setIn = useCallback(() => {
    const t = videoRef.current?.currentTime
    if (t !== undefined) setTrimState(([, e]) => [Math.min(t, e - 0.1), e])
  }, [])
  const setOut = useCallback(() => {
    const t = videoRef.current?.currentTime
    if (t !== undefined) setTrimState(([s]) => [s, Math.max(t, s + 0.1)])
  }, [])

  // Keyboard: space play/pause, [ ] set in/out at the playhead, , . step a frame, Enter make GIF / extract audio.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable]')) return
      const actions: Record<string, () => void> = {
        ' ': togglePlay, '[': setIn, ']': setOut, ',': () => step(-1), '.': () => step(1), Enter: go,
      }
      const a = actions[e.key]
      if (a && meta) {
        e.preventDefault()
        a()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [togglePlay, setIn, setOut, step, go, meta])

  // The result for the current mode, as a shareable file.
  const out = mode === 'gif' ? result : audio
  const outFile = useMemo(() => out && new File([out.blob], out.name, { type: out.blob.type }), [out])
  const canShare = useMemo(() => !!outFile && !!navigator.canShare?.({ files: [outFile] }), [outFile])
  const share = async () => {
    if (!outFile) return
    try {
      await navigator.share({ files: [outFile] })
    } catch (e) {
      const { name, message } = e as Error
      if (name === 'NotAllowedError') setError(`This browser won't share this file (${message}): use Download instead`)
      else if (name !== 'AbortError') setError(message)
    }
  }
  const actions = out && (
    <div className="result-actions">
      {canShare && <button type="button" className="primary" onClick={share}>Share</button>}
      <a className="button" href={out.url} download={out.name}>Download</a>
    </div>
  )

  // Source audio → what the file will be: how it's made, its duration and (estimated) size.
  const audioPlan = useMemo(() => {
    if (audioInfo === undefined) return 'Checking audio…'
    if (audioInfo === null) return 'This video has no audio track'
    const { codec, channels, sampleRate, bitrate } = audioInfo
    const { audioFormat: format, audioSpeed: speed } = settings
    const kbps = (b: number) => `${Math.round(b / 1000)} kb/s`
    const source = [codecName(codec), bitrate && codec !== null && !codec.startsWith('pcm') ? kbps(bitrate) : null, channelsName(channels), `${sampleRate / 1000} kHz`]
    const how = format === 'wav' ? '16-bit PCM' : copies(format, codec, speed) ? 'copied as-is' : `AAC ${kbps(encodeBitrate(audioInfo))}`
    const size = estimateSize(audioInfo, { start, end, format, speed })
    const out = [how, speed === 1 ? null : `${speed}×`, fmtTime((end - start) / speed), size === null ? null : `~${fmtBytes(size)}`]
    return `${source.filter(Boolean).join(' · ')} → ${out.filter(Boolean).join(' · ')}`
  }, [audioInfo, start, end, settings])

  return (
    <div className={`app${dragging ? ' dragging' : ''}`}>
      <header>
        <div className="brand">
          <h1>GIF</h1>
          <Tooltip label={TAGLINE} openOnClick>
            <button type="button" className="info" aria-label="About this tool">ⓘ</button>
          </Tooltip>
          <a className="gh" href={REPO} target="_blank" rel="noopener noreferrer" aria-label="Source on GitHub"><GitHubIcon /></a>
        </div>
        {file && (
          <button type="button" className="change" onClick={() => picker.current?.click()} title={file.name}>
            Change video
          </button>
        )}
      </header>

      <input
        ref={picker}
        type="file"
        accept="video/*,.mov,.mp4,.m4v,.webm,.mkv"
        hidden
        onChange={e => {
          const f = e.target.files?.[0]
          if (f) load(f)
          e.target.value = ''
        }}
      />

      {!src ? (
        <button type="button" className="dropzone" onClick={() => picker.current?.click()}>
          <span className="big">Choose a video</span>
          <span className="hint">or drop / paste one anywhere</span>
        </button>
      ) : (
        <main>
          <section className="editor">
            <div
              className="stage"
              style={meta ? { aspectRatio: `${meta.width} / ${meta.height}`, width: `min(100%, calc(60svh * ${meta.width / meta.height}))` } : undefined}
            >
              <video
                ref={videoRef}
                src={src}
                muted
                playsInline
                autoPlay
                onLoadedMetadata={onLoadedMetadata}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
                onError={() => setError("This browser can't play this video")}
              />
              {meta && mode === 'gif' && <CropBox crop={crop} setCrop={setCrop} ratio={ratio} />}
            </div>
            {meta && (
              <>
                <TrimBar videoRef={videoRef} duration={meta.duration} start={start} end={end} setTrim={setTrim} thumbs={thumbs} />
                <div className="transport">
                  <Tooltip label="Set start to playhead ( [ )"><button type="button" onClick={setIn}>⇤</button></Tooltip>
                  <Tooltip label="Back one frame ( , )"><button type="button" onClick={() => step(-1)}>‹</button></Tooltip>
                  <Tooltip label="Play / pause (space)">
                    <button type="button" className="play" onClick={togglePlay}>{playing ? '❚❚' : '▶'}</button>
                  </Tooltip>
                  <Tooltip label="Forward one frame ( . )"><button type="button" onClick={() => step(1)}>›</button></Tooltip>
                  <Tooltip label="Set end to playhead ( ] )"><button type="button" onClick={setOut}>⇥</button></Tooltip>
                </div>
              </>
            )}
          </section>

          {meta && (
            <section className="controls">
              {file && (
                <div className="input-info">
                  <Tooltip label={file.name}><span className="name">{file.name}</span></Tooltip>
                  <span>{fmtBytes(file.size)} · {meta.width}×{meta.height} · {fmtTime(meta.duration)}</span>
                </div>
              )}
              <Segmented label="Make" value={mode} options={MODES} onChange={setMode} />
              {mode === 'gif' ? (
                <>
                  <div className="field">
                    <span className="field-label">Crop</span>
                    <div className="crop-row">
                      <Segmented value={aspect} options={ASPECTS} onChange={pickAspect} />
                      <Tooltip label="Reset crop to the full frame">
                        <button type="button" className="reset" onClick={() => { setAspect('free'); setCrop(FULL) }}>↺</button>
                      </Tooltip>
                    </div>
                  </div>
                  <Segmented label="Size" value={settings.size} options={SIZES} onChange={size => update({ size })} />
                  <Segmented label="FPS" value={settings.fps} options={FPS} onChange={fps => update({ fps })} />
                  <Segmented label="Speed" value={settings.speed} options={SPEEDS} onChange={speed => update({ speed })} />
                  <Segmented label="Colors" value={settings.colors} options={COLORS} onChange={colors => update({ colors })} />
                  <Segmented label="Dither" value={settings.dither} options={DITHERS} onChange={dither => update({ dither })} />
                  <Segmented label="Lossy" value={settings.lossy} options={LOSSY} onChange={lossy => update({ lossy })} />
                  <div className="field-pair">
                    <Segmented label="Loop" value={settings.loop} options={LOOPS} onChange={loop => update({ loop })} />
                    <Segmented label="Play" value={settings.direction} options={DIRECTIONS} onChange={direction => update({ direction })} />
                  </div>

                  {plan && (
                    <div className="plan">
                      {plan.width}×{plan.height} · {plan.frames} frames · {plan.duration.toFixed(2)}s
                    </div>
                  )}
                </>
              ) : (
                <>
                  <Segmented label="Listen" value={settings.listenSpeed} options={AUDIO_SPEEDS} onChange={listenSpeed => update({ listenSpeed })} />
                  <Segmented label="Speed" value={settings.audioSpeed} options={AUDIO_SPEEDS} onChange={audioSpeed => update({ audioSpeed })} />
                  <Segmented label="Format" value={settings.audioFormat} options={AUDIO_FORMATS} onChange={audioFormat => update({ audioFormat })} />
                  <div className="plan">{audioPlan}</div>
                </>
              )}

              {progress ? (
                <div className="progress">
                  <div className="bar"><div style={{ width: `${Math.round(progress.frac * 100)}%` }} /></div>
                  <span>{progress.label}</span>
                  <button type="button" onClick={() => job.current?.cancel()}>Cancel</button>
                </div>
              ) : mode === 'gif' ? (
                <button type="button" className="make" onClick={make}>Make GIF</button>
              ) : (
                <button type="button" className="make" onClick={extract} disabled={!audioInfo}>Extract audio</button>
              )}

              {error && <div className="error">{error}</div>}

              {mode === 'gif' && result && (
                <section className="result" ref={resultRef}>
                  <img src={result.url} alt="Generated GIF" />
                  <div className="result-meta">
                    <strong>{fmtBytes(result.blob.size)}</strong>
                    {' · '}{result.width}×{result.height} · {result.frames} frames · {fmtTime(result.duration / 1000)}
                    <span className="elapsed"> · made in {(result.elapsed / 1000).toFixed(1)}s</span>
                  </div>
                  {actions}
                </section>
              )}
              {mode === 'audio' && audio && (
                <section className="result" ref={resultRef}>
                  <audio controls src={audio.url} />
                  <div className="result-meta">
                    <strong>{fmtBytes(audio.blob.size)}</strong>
                    {' · '}{audio.format.toUpperCase()}{audio.speed === 1 ? '' : ` · ${audio.speed}×`} · {fmtTime(audio.duration)} · {audio.copied ? 'copied as-is' : 're-encoded'}
                    <span className="elapsed"> · in {(audio.elapsed / 1000).toFixed(1)}s</span>
                  </div>
                  {actions}
                </section>
              )}
            </section>
          )}
        </main>
      )}
      {dragging && <div className="drop-overlay">Drop video</div>}
    </div>
  )
}
