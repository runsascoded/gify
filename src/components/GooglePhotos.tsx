import { useSyncExternalStore } from 'react'
import { fmtBytes } from '../lib/format'
import { enabled, pickFromGooglePhotos, type Status } from '../lib/gphotos'

// One pick at a time, app-wide, and it outlives the button that started it (picking from the empty page swaps in the
// editor, with its own button): so its state lives here, not in a component.
type State = { status: Status | null, note: string | null }
let state: State = { status: null, note: null }
let abort: AbortController | null = null
const listeners = new Set<() => void>()
const set = (s: Partial<State>) => {
  state = { ...state, ...s }
  listeners.forEach(l => l())
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

async function start(onFiles: (files: File[]) => void) {
  const ctl = new AbortController()
  abort = ctl
  set({ note: null })
  try {
    const { files, skipped } = await pickFromGooglePhotos(status => set({ status }), ctl.signal)
    if (skipped) set({ note: `Skipped ${skipped} that ${skipped === 1 ? 'isn’t a video (or is' : 'aren’t videos (or are'} still processing)` })
    if (files.length) onFiles(files)
  } catch (e) {
    if (!ctl.signal.aborted) set({ note: e instanceof Error ? e.message : String(e) })
  } finally {
    set({ status: null })
    abort = null
  }
}

function describe(s: Status) {
  switch (s.step) {
    case 'auth': return 'Signing in to Google…'
    case 'pick': return 'Pick videos in Google Photos…'
    case 'download': {
      const of = s.n > 1 ? ` ${s.i + 1} of ${s.n}` : ''
      const amount = s.total ? `${Math.round(s.loaded / s.total * 100)}%` : fmtBytes(s.loaded)
      return `Downloading${of} · ${amount}`
    }
  }
}

/** "From Google Photos": pick in Google's picker window, then the videos download into the app. */
export default function GooglePhotos({ onFiles, label = 'From Google Photos' }: {
  onFiles: (files: File[]) => void
  label?: string
}) {
  const { status, note } = useSyncExternalStore(subscribe, () => state)
  if (!enabled) return null
  return (
    <div className="gphotos">
      <button type="button" className="gphotos-pick" onClick={() => start(onFiles)} disabled={status !== null}>
        {status ? describe(status) : label}
      </button>
      {status && <button type="button" className="gphotos-cancel" onClick={() => abort?.abort()}>Cancel</button>}
      {note && <span className="gphotos-note" role="status">{note}</span>}
    </div>
  )
}
