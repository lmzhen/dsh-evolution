/**
 * Tolerant adapters for the health and merge views (`skillHealth.rows`, `merge.view`, `merge.rows`):
 * the contract freezes the wrapper keys while nested G3 payloads stay passthrough. Pure and
 * defensive like `adapters.ts`: a missing field reads as unknown, never as a fabricated result.
 */
import type { HealthRowsData, MergeRow, MergeViewData } from '../shared/contract.ts'
import { asArray, asBoolean, asNumber, asRecord, asString, firstNumber, firstString, type JsonRecord } from './adapters.ts'
// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

export interface HealthFindingView {
  readonly rule: string
  readonly severity?: string
  readonly message?: string
  readonly count?: number
  readonly countIsMeaningful: boolean
}

export interface HealthDimsView {
  readonly bodyChars?: number
  readonly bodyTokens?: number
  readonly supportFiles?: number
  readonly stampDensityPerKb?: number
}

export interface HealthRowView {
  readonly name: string
  readonly verdict: 'healthy' | 'warn' | 'error' | 'unreadable' | 'needs-restructure' | string
  readonly findings: readonly HealthFindingView[]
  readonly dims?: HealthDimsView
  readonly protection?: string
}

export interface HealthSignalView {
  readonly name: string
  readonly status: 'pass' | 'warn' | 'unknown' | 'error' | 'not-run' | string
  readonly detail?: string
  readonly count?: number | string
}

export interface HealthView {
  readonly rows: readonly HealthRowView[]
  readonly signals: readonly HealthSignalView[]
  readonly truncated: boolean
  readonly readAt?: number
  readonly scan: { readonly status: 'complete' | 'partial' | 'unavailable' | string; readonly unreadable: readonly string[]; readonly reasons: readonly string[] }
}

/** The 13 probe/health signals, in the fixed order the store signs them. */
export const PROBE_SIGNALS = [
  'dedup_group',
  'prefix_cluster',
  'usage_observed',
  'stamp_density',
  'body_size',
  'dup_heading',
  'overlong_line',
  'pointer_missing',
  'citation_resolution',
  'demand',
  'narrow_name',
  'description_chars',
  'quality_low',
] as const

function healthFindingView(raw: unknown): HealthFindingView | undefined {
  if (typeof raw === 'string') return raw === '' ? undefined : { rule: raw, countIsMeaningful: true }
  const record = asRecord(raw)
  if (record === undefined) return undefined
  const rule = firstString(record, ['rule', 'code', 'id', 'signal']) ?? 'unknown'
  const severity = firstString(record, ['severity', 'level'])
  const message = firstString(record, ['message', 'detail', 'label'])
  const count = asNumber(record.count)
  const countIsMeaningful = asBoolean(record.countIsMeaningful) ?? true
  return { rule, ...(severity === undefined ? {} : { severity }), ...(message === undefined ? {} : { message }), ...(count === undefined ? {} : { count }), countIsMeaningful }
}

function dimsView(raw: unknown): HealthDimsView | undefined {
  const record = asRecord(raw)
  if (record === undefined) return undefined
  const bodyChars = firstNumber(record, ['bodyChars', 'chars'])
  const bodyTokens = firstNumber(record, ['bodyTokens', 'tokens'])
  const supportFiles = firstNumber(record, ['supportFiles', 'supportCount'])
  const stampDensityPerKb = firstNumber(record, ['stampDensityPerKb'])
  const dims: HealthDimsView = { ...(bodyChars === undefined ? {} : { bodyChars }), ...(bodyTokens === undefined ? {} : { bodyTokens }), ...(supportFiles === undefined ? {} : { supportFiles }), ...(stampDensityPerKb === undefined ? {} : { stampDensityPerKb }) }
  return Object.keys(dims).length === 0 ? undefined : dims
}

function healthRowView(raw: unknown): HealthRowView | undefined {
  const record = asRecord(raw)
  if (record === undefined) return undefined
  const name = firstString(record, ['name', 'skill', 'skillId'])
  if (name === undefined) return undefined
  const verdict = firstString(record, ['verdict', 'status']) ?? 'unknown'
  const findings = asArray(record.findings).map(healthFindingView).filter((item): item is HealthFindingView => item !== undefined)
  const dims = dimsView(record.dims)
  const protectedBy = firstString(record, ['protection', 'protectedBy'])
  return { name, verdict, findings, ...(dims === undefined ? {} : { dims }), ...(protectedBy === undefined ? {} : { protection: protectedBy }) }
}

