/**
 * Tidy-up: the last run and run history, the set-aside ("no longer tidy") list, the result of a
 * run started here (archived / awaiting approval / consolidated / failed / stale / skipped), and
 * the pause/resume/suppress actions. The 1.0 `curator.view` exposes the run status and the
 * suppressed names only; item-level plans and per-skill lifecycle come from a run's result, so
 * those two cards say so instead of inventing rows.
 */
import { createElement, useState, type ReactNode } from 'react'
import { normalizeCurator, normalizeCuratorRun, type CuratorLifecycleView, type CuratorRunResult, type CuratorRunSummaryView, type CuratorSuppressedView, type CuratorView as CuratorModel } from '../adapters.ts'
import type { ViewFace } from '../context.ts'
import { formatDateTime } from '../format.ts'
import { localizeCuratorRunMessage, localizeCuratorSummary } from '../localize-server.ts'
import { useAction, useResource } from '../ui/hooks.ts'
import { Badge, Card, FailureBlock, FactList, NoticeLine, Spinner, ViewHead, humanizeKey, statusTone, statusWord, tryKey } from '../ui/primitives.ts'

function skippedText(face: ViewFace, reason: string): string {
  return tryKey(face.lang, 'curator.skipped.' + reason, humanizeKey(reason))
}

function RunsTable(props: { readonly face: ViewFace; readonly runs: readonly CuratorRunSummaryView[] }): ReactNode {
  const { face, runs } = props
  const { t } = face
  if (runs.length === 0) return createElement('p', { className: 'evo-muted' }, t('common.notAvailable'))
  return createElement('table', { className: 'evo-table' },
    createElement('thead', null, createElement('tr', null,
      createElement('th', { scope: 'col' }, t('curator.runId')),
      createElement('th', { scope: 'col' }, t('curator.runStatus')),
      createElement('th', { scope: 'col' }, t('curator.runDate')),
    )),
    createElement('tbody', null, runs.slice(0, 8).map(run => createElement('tr', { key: run.runId },
      createElement('td', null, createElement('code', { className: 'evo-code small' }, run.runId)),
      createElement('td', null, run.status === undefined ? '—' : createElement(Badge, { tone: statusTone(run.status) }, statusWord(face.lang, run.status))),
      createElement('td', null, run.at === undefined ? '—' : formatDateTime(run.at)),
    ))),
  )
}

function StatusCard(props: { readonly face: ViewFace; readonly view: CuratorModel }): ReactNode {
  const { face, view } = props
  const { t } = face
  const facts = [
    { label: t('curator.lastRun'), value: view.lastRunAt === undefined ? t('common.notAvailable') : formatDateTime(view.lastRunAt) },
    { label: t('curator.runCountLabel'), value: t('curator.runCount', { n: view.runCount ?? 0 }) },
    { label: t('curator.lastSummary'), value: view.lastSummary === undefined ? t('common.notAvailable') : localizeCuratorSummary(face.lang, view.lastSummary) },
  ]
  return createElement(Card, { title: t('curator.status.title') },
    createElement(FactList, { items: facts }),
    createElement('h4', { className: 'evo-subtitle' }, t('curator.runs.title')),
    createElement(RunsTable, { face, runs: view.runs }),
  )
}

function RunResultCard(props: { readonly face: ViewFace; readonly result: CuratorRunResult }): ReactNode {
  const { face, result } = props
  const { t } = face
  const rows: ReactNode[] = []
  if (result.skipped !== undefined) {
    rows.push(createElement('p', { key: 'skipped', className: 'evo-notice evo-notice-error', role: 'status' }, t('curator.runResult.skipped', { reason: skippedText(face, result.skipped) })))
  }
  const group = (key: string, label: string, names: readonly string[]): ReactNode => names.length === 0 ? null : createElement('li', { key, className: 'evo-row' },
    createElement('div', { className: 'evo-row-main' }, createElement('span', { className: 'evo-row-name' }, label), createElement(Badge, { tone: 'info' }, String(names.length))),
    createElement('p', { className: 'evo-small' }, names.join(' · ')),
  )
  rows.push(
    group('archived', t('curator.runResult.archived'), result.archived),
    group('pending', t('curator.runResult.pending'), result.pending),
    group('consolidated', t('curator.runResult.consolidated'), result.consolidated),
    group('stale', t('curator.runResult.stale'), result.stale),
    group('failed', t('curator.runResult.failed'), result.failed),
  )
  if (result.message !== undefined) rows.push(createElement('p', { key: 'message', className: 'evo-muted evo-small' }, localizeCuratorRunMessage(face.lang, result.message)))
  return createElement(Card, { title: t('curator.runResult.title') }, createElement('ul', { className: 'evo-plain-list' }, rows))
}

