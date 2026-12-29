import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import GooglePhotos from './components/GooglePhotos'
import Install, { InstallPitch } from './components/Install'
import KeyButton from './components/KeyButton'
import KeyedCrop from './components/KeyedCrop'
import Poster from './components/Poster'
import Queue, { type Row } from './components/Queue'
import Segmented, { type Option } from './components/Segmented'
import Spectrogram from './components/Spectrogram'
import Tooltip from './components/Tooltip'
import ThemeToggle from './components/ThemeToggle'
import TrimBar from './components/TrimBar'
import { copies, encodeBitrate, estimateSize, extractAudio, probeMedia, type AudioFormat, type AudioResult, type MediaInfo } from './lib/audio'
import type { Dither } from './lib/dither'
import { encodeGif, type EncodeOptions, type EncodeResult } from './lib/encode'
import { fmtBytes, fmtTime } from './lib/format'
import { centeredCrop, cropPx, FULL, outputSize, type Crop } from './lib/geometry'
import { cropAt, keyAt, reshape, setKey, widest, type Ease, type Key } from './lib/keyframes'
import { useSettings, type Settings } from './lib/settings'
import { frameOrder, sampleTimes, type Direction } from './lib/timing'
import { onLaunchFiles, takeSharedFiles } from './lib/intake'
import { useFilmstrip } from './lib/useFilmstrip'
import { useGifEstimate } from './lib/useGifEstimate'
import { enabled as gphotos } from './lib/gphotos'
import { useSpectrogram } from './lib/useSpectrogram'
import './App.sass'

const REPO = 'https://github.com/runsascoded/gify'
const TAGLINE = 'Static, browser-only video → GIF converter (and audio extractor). Your videos never leave your device.'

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

const EASES: Option<Ease>[] = [
  { value: 'linear', label: 'Linear', tip: 'Constant speed between keyframes' },
  { value: 'smooth', label: 'Smooth', tip: 'S-curve: eases out of each keyframe and into the next' },
  { value: 'in', label: 'In', tip: 'Starts slow, ends fast' },
  { value: 'out', label: 'Out', tip: 'Starts fast, ends slow' },
  { value: 'hold', label: 'Hold', tip: "No motion: cuts to each keyframe's crop at its time" },
]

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
type Out = Result | AudioOut
type Job = { cancel: () => void }
/** A running batch: overall progress, and the item being worked on. */
type Progress = { label: string, frac: number, id: number, itemFrac: number }

/** A video in the queue, with its own edits and outputs. */
type Item = {
  id: number
  file: File
  /** Undefined while probing; null if the probe failed. */
  info?: MediaInfo | null
  /** null: the whole video. */
  trim: [number, number] | null
  crop: Crop
  aspect: Aspect
  /** Keyframed crops, in time order (replacing `crop`, if any), and how to move between them. */
  keys: Key[]
  ease: Ease
  gif?: Result
  audio?: AudioOut
  /** The last batch's error for this video. */
  error?: string
}

/** `MediaError` codes' meanings. */
const MEDIA_ERRORS = ['unknown error', 'loading was aborted', 'network error', 'decoding failed', 'format or codec not supported']

/** The GIF settings, for one video's trim and crop. */
const gifOptions = (s: Settings, start: number, end: number, { crop, keys, ease }: Pick<Item, 'crop' | 'keys' | 'ease'>): EncodeOptions => ({
  start, end, crop, keys, ease,
  size: s.size, fps: s.fps, speed: s.speed, colors: s.colors, dither: s.dither, lossy: s.lossy, loop: s.loop, direction: s.direction,
})

const isVideo = (f: File) => f.type.startsWith('video/') || /\.(mov|mp4|m4v|webm|mkv)$/i.test(f.name)
const stem = (f: File) => f.name.replace(/\.[^.]+$/, '') || 'video'
const revoke = (it: Item) => [it.gif, it.audio].forEach(o => { if (o) URL.revokeObjectURL(o.url) })
const outOf = (it: Item, mode: Mode): Out | undefined => mode === 'gif' ? it.gif : it.audio
const fileOf = (o: Out) => new File([o.blob], o.name, { type: o.blob.type })
let nextId = 1
const NO_KEYS: Key[] = []

function GitHubIcon() {
  return (
    <svg viewBox="0 0 16 16" width="1em" height="1em" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  )
}

