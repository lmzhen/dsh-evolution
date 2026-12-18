/** Legacy B-state (meta/usage/artifact/events) over E2 projection events, for the build-time façade. */
import { EvolutionError as LegacyError } from '../shared/errors.ts'
import { prepareContent, sha256Hex } from '../shared/content.ts'
import { utf8 } from '../shared/codec.ts'
import { isEventType } from '../shared/events.ts'
import { LIMITS } from '../shared/limits.ts'
import type { Actor } from '../shared/model.ts'
import type { Vault } from '../vault/vault.ts'
import { legacyEventsToE2 } from './legacy-plan-convert.ts'

const STATE_KINDS = new Set(['feedback.record', 'usage.bump', 'artifact.put', 'artifact.putMany', 'meta.set', 'graph.state', 'review.state', 'curator.state', 'job.debt', 'merge.legacy_skipped', 'report.put'])
const META_KEY_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/
const RESERVED_META_KEYS = new Set(['revision', 'instance', 'schema_version', 'migration.state', 'created_at', 'migration.info', 'migration.legacy_map', 'approval.executed'])
const ARTIFACT_ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/

export interface LegacyStateEvent { readonly type: string; readonly payload: Record<string, unknown> }
export interface LegacyStatePlan {
  readonly kind: string
  readonly actor: { readonly type: string; readonly id?: string }
  readonly events?: readonly LegacyStateEvent[]
  readonly meta?: ReadonlyArray<{ readonly key: string; readonly value: string | null; readonly expect?: string | null }>
  readonly usage?: ReadonlyArray<{ readonly key: string; readonly window?: string; readonly count?: number; readonly expectRev?: number | null; readonly meta?: unknown }>
  readonly artifacts?: ReadonlyArray<{ readonly id?: string; readonly kind: string; readonly content: { readonly text: string } | { readonly bytesBase64: string }; readonly meta?: unknown }>
  readonly dedupeKey?: string
  readonly runId?: string | null
}
export interface LegacyStateReceipt { txId: string; rev: number; class: 'B'; kind: string; events: readonly LegacyStateEvent[]; artifactIds: string[]; deduped: boolean }
export interface LegacyStateReader {
  getMeta(key: string): string | null
  getUsage(query?: { prefix?: string }): Array<Record<string, unknown>>
  getArtifact(id: string): Record<string, unknown> | null
}

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalid(reason: string, detail: Record<string, unknown> = {}): LegacyError {
  return new LegacyError('PLAN_INVALID', { reason, ...detail })
}

function byteLength(value: string): number { return utf8(value).length }

function jsonValue(value: unknown, field: string): string {
  let text: string
  try { text = JSON.stringify(value) } catch { throw invalid('not-serializable', { field }) }
  if (text === undefined) text = 'null'
  if (byteLength(text) > LIMITS.maxMetaValueBytes) throw new LegacyError('META_TOO_LARGE', { field, max: LIMITS.maxMetaValueBytes })
  return text
}

function e2Actor(type: string, id?: string): Actor {
  const actorId = id !== undefined && id !== '' ? id : undefined
  if (type === 'user') return { kind: 'human', ...(actorId === undefined ? {} : { id: actorId }) }
  if (type === 'system' || type === 'migration') return { kind: 'system', ...(actorId === undefined ? {} : { id: actorId }) }
  if (type === 'external') return { kind: 'external', ...(actorId === undefined ? {} : { id: actorId }) }
  if (type === 'agent') return { kind: 'job', ...(actorId === undefined ? {} : { id: actorId, jobId: actorId }) }
  return { kind: 'model', ...(actorId === undefined ? {} : { id: actorId, sessionId: actorId }) }
}

interface NormalizedState {
  kind: string
  actor: { type: string; id?: string }
  events: LegacyStateEvent[]
  meta: Array<{ key: string; value: string | null; expect?: string | null }>
  usage: Array<{ key: string; window: string; count?: number; expectRev?: number | null; meta?: unknown }>
  artifacts: Array<{ id?: string; kind: string; hash: string; bytes: Uint8Array; meta: unknown }>
  dedupeKey: string | null
  runId: string | null
}