/** Normalize the 13 signals from probe facts / a signals payload; missing signals read as `not-run`. */
export function normalizeSignals(raw: unknown): HealthSignalView[] {
  const record = asRecord(raw)
  const byName = new Map<string, HealthSignalView>()
  const add = (name: string, status: string, detail?: string, count?: number | string): void => {
    byName.set(name, { name, status, ...(detail === undefined ? {} : { detail }), ...(count === undefined ? {} : { count }) })
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const entry = asRecord(item)
      if (entry === undefined) continue
      const name = firstString(entry, ['signal', 'name', 'key', 'id'])
      if (name === undefined) continue
      const status = firstString(entry, ['status', 'state', 'verdict', 'result']) ?? 'unknown'
      const detailRaw = entry.detail ?? entry.message
      const detail = Array.isArray(detailRaw) ? detailRaw.map(String).join(' · ') : asString(detailRaw)
      add(name, status, detail, signalValue(entry))
    }
  } else if (record !== undefined) {
    for (const [name, value] of Object.entries(record)) {
      if (typeof value === 'string') add(name, value)
      else if (typeof value === 'number') add(name, 'ok', undefined, value)
      else {
        const entry = asRecord(value)
        if (entry === undefined) continue
        add(name, firstString(entry, ['status', 'state', 'verdict']) ?? 'unknown', firstString(entry, ['detail', 'message']), signalValue(entry))
      }
    }
  }
  return PROBE_SIGNALS.map(name => byName.get(name) ?? { name, status: 'not-run' })
}

