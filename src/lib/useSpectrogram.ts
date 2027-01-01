import { useCallback, useEffect, useSyncExternalStore } from 'react'
import type { SpectrogramMsg, SpectrogramRequest } from './spectrogram.worker'

export const COLS = 1024
export const ROWS = 96

export type SpectrogramImage = { rgba: Uint8ClampedArray, cols: number, rows: number, done: boolean, ms: number }

/**
 * Spectrograms by file, app-wide: each is computed once (in its own worker, filled in progressively), and keeps going
 * when another file is shown, so switching back finds it further along, or done.
 */
type Entry = { image: SpectrogramImage | null, worker: Worker | null }
const entries = new Map<File, Entry>()
const listeners = new Map<File, Set<() => void>>()
const emit = (file: File) => listeners.get(file)?.forEach(l => l())

function start(file: File, duration: number) {
  if (entries.has(file)) return
  const worker = new Worker(new URL('./spectrogram.worker.ts', import.meta.url), { type: 'module' })
  const entry: Entry = { image: null, worker }
  entries.set(file, entry)
  const stop = () => {
    worker.terminate()
    entry.worker = null
  }
  worker.onmessage = ({ data }: MessageEvent<SpectrogramMsg>) => {
    if (data.type === 'image') {
      entry.image = { rgba: data.rgba, cols: COLS, rows: ROWS, done: data.done, ms: data.ms }
      emit(file)
    } else if (data.type === 'error') console.warn('Spectrogram failed:', data.message)
    if (data.type !== 'image' || data.done) stop()
  }
  worker.onerror = e => {
    console.warn('Spectrogram worker failed:', e.message)
    stop()
  }
  worker.postMessage({ file, duration, cols: COLS, rows: ROWS } satisfies SpectrogramRequest)
}

/** Stop computing `file`'s spectrogram (if it still is), and forget it. */
export function dropSpectrogram(file: File) {
  entries.get(file)?.worker?.terminate()
  entries.delete(file)
  emit(file)
}

/**
 * The audio track's spectrogram, across the whole file (`duration` seconds, matching the trim bar), computed once
 * `enabled`. null until there's something to show, or if there's no audio.
 */
export function useSpectrogram(file: File | null, duration: number | null, enabled: boolean): SpectrogramImage | null {
  useEffect(() => {
    if (file && duration && enabled) start(file, duration)
  }, [file, duration, enabled])
  const subscribe = useCallback((l: () => void) => {
    if (!file) return () => {}
    const ls = listeners.get(file) ?? new Set()
    listeners.set(file, ls)
    ls.add(l)
    return () => {
      ls.delete(l)
      if (!ls.size) listeners.delete(file)
    }
  }, [file])
  return useSyncExternalStore(subscribe, () => (file && entries.get(file)?.image) ?? null)
}
