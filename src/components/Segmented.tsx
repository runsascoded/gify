import type { ReactNode } from 'react'
import Tooltip from './Tooltip'

/** `name`: the accessible name, when `label` is only a glyph. */
export type Option<T> = { value: T, label: ReactNode, name?: string, tip?: ReactNode, disabled?: boolean }

/** A row of mutually exclusive buttons: one tap per choice, no dropdown. */
export default function Segmented<T extends string | number | boolean>({ label, value, options, onChange }: {
  label?: ReactNode
  value: T
  options: Option<T>[]
  onChange: (v: T) => void
}) {
  const group = (
    <div className="segmented" role="radiogroup" aria-label={typeof label === 'string' ? label : undefined}>
      {options.map(o => {
        const btn = (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            aria-label={o.name}
            className={o.value === value ? 'on' : undefined}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        )
        return o.tip ? <Tooltip key={String(o.value)} label={o.tip}>{btn}</Tooltip> : btn
      })}
    </div>
  )
  if (label === undefined) return group
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {group}
    </div>
  )
}
