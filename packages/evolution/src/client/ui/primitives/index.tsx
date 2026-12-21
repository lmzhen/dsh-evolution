import { useId, useState, type ReactNode } from 'react'
import { cx } from './cx.ts'

export { cx }
export { Button, type ButtonProps } from './Button.tsx'
export { Switch } from './Switch.tsx'

export type PillTone = 'ok' | 'warn' | 'danger' | 'neutral' | 'info' | 'outline'
export function Pill(props: { tone?: PillTone; size?: 'md' | 'lg'; className?: string; children: ReactNode; title?: string }): ReactNode {
  return <span className={cx('evo-pill', props.tone ?? 'neutral', props.size === 'lg' && 'evo-pill-lg', props.className)} data-tone={props.tone ?? 'neutral'} title={props.title}>{props.children}</span>
}
export function Spinner(props: { label: string }): ReactNode {
  return <span className="evo-loading" role="status"><span className="evo-spinner" aria-hidden="true" />{props.label}</span>
}
export function NoticeLine(props: { tone?: 'ok' | 'error' | 'info'; children?: ReactNode }): ReactNode {
  if (props.children === undefined || props.children === null) return null
  const cls = props.tone === 'error' ? 'danger' : props.tone === 'ok' ? 'ok' : ''
  return <div className={cx('evo-notice', cls)} role={props.tone === 'error' ? 'alert' : 'status'}>{props.children}</div>
}
export function Banner(props: { tone?: 'ok' | 'warn'; children: ReactNode }): ReactNode {
  return <div className={cx('evo-banner', props.tone === 'warn' && 'warn')} role="status"><div className="evo-banner-main"><span className="evo-ring" aria-hidden="true">{props.tone === 'warn' ? '!' : '✓'}</span>{props.children}</div></div>
}

export interface TabItem { readonly id: string; readonly label: ReactNode; readonly count?: number; readonly disabled?: boolean }
export function HeadTabs(props: { label: string; tabs: readonly TabItem[]; active: string; onSelect: (id: string) => void }): ReactNode {
  return (
    <div className="evo-head-tabs" role="tablist" aria-label={props.label}>
      {props.tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" aria-selected={tab.id === props.active} disabled={tab.disabled}
          className={cx('evo-head-tab', tab.id === props.active && 'is-active')} onClick={() => props.onSelect(tab.id)}>
          {tab.label}{tab.count !== undefined ? <span className="evo-count"> {tab.count}</span> : null}
        </button>
      ))}
    </div>
  )
}
export function QueueTabs(props: { label: string; tabs: readonly TabItem[]; active: string; onSelect: (id: string) => void }): ReactNode {
  return (
    <div className="evo-queue-tabs" role="tablist" aria-label={props.label}>
      {props.tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" aria-selected={tab.id === props.active} disabled={tab.disabled}
          className={cx('evo-queue-tab', tab.id === props.active && 'is-active')} onClick={() => props.onSelect(tab.id)}>
          {tab.label}<span className="evo-count">{tab.count ?? 0}</span>
        </button>
      ))}
    </div>
  )
}

export function TechDetails(props: { title?: string; children?: ReactNode; open?: boolean }): ReactNode {
  if (props.children === undefined || props.children === null) return null
  return <details className="evo-tech" open={props.open}><summary>{props.title ?? '技术详情'}</summary><div className="evo-tech-body">{props.children}</div></details>
}
export function RawDetails(props: { label: string; children: ReactNode }): ReactNode {
  return <details className="evo-raw-inline"><summary>{props.label}</summary><span className="evo-raw-body">{props.children}</span></details>
}
export function EmptyState(props: { glyph?: ReactNode; title: string; children?: ReactNode; actions?: ReactNode; meta?: ReactNode; guide?: { open: boolean; toggle: ReactNode; children: ReactNode } }): ReactNode {
  return (
    <div className="evo-empty">
      {props.glyph !== undefined ? <div className="evo-empty-glyph" aria-hidden="true">{props.glyph}</div> : null}
      <h3>{props.title}</h3>
      {props.children}
      {props.actions !== undefined ? <div className="evo-empty-actions">{props.actions}</div> : null}
      {props.guide !== undefined ? <div className={cx('evo-empty-guide', props.guide.open && 'is-shown')}>{props.guide.toggle}{props.guide.open ? props.guide.children : null}</div> : null}
      {props.meta !== undefined ? <div className="evo-empty-meta">{props.meta}</div> : null}
    </div>
  )
}

