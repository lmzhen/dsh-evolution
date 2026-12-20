/**
 * Shared presentational primitives for the workbench views: failure block, empty state, notice
 * line, badges, tabs, pager, copy button, diff/preview renderers and the view head. Everything
 * renders through `createElement` with the platform's token CSS classes; no data fetching here.
 */
import { createElement, useState, type ReactNode } from 'react'
import type { FileDiff } from '../../shared/contract.ts'
import type { Failure } from '../errors.ts'
import { describeFailure } from '../errors.ts'
import { previewFileBlock, type DiffBlock } from '../format.ts'
import { humanizeKey, translate, tryKey, type Translate } from '../i18n/index.ts'
import type { Lang } from '../i18n/rows.ts'
import type { Notice } from '../context.ts'

/** Join class names, skipping empty entries. */
export function cx(...parts: readonly (string | false | null | undefined)[]): string {
  return parts.filter((part): part is string => typeof part === 'string' && part !== '').join(' ')
}

export { humanizeKey, tryKey }

/** Loading sentence for a first read. */
export function Spinner(props: { readonly t: Translate; readonly label?: string }): ReactNode {
  return createElement('p', { className: 'evo-muted evo-loading', role: 'status' }, props.label ?? props.t('common.loading'))
}

export interface FailureBlockProps {
  readonly t: Translate
  readonly lang: Lang
  readonly failure: Failure
  readonly mode?: 'load' | 'action'
  readonly onRetry?: () => void
  readonly retryLabel?: string
  readonly retryBusy?: boolean
  /** Extra localized hint shown under the sentence (e.g. "this service isn't wired up yet"). */
  readonly hint?: string
}

/** The one failure rendering used by every view: localized title, message, code, detail and retry. */
export function FailureBlock(props: FailureBlockProps): ReactNode {
  const text = describeFailure(props.lang, props.failure, props.mode ?? 'load')
  return createElement('div', { className: 'evo-failure', role: 'alert' },
    createElement('p', { className: 'evo-failure-title' }, text.title),
    createElement('p', { className: 'evo-failure-message' }, text.message),
    text.code === undefined ? null : createElement('p', { className: 'evo-muted evo-small' }, text.code),
    text.detail === undefined ? null : createElement('p', { className: 'evo-muted evo-small' }, text.detail),
    props.hint === undefined ? null : createElement('p', { className: 'evo-muted' }, props.hint),
    props.onRetry === undefined ? null : createElement('button', {
      type: 'button', className: 'evo-btn', disabled: props.retryBusy === true, onClick: props.onRetry,
    }, props.retryBusy === true ? props.t('common.loading') : (props.retryLabel ?? props.t('common.retry'))),
  )
}

export interface EmptyAction {
  readonly label: string
  readonly onClick: () => void
  readonly busy?: boolean
}

export interface EmptyStateProps {
  readonly title: string
  readonly hint?: string
  readonly action?: EmptyAction
  readonly secondary?: EmptyAction
}

/** Empty state: its own phase, never shown when a read failed. */
export function EmptyState(props: EmptyStateProps): ReactNode {
  return createElement('div', { className: 'evo-empty' },
    createElement('p', { className: 'evo-empty-title' }, props.title),
    props.hint === undefined ? null : createElement('p', { className: 'evo-muted' }, props.hint),
    props.action === undefined && props.secondary === undefined ? null : createElement('div', { className: 'evo-actions' },
      props.action === undefined ? null : createElement('button', { type: 'button', className: 'evo-btn evo-btn-primary', disabled: props.action.busy === true, onClick: props.action.onClick }, props.action.busy === true ? props.secondary?.label ?? props.action.label : props.action.label),
      props.secondary === undefined ? null : createElement('button', { type: 'button', className: 'evo-btn', onClick: props.secondary.onClick }, props.secondary.label),
    ),
  )
}

/** One action result line (`role=status`): a short success sentence or a localized error sentence. */
export function NoticeLine(props: { readonly notice: Notice | null; readonly t: Translate }): ReactNode {
  if (props.notice === null) return null
  return createElement('p', {
    className: cx('evo-notice', props.notice.tone === 'error' ? 'evo-notice-error' : 'evo-notice-ok'),
    role: 'status',
  }, props.notice.tone === 'error' ? props.notice.text : props.notice.text)
}

