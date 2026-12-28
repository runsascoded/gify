import { useEffect, useState, type RefObject } from 'react'

/**
 * The video's current time, tracked every animation frame while `enabled`. Re-renders only the component using it
 * (and only when the time changes), so keep that component small.
 */
export function usePlayhead(videoRef: RefObject<HTMLVideoElement | null>, enabled = true): number {
  const [t, setT] = useState(0)
  useEffect(() => {
    const video = videoRef.current
    if (!enabled || !video) return
    let raf = 0
    const tick = () => {
      setT(video.currentTime)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [videoRef, enabled])
  return t
}
