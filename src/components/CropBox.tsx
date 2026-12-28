import { useRef, type PointerEvent as ReactPointerEvent } from 'react'
import type { Crop } from '../lib/geometry'

const { abs, max, min } = Math

type Corner = 'nw' | 'ne' | 'sw' | 'se'
type Mode = 'move' | Corner

const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se']
// Minimum crop side, as a fraction of the video's side.
const MIN = 0.05

const clamp = (v: number, lo: number, hi: number) => max(lo, min(hi, v))

/**
 * Draggable crop rectangle over the video. `ratio` locks the aspect, in normalized units (crop `w / h`,
 * i.e. the pixel aspect divided by the video's).
 */
export default function CropBox({ crop, setCrop, ratio, onDragStart }: {
  crop: Crop
  setCrop: (c: Crop) => void
  ratio: number | null
  onDragStart?: () => void
}) {
  const layer = useRef<HTMLDivElement>(null)
  const drag = useRef<{ mode: Mode, x0: number, y0: number, crop: Crop } | null>(null)

  const down = (mode: Mode, e: ReactPointerEvent) => {
    e.stopPropagation()
    e.preventDefault()
    const rect = layer.current!.getBoundingClientRect()
    onDragStart?.()
    drag.current = { mode, x0: e.clientX / rect.width, y0: e.clientY / rect.height, crop }
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
  }

  const move = (e: ReactPointerEvent) => {
    const d = drag.current
    if (!d) return
    const rect = layer.current!.getBoundingClientRect()
    const dx = e.clientX / rect.width - d.x0
    const dy = e.clientY / rect.height - d.y0
    const c = d.crop
    if (d.mode === 'move') {
      setCrop({ ...c, x: clamp(c.x + dx, 0, 1 - c.w), y: clamp(c.y + dy, 0, 1 - c.h) })
      return
    }
    // Resize: the opposite corner stays put; the dragged corner follows the pointer (relative to where
    // it started, so it doesn't jump), clamped to the video.
    const west = d.mode[1] === 'w'
    const north = d.mode[0] === 'n'
    const ax = west ? c.x + c.w : c.x
    const ay = north ? c.y + c.h : c.y
    const px = clamp((west ? c.x : c.x + c.w) + dx, 0, 1)
    const py = clamp((north ? c.y : c.y + c.h) + dy, 0, 1)
    let w = max(MIN, abs(px - ax))
    let h = max(MIN, abs(py - ay))
    if (ratio) {
      // Shrink whichever side overshoots the ratio; shrinking keeps the corner inside the video.
      if (w / h > ratio) w = h * ratio
      else h = w / ratio
    }
    w = min(w, west ? ax : 1 - ax)
    h = min(h, north ? ay : 1 - ay)
    setCrop({ x: west ? ax - w : ax, y: north ? ay - h : ay, w, h })
  }

  const up = () => { drag.current = null }

  const full = crop.x === 0 && crop.y === 0 && crop.w === 1 && crop.h === 1
  return (
    <div className={`crop-layer${full ? ' full' : ''}`} ref={layer} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div
        className="crop-box"
        style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
        onPointerDown={e => down('move', e)}
      >
        <div className="thirds" />
        {CORNERS.map(c => <div key={c} className={`handle ${c}`} onPointerDown={e => down(c, e)} />)}
      </div>
    </div>
  )
}
