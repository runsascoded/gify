import { useEffect, useState } from 'react'
import { exactSource } from './source'

const THUMB_HEIGHT = 72

/** Evenly spaced thumbnails (JPEG data URLs) across the video, for the trim bar. Best-effort: [] on failure. */
export function useFilmstrip(file: File | null, count: number): string[] {
  const [state, setState] = useState<{ file: File, thumbs: string[] } | null>(null)
  useEffect(() => {
    if (!file || !count) return
    let cancelled = false
    ;(async () => {
      // Loaded on first use, so the initial page (just a file picker) stays small.
      const { ALL_FORMATS, CanvasSink, CustomSource, Input } = await import('mediabunny')
      const input = new Input({ source: exactSource(CustomSource, file), formats: ALL_FORMATS })
      try {
        const track = await input.getPrimaryVideoTrack()
        if (!track || !await track.canDecode()) return
        const t0 = await track.getFirstTimestamp()
        const t1 = await track.computeDuration()
        const sink = new CanvasSink(track, { height: THUMB_HEIGHT })
        const times = Array.from({ length: count }, (_, i) => t0 + (t1 - t0) * (i + 0.5) / count)
        const thumbs: string[] = []
        for await (const w of sink.canvasesAtTimestamps(times)) {
          if (cancelled) return
          if (w) thumbs.push((w.canvas as HTMLCanvasElement).toDataURL('image/jpeg', 0.7))
        }
        if (!cancelled) setState({ file, thumbs })
      } finally {
        input.dispose()
      }
    })().catch(e => console.warn('Filmstrip failed:', e))
    return () => { cancelled = true }
  }, [file, count])
  return state?.file === file ? state.thumbs : []
}
