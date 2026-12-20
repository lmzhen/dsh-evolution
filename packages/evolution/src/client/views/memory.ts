/**
 * Memory: long-term memory and the user profile — current entries, length/token budgets, state,
 * how to write, and (when the endpoint reports it) the write history. Read-only here: writes go
 * through the model's `memory` tool in chat, and the page says so rather than faking an editor.
 * The visual form is the paper-workbench summary strip + flat hairline entry list; every original
 * fact (file path, state, budget, character/token row, entry chars, history rows, write notes)
 * remains visible.
 */
import { createElement, useState, type ReactNode } from 'react'
import type { MemoryViewData } from '../../shared/contract.ts'
import type { ViewFace } from '../context.ts'
import { translate, type MessageKey } from '../i18n/index.ts'
import { Badge, FailureBlock, Spinner, StatStrip, Tabs, ViewHead, tabButtonId, tabPanelId, type StatItem, type Tone } from '../ui/primitives.ts'
import { useResource } from '../ui/hooks.ts'
import { formatDateTime } from '../format.ts'

type MemoryKind = 'memory' | 'user'

/** Optional history row some endpoints attach; absent = the endpoint does not provide history. */
interface HistoryRow {
  readonly at?: number
  readonly action?: string
  readonly chars?: number
  readonly note?: string
}

function historyOf(data: MemoryViewData): HistoryRow[] | undefined {
  const raw = (data as { history?: unknown }).history
  if (!Array.isArray(raw)) return undefined
  return raw.map((item): HistoryRow => {
    const record = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {}
    return {
      ...(typeof record.at === 'number' ? { at: record.at } : {}),
      ...(typeof record.action === 'string' ? { action: record.action } : {}),
      ...(typeof record.chars === 'number' ? { chars: record.chars } : {}),
      ...(typeof record.note === 'string' ? { note: record.note } : {}),
    }
  })
}

function stateTone(state: string): Tone {
  if (state === 'ok' || state === 'empty' || state === 'canonical') return 'ok'
  if (state === 'warn') return 'warn'
  if (state === 'over' || state === 'over-limit' || state === 'external' || state === 'oversized' || state === 'unavailable') return 'error'
  return 'unknown'
}

const MEMORY_STATES: ReadonlySet<string> = new Set(['ok', 'warn', 'over', 'over-limit', 'external', 'oversized', 'unavailable', 'unknown', 'empty', 'canonical'])

function stateLabel(lang: ViewFace['lang'], state: string): string {
  if (MEMORY_STATES.has(state)) return translate(lang, 'memory.state.' + state)
  return state
}

const HISTORY_ACTIONS: Readonly<Record<string, MessageKey>> = {
  added: 'memory.history.added',
  replaced: 'memory.history.replaced',
  removed: 'memory.history.removed',
  consolidated: 'memory.history.consolidated',
}

function actionWord(lang: ViewFace['lang'], action: string | undefined): string {
  if (action === undefined) return translate(lang, 'memory.history.other')
  const key = HISTORY_ACTIONS[action]
  return key === undefined ? translate(lang, 'memory.history.other') : translate(lang, key)
}

function BudgetBar(props: { readonly used: number; readonly limit: number | undefined; readonly label: string }): ReactNode {
  if (props.limit === undefined || props.limit <= 0) return null
  const pct = Math.max(0, Math.min(100, Math.round((props.used / props.limit) * 100)))
  return createElement('div', { className: 'evo-budget' },
    createElement('div', { className: 'evo-budget-head' },
      createElement('span', { className: 'evo-muted evo-small' }, props.label),
      createElement('span', { className: 'evo-muted evo-small' }, String(pct) + '%'),
    ),
    createElement('div', { className: 'evo-budget-track', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct },
      createElement('div', { className: pct >= 100 ? 'evo-budget-fill evo-budget-over' : 'evo-budget-fill', style: { width: String(pct) + '%' } }),
    ),
  )
}

function HistorySection(props: { readonly face: ViewFace; readonly rows: readonly HistoryRow[] | undefined }): ReactNode {
  const { face, rows } = props
  const { t } = face
  let body: ReactNode
  if (rows === undefined) body = createElement('p', { className: 'evo-muted' }, t('memory.history.unavailable'))
  else if (rows.length === 0) body = createElement('p', { className: 'evo-muted' }, t('memory.history.empty'))
  else {
    body = createElement('ul', { className: 'evo-plain-list' },
      rows.map((row, index) => createElement('li', { key: String(index), className: 'evo-history-row' },
        createElement('span', null, row.action === undefined || row.chars === undefined
          ? actionWord(face.lang, row.action)
          : t('memory.history.entry', { action: actionWord(face.lang, row.action), chars: row.chars })),
        row.at === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('memory.history.at', { at: formatDateTime(row.at) })),
        row.note === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('memory.history.note', { note: row.note })),
      )),
    )
  }
  return createElement('section', { className: 'evo-flat-section' },
    createElement('h3', null, t('memory.history.title')), body,
  )
}