export type Tone = 'ok' | 'warn' | 'error' | 'unknown' | 'info' | 'neutral'

/** Small state chip. */
export function Badge(props: { readonly tone?: Tone; readonly children?: ReactNode }): ReactNode {
  return createElement('span', { className: 'evo-badge', 'data-tone': props.tone ?? 'neutral' }, props.children)
}

/** Section card with optional heading, hint and header actions. */
export function Card(props: {
  readonly title?: ReactNode
  readonly hint?: ReactNode
  readonly actions?: ReactNode
  readonly children?: ReactNode
  readonly className?: string
  readonly role?: string
}): ReactNode {
  return createElement('section', { className: cx('evo-card', props.className), role: props.role },
    props.title === undefined && props.actions === undefined ? null : createElement('div', { className: 'evo-card-head' },
      createElement('div', null,
        props.title === undefined ? null : createElement('h3', { className: 'evo-card-title' }, props.title),
        props.hint === undefined ? null : createElement('p', { className: 'evo-muted evo-card-hint' }, props.hint),
      ),
      props.actions === undefined ? null : createElement('div', { className: 'evo-actions' }, props.actions),
    ),
    props.children,
  )
}

/** View heading: title, one-paragraph lede and optional actions (refresh / run buttons). */
export function ViewHead(props: { readonly title: string; readonly lede?: string; readonly actions?: ReactNode }): ReactNode {
  return createElement('header', { className: 'evo-view-head' },
    createElement('div', { className: 'evo-view-head-copy' },
      createElement('h2', { className: 'evo-view-title' }, props.title),
      props.lede === undefined ? null : createElement('p', { className: 'evo-view-lede' }, props.lede),
    ),
    props.actions === undefined ? null : createElement('div', { className: 'evo-actions' }, props.actions),
  )
}

export interface StatItem {
  readonly key: string
  readonly label: ReactNode
  readonly value: ReactNode
  readonly tone?: 'warn' | 'ok' | 'error' | 'muted'
  readonly hint?: ReactNode
  readonly openHint?: ReactNode
  readonly wide?: boolean
  readonly onClick?: () => void
}

/**
 * The one metric strip used by overview, memory, review, tidy-up and diagnostics: label left,
 * tabular value right, optional hint/open row underneath. A clickable item is a real button.
 */
export function StatStrip(props: { readonly items: readonly StatItem[]; readonly ariaLabel?: string }): ReactNode {
  return createElement('div', { className: 'evo-stats', role: props.ariaLabel === undefined ? undefined : 'group', 'aria-label': props.ariaLabel },
    props.items.map(item => {
      const rich = item.hint !== undefined || item.openHint !== undefined
      const value = createElement('span', {
        className: cx('evo-stat-value', rich && 'evo-stat-value-text', item.tone === 'muted' && 'evo-stat-value-muted'),
        ...(item.tone !== undefined && item.tone !== 'muted' ? { 'data-tone': item.tone } : {}),
      }, item.value)
      const content = rich
        ? [
          createElement('span', { key: 'top', className: 'evo-stat-rich-top' },
            createElement('span', { className: 'evo-stat-label' }, item.label), value),
          item.hint === undefined ? null : createElement('span', { key: 'hint', className: 'evo-stat-hint' }, item.hint),
          item.openHint === undefined ? null : createElement('span', { key: 'open', className: 'evo-stat-open' }, item.openHint),
        ]
        : [createElement('span', { key: 'label', className: 'evo-stat-label' }, item.label), value]
      const className = cx('evo-stat', rich && 'evo-stat-rich', item.wide === true && 'evo-stat-wide', item.onClick !== undefined && 'evo-stat-button')
      return item.onClick === undefined
        ? createElement('div', { key: item.key, className }, ...content)
        : createElement('button', { key: item.key, type: 'button', className, onClick: item.onClick }, ...content)
    }),
  )
}

export interface TabItem {
  readonly id: string
  readonly label: string
  readonly count?: number | undefined
  readonly badge?: string | undefined
}