function SuppressedCard(props: {
  readonly face: ViewFace
  readonly rows: readonly CuratorSuppressedView[]
  readonly busy: string | null
  readonly onUnsuppress: (name: string) => void
}): ReactNode {
  const { face, rows, busy, onUnsuppress } = props
  const { t } = face
  const row = (item: CuratorSuppressedView, index: number): ReactNode => createElement('li', { key: item.name + ':' + String(index), className: 'evo-row' },
    createElement('div', { className: 'evo-row-main' },
      createElement('span', { className: 'evo-row-name' }, item.name),
      item.at === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('curator.suppressed.at', { at: formatDateTime(item.at) })),
      createElement('button', {
        type: 'button', className: 'evo-btn evo-btn-small', disabled: busy === 'unsuppress:' + item.name,
        onClick: () => { onUnsuppress(item.name) },
      }, busy === 'unsuppress:' + item.name ? t('common.loading') : t('curator.unsuppress')),
    ),
    item.reason === undefined ? null : createElement('p', { className: 'evo-muted evo-small' }, t('curator.suppressed.reason', { reason: item.reason })),
  )
  return createElement(Card, { title: t('curator.suppressed.title') },
    rows.length === 0
      ? createElement('p', { className: 'evo-muted' }, t('curator.suppressed.empty'))
      : createElement('ul', { className: 'evo-plain-list' }, rows.map(row)),
  )
}

interface LifecycleCardProps {
  readonly face: ViewFace
  readonly rows: readonly CuratorLifecycleView[]
  readonly suppressTarget: string | null
  readonly reason: string
  readonly busy: string | null
  readonly onReason: (value: string) => void
  readonly onAsk: (name: string) => void
  readonly onCancel: () => void
  readonly onSuppress: (name: string) => void
}

function LifecycleCard(props: LifecycleCardProps): ReactNode {
  const { face, rows, suppressTarget, reason, busy } = props
  const { t } = face
  if (rows.length === 0) {
    return createElement(Card, { title: t('curator.lifecycle.title') }, createElement('p', { className: 'evo-muted' }, t('curator.lifecycle.unavailable')))
  }
  return createElement(Card, { title: t('curator.lifecycle.title') },
    createElement('ul', { className: 'evo-plain-list' }, rows.map(item => {
      const asking = suppressTarget === item.name
      const extra = [
        item.staleDays === undefined ? '' : t('curator.lifecycle.stale', { n: item.staleDays }),
        item.idleDays === undefined ? '' : t('curator.lifecycle.idle', { n: item.idleDays }),
      ].filter(part => part !== '').join(' · ')
      return createElement('li', { key: item.name, className: 'evo-row' },
        createElement('div', { className: 'evo-row-main' },
          createElement('button', { type: 'button', className: 'evo-link', onClick: () => { face.openSkill(item.name) } }, item.name),
          createElement(Badge, { tone: item.state === 'active' ? 'ok' : item.state === 'stale' ? 'warn' : 'unknown' }, tryKey(face.lang, 'curator.lifecycle.state.' + item.state, humanizeKey(item.state))),
          extra === '' ? null : createElement('span', { className: 'evo-muted evo-small' }, extra),
          asking ? null : createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', onClick: () => { props.onAsk(item.name) } }, t('curator.suppress')),
        ),
        asking
          ? createElement('div', { className: 'evo-inline-form' },
            createElement('input', {
              type: 'text', className: 'evo-input', value: reason, placeholder: t('curator.suppress.placeholder'), 'aria-label': t('curator.suppress.placeholder'),
              onChange: (event: { target: { value: string } }) => { props.onReason(event.target.value) },
            }),
            createElement('button', { type: 'button', className: 'evo-btn evo-btn-primary', disabled: busy === 'suppress:' + item.name, onClick: () => { props.onSuppress(item.name) } }, busy === 'suppress:' + item.name ? t('common.loading') : t('curator.suppress')),
            createElement('button', { type: 'button', className: 'evo-btn', onClick: props.onCancel }, t('common.cancel')),
          )
          : null,
      )
    })),
  )
}

function curatorRunNotice(face: ViewFace, result: CuratorRunResult, data: Readonly<Record<string, unknown>>): { tone: 'ok' | 'error'; text: string; invalidate: boolean } {
  if (result.skipped !== undefined) return { tone: 'error', text: face.t('curator.runResult.skipped', { reason: skippedText(face, result.skipped) }), invalidate: false }
  if (result.failed.length > 0 || data.ok === false) {
    const code = typeof data.code === 'string' ? data.code : undefined
    return { tone: 'error', text: `${face.t('approval.action.failed')}${code === undefined ? '' : ` (${code})`}`, invalidate: true }
  }
  return { tone: 'ok', text: face.t('curator.run.done'), invalidate: true }
}