function normalizeEvents(raw: unknown): LegacyStateEvent[] {
  if (!Array.isArray(raw)) throw invalid('events-array')
  if (raw.length > LIMITS.maxEventsPerTx) throw new LegacyError('PLAN_TOO_LARGE', { field: 'state-events' })
  return raw.map((item, index) => {
    if (!plain(item) || typeof item.type !== 'string' || !isEventType(item.type)) throw invalid('event-type', { index })
    const payload = item.payload ?? {}
    if (!plain(payload)) throw invalid('event-payload', { index })
    if (byteLength(JSON.stringify(payload)) > LIMITS.maxEventPayloadBytes) throw new LegacyError('PLAN_TOO_LARGE', { field: 'event-payload', index })
    return { type: item.type, payload }
  })
}

function normalizeMeta(raw: unknown): NormalizedState['meta'] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw invalid('meta-array')
  if (raw.length > 256) throw new LegacyError('PLAN_TOO_LARGE', { field: 'state-ops' })
  const seen = new Set<string>()
  return raw.map((item, index) => {
    if (!plain(item) || typeof item.key !== 'string' || !META_KEY_RE.test(item.key) || RESERVED_META_KEYS.has(item.key) || item.key.startsWith('state.dedupe.')) throw invalid('state-key', { index })
    if (seen.has(item.key)) throw invalid('duplicate-meta-key', { key: item.key })
    seen.add(item.key)
    if (item.value !== null && typeof item.value !== 'string') throw invalid('meta-value', { key: item.key })
    if (typeof item.value === 'string' && byteLength(item.value) > LIMITS.maxMetaValueBytes) throw new LegacyError('META_TOO_LARGE', { key: item.key, max: LIMITS.maxMetaValueBytes })
    if (item.expect !== undefined && item.expect !== null && typeof item.expect !== 'string') throw invalid('meta-expect', { key: item.key })
    return { key: item.key, value: item.value as string | null, ...(item.expect === undefined ? {} : { expect: (item.expect as string | null) ?? null }) }
  })
}

function normalizeUsage(raw: unknown): NormalizedState['usage'] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw invalid('usage-array')
  if (raw.length > 256) throw new LegacyError('PLAN_TOO_LARGE', { field: 'state-ops' })
  const seen = new Set<string>()
  return raw.map((item, index) => {
    if (!plain(item) || typeof item.key !== 'string' || item.key.length === 0 || item.key.length > 128) throw invalid('state-key', { index })
    const window = typeof item.window === 'string' && item.window.length > 0 && item.window.length <= 64 ? item.window : item.window === undefined ? 'all' : ''
    if (window === '') throw invalid('usage-window', { key: item.key })
    const pair = `${item.key}\u0000${window}`
    if (seen.has(pair)) throw invalid('duplicate-usage', { key: item.key, window })
    seen.add(pair)
    if (item.count !== undefined && (typeof item.count !== 'number' || !Number.isInteger(item.count) || item.count < 0)) throw invalid('usage-count', { key: item.key })
    if (item.expectRev !== undefined && item.expectRev !== null && (typeof item.expectRev !== 'number' || !Number.isInteger(item.expectRev))) throw invalid('usage-expect-rev', { key: item.key })
    const out: NormalizedState['usage'][number] = { key: item.key, window }
    if (item.count !== undefined) out.count = item.count as number
    if (item.expectRev !== undefined) out.expectRev = (item.expectRev as number | null) ?? null
    if (Object.hasOwn(item, 'meta')) {
      const encoded = item.meta === undefined || item.meta === null ? null : JSON.parse(jsonValue(item.meta, `usage[${index}].meta`)) as unknown
      out.meta = encoded
    }
    return out
  })
}

