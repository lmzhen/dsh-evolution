/**
 * Review: the latest automatic review state, its findings (grouped error → warn → info), the
 * feedback table, quality findings and any analyzer warnings. The page does not start a review
 * itself: there is no `review.run` command in the 1.0 contract, and review runs on the
 * conversation cadence; the hint says so instead of showing a dead button. The paper-workbench
 * form keeps every state badge, last/next/never line, run hint, finding code/area/detail and
 * feedback figure visible; only the cards collapse into a stat strip + flat hairline sections.
 */
import { createElement, type ReactNode } from 'react'
import type { FeedbackView } from '../../shared/contract.ts'
import { normalizeReview, type ReviewFindingView, type ReviewView } from '../adapters.ts'
import type { ViewFace } from '../context.ts'
import { formatDateTime } from '../format.ts'
import type { MessageKey } from '../i18n/index.ts'
import { useResource } from '../ui/hooks.ts'
import { Badge, FailureBlock, Spinner, StatStrip, ViewHead, humanizeKey, tryKey, type StatItem, type Tone } from '../ui/primitives.ts'

function levelTone(level: ReviewFindingView['level']): Tone {
  return level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info'
}

function levelKey(level: ReviewFindingView['level']): MessageKey {
  return level === 'error' ? 'review.severity.error' : level === 'warn' ? 'review.severity.warn' : 'review.severity.info'
}

function areaLabel(face: ViewFace, area: string): string {
  return tryKey(face.lang, 'review.area.' + area, humanizeKey(area))
}

function FindingRow(props: { readonly face: ViewFace; readonly finding: ReviewFindingView }): ReactNode {
  const { face, finding } = props
  const { t } = face
  return createElement('li', { className: 'evo-finding' },
    createElement('div', { className: 'evo-finding-head' },
      createElement(Badge, { tone: levelTone(finding.level) }, t(levelKey(finding.level))),
      createElement('span', { className: 'evo-finding-area' }, areaLabel(face, finding.area)),
      finding.code === '' ? null : createElement('code', { className: 'evo-code evo-small' }, finding.code),
      finding.skill === undefined
        ? null
        : createElement('button', { type: 'button', className: 'evo-link', onClick: () => { face.openSkill(finding.skill!) } }, t('review.forSkill', { name: finding.skill })),
    ),
    finding.detail === undefined ? null : createElement('p', { className: 'evo-finding-detail' }, finding.detail),
  )
}

function sortFindings(findings: readonly ReviewFindingView[]): ReviewFindingView[] {
  const rank: Readonly<Record<string, number>> = { error: 0, warn: 1, info: 2 }
  return [...findings].sort((a, b) => (rank[a.level] ?? 3) - (rank[b.level] ?? 3))
}

function StateSummary(props: { readonly face: ViewFace; readonly view: ReviewView }): ReactNode {
  const { face, view } = props
  const { t } = face
  const state = view.state
  // QA-02: `generatedAt` is the read time, not a review run; only a real `lastAt` is "last reviewed".
  const last = state?.lastAt
  return createElement('section', { className: 'evo-flat-section' },
    createElement('h3', null, t('review.state.title')),
    last !== undefined ? createElement('p', { className: 'evo-muted evo-small' }, t('review.state.lastAt', { at: formatDateTime(last) })) : null,
    state?.nextAt !== undefined ? createElement('p', { className: 'evo-muted evo-small' }, t('review.state.nextAt', { at: formatDateTime(state.nextAt) })) : null,
    last === undefined ? createElement('p', { className: 'evo-muted evo-small' }, t('review.state.never')) : null,
    createElement('p', { className: 'evo-muted evo-small' }, t('review.runHint')),
  )
}

function SectionHead(props: { readonly title: string; readonly hint?: string }): ReactNode {
  return createElement('div', { className: 'evo-flat-head' },
    createElement('h3', null, props.title),
    props.hint === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, props.hint),
  )
}

function FeedbackRow(props: { readonly face: ViewFace; readonly item: FeedbackView }): ReactNode {
  const { face, item } = props
  const { t } = face
  const target = item.target.replace(/^skill:/, '')
  const score = item.score === null || item.score === undefined ? undefined : String(Math.round(item.score * 100) / 100)
  return createElement('li', { className: 'evo-feedback-row' },
    createElement('div', { className: 'evo-feedback-head' },
      createElement('span', { className: 'evo-feedback-target' }, target),
      item.warn ? createElement(Badge, { tone: 'warn' }, t('review.feedback.warn')) : null,
    ),
    createElement('div', { className: 'evo-feedback-stats' },
      createElement('span', { className: 'evo-small' }, t('review.feedback.positive', { n: item.positive })),
      createElement('span', { className: 'evo-small' }, t('review.feedback.negative', { n: item.negative })),
      score === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, t('review.feedback.avg', { score })),
    ),
    item.note === undefined ? null : createElement('p', { className: 'evo-muted evo-small' }, t('review.feedback.note', { note: item.note })),
  )
}

