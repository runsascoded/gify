import { useEffect, useState } from 'react'
import { estimateGif, type EncodeOptions } from './encode'

// Settings (crop drags especially) change in bursts; estimate once they settle.
const DEBOUNCE_MS = 400

export type GifEstimate = {
  /** Bytes: for the current settings, or (while `pending`) the last ones; null if none yet or it failed. */
  bytes: number | null
  /** Whether an estimate for the current settings is still on its way. */
  pending: boolean
}

/** Estimated GIF size for `file` with `opts`, recomputed (in a worker) as they change; off while `opts` is null. */
export function useGifEstimate(file: File | null, opts: EncodeOptions | null): GifEstimate {
  const key = file && opts ? JSON.stringify(opts) : null
  const [state, setState] = useState<{ file: File, key: string, bytes: number | null } | null>(null)
  useEffect(() => {
    if (!file || !key) return
    let cancel = () => {}
    const timer = setTimeout(() => {
      const job = estimateGif(file, JSON.parse(key) as EncodeOptions)
      cancel = job.cancel
      job.result.then(
        bytes => setState({ file, key, bytes }),
        (e: Error) => {
          console.warn('GIF size estimate failed:', e)
          setState({ file, key, bytes: null })
        },
      )
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      cancel()
    }
  }, [file, key])
  const same = state?.file === file
  return { bytes: same ? state.bytes : null, pending: !same || state.key !== key }
}
