import type { ReactNode } from 'react'

export function Switch(props: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean; title?: string; describedBy?: string; id?: string }): ReactNode {
  const { checked, onChange, label, disabled = false } = props
  return (
    <button id={props.id} type="button" role="switch" aria-checked={checked} aria-label={label} aria-describedby={props.describedBy}
      title={props.title} disabled={disabled} className="evo-switch" onClick={() => { if (!disabled) onChange(!checked) }}><span className="evo-sr-only">{label}</span></button>
  )
}
