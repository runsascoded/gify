import type { ReactNode } from 'react'
import Tooltip from './Tooltip'

export type Row = {
  id: number
  name: string
  /** Size, duration, dims: whatever's known. */
  detail: string
  /** Progress, output size, "no audio", …. */
  status?: ReactNode
  error?: string
}

/** The videos being converted together: pick one to edit (trim, crop) and see its result. */
export default function Queue({ rows, current, select, remove, add, addFrom, footer }: {
  rows: Row[]
  current: number | null
  select: (id: number) => void
  remove: (id: number) => void
  add: () => void
  /** Other places to add videos from. */
  addFrom?: ReactNode
  footer?: ReactNode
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
              <span className="status">{r.status}</span>
            )}
            <button type="button" className="remove" onClick={() => remove(r.id)} aria-label={`Remove ${r.name}`}>×</button>
          </li>
        ))}
      </ol>
      <div className="queue-actions">
        <button type="button" onClick={add}>+ Add videos</button>
        {addFrom}
        {footer}
      </div>
    </div>
  )
}
