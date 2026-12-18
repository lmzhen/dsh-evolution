/**
 * Tolerant adapters from the contract's passthrough payloads to the review / curator / maintenance
 * page models. The shared contract freezes the wrapper keys (`review.view` = `{feedback, view}`,
 * `curator.view` = `{status, suppressed}`, `maintenance.view` = `{status, report, facts,
 * reachability}`); the nested payloads are the G3 rows' real shapes (review view = enabled/mode/
 * lastRun/findings/quality/warnings; curator status = lastRunAt/runCount/lastSummary/paused/runs
 * and suppressed = `{names}`; maintenance status = run state, report = wrapped report with
 * findings/failed/noIssues/handoff, facts = health + counts, reachability = readings).
 * Everything here is pure and defensive: a missing field reads as "unknown" (`undefined`), never
 * as a fabricated empty/healthy result. Health/merge adapters live in `adapters-pages.ts`.
 */
import type { CuratorViewData, FeedbackView, MaintenanceViewData, MutationAck, ReviewViewData } from '../shared/contract.ts'

export type JsonRecord = Record<string, unknown>

export function asRecord(value: unknown): JsonRecord | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as JsonRecord) : undefined
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

export function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

export const firstString = (source: JsonRecord | undefined, keys: readonly string[]): string | undefined => {
  if (source === undefined) return undefined
  for (const key of keys) {
    const value = asString(source[key])
    if (value !== undefined) return value
  }
  return undefined
}

export const firstNumber = (source: JsonRecord | undefined, keys: readonly string[]): number | undefined => {
  if (source === undefined) return undefined
  for (const key of keys) {
    const value = asNumber(source[key])
    if (value !== undefined) return value
  }
  return undefined
}

export const firstBoolean = (source: JsonRecord | undefined, keys: readonly string[]): boolean | undefined => {
  if (source === undefined) return undefined
  for (const key of keys) {
    const value = asBoolean(source[key])
    if (value !== undefined) return value
  }
  return undefined
}

// ---------------------------------------------------------------------------
// Review
// ---------------------------------------------------------------------------

export interface ReviewFindingView {
  readonly key: string
  readonly area: string
  readonly level: 'error' | 'warn' | 'info'
  readonly code: string
  readonly skill?: string
  readonly detail?: string
}

export interface ReviewStateView {
  readonly enabled?: boolean
  readonly running?: boolean
  readonly lastAt?: number
  readonly nextAt?: number
}

export interface ReviewView {
  readonly state?: ReviewStateView
  readonly generatedAt?: number
  readonly findings: readonly ReviewFindingView[]
  readonly feedback: readonly FeedbackView[]
  readonly quality: readonly ReviewFindingView[]
  readonly warnings: readonly string[]
}

function levelOf(value: unknown): 'error' | 'warn' | 'info' {
  return value === 'error' || value === 'warn' ? value : 'info'
}

function findingView(raw: unknown, index: number): ReviewFindingView | undefined {
  if (typeof raw === 'string') return raw === '' ? undefined : { key: 'f' + String(index), area: 'review', level: 'info', code: '', detail: raw }
  const record = asRecord(raw)
  if (record === undefined) return undefined
  const area = firstString(record, ['area', 'kind', 'analyzer', 'type']) ?? 'review'
  const code = firstString(record, ['code', 'rule', 'id']) ?? ''
  const skill = firstString(record, ['skillId', 'skill', 'name', 'target'])
  const detail = firstString(record, ['detail', 'summary', 'message', 'label', 'text'])
  return {
    key: area + ':' + code + ':' + String(skill ?? '') + ':' + String(index),
    area,
    level: levelOf(record.level ?? record.severity),
    code,
    ...(skill === undefined ? {} : { skill }),
    ...(detail === undefined ? {} : { detail }),
  }
}

