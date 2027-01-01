import { useEffect, useState } from 'react'
import type { SpectrogramMsg, SpectrogramRequest } from './spectrogram.worker'

export const COLS = 1024
export const ROWS = 96

export type SpectrogramImage = { rgba: Uint8ClampedArray, cols: number, rows: number, done: boolean, ms: number }

/**
 * The audio track's spectrogram, across the whole video (`duration` seconds, matching the trim bar), computed in a
 * worker once `enabled`, and filled in progressively. null until there's something to show, or if there's no audio.
 */
export function useSpectrogram(file: File | null, duration: number | null, enabled: boolean): SpectrogramImage | null {
  const [state, setState] = useState<{ file: File, image: SpectrogramImage } | null>(null)
  const have = state?.file === file && state.image.done
  useEffect(() => {
    if (!file || !duration || !enabled || have) return
    const worker = new Worker(new URL('./spectrogram.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }: MessageEvent<SpectrogramMsg>) => {
      if (data.type === 'image') setState({ file, image: { rgba: data.rgba, cols: COLS, rows: ROWS, done: data.done, ms: data.ms } })
      else if (data.type === 'error') console.warn('Spectrogram failed:', data.message)
      if (data.type !== 'image' || data.done) worker.terminate()
    }
    worker.postMessage({ file, duration, cols: COLS, rows: ROWS } satisfies SpectrogramRequest)
    return () => worker.terminate()
  }, [file, duration, enabled, have])
  return state?.file === file ? state.image : null
}