function normalizeArtifacts(raw: unknown): NormalizedState['artifacts'] {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) throw invalid('artifacts-array')
  if (raw.length > 256) throw new LegacyError('PLAN_TOO_LARGE', { field: 'state-ops' })
  const seen = new Set<string>()
  return raw.map((item, index) => {
    if (!plain(item) || typeof item.kind !== 'string' || item.kind.length === 0 || item.kind.length > 64) throw invalid('artifact-kind', { index })
    let id: string | undefined
    if (item.id !== undefined) {
      if (typeof item.id !== 'string' || !ARTIFACT_ID_RE.test(item.id)) throw invalid('artifact-id', { index })
      if (seen.has(item.id)) throw invalid('duplicate-artifact-id', { id: item.id })
      seen.add(item.id)
      id = item.id
    }
    if (!plain(item.content)) throw invalid('artifact-content', { index })
    const hasText = typeof item.content.text === 'string'
    const hasBytes = typeof item.content.bytesBase64 === 'string'
    if (hasText === hasBytes) throw invalid('artifact-content-shape', { index })
    const prepared = prepareContent({ kind: 'artifact', ...(hasText ? { text: item.content.text as string } : { bytesBase64: item.content.bytesBase64 as string }) })
    const meta = Object.hasOwn(item, 'meta') ? JSON.parse(jsonValue(item.meta, `artifacts[${index}].meta`)) as unknown : null
    const bytes = prepared.bytes ?? utf8(prepared.text ?? '')
    return { ...(id === undefined ? {} : { id }), kind: item.kind, hash: prepared.hash, bytes, meta }
  })
}

function normalizeState(input: unknown): NormalizedState {
  if (!plain(input)) throw invalid('state-shape')
  if (typeof input.kind !== 'string' || !STATE_KINDS.has(input.kind)) throw new LegacyError('STATE_KIND_UNKNOWN', { kind: input.kind })
  if (!plain(input.actor) || typeof input.actor.type !== 'string' || !['session', 'agent', 'user', 'system', 'migration', 'external'].includes(input.actor.type)) throw invalid('state-actor')
  const actor = { type: input.actor.type, ...(typeof input.actor.id === 'string' ? { id: input.actor.id } : {}) }
  const events = normalizeEvents(input.events ?? [])
  const meta = normalizeMeta(input.meta)
  const usage = normalizeUsage(input.usage)
  const artifacts = normalizeArtifacts(input.artifacts)
  if (meta.length + usage.length + artifacts.length + events.length === 0) throw invalid('empty-state')
  if (input.dedupeKey !== undefined && (typeof input.dedupeKey !== 'string' || input.dedupeKey.length === 0 || input.dedupeKey.length > 256)) throw invalid('dedupe-key')
  if (input.runId !== undefined && input.runId !== null && typeof input.runId !== 'string') throw invalid('runId')
  let sizeText: string
  try { sizeText = JSON.stringify(input) } catch { throw invalid('not-serializable') }
  if (byteLength(sizeText) > LIMITS.maxPlanBytes) throw new LegacyError('PLAN_TOO_LARGE', { field: 'state-plan' })
  return {
    kind: input.kind, actor, events, meta, usage, artifacts,
    dedupeKey: typeof input.dedupeKey === 'string' ? input.dedupeKey : null,
    runId: typeof input.runId === 'string' ? input.runId : null,
  }
}

interface EventOut { kind: string; payload: Record<string, unknown> }