function MemorySummary(props: { readonly face: ViewFace; readonly data: MemoryViewData; readonly kind: MemoryKind }): ReactNode {
  const { face, data } = props
  const { t } = face
  const tokenLimit = data.tokenLimit !== undefined && data.tokenLimit > 0 ? data.tokenLimit : undefined
  const tokenMode = tokenLimit !== undefined
  const limit = tokenMode ? tokenLimit : data.limit > 0 ? data.limit : undefined
  const used = tokenMode ? data.tokens : data.chars
  const over = data.state === 'over-limit'
  const budgetText = limit === undefined ? t('memory.budget.none') : tokenMode ? t('memory.budget.tokens', { used: data.tokens, limit }) : t('memory.budget.chars', { used: data.chars, limit })
  const items: StatItem[] = [
    { key: 'state', label: t('memory.state.label'), value: createElement(Badge, { tone: stateTone(data.state) }, stateLabel(face.lang, data.state)) },
    { key: 'budget', label: t('memory.budget'), value: budgetText, wide: true },
    tokenMode
      ? { key: 'chars', label: t('memory.chars.label'), value: String(data.chars) }
      : { key: 'tokens', label: t('memory.tokens.label'), value: t('memory.budget.used', { used: data.tokens }) },
    { key: 'file', label: t('memory.file'), value: createElement('code', { className: 'evo-code' }, data.path) },
  ]
  return createElement('div', { className: 'evo-memory-summary' },
    createElement(StatStrip, { items, ariaLabel: t(('memory.kind.' + props.kind) as MessageKey) }),
    createElement('div', { className: 'evo-memory-meter' }, createElement(BudgetBar, { used, limit, label: t('memory.budget') })),
    over && limit !== undefined && used > limit ? createElement('p', { className: 'evo-notice evo-notice-error', role: 'status' }, t('memory.budget.over', { n: used - limit })) : null,
  )
}

function MemoryContent(props: { readonly face: ViewFace; readonly data: MemoryViewData; readonly kind: MemoryKind }): ReactNode {
  const { face, data, kind } = props
  const { t } = face
  const count = data.entries.length
  return createElement('div', { className: 'evo-reading' },
    createElement('div', { className: 'evo-memory-intro' },
      createElement('h3', { className: 'evo-subtitle' }, t(('memory.kind.' + kind) as MessageKey)),
      createElement('p', { className: 'evo-muted evo-small' }, t(('memory.kind.' + kind + '.hint') as MessageKey)),
    ),
    createElement(MemorySummary, { face, data, kind }),
    createElement('section', { className: 'evo-flat-section' },
      createElement('div', { className: 'evo-flat-head' },
        createElement('h3', null, t('memory.entries.title')),
        createElement('span', { className: 'evo-muted evo-small' }, t('memory.entries.count', { n: count })),
      ),
      count === 0
        ? createElement('div', { className: 'evo-empty' },
          createElement('p', { className: 'evo-empty-title' }, t('memory.entries.empty')),
          createElement('p', { className: 'evo-muted' }, t('memory.entries.emptyHint')),
        )
        : createElement('ol', { className: 'evo-memory-list' },
          data.entries.map(entry => createElement('li', { key: String(entry.index), className: 'evo-memory-entry' },
            createElement('div', { className: 'evo-memory-entry-head' },
              createElement('span', null, t('memory.entry.index', { n: entry.index + 1 })),
              createElement('span', null, t('memory.entry.chars', { n: entry.chars })),
            ),
            createElement('p', { className: 'evo-memory-text' }, entry.text),
          )),
        ),
    ),
    createElement(HistorySection, { face, rows: historyOf(data) }),
    createElement('section', { className: 'evo-flat-section' },
      createElement('h3', null, t('memory.write.title')),
      createElement('p', { className: 'evo-muted' }, t('memory.write.hint')),
      createElement('p', { className: 'evo-muted evo-small' }, t('memory.readonly')),
    ),
  )
}

/** The memory view: long-term memory / user profile tabs in the page header, both cached by the store. */
export function MemoryView(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const [kind, setKind] = useState<MemoryKind>('memory')
  const { resource, retry, refresh } = useResource(face.store, 'memory.view:' + kind, () => face.api.query('memory.view', { kind }))
  const busy = resource?.refreshing === true
  const data = resource?.data
  const head = createElement(ViewHead, {
    title: t('memory.title'),
    lede: t('memory.lede'),
    actions: [
      createElement(Tabs, {
        key: 'tabs',
        label: t('memory.title'),
        active: kind,
        tabs: [
          { id: 'memory', label: t('memory.kind.memory') },
          { id: 'user', label: t('memory.kind.user') },
        ],
        onSelect: id => { setKind(id === 'user' ? 'user' : 'memory') },
      }),
      createElement('button', { key: 'refresh', type: 'button', className: 'evo-btn', disabled: busy, onClick: refresh }, busy ? t('common.loading') : t('common.refresh')),
    ],
  })
  let body: ReactNode
  if (data === undefined && resource?.phase === 'failed' && resource.failure !== undefined) {
    body = createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry, hint: t('memory.unavailable') })
  } else if (data === undefined) {
    body = createElement(Spinner, { t })
  } else {
    body = createElement('div', null,
      resource?.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh }),
      createElement(MemoryContent, { face, data, kind }),
    )
  }
  return createElement('div', { className: 'evo-view' }, head,
    createElement('div', { className: 'evo-view-body evo-reading', role: 'tabpanel', id: tabPanelId(t('memory.title')), 'aria-labelledby': tabButtonId(t('memory.title'), kind), tabIndex: 0 }, body),
  )
}
