import type { ReactNode } from 'react'
import Tooltip from './Tooltip'

export type Row = {
  id: number
  name: string
  /** Size, duration, dims: whatever's known. */
  detail: string
  /** Output size, "no audio", "queued", a percentage, …. */
  status?: ReactNode
  /** Whether `status` describes an output made with other settings than the current ones. */
  stale?: boolean
  error?: string
  /** 0–1 while this one is being made. */
  progress?: number
  /** Its output, made with the current settings: a download link. */
  download?: { url: string, name: string }
  /** Make its output, then download it; absent when there's nothing to make (or it's queued / being made). */
  make?: { run: () => void, label: string }
  /** Stop making it, or take it out of the queue. */
  cancel?: () => void
}

/** The files being converted: pick one to edit (trim, crop) and see its result; make or download each. */
export default function Queue({ rows, current, select, remove, add, addFrom }: {
  rows: Row[]
  current: number | null
  select: (id: number) => void
  remove: (id: number) => void
  add: () => void
  /** Other places to add files from. */
  addFrom?: ReactNode
}) {
  return (
    <div className="queue">
      <ol>
        {rows.map(r => (
          <li key={r.id} className={r.id === current ? 'on' : undefined}>
            <button type="button" className="pick" onClick={() => select(r.id)} aria-current={r.id === current}>
              <span className="name">{r.name}</span>
              <span className="detail">{r.detail}</span>
            </button>
            {r.error ? (
              <Tooltip label={r.error} openOnClick><span className="status error">⚠</span></Tooltip>
            ) : (
              <span className={`status${r.stale ? ' stale' : ''}`}>{r.status}</span>
            )}
            {r.cancel ? (
              <button type="button" className="act" onClick={r.cancel} aria-label={`Stop ${r.name}`}>■</button>
            ) : r.download ? (
              <Tooltip label={`Download ${r.download.name}`}>
                <a className="act button" href={r.download.url} download={r.download.name} aria-label={`Download ${r.download.name}`}>⬇</a>
              </Tooltip>
            ) : r.make && (
              <Tooltip label={r.make.label}>
                <button type="button" className="act" onClick={r.make.run} aria-label={r.make.label}>⬇</button>
              </Tooltip>
            )}
            <button type="button" className="remove" onClick={() => remove(r.id)} aria-label={`Remove ${r.name}`}>×</button>
            {r.progress !== undefined && <div className="row-bar" style={{ width: `${Math.round(r.progress * 100)}%` }} />}
          </li>
        ))}
      </ol>
      <div className="queue-actions">
        <button type="button" onClick={add}>+ Add files</button>
        {addFrom}
      </div>
    </div>
  )
}