const tabBaseId = (label: string): string => 'evo-tabs-' + encodeURIComponent(label).replace(/%/g, '')
const tabSlug = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, '_')
export function tabPanelId(label: string): string { return tabBaseId(label) + '-panel' }
export function tabButtonId(label: string, id: string): string { return tabBaseId(label) + '-tab-' + tabSlug(id) }

/** Segmented tab strip (role=tablist with roving tabIndex and Arrow/Home/End keyboard navigation). */
export function Tabs(props: { readonly label: string; readonly tabs: readonly TabItem[]; readonly active: string; readonly onSelect: (id: string) => void; readonly variant?: 'pill' | 'underline' }): ReactNode {
  const panelId = tabPanelId(props.label)
  const selectAndFocus = (id: string): void => {
    props.onSelect(id)
    if (typeof document !== 'undefined') document.getElementById(tabButtonId(props.label, id))?.focus()
  }
  return createElement('div', { className: cx('evo-tabs', props.variant === 'underline' && 'evo-tabs-underline'), role: 'tablist', 'aria-label': props.label },
    props.tabs.map(tab => createElement('button', {
      key: tab.id,
      type: 'button',
      id: tabButtonId(props.label, tab.id),
      role: 'tab',
      'aria-selected': tab.id === props.active ? 'true' : 'false',
      'aria-controls': panelId,
      tabIndex: tab.id === props.active ? 0 : -1,
      className: cx('evo-tab', tab.id === props.active && 'evo-tab-active'),
      onClick: () => { props.onSelect(tab.id) },
      onKeyDown: (event: { key: string; preventDefault(): void }) => {
        const current = props.tabs.findIndex(item => item.id === props.active)
        const next = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? (current + 1) % props.tabs.length
          : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? (current - 1 + props.tabs.length) % props.tabs.length
            : event.key === 'Home' ? 0 : event.key === 'End' ? props.tabs.length - 1 : -1
        const target = next >= 0 ? props.tabs[next] : undefined
        if (target === undefined) return
        event.preventDefault()
        selectAndFocus(target.id)
      },
    },
      createElement('span', null, tab.label),
      tab.count === undefined ? null : createElement('span', { className: 'evo-tab-count' }, String(tab.count)),
      tab.badge === undefined ? null : createElement('span', { className: 'evo-tab-badge' }, tab.badge),
    )),
  )
}

export interface PagerProps {
  readonly t: Translate
  readonly shown: number
  readonly total?: number | undefined
  readonly hasMore: boolean
  readonly loadingMore?: boolean
  readonly onMore: () => void
}

/** "Load more" control with a shown/total line; states the end when everything is visible. */
export function Pager(props: PagerProps): ReactNode {
  const { t } = props
  if (!props.hasMore) {
    if (props.total === undefined || props.total === 0 || props.shown < props.total) return null
    return createElement('p', { className: 'evo-muted evo-small evo-pager-end' }, t('pager.end'))
  }
  return createElement('div', { className: 'evo-pager' },
    props.total === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('pager.showing', { shown: props.shown, total: props.total })),
    createElement('button', { type: 'button', className: 'evo-btn', disabled: props.loadingMore === true, onClick: props.onMore }, props.loadingMore === true ? t('common.loading') : t('common.loadMore')),
  )
}

/** Copy-to-clipboard button with its own copied/failed feedback; uses the platform clipboard if present. */
export function CopyButton(props: { readonly t: Translate; readonly text: string; readonly label?: string }): ReactNode {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const copy = (): void => {
    const clipboard = (globalThis as { navigator?: { clipboard?: { writeText?: (text: string) => Promise<void> } } }).navigator?.clipboard
    if (clipboard?.writeText === undefined) { setState('failed'); return }
    void clipboard.writeText(props.text).then(() => { setState('copied') }, () => { setState('failed') })
  }
  const label = state === 'copied' ? props.t('common.copied') : state === 'failed' ? props.t('common.copyFailed') : (props.label ?? props.t('common.copy'))
  return createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', onClick: copy }, label)
}