export interface StatItem {
  readonly key: string
  readonly label: ReactNode
  readonly value: ReactNode
  readonly hint?: ReactNode
  readonly openLabel?: ReactNode
  readonly ariaLabel?: string
  readonly onOpen?: () => void
  readonly wide?: boolean
  readonly stacked?: boolean
  /** Secondary text value (dates, paths, summaries): rendered at 13px/600 instead of the numeric 17px style. */
  readonly text?: boolean
  /** Monospace value (paths, identifiers). */
  readonly mono?: boolean
  readonly tone?: 'ok' | 'warn' | 'muted' | 'default'
}
export function StatRow(props: { items: readonly StatItem[]; label?: string }): ReactNode {
  return (
    <div className="evo-stat-row" role={props.label === undefined ? undefined : 'group'} aria-label={props.label}>
      {props.items.map((item) => {
        const valueCls = cx('evo-v', item.text === true && 'evo-text', item.mono === true && 'evo-mono', item.tone === 'warn' && 'is-warn', item.tone === 'ok' && 'is-ok', item.tone === 'muted' && 'is-muted')
        const inner = item.stacked ? (
          <>
            <div className="evo-stat-top"><span className="evo-k">{item.label}</span><span className={valueCls}>{item.value}</span></div>
            {item.hint !== undefined ? <p className="evo-stat-hint">{item.hint}</p> : null}
            {item.openLabel !== undefined ? <div className="evo-stat-open">{item.openLabel}</div> : null}
          </>
        ) : (
          <>
            <div><div className="evo-k">{item.label}</div>{item.hint !== undefined ? <p className="evo-stat-hint">{item.hint}</p> : null}</div>
            <span className={valueCls}>{item.value}</span>
          </>
        )
        const cls = cx('evo-stat', item.wide === true && 'is-wide', item.stacked === true && 'is-stacked', item.onOpen !== undefined && 'evo-stat-link')
        return item.onOpen !== undefined
          ? <button key={item.key} type="button" className={cls} aria-label={item.ariaLabel} onClick={item.onOpen}>{inner}</button>
          : <div key={item.key} className={cls}>{inner}</div>
      })}
    </div>
  )
}

export function Pager(props: { page: number; pages: number; onPrev: () => void; onNext: () => void; labelPrev: string; labelNext: string; summary?: ReactNode }): ReactNode {
  if (props.pages <= 1) return null
  return (
    <div className="evo-pager">
      <button type="button" className="evo-btn evo-btn-sm" disabled={props.page <= 1} onClick={props.onPrev}>{props.labelPrev}</button>
      <span className="evo-tiny" aria-live="polite">{props.summary ?? `${props.page} / ${props.pages}`}</span>
      <button type="button" className="evo-btn evo-btn-sm" disabled={props.page >= props.pages} onClick={props.onNext}>{props.labelNext}</button>
    </div>
  )
}

export function CopyButton(props: { label: string; copiedLabel: string; failedLabel: string; text: string }): ReactNode {
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle')
  return (
    <span>
      <button type="button" className="evo-btn evo-btn-sm" onClick={() => {
        const clip = (globalThis as { navigator?: { clipboard?: { writeText?(t: string): Promise<void> } } }).navigator?.clipboard
        if (clip?.writeText === undefined) { setState('fail'); return }
        void clip.writeText(props.text).then(() => setState('ok'), () => setState('fail'))
      }}>{props.label}</button>
      {state !== 'idle' ? <span className={cx('evo-tiny', state === 'ok' && 'evo-ok')} role="status" aria-live="polite"> {state === 'ok' ? props.copiedLabel : props.failedLabel}</span> : null}
    </span>
  )
}

export function PctBar(props: { label: string; value: number; max: number }): ReactNode {
  const pct = props.max > 0 ? Math.max(0, Math.min(100, Math.round((props.value / props.max) * 100))) : 0
  return (
    <div className="evo-meter-row">
      <span className="evo-meter-label">{props.label}</span>
      <div className="evo-meter" role="progressbar" aria-label={props.label} aria-valuemin={0} aria-valuemax={props.max} aria-valuenow={props.value}><i style={{ width: pct + '%' }} /></div>
      <span className="evo-meter-value">{pct}%</span>
    </div>
  )
}

export function useToggleId(): string { return useId().replace(/:/g, '') }

export type GlyphKind = 'check' | 'spark' | 'chat' | 'doc' | 'doc-plus' | 'folder-plus' | 'pulse' | 'info' | 'search' | 'arrow'
export function Glyph(props: { kind: GlyphKind }): ReactNode {
  const common = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true }
  switch (props.kind) {
    case 'check': return <svg {...common}><path d="M5 12.5 9.6 17 19 7" /></svg>
    case 'spark': return <svg {...common}><path d="M12 3.5 13.8 9l5.7 1.8-5.7 1.8L12 18.5l-1.8-5.9L4.5 10.8 10.2 9 12 3.5Z" /><path d="M18.5 16.2 19.2 18l1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" /></svg>
    case 'chat': return <svg {...common}><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7A2.5 2.5 0 0 1 17.5 16H10l-4.5 3.5V16H6.5A2.5 2.5 0 0 1 4 13.5v-7z" /></svg>
    case 'doc': return <svg {...common}><path d="M6 3.5h8l4 4V20.5H6z" /><path d="M14 3.5v4h4M9 12h6M9 16h6" /></svg>
    case 'doc-plus': return <svg {...common}><path d="M7 4.5h5l4 4v11H7z" /><path d="M12 4.5v4h4M10 13h5M12.5 10.5v5" /></svg>
    case 'folder-plus': return <svg {...common}><path d="M3.5 6.5h6l1.8 2h9.2v9.2a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8V6.5Z" /><path d="M12 11v4M10 13h4" /></svg>
    case 'pulse': return <svg {...common}><path d="M3.5 12h4l1.6-4 2.8 8 1.8-4h6.8" /><path d="M4.5 18.5h15" /></svg>
    case 'search': return <svg {...common}><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg>
    case 'arrow': return <svg {...common}><path d="M5 12h14M13 6l6 6-6 6" /></svg>
    default: return <svg {...common}><circle cx="12" cy="12" r="8.5" /><path d="M12 10.5v5M12 7.8v.2" /></svg>
  }
}