function signalValue(entry: JsonRecord): number | string | undefined {
  for (const key of ['count', 'n', 'value']) {
    const value = entry[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return undefined
}

/**
 * Normalize `skillHealth.rows` (`{rows, truncated, readAt, scan}`) into the page model. The richer
 * `maintenance.view.facts.health` (HealthReport) is passed as `healthFacts`: its `scan` carries
 * the partial/unreadable detail and its `library` carries the 13 drift signals (the rows wrapper
 * only reports `complete|unavailable` and no per-signal values).
 */
export function normalizeHealth(data: HealthRowsData, healthFacts?: unknown): HealthView {
  const facts = asRecord(healthFacts)
  const rows = asArray(data.rows).map(healthRowView).filter((item): item is HealthRowView => item !== undefined)
  const scanRaw = asRecord(facts?.scan) ?? asRecord(data.scan) ?? {}
  const scanStatus = firstString(scanRaw, ['status']) ?? 'complete'
  const scan = {
    status: scanStatus,
    unreadable: asArray(scanRaw.unreadable).map(asString).filter((item): item is string => item !== undefined),
    reasons: asArray(scanRaw.reasons).map(asString).filter((item): item is string => item !== undefined),
  }
  return {
    rows,
    signals: normalizeSignals(facts?.library),
    truncated: data.truncated === true,
    ...(asNumber(data.readAt) === undefined ? {} : { readAt: asNumber(data.readAt)! }),
    scan,
  }
}

// ---------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------

export interface MergeRowView {
  readonly id: string
  readonly queue: string
  readonly state?: string
  readonly stage?: string
  readonly a?: string
  readonly b?: string
  readonly names: readonly string[]
  readonly target?: string
  readonly mode?: string
  readonly summary?: string
  readonly rationale?: string
  readonly confidence?: number
  readonly createdAt?: number
  readonly expiresAt?: number | null
  readonly expired: boolean
  readonly failure?: string
  readonly reason?: string
  readonly runId?: string
}

/** Read one `MergeRow` (tolerant to the older field names) into the view model. */
export function mergeRowView(row: MergeRow): MergeRowView {
  const record = row as JsonRecord
  const names = asArray(record.names).map(asString).filter((item): item is string => item !== undefined)
  const a = firstString(record, ['a']) ?? (names.length > 0 ? names[0] : undefined)
  const b = firstString(record, ['b']) ?? (names.length > 1 ? names[1] : undefined)
  const target = firstString(record, ['target', 'targetName', 'actualTarget'])
  const summary = firstString(record, ['summary', 'summaryBoth', 'summaryA'])
  const rationale = firstString(record, ['rationale', 'reason'])
  const mode = firstString(record, ['mode'])
  const expiresAt = asNumber(record.expiresAt) ?? null
  return {
    id: String(record.id ?? ''),
    queue: firstString(record, ['queue']) ?? 'pending',
    ...(firstString(record, ['state']) === undefined ? {} : { state: firstString(record, ['state'])! }),
    ...(firstString(record, ['stage']) === undefined ? {} : { stage: firstString(record, ['stage'])! }),
    ...(a === undefined ? {} : { a }),
    ...(b === undefined ? {} : { b }),
    names: names.length > 0 ? names : [a, b].filter((item): item is string => item !== undefined),
    ...(target === undefined ? {} : { target }),
    ...(mode === undefined ? {} : { mode }),
    ...(summary === undefined ? {} : { summary }),
    ...(rationale === undefined || rationale === summary ? {} : { rationale }),
    ...(asNumber(record.confidence) === undefined ? {} : { confidence: asNumber(record.confidence)! }),
    ...(asNumber(record.createdAt) === undefined ? {} : { createdAt: asNumber(record.createdAt)! }),
    expiresAt,
    expired: record.expired === true || record.reason === 'ttl_expired',
    ...(firstString(record, ['failure']) === undefined ? {} : { failure: firstString(record, ['failure'])! }),
    ...(firstString(record, ['reason']) === undefined ? {} : { reason: firstString(record, ['reason'])! }),
    ...(firstString(record, ['runId']) === undefined ? {} : { runId: firstString(record, ['runId'])! }),
  }
}

export interface MergeView {
  readonly counts: { readonly verify: number; readonly pending: number; readonly fuse: number; readonly skipped: number }
  readonly active: readonly MergeRowView[]
  readonly expired: readonly MergeRowView[]
  readonly last?: { readonly id: string; readonly state?: string; readonly stage?: string; readonly endedAt?: number; readonly error?: string }
  readonly degraded: readonly string[]
  readonly notes: readonly string[]
  readonly readAt?: number
}

function countOf(counts: Record<string, unknown> | undefined, key: string): number {
  const value = counts?.[key]
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0
}

/** Normalize `merge.view` into the page model (counts are the flat four queues per MG-17). */
export function normalizeMergeView(data: MergeViewData): MergeView {
  const counts = asRecord(data.counts) ?? {}
  const active = asArray(data.active).map(item => mergeRowView(item as MergeRow))
  const expired = asArray(data.expired).map(item => mergeRowView(item as MergeRow))
  const lastRaw = asRecord(data.last)
  const last = lastRaw === undefined ? undefined : {
    id: String(lastRaw.id ?? ''),
    ...(firstString(lastRaw, ['state']) === undefined ? {} : { state: firstString(lastRaw, ['state'])! }),
    ...(firstString(lastRaw, ['stage']) === undefined ? {} : { stage: firstString(lastRaw, ['stage'])! }),
    ...(asNumber(lastRaw.endedAt) === undefined ? {} : { endedAt: asNumber(lastRaw.endedAt)! }),
    ...(firstString(lastRaw, ['error', 'failure']) === undefined ? {} : { error: firstString(lastRaw, ['error', 'failure'])! }),
  }
  const degraded = Array.isArray(data.degraded) ? data.degraded.map(String) : []
  const notes = asArray(data.notes).map(String)
  return {
    counts: { verify: countOf(counts, 'verify'), pending: countOf(counts, 'pending'), fuse: countOf(counts, 'fuse'), skipped: countOf(counts, 'skipped') },
    active,
    expired,
    ...(last === undefined ? {} : { last }),
    degraded,
    notes,
    ...(asNumber(data.readAt) === undefined ? {} : { readAt: asNumber(data.readAt)! }),
  }
}

/** The expired-only toolbar is reachable whenever pending rows or expired history exist. */
export function showExpiredToggle(queue: 'verify' | 'pending' | 'fuse' | 'skipped', pending: number, expired: number): boolean {
  return queue === 'pending' && (pending > 0 || expired > 0)
}