/** The tidy-up view. */
export function CuratorView(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const { resource, retry, refresh } = useResource(face.store, 'curator.view', () => face.api.query('curator.view'))
  const action = useAction(face.lang)
  const [runResult, setRunResult] = useState<CuratorRunResult | null>(null)
  const [suppressBusy, setSuppressBusy] = useState<string | null>(null)
  const [suppressTarget, setSuppressTarget] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const busyRefresh = resource?.refreshing === true
  const run = (): void => {
    void action.run('run', () => face.api.command('curator.run', {}), data => {
      const result = normalizeCuratorRun(data)
      setRunResult(result)
      const notice = curatorRunNotice(face, result, data)
      action.setNotice({ tone: notice.tone, text: notice.text })
      if (notice.invalidate) face.store.invalidate(['curator.', 'overview'])
    })
  }
  const togglePause = (paused: boolean): void => {
    void action.run('pause', () => face.api.command('curator.pause', { paused }), () => {
      action.setNotice({ tone: 'ok', text: paused ? t('curator.paused.done') : t('curator.resumed.done') })
      face.store.invalidate(['curator.'])
    })
  }
  const unsuppress = (name: string): void => {
    void action.run('unsuppress:' + name, () => face.api.command('curator.unsuppress', { name }), () => {
      action.setNotice({ tone: 'ok', text: t('curator.unsuppress.done') })
      face.store.invalidate(['curator.'])
    })
  }
  const head = createElement(ViewHead, {
    title: t('curator.title'),
    lede: t('curator.lede'),
    actions: [
      createElement('button', { key: 'run', type: 'button', className: 'evo-btn evo-btn-primary', disabled: action.busy === 'run', onClick: run }, action.busy === 'run' ? t('common.loading') : t('curator.run')),
      createElement('button', { key: 'refresh', type: 'button', className: 'evo-btn', disabled: busyRefresh, onClick: refresh }, busyRefresh ? t('common.loading') : t('common.refresh')),
    ],
  })
  if (resource?.data === undefined) {
    const body = resource?.phase === 'failed' && resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry, hint: t('curator.unavailable') })
      : createElement(Spinner, { t })
    return createElement('div', { className: 'evo-view' }, head, body)
  }
  const view = normalizeCurator(resource.data)
  const paused = view.paused === true
  const suppress = async (name: string): Promise<void> => {
    setSuppressBusy('suppress:' + name)
    const trimmed = reason.trim()
    setSuppressTarget(null)
    setReason('')
    await action.run('suppress:' + name, () => face.api.command('curator.suppress', trimmed === '' ? { name } : { name, reason: trimmed }), () => {
      action.setNotice({ tone: 'ok', text: t('curator.suppress.done') })
      face.store.invalidate(['curator.'])
    })
    setSuppressBusy(null)
  }
  return createElement('div', { className: 'evo-view' }, head,
    createElement('div', { className: 'evo-view-body' },
      action.notice === null ? null : createElement(NoticeLine, { notice: action.notice, t }),
      resource?.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh }),
      paused ? createElement('div', { className: 'evo-banner', role: 'status' },
        createElement('span', null, t('curator.paused')),
        createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', disabled: action.busy === 'pause', onClick: () => { togglePause(false) } }, action.busy === 'pause' ? t('common.loading') : t('curator.resume')),
      ) : createElement('div', { className: 'evo-toolbar' },
        createElement('button', { type: 'button', className: 'evo-btn evo-btn-small', disabled: action.busy === 'pause', onClick: () => { togglePause(true) } }, action.busy === 'pause' ? t('common.loading') : t('curator.pause')),
        createElement('span', { className: 'evo-muted evo-small' }, t('curator.runHint')),
      ),
      runResult === null ? null : createElement(RunResultCard, { face, result: runResult }),
      createElement(StatusCard, { face, view }),
      createElement(Card, { title: t('curator.plan.title') },
        view.plan.length === 0
          ? createElement('p', { className: 'evo-muted' }, t('curator.plan.unavailable'))
          : createElement('ul', { className: 'evo-plain-list' }, view.plan.map((item, index) => createElement('li', { key: item.name + ':' + String(index), className: 'evo-row' },
            createElement('div', { className: 'evo-row-main' },
              createElement('button', { type: 'button', className: 'evo-link', onClick: () => { face.openSkill(item.name) } }, item.name),
              createElement(Badge, { tone: 'info' }, tryKey(face.lang, 'curator.plan.kind.' + item.kind, humanizeKey(item.kind))),
              item.target === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, '→ ' + item.target),
            ),
            item.reason === undefined ? null : createElement('p', { className: 'evo-muted evo-small' }, item.reason),
          ))),
      ),
      createElement(LifecycleCard, {
        face, rows: view.lifecycle, suppressTarget, reason, busy: suppressBusy,
        onReason: setReason,
        onAsk: (name: string) => { setSuppressTarget(name); setReason('') },
        onCancel: () => { setSuppressTarget(null); setReason('') },
        onSuppress: suppress,
      }),
      createElement(SuppressedCard, { face, rows: view.suppressed, busy: action.busy, onUnsuppress: unsuppress }),
    ),
  )
}
