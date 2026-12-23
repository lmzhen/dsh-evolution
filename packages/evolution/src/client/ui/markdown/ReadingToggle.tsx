import type { ReactNode } from 'react'

/** Two-option reading-mode control: real buttons, explicit pressed state, no motion. */
export function ReadingToggle<T extends string>(props: {
  readonly label: string
  readonly value: T
  readonly options: readonly { readonly value: T; readonly label: string }[]
  readonly onChange: (value: T) => void
}): ReactNode {
  return (
    <div className="evo-reading-toggle" role="group" aria-label={props.label}>
      {props.options.map((option) => (
        <button key={option.value} type="button" className={'evo-reading-option' + (props.value === option.value ? ' is-active' : '')} aria-pressed={props.value === option.value} onClick={() => props.onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  )
}
