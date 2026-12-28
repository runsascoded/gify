import { useEffect, useRef, type RefObject } from 'react'

/** Stands in for a video this browser can't play: the filmstrip thumbnail at the playhead. */
export default function Poster({ videoRef, thumbs, duration }: {
  videoRef: RefObject<HTMLVideoElement | null>
  thumbs: string[]
  duration: number
}) {
  const img = useRef<HTMLImageElement>(null)
  // Follows the playhead (scrubbing, stepping) every frame, without re-rendering React.
  useEffect(() => {
    const video = videoRef.current
    if (!video || !thumbs.length) return
    let shown = -1
    let raf = 0
    const tick = () => {
      // Thumbnail `i` is centered in the `i`th of `thumbs.length` equal spans.
      const i = Math.max(0, Math.min(thumbs.length - 1, Math.floor(video.currentTime / duration * thumbs.length)))
      if (i !== shown && img.current) {
        img.current.src = thumbs[i]
        shown = i
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [videoRef, thumbs, duration])
  return thumbs.length ? <img ref={img} className="poster" alt="" draggable={false} /> : null
}