function qualityFromView(view: JsonRecord): ReviewFindingView[] {
  const out: ReviewFindingView[] = []
  for (const [index, raw] of asArray(view.quality).entries()) {
    const entry = asRecord(raw)
    if (entry === undefined || entry.warn !== true) continue
    const skill = firstString(entry, ['skillId', 'skill', 'name'])
    const score = asNumber(entry.score)
    out.push({ key: 'quality:' + String(index), area: 'quality', level: 'warn', code: 'quality-low', ...(skill === undefined ? {} : { skill }), ...(score === undefined ? {} : { detail: 'score ' + String(Math.round(score * 100) / 100) }) })
  }
  return out
}

function analyzerWarnings(report: JsonRecord | undefined): string[] {
  if (report === undefined) return []
  const out: string[] = []
  for (const key of ['threat', 'feedback', 'quality', 'citations', 'health', 'learningGraph', 'replay']) {
    const analyzer = asRecord(report[key])
    const error = asString(analyzer?.error)
    if (error !== undefined) out.push(key + ': ' + error)
  }
  return out
}

/** Normalize `review.view` (`{feedback, view}`): review row view = enabled/mode/lastRun/findings/quality/warnings. */
export function normalizeReview(data: ReviewViewData): ReviewView {
  const view = asRecord(data.view) ?? {}
  const feedback = Array.isArray(data.feedback) ? data.feedback.filter((item): item is FeedbackView => asRecord(item) !== undefined) : []
  const findings = asArray(view.findings).map(findingView).filter((item): item is ReviewFindingView => item !== undefined)
  const lastRun = asRecord(view.lastRun)
  const report = asRecord(view.report)
  const enabled = firstBoolean(view, ['enabled', 'reviewEnabled', 'autoReview'])
  const running = lastRun?.status === 'running' ? true : firstBoolean(view, ['running', 'inFlight', 'active'])
  // QA-02: generatedAt is the read time, never a review run; only a real lastRun.at/lastAt counts.
  const lastAt = firstNumber(lastRun, ['at']) ?? firstNumber(view, ['lastAt'])
  const state: ReviewStateView = {
    ...(enabled === undefined ? {} : { enabled }),
    ...(running === undefined ? {} : { running }),
    ...(lastAt === undefined ? {} : { lastAt }),
  }
  const hasState = enabled !== undefined || running !== undefined || lastAt !== undefined
  const warnings = [
    ...asArray(view.warnings).map(asString).filter((item): item is string => item !== undefined),
    ...analyzerWarnings(report),
  ]
  const quality = findings.filter(finding => finding.area === 'quality')
  return {
    ...(hasState ? { state } : {}),
    ...(asNumber(view.generatedAt) === undefined ? {} : { generatedAt: asNumber(view.generatedAt)! }),
    findings,
    feedback,
    quality: quality.length > 0 ? quality : qualityFromView(view),
    warnings,
  }
}

// ---------------------------------------------------------------------------
// Curator
// ---------------------------------------------------------------------------

export interface CuratorPlanItemView {
  readonly name: string
  readonly kind: string
  readonly reason?: string
  readonly target?: string
}

export interface CuratorSuppressedView {
  readonly name: string
  readonly reason?: string
  readonly at?: number
}

export interface CuratorLifecycleView {
  readonly name: string
  readonly state: string
  readonly staleDays?: number
  readonly idleDays?: number
}

export interface CuratorRunSummaryView {
  readonly runId: string
  readonly status?: string
  readonly at?: number
  readonly result?: string
}

export interface CuratorView {
  readonly paused?: boolean
  readonly lastRunAt?: number
  readonly runCount?: number
  readonly lastSummary?: string
  readonly runs: readonly CuratorRunSummaryView[]
  readonly plan: readonly CuratorPlanItemView[]
  readonly suppressed: readonly CuratorSuppressedView[]
  readonly lifecycle: readonly CuratorLifecycleView[]
}

/** Outcome of one `curator.run` call, read from the ack's returned lists. */
export interface CuratorRunResult {
  readonly skipped?: string
  readonly stale: readonly string[]
  readonly archived: readonly string[]
  readonly pending: readonly string[]
  readonly consolidated: readonly string[]
  readonly failed: readonly string[]
  readonly message?: string
  readonly runId?: string
}

