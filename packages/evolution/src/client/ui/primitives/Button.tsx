import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cx } from './cx.ts'

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  readonly type?: 'button' | 'submit' | 'reset'
  readonly variant?: 'default' | 'accent' | 'ink' | 'ghost'
  readonly size?: 'md' | 'sm'
  readonly loading?: boolean
  readonly icon?: ReactNode
}
export function Button({ variant = 'default', size = 'md', loading = false, icon, className, children, disabled, type, ...rest }: ButtonProps): ReactNode {
  return (
    <button {...rest} type={type ?? 'button'} disabled={disabled === true || loading} aria-busy={loading ? 'true' : undefined}
      className={cx('evo-btn', size === 'sm' && 'evo-btn-sm', variant === 'accent' && 'evo-btn-accent', variant === 'ink' && 'evo-btn-ink', variant === 'ghost' && 'evo-btn-ghost', className)}>
      {loading ? <span className="evo-spinner" aria-hidden="true" /> : icon}{children}
    </button>
  )
}