/** Render one bounded diff block: deletion lines, addition lines, and an omitted-lines note. */
export function DiffRows(props: { readonly t: Translate; readonly block: DiffBlock }): ReactNode {
  return createElement('div', { className: 'evo-diff' },
    props.block.rows.map((row, index) => createElement('div', {
      key: String(index),
      className: row.side === 'del' ? 'evo-diff-line evo-diff-del' : 'evo-diff-line evo-diff-add',
    }, (row.side === 'del' ? '- ' : '+ ') + row.text)),
    props.block.omitted > 0 ? createElement('p', { className: 'evo-muted evo-small' }, props.t('diff.omitted', { n: props.block.omitted })) : null,
  )
}

/** Render the unified multi-file preview (`FileDiff[]`), every file listed with its own diff. */
export function PreviewFiles(props: { readonly t: Translate; readonly lang: Lang; readonly files: readonly FileDiff[]; readonly truncated?: boolean; readonly totalFiles?: number }): ReactNode {
  const { t, lang } = props
  const total = props.totalFiles ?? props.files.length
  if (props.files.length === 0) return createElement('p', { className: 'evo-muted' }, t('approvalPreviewNone'))
  return createElement('div', { className: 'evo-preview' },
    createElement('div', { className: 'evo-preview-head' },
      createElement('span', { className: 'evo-preview-count' }, t('approval.files.count', { n: total })),
      props.truncated === true ? createElement('span', { className: 'evo-muted evo-small' }, t('approval.files.more', { n: props.files.length })) : null,
    ),
    props.files.map(file => {
      const preview = previewFileBlock(file)
      const kind = translate(lang, 'file.kind.' + file.kind)
      return createElement('div', { key: file.path + ':' + file.kind, className: 'evo-preview-file' },
        createElement('div', { className: 'evo-preview-path' },
          createElement('code', { className: 'evo-code' }, file.path),
          createElement('span', { className: 'evo-muted evo-small' }, kind),
          file.summary === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, file.summary),
        ),
        preview.binary
          ? createElement('p', { className: 'evo-muted evo-small' }, file.summary ?? translate(lang, 'file.binary'))
          : (preview.block.rows.length === 0
            ? createElement('p', { className: 'evo-muted evo-small' }, t('skills.diff.none'))
            : createElement(DiffRows, { t, block: preview.block })),
      )
    }),
  )
}

/** Definition row for small facts lists (label/value pairs). */
export function FactList(props: { readonly items: readonly { readonly label: string; readonly value: ReactNode }[] }): ReactNode {
  if (props.items.length === 0) return null
  return createElement('dl', { className: 'evo-facts' },
    props.items.map((item, index) => createElement('div', { key: item.label + ':' + String(index), className: 'evo-fact' },
      createElement('dt', null, item.label),
      createElement('dd', null, item.value),
    )),
  )
}

/** Localized status text for `ok|warn|error|unknown|disabled|pass|fail` style protocol words; unknown reads as itself. */
export function statusWord(lang: Lang, status: string | undefined): string {
  const known: Readonly<Record<string, string>> = {
    ok: 'status.ok', pass: 'status.ok', healthy: 'health.verdict.healthy', warn: 'status.warn', warning: 'status.warn',
    error: 'status.error', fail: 'status.error', failed: 'status.error', unknown: 'status.unknown', disabled: 'diagnostics.status.disabled',
    partial: 'status.partial', running: 'status.running', pending: 'status.pending', unavailable: 'status.error',
    succeeded: 'status.ok', cancelled: 'status.cancelled', interrupted: 'status.interrupted',
  }
  if (status === undefined || status === '') return translate(lang, 'status.unknown')
  const key = known[status]
  return key === undefined ? status : translate(lang, key)
}

/** Tone for a protocol status word. */
export function statusTone(status: string | undefined): Tone {
  if (status === 'ok' || status === 'pass' || status === 'healthy' || status === 'complete' || status === 'succeeded') return 'ok'
  if (status === 'warn' || status === 'warning' || status === 'partial' || status === 'needs-restructure') return 'warn'
  if (status === 'error' || status === 'fail' || status === 'failed' || status === 'unreadable') return 'error'
  return 'unknown'
}