function namesOf(raw: unknown): string[] {
  return asArray(raw).map((item): string | undefined => {
    if (typeof item === 'string') return item === '' ? undefined : item
    const record = asRecord(item)
    if (record === undefined) return undefined
    const name = firstString(record, ['name', 'skill', 'skillId'])
    const reason = firstString(record, ['reason'])
    if (name === undefined) return undefined
    return reason === undefined ? name : name + ' (' + reason + ')'
  }).filter((item): item is string => item !== undefined)
}

/** Normalize the `curator.run` ack: which skills were archived / staged / consolidated / skipped. */
export function normalizeCuratorRun(data: MutationAck): CuratorRunResult {
  const record = asRecord(data) ?? {}
  const consolidated = asArray(record.consolidated).map((item): string | undefined => {
    if (typeof item === 'string') return item
    const entry = asRecord(item)
    if (entry === undefined) return undefined
    const from = firstString(entry, ['from'])
    const into = firstString(entry, ['into'])
    if (from === undefined && into === undefined) return undefined
    return (from ?? '?') + ' → ' + (into ?? '?')
  }).filter((item): item is string => item !== undefined)
  const failed = asArray(record.failed).map((item): string | undefined => {
    if (typeof item === 'string') return item
    const entry = asRecord(item)
    if (entry === undefined) return undefined
    const name = firstString(entry, ['name', 'skill', 'skillId'])
    if (name === undefined) return undefined
    const reason = firstString(entry, ['reason'])
    return reason === undefined ? name : name + ' (' + reason + ')'
  }).filter((item): item is string => item !== undefined)
  const skipped = firstString(record, ['skipped'])
  const message = firstString(record, ['message'])
  const runId = firstString(record, ['runId'])
  return {
    ...(skipped === undefined ? {} : { skipped }),
    stale: namesOf(record.stale),
    archived: namesOf(record.archived),
    pending: namesOf(record.pending),
    consolidated,
    failed,
    ...(message === undefined ? {} : { message }),
    ...(runId === undefined ? {} : { runId }),
  }
}

function planItemView(raw: unknown): CuratorPlanItemView | undefined {
  if (typeof raw === 'string') return raw === '' ? undefined : { name: raw, kind: 'other' }
  const record = asRecord(raw)
  if (record === undefined) return undefined
  const name = firstString(record, ['name', 'skill', 'skillId', 'target', 'title'])
  if (name === undefined) return undefined
  const kind = firstString(record, ['kind', 'action', 'type', 'mode', 'to']) ?? 'other'
  const reason = firstString(record, ['reason', 'why', 'summary', 'detail'])
  const target = firstString(record, ['targetName', 'target'])
  return { name, kind, ...(reason === undefined ? {} : { reason }), ...(target === undefined || target === name ? {} : { target }) }
}

function suppressedFrom(raw: unknown): CuratorSuppressedView[] {
  if (Array.isArray(raw)) {
    return raw.map((item): CuratorSuppressedView | undefined => {
      if (typeof item === 'string') return item === '' ? undefined : { name: item }
      const record = asRecord(item)
      if (record === undefined) return undefined
      const name = firstString(record, ['name', 'skill', 'skillId'])
      if (name === undefined) return undefined
      const reason = firstString(record, ['reason', 'why', 'note'])
      const at = firstNumber(record, ['at', 'since', 'suppressedAt', 'createdAt'])
      return { name, ...(reason === undefined ? {} : { reason }), ...(at === undefined ? {} : { at }) }
    }).filter((item): item is CuratorSuppressedView => item !== undefined)
  }
  const record = asRecord(raw)
  if (record === undefined) return []
  const entries = asArray(record.names)
  if (Array.isArray(record.names)) {
    return entries.map((item): CuratorSuppressedView => {
      if (typeof item === 'string') return { name: item }
      const entry = asRecord(item)
      const name = firstString(entry, ['name', 'skill', 'skillId']) ?? String(item)
      const reason = firstString(entry, ['reason', 'why'])
      const at = firstNumber(entry, ['at', 'since', 'suppressedAt'])
      return { name, ...(reason === undefined ? {} : { reason }), ...(at === undefined ? {} : { at }) }
    })
  }
  return Object.entries(record).filter(([name]) => name !== 'version' && name !== 'future' && name !== 'names').map(([name, value]): CuratorSuppressedView => {
    const detail = asRecord(value)
    const reason = detail === undefined ? (typeof value === 'string' ? value : undefined) : firstString(detail, ['reason', 'why'])
    const at = detail === undefined ? undefined : firstNumber(detail, ['at', 'since', 'suppressedAt'])
    return { name, ...(reason === undefined ? {} : { reason }), ...(at === undefined ? {} : { at }) }
  })
}