export default function App() {
  const [settings, update] = useSettings()
  const [items, setItems] = useState<Item[]>([])
  const [curId, setCurId] = useState<number | null>(null)
  const [src, setSrc] = useState<string | null>(null)
  /** The loaded `<video>`'s duration and dimensions. */
  const [videoMeta, setVideoMeta] = useState<Meta | null>(null)
  /** Why the `<video>` couldn't load the current video, if it couldn't. */
  const [loadError, setLoadError] = useState<string | null>(null)
  /** The probe's duration and dimensions, standing in for a video the `<video>` couldn't load (but WebCodecs can decode). */
  const [probed, setProbed] = useState<{ id: number, meta: Meta } | null>(null)
  // The <video> exists whenever `meta` is set; effects key off `meta`, handlers read the ref.
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [mode, setMode] = useState<Mode>('gif')
  const [progress, setProgress] = useState<Progress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const job = useRef<Job | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  /** Whether the picker's next files join the queue (vs. replacing it). */
  const appending = useRef(false)
  const resultRef = useRef<HTMLElement>(null)
  /** Probes in flight or done, by item id. */
  const probes = useRef(new Map<number, Promise<MediaInfo | null>>())

  const item = items.find(it => it.id === curId) ?? null
  const file = item?.file ?? null
  // The `<video>`'s metadata; failing that, the probe's: a video this browser can't play may still decode for a GIF,
  // so the editor still works, minus the live preview.
  const info = item?.info
  const vinfo = info?.video
  const meta = videoMeta ?? (loadError !== null && probed?.id === curId ? probed.meta : null)
  const noPreview = !videoMeta && meta !== null
  // The current video's edits live on its item; `meta` is the loaded <video>'s.
  const [start, end] = item?.trim ?? [0, meta?.duration ?? 0]
  const crop = item?.crop ?? FULL
  const aspect = item?.aspect ?? 'free'
  const keys = item?.keys ?? NO_KEYS
  const ease = item?.ease ?? 'smooth'
  const patch = useCallback((id: number | null, f: (it: Item) => Partial<Item>) => {
    setItems(its => its.map(it => it.id === id ? { ...it, ...f(it) } : it))
  }, [])
  const setTrim = useCallback((s: number, e: number) => patch(curId, () => ({ trim: [s, e] })), [patch, curId])
  const setCrop = useCallback((c: Crop) => patch(curId, () => ({ crop: c })), [patch, curId])
  const setAspect = useCallback((a: Aspect) => patch(curId, () => ({ aspect: a })), [patch, curId])
  const setKeys = useCallback((f: (keys: Key[]) => Key[]) => patch(curId, it => ({ keys: f(it.keys) })), [patch, curId])
  const setEase = useCallback((e: Ease) => patch(curId, () => ({ ease: e })), [patch, curId])

  const select = useCallback((it: Item) => {
    setCurId(it.id)
    setSrc(URL.createObjectURL(it.file))
    setVideoMeta(null)
    setLoadError(null)
    setError(null)
  }, [])

  /** Open videos: replacing the queue, or joining it. */
  const load = useCallback((files: File[], append = false) => {
    const added: Item[] = files.map(file => ({ id: nextId++, file, trim: null, crop: FULL, aspect: 'free', keys: [], ease: 'smooth' }))
    if (!added.length) return
    if (append) {
      setItems(its => [...its, ...added])
      if (curId === null) select(added[0])
      return
    }
    job.current?.cancel()
    setItems(its => {
      its.forEach(revoke)
      return added
    })
    probes.current.clear()
    select(added[0])
  }, [curId, select])

  const remove = useCallback((id: number) => {
    const i = items.findIndex(it => it.id === id)
    if (i < 0) return
    if (progress?.id === id) job.current?.cancel()
    revoke(items[i])
    probes.current.delete(id)
    const rest = items.filter(it => it.id !== id)
    setItems(rest)
    if (id === curId) {
      const next = rest[Math.min(i, rest.length - 1)]
      if (next) select(next)
      else {
        setCurId(null)
        setSrc(null)
        setVideoMeta(null)
        setLoadError(null)
      }
    }
  }, [items, curId, progress, select])

  // Videos arriving via the share target or an OS "Open with".
  useEffect(() => {
    takeSharedFiles()
      .then(fs => load(fs))
      .catch((e: Error) => setError(`Couldn't open the shared video: ${e.message}`))
    onLaunchFiles(fs => load(fs))
  // Once, on startup.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Revoke the preview's object URL once it's replaced.
  useEffect(() => () => { if (src) URL.revokeObjectURL(src) }, [src])

  // Probe each video up front (duration; audio track, so Audio mode can say what it'll do, or that there's nothing
  // to extract).
  const probe = useCallback((it: Item) => {
    let p = probes.current.get(it.id)
    if (!p) {
      p = probeMedia(it.file).catch(() => null)
      probes.current.set(it.id, p)
      void p.then(info => patch(it.id, () => ({ info })))
    }
    return p
  }, [patch])
  useEffect(() => { items.forEach(probe) }, [items, probe])
  // `undefined` while probing.
  const audioInfo = item?.info === undefined ? undefined : item.info?.audio ?? null

  // Drop or paste videos anywhere on the page.
  useEffect(() => {
    const filesOf = (list?: FileList | null) => [...(list ?? [])].filter(isVideo)
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      setDragging(true)
    }
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDragging(false) }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      setDragging(false)
      load(filesOf(e.dataTransfer?.files))
    }
    const paste = (e: ClipboardEvent) => {
      const fs = filesOf(e.clipboardData?.files)
      if (fs.length) {
        e.preventDefault()
        load(fs)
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
    setVideoMeta({ duration: video.duration, width: video.videoWidth, height: video.videoHeight })
  }
  const onVideoError = () => {
    const e = videoRef.current?.error
    const why = MEDIA_ERRORS[e?.code ?? 0] ?? MEDIA_ERRORS[0]
    setLoadError(e?.message ? `${why}: ${e.message}` : why)
    if (item) {
      const { id } = item
      void probe(item).then(info => {
        if (info?.video?.decodable) setProbed({ id, meta: { duration: info.duration, width: info.video.width, height: info.video.height } })
      })
    }
  }

  // Shown with the preview: loading, or why it can't play (and whether a GIF can still be made).
  const stageNote = loadError !== null ? [
    `This browser can't play this video${vinfo?.codec ? ` (${vinfo.codec})` : ''}: ${loadError}.`,
    info === undefined ? 'Checking whether it can still be converted…'
      : vinfo?.decodable ? 'No live preview, but trimming, cropping and making a GIF still work.'
        : "It can't decode it to make a GIF either.",
  ].join(' ') : null

  // Enough thumbnails to tile the trim bar (48px tall, at most ~720px wide) at the video's aspect ratio.
  const thumbCount = meta ? Math.max(4, Math.min(24, Math.round(Math.min(window.innerWidth, 720) / (48 * meta.width / meta.height)))) : 0
  const thumbs = useFilmstrip(file, thumbCount)
  // Audio mode's trim bar shows the audio instead (computed on first use).
  const spectrogram = useSpectrogram(file, meta?.duration ?? null, mode === 'audio' && !!audioInfo)

  const ar = aspectRatio(aspect)
  const ratio = ar && meta ? ar / (meta.width / meta.height) : null

  const pickAspect = (a: Aspect) => {
    setAspect(a)
    const ar = aspectRatio(a)
    if (!ar || !meta) return
    // Keyframes keep their framing, reshaped; a fixed crop becomes the largest centered one.
    if (keys.length) setKeys(ks => ks.map(k => ({ ...k, crop: reshape(k.crop, ar / (meta.width / meta.height)) })))
    else setCrop(centeredCrop(ar, meta.width, meta.height))
  }

  /** Add a keyframe at the playhead (the crop shown there), or remove the one there. */
  const toggleKey = useCallback(() => {
    const t = videoRef.current?.currentTime
    if (t === undefined) return
    patch(curId, ({ keys, ease, crop }) => {
      const i = keyAt(keys, t)
      return { keys: i >= 0 ? keys.filter((_, j) => j !== i) : setKey(keys, t, keys.length ? cropAt(keys, ease, t) : crop) }
    })
  }, [patch, curId])

  // What the current settings will produce.
  const plan = (() => {
    if (!meta) return null
    const c = cropPx(widest(keys, crop), meta.width, meta.height)
    const dims = outputSize(c.width, c.height, settings.size)
    const n = sampleTimes(start, end, settings.fps, settings.speed).length
    const frames = frameOrder(n, settings.direction).length
    return { ...dims, frames, duration: frames / settings.fps }
  })()
  const estimate = useGifEstimate(file, mode === 'gif' && meta ? gifOptions(settings, start, end, { crop, keys, ease }) : null)

  // Videos a batch in this mode would process: all of them, less (for audio) those known to have no audio track.
  const targets = useMemo(
    () => mode === 'gif' ? items : items.filter(it => it.info === undefined || it.info?.audio),
    [items, mode],
  )

  /**
   * Make GIFs / extract audio from every video in the queue, one at a time, with the current settings and each
   * video's own trim (and crop). The current video's result scrolls into view.
   */
  const run = useCallback(async () => {
    if (job.current || !targets.length) return
    setError(null)
    const ctl = { canceled: false, cancel: () => {} }
    job.current = { cancel: () => { ctl.canceled = true; ctl.cancel() } }
    const n = targets.length
    const mine = job.current
    try {
      for (const [i, it] of targets.entries()) {
        if (ctl.canceled) break
        const prefix = n > 1 ? `${i + 1}/${n} · ` : ''
        const report = (label: string, frac: number) => setProgress({ label: prefix + label, frac: (i + frac) / n, id: it.id, itemFrac: frac })
        report(mode === 'gif' ? 'Decoding' : 'Extracting', 0)
        try {
          const info = it.info ?? await probe(it)
          const duration = (it.id === curId ? meta?.duration : undefined) ?? info?.duration
          if (!duration) throw new Error("Couldn't read this video")
          const [s, e] = it.trim ?? [0, duration]
          if (mode === 'gif') {
            const j = encodeGif(it.file, gifOptions(settings, s, e, it), (phase, done, total) =>
              report(`${phase === 'decode' ? 'Decoding' : 'Encoding'} ${done}/${total}`, total ? (phase === 'decode' ? 0 : 0.5) + done / total / 2 : 0))
            ctl.cancel = j.cancel
            const r = await j.result
            const gif = { ...r, url: URL.createObjectURL(r.blob), name: `${stem(it.file)}.gif` }
            patch(it.id, old => {
              if (old.gif) URL.revokeObjectURL(old.gif.url)
              return { gif, error: undefined }
            })
          } else {
            if (!info?.audio) throw new Error('This video has no audio track')
            const { audioFormat: format, audioSpeed: speed } = settings
            const j = extractAudio(it.file, { start: s, end: e, format, speed }, info.audio, frac => report(`Extracting ${Math.round(frac * 100)}%`, frac))
            ctl.cancel = j.cancel
            const r = await j.result
            const audio = { ...r, url: URL.createObjectURL(r.blob), name: `${stem(it.file)}${speed === 1 ? '' : `-${speed}x`}.${format}`, duration: (e - s) / speed, speed }
            patch(it.id, old => {
              if (old.audio) URL.revokeObjectURL(old.audio.url)
              return { audio, error: undefined }
            })
          }
          if (it.id === curId) requestAnimationFrame(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
        } catch (e) {
          const { name, message } = e as Error
          if (name === 'AbortError' || ctl.canceled) break
          if (n === 1) setError(message)
          patch(it.id, () => ({ error: message }))
        }
      }
    } finally {
      if (job.current === mine) job.current = null
      setProgress(null)
    }
  }, [targets, mode, curId, meta, settings, probe, patch])

  const go = run

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video || noPreview) return
    if (video.paused) void video.play()
    else video.pause()
  }, [noPreview])

  const step = useCallback((dir: number) => {
    const video = videoRef.current
    if (!video) return
    video.pause()
    video.currentTime = Math.max(0, Math.min(video.duration, video.currentTime + dir / 30))
  }, [])

  const setIn = useCallback(() => {
    const t = videoRef.current?.currentTime
    if (t !== undefined) setTrim(Math.min(t, end - 0.1), end)
  }, [setTrim, end])
  const setOut = useCallback(() => {
    const t = videoRef.current?.currentTime
    if (t !== undefined) setTrim(start, Math.max(t, start + 0.1))
  }, [setTrim, start])

  // Keyboard: space play/pause, [ ] set in/out at the playhead, , . step a frame, Enter make GIF / extract audio.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable]')) return
      const actions: Record<string, () => void> = {
        ' ': togglePlay, '[': setIn, ']': setOut, ',': () => step(-1), '.': () => step(1), Enter: go,
        ...(mode === 'gif' && { k: toggleKey }),
      }
      const a = actions[e.key]
      if (a && meta) {
        e.preventDefault()
        a()
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [togglePlay, setIn, setOut, step, go, meta, mode, toggleKey])

  // Results for the current mode: the current video's, and all of them (for Share all / Download all).
  const result = item?.gif
  const audio = item?.audio
  const out = item ? outOf(item, mode) : undefined
  const outs = items.map(it => outOf(it, mode)).filter(o => o !== undefined)
  const outFiles = outs.map(fileOf)
  const outFile = out && fileOf(out)
  const canShare = (files: File[]) => files.length > 0 && !!navigator.canShare?.({ files })
  const share = async (files: File[]) => {
    try {
      await navigator.share({ files })
    } catch (e) {
      const { name, message } = e as Error
      if (name === 'NotAllowedError') setError(`This browser won't share ${files.length > 1 ? 'these files' : 'this file'} (${message}): use Download instead`)
      else if (name !== 'AbortError') setError(message)
    }
  }
  const downloadAll = async () => {
    for (const o of outs) {
      Object.assign(document.createElement('a'), { href: o.url, download: o.name }).click()
      // Browsers drop rapid-fire downloads.
      await new Promise(r => setTimeout(r, 250))
    }
  }
  const actions = out && outFile && (
    <div className="result-actions">
      {canShare([outFile]) && <button type="button" className="primary" onClick={() => share([outFile])}>Share</button>}
      <a className="button" href={out.url} download={out.name}>Download</a>
    </div>
  )
  /** Size · duration · dimensions: the loaded video's, else the probe's. */
  const detailOf = (it: Item) => {
    const m = it.id === curId ? meta : null
    const v = it.info?.video
    const duration = m?.duration ?? it.info?.duration
    const dims = m ? `${m.width}×${m.height}` : v ? `${v.width}×${v.height}` : null
    return [fmtBytes(it.file.size), duration === undefined ? null : fmtTime(duration), dims].filter(Boolean).join(' · ')
  }
  const rows: Row[] = items.map(it => {
    const o = outOf(it, mode)
    return {
      id: it.id,
      name: it.file.name,
      detail: detailOf(it),
      status: progress?.id === it.id ? `${Math.round(progress.itemFrac * 100)}%`
        : o ? `✓ ${fmtBytes(o.blob.size)}`
          : mode === 'audio' && it.info && !it.info.audio ? 'no audio' : undefined,
      error: it.error,
    }
  })
  const addVideos = () => {
    appending.current = true
    picker.current?.click()
  }
  const pick = () => {
    appending.current = false
    picker.current?.click()
  }

  // Source audio → what the file will be: how it's made, its duration and (estimated) size.
  const audioPlan = (() => {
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
  })()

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
        <div className="tools">
          <Install />
          <ThemeToggle />
          {file && (
            <button type="button" className="change" onClick={pick}>
              {items.length > 1 ? 'Change videos' : 'Change video'}
            </button>
          )}
        </div>
      </header>

      <input
        ref={picker}
        type="file"
        accept="video/*,.mov,.mp4,.m4v,.webm,.mkv"
        multiple
        hidden
        onChange={e => {
          load([...e.target.files ?? []], appending.current)
          e.target.value = ''
        }}
      />

      {!src ? (
        <div className="intake">
          <button type="button" className="dropzone" onClick={pick}>
            <span className="big">Choose videos</span>
            <span className="hint">or drop / paste them anywhere</span>
          </button>
          <GooglePhotos onFiles={files => load(files)} />
          <footer className="about">
            <p><b>gif.rbw.sh</b> turns videos into GIFs, or extracts their audio, entirely in your browser: trim, crop, pan and zoom, resize, speed, loop. Videos from your device never leave it.</p>
            <InstallPitch />
            {gphotos && <p><b>From Google Photos</b> opens Google’s picker: the app can read only the videos you pick there, to convert them here.</p>}
            <p><a href="/privacy">Privacy</a> · <a href={REPO} target="_blank" rel="noopener noreferrer">Source</a></p>
          </footer>
        </div>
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
                onError={onVideoError}
              />
              {noPreview && <Poster videoRef={videoRef} thumbs={thumbs} duration={meta.duration} />}
              {!meta && !loadError && <div className="stage-loading">Loading video…</div>}
              {meta && mode === 'gif' && (
                <KeyedCrop videoRef={videoRef} crop={crop} setCrop={setCrop} keys={keys} setKeys={setKeys} ease={ease} ratio={ratio} />
              )}
            </div>
            {stageNote && <div className="stage-note" role="alert">{stageNote}</div>}
            {meta && (
              <>
                <TrimBar
                  videoRef={videoRef}
                  duration={meta.duration}
                  start={start}
                  end={end}
                  setTrim={setTrim}
                  tall={mode === 'audio' && !!audioInfo}
                  marks={mode === 'gif' ? keys.map(k => k.t) : undefined}
                  strip={mode === 'audio' && spectrogram ? <Spectrogram image={spectrogram} /> : (
                    <div className="filmstrip">
                      {thumbs.map((src, i) => <img key={i} src={src} alt="" draggable={false} />)}
                    </div>
                  )}
                />
                <div className="transport">
                  <Tooltip label="Set start to playhead ( [ )"><button type="button" onClick={setIn}>⇤</button></Tooltip>
                  <Tooltip label="Back one frame ( , )"><button type="button" onClick={() => step(-1)}>‹</button></Tooltip>
                  <Tooltip label="Play / pause (space)">
                    <button type="button" className="play" onClick={togglePlay} disabled={noPreview}>{playing ? '❚❚' : '▶'}</button>
                  </Tooltip>
                  <Tooltip label="Forward one frame ( . )"><button type="button" onClick={() => step(1)}>›</button></Tooltip>
                  <Tooltip label="Set end to playhead ( ] )"><button type="button" onClick={setOut}>⇥</button></Tooltip>
                </div>
              </>
            )}
          </section>

          {file && (
            <section className="controls">
              {items.length > 1 ? (
                <Queue
                  rows={rows}
                  current={curId}
                  select={id => { const it = items.find(i => i.id === id); if (it && id !== curId) select(it) }}
                  remove={remove}
                  add={addVideos}
                  addFrom={<GooglePhotos label="+ Google Photos" onFiles={files => load(files, true)} />}
                  footer={outs.length > 1 && (
                    <>
                      {canShare(outFiles) && <button type="button" onClick={() => share(outFiles)}>Share all ({outs.length})</button>}
                      <button type="button" onClick={downloadAll}>Download all ({outs.length})</button>
                    </>
                  )}
                />
              ) : file && (
                <div className="input-info">
                  <Tooltip label={file.name}><span className="name">{file.name}</span></Tooltip>
                  <span>{item && detailOf(item)}</span>
                  {!gphotos && (
                    <Tooltip label="Add more videos, to convert together">
                      <button type="button" className="add" onClick={addVideos} aria-label="Add videos">+</button>
                    </Tooltip>
                  )}
                </div>
              )}
              {items.length === 1 && gphotos && (
                <div className="queue-actions">
                  <button type="button" onClick={addVideos}>+ Add videos</button>
                  <GooglePhotos label="+ Google Photos" onFiles={files => load(files, true)} />
                </div>
              )}
              <Segmented label="Make" value={mode} options={MODES} onChange={setMode} />
              {mode === 'gif' ? (
                <>
                  <div className="field">
                    <span className="field-label">Crop</span>
                    <div className="crop-row">
                      <Segmented value={aspect} options={ASPECTS} onChange={pickAspect} />
                      <Tooltip label="Reset crop to the full frame (and remove keyframes)">
                        <button type="button" className="reset" onClick={() => { setAspect('free'); setCrop(FULL); setKeys(() => []) }}>↺</button>
                      </Tooltip>
                    </div>
                  </div>
                  <div className="field">
                    <span className="field-label">Motion</span>
                    <div className="motion-row">
                      <KeyButton videoRef={videoRef} keys={keys} toggle={toggleKey} />
                      {keys.length > 1 && <Segmented value={ease} options={EASES} onChange={setEase} />}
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
                      <span className="frames">{plan.width}×{plan.height} · {plan.frames} frames · {plan.duration.toFixed(2)}s</span>
                      <Tooltip label="Estimated from a few sample frames, encoded with these settings">
                        <span className={`size${estimate.pending ? ' pending' : ''}`}>
                          {estimate.bytes !== null ? ` · ~${fmtBytes(estimate.bytes)}` : estimate.pending ? ' · estimating size…' : ''}
                        </span>
                      </Tooltip>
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
                <button type="button" className="make" onClick={run}>
                  {items.length > 1 ? `Make ${items.length} GIFs` : 'Make GIF'}
                </button>
              ) : (
                <button type="button" className="make" onClick={run} disabled={items.length > 1 ? !targets.length : !audioInfo}>
                  {items.length > 1 ? `Extract audio from ${targets.length} video${targets.length === 1 ? '' : 's'}` : 'Extract audio'}
                </button>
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