/** The review view. */
export function ReviewView(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  const { resource, retry, refresh } = useResource(face.store, 'review.view', () => face.api.query('review.view'))
  const busy = resource?.refreshing === true
  const view = resource?.data === undefined ? undefined : normalizeReview(resource.data)
  const state = view?.state
  const stateBadges: ReactNode[] = []
  if (state?.enabled === true) stateBadges.push(createElement(Badge, { key: 'enabled', tone: 'ok' }, t('review.state.enabled')))
  if (state?.enabled === false) stateBadges.push(createElement(Badge, { key: 'disabled', tone: 'unknown' }, t('review.state.disabled')))
  if (state?.running === true) stateBadges.push(createElement(Badge, { key: 'running', tone: 'info' }, t('review.state.running')))
  const head = createElement(ViewHead, {
    title: t('review.title'),
    lede: t('review.lede'),
    actions: [
      ...stateBadges,
      createElement('button', { key: 'refresh', type: 'button', className: 'evo-btn', disabled: busy, onClick: refresh }, busy ? t('common.loading') : t('common.refresh')),
    ],
  })
  if (view === undefined) {
    const body = resource?.phase === 'failed' && resource.failure !== undefined
      ? createElement(FailureBlock, { t, lang: face.lang, failure: resource.failure, onRetry: retry, hint: t('review.unavailable') })
      : createElement(Spinner, { t })
    return createElement('div', { className: 'evo-view' }, head, createElement('div', { className: 'evo-view-body' }, body))
  }
  const qualityGood = view.quality.length === 0
  const stats: StatItem[] = [
    { key: 'findings', label: t('review.findings.title'), value: String(view.findings.length), ...(view.findings.length > 0 ? { tone: 'warn' as const } : { tone: 'muted' as const }) },
    { key: 'feedback', label: t('review.feedback.title'), value: String(view.feedback.length), ...(view.feedback.length === 0 ? { tone: 'muted' as const } : {}) },
    { key: 'quality', label: t('review.quality.title'), value: String(view.quality.length), ...(qualityGood ? { tone: 'ok' as const } : { tone: 'warn' as const }) },
  ]
  return createElement('div', { className: 'evo-view' }, head,
    createElement('div', { className: 'evo-view-body evo-reading' },
      resource?.lastFailure === undefined ? null : createElement(FailureBlock, { t, lang: face.lang, failure: resource.lastFailure, onRetry: refresh }),
      createElement(StatStrip, { items: stats, ariaLabel: t('review.title') }),
      createElement(StateSummary, { face, view }),
      createElement('section', { className: 'evo-flat-section' },
        createElement(SectionHead, { title: t('review.findings.title'), hint: t('review.findings.count', { n: view.findings.length }) }),
        view.findings.length === 0
          ? createElement('p', { className: 'evo-muted' }, t('review.findings.empty'))
          : createElement('ul', { className: 'evo-findings' }, sortFindings(view.findings).map(finding => createElement(FindingRow, { key: finding.key, face, finding }))),
      ),
      createElement('section', { className: 'evo-flat-section' },
        createElement(SectionHead, { title: t('review.feedback.title'), hint: t('review.feedback.count', { n: view.feedback.length }) }),
        view.feedback.length === 0
          ? createElement('p', { className: 'evo-muted' }, t('review.feedback.empty'))
          : createElement('ul', { className: 'evo-feedback-list' }, view.feedback.map((item, index) => createElement(FeedbackRow, { key: item.target + ':' + String(index), face, item }))),
      ),
      createElement('section', { className: 'evo-flat-section' },
        createElement('h3', null, t('review.quality.title')),
        view.quality.length === 0
          ? createElement('p', { className: 'evo-muted' }, t('review.quality.empty'))
          : createElement('ul', { className: 'evo-findings' }, view.quality.map(finding => createElement(FindingRow, { key: finding.key, face, finding }))),
      ),
      createElement('section', { className: 'evo-flat-section' },
        createElement('h3', null, t('review.warnings.title')),
        view.warnings.length === 0
          ? createElement('p', { className: 'evo-muted' }, t('review.warnings.empty'))
          : createElement('ul', { className: 'evo-plain-list' }, view.warnings.map((warning, index) => createElement('li', { key: String(index), className: 'evo-small' }, warning))),
      ),
    ),
  )
}