export async function applyLegacyState(
  vault: Vault, input: LegacyStatePlan, read: <T>(fn: (reader: LegacyStateReader) => T) => T,
): Promise<LegacyStateReceipt> {
  const plan = normalizeState(input)
  const actor = e2Actor(plan.actor.type, plan.actor.id)
  const now = vault.io.now()
  const dedupeMetaKey = plan.dedupeKey === null ? null : `state.dedupe.${sha256Hex(plan.dedupeKey)}`
  return vault.withHomeLock(async () => {
    if (plan.runId !== null && vault.db.getRun(plan.runId) === null) throw new LegacyError('RUN_NOT_FOUND', { runId: plan.runId })
    if (dedupeMetaKey !== null) {
      const existing = read((reader) => reader.getMeta(dedupeMetaKey))
      if (existing !== null) {
        try {
          const parsed = JSON.parse(existing) as { txId?: unknown; rev?: unknown; artifactIds?: unknown }
          if (typeof parsed.txId === 'string' && typeof parsed.rev === 'number') {
            return { txId: parsed.txId, rev: parsed.rev, class: 'B' as const, kind: plan.kind, events: [], artifactIds: Array.isArray(parsed.artifactIds) ? parsed.artifactIds.filter((id): id is string => typeof id === 'string') : [], deduped: true }
          }
        } catch { /* corrupt dedupe record is overwritten */ }
      }
    }
    const rev = vault.eventSeq() + 1
    const txId = `tx_b_${now.toString(36)}_${rev.toString(36)}`
    const out: EventOut[] = []
    for (const op of plan.meta) {
      const current = read((reader) => reader.getMeta(op.key))
      if (Object.hasOwn(op, 'expect') && current !== op.expect) throw new LegacyError('STALE', { key: op.key, expected: op.expect, actual: current, reason: 'meta-cas' })
      out.push({ kind: 'meta.recorded', payload: { key: op.key, value: op.value } })
    }
    for (const op of plan.usage) {
      const existing = read((reader) => reader.getUsage({ prefix: op.key }).find((row) => row.key === op.key && row.window === op.window) ?? null)
      const currentRev = existing !== null && typeof existing.updatedRev === 'number' ? existing.updatedRev : null
      if (Object.hasOwn(op, 'expectRev') && currentRev !== op.expectRev) throw new LegacyError('STALE', { key: op.key, window: op.window, expected: op.expectRev, actual: currentRev, reason: 'usage-cas' })
      const count = op.count !== undefined ? op.count : existing !== null && typeof existing.count === 'number' ? existing.count : 0
      const meta = Object.hasOwn(op, 'meta') ? op.meta === undefined ? null : op.meta : existing?.meta ?? null
      out.push({ kind: 'usage.recorded', payload: { key: op.key, window: op.window, count, meta, updatedTx: txId, updatedRev: rev } })
    }
    const artifactIds: string[] = []
    for (const [index, op] of plan.artifacts.entries()) {
      const id = op.id ?? `art_${now.toString(36)}_${rev.toString(36)}_${index}`
      const existing = read((reader) => reader.getArtifact(id))
      if (existing !== null) {
        if (existing.kind !== op.kind || existing.contentHash !== op.hash) throw invalid('artifact-conflict', { id })
        artifactIds.push(id)
        continue
      }
      const actual = vault.putBlob(op.bytes, 'artifact')
      if (actual !== op.hash) throw invalid('artifact-hash', { id })
      artifactIds.push(id)
      out.push({ kind: 'artifact.recorded', payload: { artifactId: id, artifactKind: op.kind, contentHash: op.hash, createdAt: now, meta: op.meta } })
    }
    for (const event of legacyEventsToE2(plan.events)) out.push(event)
    if (dedupeMetaKey !== null) out.push({ kind: 'meta.recorded', payload: { key: dedupeMetaKey, value: JSON.stringify({ txId, rev, artifactIds }) } })
    vault.db.runTransaction(() => {
      for (const event of out) vault.db.appendEvent(event.kind, actor, event.payload, undefined, now)
      vault.db.appendEvent('legacy.state.tx', actor, { txId, kind: plan.kind, actor: plan.actor, at: now, rev, runId: plan.runId, result: {} }, undefined, now)
    })
    return { txId, rev: vault.headSeq(), class: 'B' as const, kind: plan.kind, events: plan.events, artifactIds, deduped: false }
  })
}