function lifecycleFrom(raw: unknown): CuratorLifecycleView[] {
  const record = asRecord(raw)
  if (record !== undefined) {
    const skills = asArray(record.skills)
    const items = asArray(record.items)
    const rows = asArray(record.rows)
    const nested: unknown[] = skills.length > 0 ? skills : items.length > 0 ? items : rows
    if (nested.length > 0) return lifecycleFrom(nested)
    const states: CuratorLifecycleView[] = []
    for (const key of ['active', 'stale', 'archived']) {
      for (const name of asArray(record[key])) {
        const text = asString(name)
        if (text !== undefined) states.push({ name: text, state: key })
      }
    }
    return states
  }
  return asArray(raw).map((item): CuratorLifecycleView | undefined => {
    if (typeof item === 'string') return { name: item, state: 'unknown' }
    const entry = asRecord(item)
    if (entry === undefined) return undefined
    const name = firstString(entry, ['name', 'skill', 'skillId'])
    if (name === undefined) return undefined
    const state = firstString(entry, ['state', 'status', 'lifecycle']) ?? 'unknown'
    const staleDays = firstNumber(entry, ['staleDays', 'staleForDays', 'daysStale'])
    const idleDays = firstNumber(entry, ['idleDays', 'idleForDays', 'daysIdle'])
    return { name, state, ...(staleDays === undefined ? {} : { staleDays }), ...(idleDays === undefined ? {} : { idleDays }) }
  }).filter((item): item is CuratorLifecycleView => item !== undefined)
}

/** Normalize `curator.view` (`{status, suppressed}`): status = paused/lastRunAt/runCount/lastSummary/runs, suppressed = `{names}`. */
export function normalizeCurator(data: CuratorViewData): CuratorView {
  const status = asRecord(data.status) ?? {}
  const planSource = status.plan ?? status.actions ?? status.transitions ?? status.candidates ?? asRecord(status.plan)?.actions ?? asRecord(status.plan)?.items
  const plan = asArray(planSource).map(planItemView).filter((item): item is CuratorPlanItemView => item !== undefined)
  const lifecycleSource = status.lifecycle ?? status.lifecycleView ?? status.scope ?? status.skills
  const lifecycle = lifecycleFrom(lifecycleSource ?? status)
  const lastRunAt = firstNumber(status, ['lastRunAt', 'planAt', 'generatedAt', 'at', 'createdAt'])
  const runCount = firstNumber(status, ['runCount'])
  const lastSummary = firstString(status, ['lastSummary'])
  const paused = firstBoolean(status, ['paused', 'isPaused'])
  const runs = asArray(status.runs).map((item): CuratorRunSummaryView | undefined => {
    const entry = asRecord(item)
    if (entry === undefined) return undefined
    const runId = firstString(entry, ['runId', 'id'])
    if (runId === undefined) return undefined
    const statusWord = firstString(entry, ['status', 'state'])
    const at = firstNumber(entry, ['at', 'finishedAt', 'startedAt'])
    const result = firstString(entry, ['result', 'summary'])
    return { runId, ...(statusWord === undefined ? {} : { status: statusWord }), ...(at === undefined ? {} : { at }), ...(result === undefined ? {} : { result }) }
  }).filter((item): item is CuratorRunSummaryView => item !== undefined)
  return {
    ...(paused === undefined ? {} : { paused }),
    ...(lastRunAt === undefined ? {} : { lastRunAt }),
    ...(runCount === undefined ? {} : { runCount }),
    ...(lastSummary === undefined ? {} : { lastSummary }),
    runs,
    plan,
    suppressed: suppressedFrom(data.suppressed),
    lifecycle,
  }
}

