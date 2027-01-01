import { useCallback, useState } from 'react'
import type { AudioFormat } from './audio'
import type { Dither } from './dither'
import type { Direction } from './timing'

/** Output settings: they're about how you like your GIFs (and audio), not about one clip, so they persist across visits. */
export type Settings = {
  /** Max long side in px; 0 = original. */
  size: number
  fps: number
  speed: number
  colors: number
  dither: Dither
  lossy: number
  loop: boolean
  direction: Direction
  audioFormat: AudioFormat
  /** Audio mode: preview playback speed (pitch kept). Doesn't affect the file. */
  listenSpeed: number
  /** Audio mode: the file's tempo (pitch kept). */
  audioSpeed: number
  /** Download each file as soon as it's made. */
  autoSave: boolean
}

export const DEFAULTS: Settings = {
  size: 480,
  fps: 15,
  speed: 1,
  colors: 256,
  dither: 'pattern',
  lossy: 8,
  loop: true,
  direction: 'forward',
  audioFormat: 'm4a',
  listenSpeed: 1,
  audioSpeed: 1,
  autoSave: false,
}

const KEY = 'gify:settings'

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return DEFAULTS
    const saved = JSON.parse(raw) as Partial<Settings>
    // Keep only known keys whose saved type matches the default's.
    const out = { ...DEFAULTS }
    for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
      if (typeof saved[k] === typeof DEFAULTS[k]) (out as Record<string, unknown>)[k] = saved[k]
    }
    return out
  } catch {
    // Corrupt JSON or storage disabled (private mode): fall back to defaults.
    return DEFAULTS
  }
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const [settings, setSettings] = useState(load)
  const update = useCallback((patch: Partial<Settings>) => {
    setSettings(prev => {
      const next = { ...prev, ...patch }
      try {
        localStorage.setItem(KEY, JSON.stringify(next))
      } catch {
        // Storage disabled: settings just won't persist.
      }
      return next
    })
  }, [])
  return [settings, update]
}
