import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { fmtTime } from '../lib/format'
import { segmentAt } from '../lib/keyframes'

const { max, min } = Math

// Minimum trim length, in seconds.
const MIN_LEN = 0.1

type Drag = 'start' | 'end' | 'scrub'

/** A strip (filmstrip, spectrogram) with draggable in/out handles and a playhead; tapping or dragging it scrubs. */
export default function TrimBar({ videoRef, duration, start, end, setTrim, strip, tall, marks = [] }: {
  videoRef: RefObject<HTMLVideoElement | null>
  duration: number
  start: number
  end: number
  setTrim: (start: number, end: number) => void
  strip: ReactNode
  /** Taller, for a spectrogram. */
  tall?: boolean
  /**
   * Keyframe times, in order: shown as diamonds, which jump the playhead there. With three or more, the stretch between
   * two that the playhead is in (whose ease the Motion row sets) is tinted.
   */
  marks?: number[]
}) {
  const track = useRef<HTMLDivElement>(null)
  const playhead = useRef<HTMLDivElement>(null)
  const segment = useRef<HTMLDivElement>(null)
  // The latest marks, for the per-frame loop below.
  const marksRef = useRef(marks)
  useEffect(() => { marksRef.current = marks })
  const drag = useRef<{ kind: Drag, wasPlaying: boolean } | null>(null)

  // The playhead (and the tinted stretch) follow the video every frame by mutating style directly, so playback doesn't
  // re-render React.
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    let raf = 0
    const tick = () => {
      const t = video.currentTime
      if (playhead.current) playhead.current.style.left = `${(t / duration) * 100}%`
      const seg = segment.current
      if (seg) {
        const marks = marksRef.current
        const i = segmentAt(marks, t)
        seg.style.left = `${(marks[i] / duration) * 100}%`
        seg.style.width = `${((marks[i + 1] - marks[i]) / duration) * 100}%`
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [videoRef, duration])

  const timeAt = (e: ReactPointerEvent) => {
    const r = track.current!.getBoundingClientRect()
    return max(0, min(duration, ((e.clientX - r.left) / r.width) * duration))
  }

  const apply = (kind: Drag, t: number) => {
    const video = videoRef.current
    if (!video) return
    if (kind === 'start') {
      const s = min(t, end - MIN_LEN)
      setTrim(max(0, s), end)
      video.currentTime = max(0, s)
    } else if (kind === 'end') {
      const en = max(t, start + MIN_LEN)
      setTrim(start, min(duration, en))
      video.currentTime = min(duration, en)
    } else {
      video.currentTime = t
    }
  }

  const down = (kind: Drag, e: ReactPointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    const video = videoRef.current
    if (!video) return
    drag.current = { kind, wasPlaying: !video.paused }
    video.pause()
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    apply(kind, timeAt(e))
  }

  const move = (e: ReactPointerEvent) => {
    if (drag.current) apply(drag.current.kind, timeAt(e))
  }

  const up = () => {
    const d = drag.current
    drag.current = null
    const video = videoRef.current
    if (!d || !video) return
    if (d.kind !== 'scrub') video.currentTime = start
    if (d.wasPlaying) void video.play()
  }

  const pct = (t: number) => `${(t / duration) * 100}%`
  return (
    <div className={`trim${tall ? ' tall' : ''}`}>
      <div className="trim-track" ref={track} onPointerDown={e => down('scrub', e)} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {strip}
        <div className="shade" style={{ left: 0, width: pct(start) }} />
        <div className="shade" style={{ left: pct(end), right: 0 }} />
        <div className="sel" style={{ left: pct(start), width: pct(end - start) }} />
        {marks.length > 2 && <div className="key-seg" ref={segment} />}
        <div className="playhead" ref={playhead} />
        {marks.map(t => (
          <button
            key={t}
            type="button"
            className="key-mark"
            style={{ left: pct(t) }}
            aria-label={`Keyframe at ${fmtTime(t)}`}
            onPointerDown={e => {
              e.stopPropagation()
              const video = videoRef.current
              if (!video) return
              video.pause()
              video.currentTime = t
            }}
          />
        ))}
        <div className="trim-handle start" style={{ left: pct(start) }} onPointerDown={e => down('start', e)} aria-label="Trim start" />
        <div className="trim-handle end" style={{ left: pct(end) }} onPointerDown={e => down('end', e)} aria-label="Trim end" />
      </div>
      <div className="trim-times">
        <span>{fmtTime(start)}</span>
        <span className="len">{(end - start).toFixed(2)}s</span>
        <span>{fmtTime(end)}</span>
      </div>
    </div>
  )
}