// ---------------------------------------------------------------------------
// Maintenance
// ---------------------------------------------------------------------------

export interface MaintenanceFindingView {
  readonly signal: string
  readonly verdict: string
  readonly value?: number | string
  readonly skill?: string
  readonly detail?: string
}

export interface MaintenanceReachabilityView {
  readonly domain: string
  readonly unit?: string
  readonly total?: number
  readonly reachable?: number
  readonly unreachable?: number
  readonly detail?: string
}

export interface MaintenanceSignalView {
  readonly name: string
  readonly status?: string
  readonly value?: number | string
  readonly detail?: string
}

function displayValue(entry: JsonRecord, keys: readonly string[]): number | string | undefined {
  for (const key of keys) {
    const value = entry[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return undefined
}

function detailText(entry: JsonRecord, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = entry[key]
    if (typeof value === 'string') return value
    if (value !== undefined && value !== null) {
      try { return JSON.stringify(value) } catch { return String(value) }
    }
  }
  return undefined
}

export interface MaintenanceReportView {
  readonly at?: number
  readonly runId?: string
  readonly resultRef?: string
  readonly noIssues: boolean
  readonly findings: readonly MaintenanceFindingView[]
  readonly failed: readonly { readonly name: string; readonly reason?: string }[]
  readonly handoffEnabled?: boolean
}

export interface MaintenanceView {
  readonly state?: string
  readonly running?: boolean
  readonly lastAt?: number
  readonly reportId?: string
  readonly resultRef?: string
  readonly report: MaintenanceReportView | null
  readonly reachability: readonly MaintenanceReachabilityView[]
  readonly allMeasured?: boolean
  readonly signals: readonly MaintenanceSignalView[]
  readonly counts?: { readonly skills?: number; readonly warned?: number; readonly unreadable?: number; readonly findings?: number }
  readonly factsAt?: number
  readonly handoff?: boolean
}

function reportView(raw: unknown): MaintenanceReportView | null {
  const wrapped = asRecord(raw)
  if (wrapped === null || wrapped === undefined) return null
  const inner = asRecord(wrapped.report) ?? wrapped
  const findings = asArray(inner.findings).map((item): MaintenanceFindingView | undefined => {
    const entry = asRecord(item)
    if (entry === undefined) return undefined
    const signal = firstString(entry, ['signal', 'name', 'id'])
    if (signal === undefined) return undefined
    const verdict = firstString(entry, ['verdict', 'status']) ?? 'unknown'
    const value = displayValue(entry, ['value', 'count'])
    const skill = firstString(entry, ['skillId', 'skill'])
    const detail = detailText(entry, ['detail', 'message'])
    return { signal, verdict, ...(value === undefined ? {} : { value }), ...(skill === undefined ? {} : { skill }), ...(detail === undefined ? {} : { detail }) }
  }).filter((item): item is MaintenanceFindingView => item !== undefined)
  const failed = asArray(inner.failed).map((item): { name: string; reason?: string } | undefined => {
    if (typeof item === 'string') return { name: item }
    const entry = asRecord(item)
    if (entry === undefined) return undefined
    const name = firstString(entry, ['name', 'skill', 'skillId', 'signal'])
    if (name === undefined) return undefined
    const reason = firstString(entry, ['reason', 'detail', 'message'])
    return { name, ...(reason === undefined ? {} : { reason }) }
  }).filter((item): item is { name: string; reason?: string } => item !== undefined)
  const noIssues = inner.noIssues === true || (findings.every(finding => finding.verdict !== 'over') && failed.length === 0)
  const at = firstNumber(inner, ['finishedAt', 'startedAt', 'at', 'generatedAt'])
  const handoffEnabled = asBoolean(asRecord(inner.handoff)?.enabled)
  const runId = firstString(wrapped, ['runId']) ?? firstString(inner, ['runId'])
  const resultRef = firstString(wrapped, ['resultRef']) ?? firstString(inner, ['resultRef'])
  return {
    ...(at === undefined ? {} : { at }),
    ...(runId === undefined ? {} : { runId }),
    ...(resultRef === undefined ? {} : { resultRef }),
    noIssues,
    findings,
    failed,
    ...(handoffEnabled === undefined ? {} : { handoffEnabled }),
  }
}

/** Normalize `maintenance.view` (`{status, report, facts, reachability}`) into the page model. */
export function normalizeMaintenance(data: MaintenanceViewData): MaintenanceView {
  const status = asRecord(data.status) ?? {}
  const runs = asArray(status.runs)
  const firstRun = asRecord(runs[0])
  const state = firstString(status, ['status', 'state', 'phase'])
  const running = firstBoolean(status, ['active', 'running', 'inFlight'])
  const lastAt = firstNumber(status, ['lastAt', 'finishedAt', 'at', 'generatedAt']) ?? firstNumber(firstRun, ['at'])
  const reportId = firstString(status, ['reportId'])
  const resultRef = firstString(status, ['resultRef'])
  const report = reportView(data.report)
  const facts = asRecord(data.facts)
  const health = asRecord(facts?.health)
  const signals = asArray(health?.library).map((item): MaintenanceSignalView | undefined => {
    const entry = asRecord(item)
    if (entry === undefined) return undefined
    const name = firstString(entry, ['id', 'signal', 'name'])
    if (name === undefined) return undefined
    const statusWord = firstString(entry, ['verdict', 'status'])
    const value = displayValue(entry, ['value', 'count'])
    const detail = detailText(entry, ['detail', 'message'])
    return { name, ...(statusWord === undefined ? {} : { status: statusWord }), ...(value === undefined ? {} : { value }), ...(detail === undefined ? {} : { detail }) }
  }).filter((item): item is MaintenanceSignalView => item !== undefined)
  const countsRaw = asRecord(facts?.counts)
  const skillCount = firstNumber(countsRaw, ['skills'])
  const warnedCount = firstNumber(countsRaw, ['warned'])
  const unreadableCount = firstNumber(countsRaw, ['unreadable'])
  const findingCount = firstNumber(countsRaw, ['findings'])
  const counts = {
    ...(skillCount === undefined ? {} : { skills: skillCount }),
    ...(warnedCount === undefined ? {} : { warned: warnedCount }),
    ...(unreadableCount === undefined ? {} : { unreadable: unreadableCount }),
    ...(findingCount === undefined ? {} : { findings: findingCount }),
  }
  const hasCounts = Object.keys(counts).length > 0
  const reach = asRecord(data.reachability) ?? asRecord(facts?.reachability)
  const reachability = asArray(reach?.readings).map((item): MaintenanceReachabilityView | undefined => {
    const entry = asRecord(item)
    if (entry === undefined) return undefined
    const domain = firstString(entry, ['domain', 'name', 'id'])
    if (domain === undefined) return undefined
    const unit = firstString(entry, ['unit'])
    const total = firstNumber(entry, ['total'])
    const reachable = firstNumber(entry, ['reachable'])
    const unreachable = firstNumber(entry, ['unreachable'])
    const detail = detailText(entry, ['detail'])
    return { domain, ...(unit === undefined ? {} : { unit }), ...(total === undefined ? {} : { total }), ...(reachable === undefined ? {} : { reachable }), ...(unreachable === undefined ? {} : { unreachable }), ...(detail === undefined ? {} : { detail }) }
  }).filter((item): item is MaintenanceReachabilityView => item !== undefined)
  const allMeasured = asBoolean(reach?.allMeasured)
  const handoff = report?.handoffEnabled
  return {
    ...(state === undefined ? {} : { state }),
    ...(running === undefined ? {} : { running }),
    ...(lastAt === undefined ? {} : { lastAt }),
    ...(reportId === undefined ? {} : { reportId }),
    ...(resultRef === undefined ? {} : { resultRef }),
    report,
    reachability,
    ...(allMeasured === undefined ? {} : { allMeasured }),
    signals,
    ...(hasCounts ? { counts } : {}),
    ...(asNumber(facts?.generatedAt) === undefined ? {} : { factsAt: asNumber(facts?.generatedAt)! }),
    ...(handoff === undefined ? {} : { handoff }),
  }
}
