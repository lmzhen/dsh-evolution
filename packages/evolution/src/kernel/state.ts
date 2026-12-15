/**
 * Public kernel state-write API (DCR-G1b-02): one B transaction for meta / usage / artifact / events.
 * No ops, no dirty, no file materialization; rev+1; single HomeLock; events must have this tx as parent.
 * Content writes are NOT allowed here (use TxPlan -> apply/propose); state writes never create paths.
 */
import { prepareContent, sha256Hex } from '../shared/content.ts'
import { EvolutionError } from '../shared/errors.ts'
import { LIMITS } from '../shared/limits.ts'
import { newArtifactId, newTxId } from './ids.ts'
import { validateEventDrafts, type Actor, type EventDraft } from './plan.ts'
import { currentRevision, insertContentInTx, insertEventInTx, setRevision, type KernelRuntime } from './store.ts'

export const STATE_KINDS = [
  'feedback.record',
  'usage.bump',
  'artifact.put',
  'artifact.putMany',
  'meta.set',
  'graph.state',
  'review.state',
  'curator.state',
  'job.debt',
  'merge.legacy_skipped',
  'report.put',
] as const
export type StateKind = (typeof STATE_KINDS)[number]

const STATE_KIND_SET: ReadonlySet<string> = new Set(STATE_KINDS)
const META_KEY_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/
const USAGE_KEY_RE = /^[^\u0000-\u001f]{1,128}$/u
const ARTIFACT_ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/
const RESERVED_META_KEYS = new Set(['revision', 'instance', 'schema_version', 'migration.state', 'created_at', 'migration.info', 'migration.legacy_map', 'approval.executed'])
const DEDUPE_PREFIX = 'state.dedupe.'

export interface MetaOp { key: string; value: string | null; expect?: string | null }
export interface UsageOp { key: string; window?: string; count?: number; expectRev?: number | null; meta?: unknown }
export interface ArtifactOp { id?: string; kind: string; content: { text: string } | { bytesBase64: string }; meta?: unknown }
export interface StatePlan {
  kind: StateKind | string; actor: Actor; events?: EventDraft[]; meta?: MetaOp[]; usage?: UsageOp[]; artifacts?: ArtifactOp[]; dedupeKey?: string; runId?: string | null
}
export interface StateReceipt { txId: string; rev: number; class: 'B'; kind: string; events: EventDraft[]; artifactIds: string[]; deduped: boolean }

function inval(reason: string, detail: Record<string, unknown> = {}): EvolutionError { return new EvolutionError('PLAN_INVALID', { reason, ...detail }) }
function isPlainObject(v: unknown): v is Record<string, unknown> { return typeof v === 'object' && v !== null && !Array.isArray(v) }
function assertKey(key: unknown, field: string, kind: 'meta' | 'usage' = 'meta'): string { if (typeof key !== 'string' || !(kind === 'usage' ? USAGE_KEY_RE : META_KEY_RE).test(key)) throw inval('state-key', { field, key }); return key }

function jsonSize(value: unknown, field: string): string {
  let json: string
  try {
    json = JSON.stringify(value)
  } catch {
    throw inval('not-serializable', { field })
  }
  if (Buffer.byteLength(json, 'utf8') > LIMITS.maxMetaValueBytes) {
    throw new EvolutionError('META_TOO_LARGE', { field, max: LIMITS.maxMetaValueBytes })
  }
  return json
}

function validateActor(raw: unknown): Actor {
  if (!isPlainObject(raw) || typeof raw.type !== 'string') throw inval('state-actor')
  const type = raw.type
  if (!['session', 'agent', 'user', 'system', 'migration', 'external'].includes(type)) throw inval('state-actor-type', { type })
  if (raw.id !== undefined && typeof raw.id !== 'string') throw inval('state-actor-id')
  return { type: type as Actor['type'], ...(typeof raw.id === 'string' ? { id: raw.id } : {}) }
}

interface PreparedState {
  kind: string
  actor: Actor
  events: EventDraft[]
  meta: MetaOp[]
  usage: UsageOp[]
  artifacts: Array<{ id: string; kind: string; hash: string; text: string | null; bytes: Uint8Array | null; size: number; metaJson: string | null }>
  dedupeKey: string | null
  runId: string | null
}

function normalizeMetaOps(metaRaw: unknown[]): MetaOp[] {
  const metaSeen = new Set<string>()
  return metaRaw.map((m, i) => {
    if (!isPlainObject(m)) throw inval('meta-op', { index: i })
    const key = assertKey(m.key, `meta[${i}].key`)
    if (RESERVED_META_KEYS.has(key) || key.startsWith(DEDUPE_PREFIX)) throw inval('reserved-meta-key', { key })
    if (metaSeen.has(key)) throw inval('duplicate-meta-key', { key })
    metaSeen.add(key)
    if (m.value !== null && typeof m.value !== 'string') throw inval('meta-value', { key })
    let value: string | null = m.value as string | null
    if (typeof value === 'string') {
      if (Buffer.byteLength(value, 'utf8') > LIMITS.maxMetaValueBytes) throw new EvolutionError('META_TOO_LARGE', { key, max: LIMITS.maxMetaValueBytes })
    } else {
      value = null
    }
    if (Object.hasOwn(m, 'expect') && m.expect !== null && typeof m.expect !== 'string') throw inval('meta-expect', { key })
    return { key, value, ...(Object.hasOwn(m, 'expect') ? { expect: (m.expect as string | null) ?? null } : {}) }
  })
}

function normalizeUsageOps(usageRaw: unknown[]): UsageOp[] {
  const usageSeen = new Set<string>()
  return usageRaw.map((u, i) => {
    if (!isPlainObject(u)) throw inval('usage-op', { index: i })
    const key = assertKey(u.key, `usage[${i}].key`, 'usage')
    if (u.window !== undefined && (typeof u.window !== 'string' || u.window.length === 0 || u.window.length > 64)) throw inval('usage-window', { key })
    const window = (u.window as string | undefined) ?? 'all'
    const pair = `${key}\u0000${window}`
    if (usageSeen.has(pair)) throw inval('duplicate-usage', { key, window })
    usageSeen.add(pair)
    if (u.count !== undefined && (typeof u.count !== 'number' || !Number.isInteger(u.count) || u.count < 0)) throw inval('usage-count', { key })
    if (Object.hasOwn(u, 'expectRev') && u.expectRev !== null && !(typeof u.expectRev === 'number' && Number.isInteger(u.expectRev))) throw inval('usage-expect-rev', { key })
    let metaJson: string | null | undefined
    if (Object.hasOwn(u, 'meta')) metaJson = jsonSize(u.meta, `usage[${i}].meta`)
    return {
      key,
      window,
      ...(u.count !== undefined ? { count: u.count as number } : {}),
      ...(Object.hasOwn(u, 'expectRev') ? { expectRev: (u.expectRev as number | null) ?? null } : {}),
      ...(metaJson !== undefined ? { meta: metaJson === null ? null : JSON.parse(metaJson) } : {}),
    }
  })
}

function normalizeArtifactOps(artifactRaw: unknown[]): PreparedState['artifacts'] {
  const artifactIdSeen = new Set<string>()
  return artifactRaw.map((a, i) => {
    if (!isPlainObject(a)) throw inval('artifact-op', { index: i })
    const kind = a.kind
    if (typeof kind !== 'string' || kind.length === 0 || kind.length > 64) throw inval('artifact-kind', { index: i })
    let id: string
    if (a.id !== undefined) {
      if (typeof a.id !== 'string' || !ARTIFACT_ID_RE.test(a.id)) throw inval('artifact-id', { index: i })
      if (artifactIdSeen.has(a.id)) throw inval('duplicate-artifact-id', { id: a.id })
      artifactIdSeen.add(a.id)
      id = a.id
    } else {
      id = newArtifactId(0)
    }
    if (!isPlainObject(a.content)) throw inval('artifact-content', { index: i })
    const hasText = typeof a.content.text === 'string'
    const hasBytes = typeof a.content.bytesBase64 === 'string'
    if (hasText === hasBytes) throw inval('artifact-content-shape', { index: i })
    const prepared = prepareContent({
      kind: 'artifact',
      ...(hasText ? { text: a.content.text as string } : { bytesBase64: a.content.bytesBase64 as string }),
    })
    const metaJson = Object.hasOwn(a, 'meta') ? jsonSize(a.meta, `artifacts[${i}].meta`) : null
    return { id, kind, hash: prepared.hash, text: prepared.text, bytes: prepared.bytes, size: prepared.size, metaJson }
  })
}

function normalizeState(input: unknown): PreparedState {
  if (!isPlainObject(input)) throw inval('state-shape')
  const kind = input.kind
  if (typeof kind !== 'string' || !STATE_KIND_SET.has(kind)) throw new EvolutionError('STATE_KIND_UNKNOWN', { kind })
  const actor = validateActor(input.actor)
  const events = validateEventDrafts(input.events ?? [])
  if (!Array.isArray(input.meta ?? [])) throw inval('meta-array')
  if (!Array.isArray(input.usage ?? [])) throw inval('usage-array')
  if (!Array.isArray(input.artifacts ?? [])) throw inval('artifacts-array')
  const metaRaw = (input.meta ?? []) as unknown[]
  const usageRaw = (input.usage ?? []) as unknown[]
  const artifactRaw = (input.artifacts ?? []) as unknown[]
  if (metaRaw.length + usageRaw.length + artifactRaw.length + events.length === 0) throw inval('empty-state')
  if (metaRaw.length > 256 || usageRaw.length > 256 || artifactRaw.length > 256) throw new EvolutionError('PLAN_TOO_LARGE', { field: 'state-ops' })
  const meta = normalizeMetaOps(metaRaw)
  const usage = normalizeUsageOps(usageRaw)
  const artifacts = normalizeArtifactOps(artifactRaw)
  let dedupeKey: string | null = null
  if (input.dedupeKey !== undefined) {
    if (typeof input.dedupeKey !== 'string' || input.dedupeKey.length === 0 || input.dedupeKey.length > 256) throw inval('dedupe-key')
    dedupeKey = input.dedupeKey
  }
  let runId: string | null = null
  if (input.runId !== undefined && input.runId !== null) {
    if (typeof input.runId !== 'string') throw inval('runId')
    runId = input.runId
  }
  // State plan size bound (content/inline meta included).
  let size = 0
  try {
    size = Buffer.byteLength(JSON.stringify(input), 'utf8')
  } catch {
    throw inval('not-serializable')
  }
  if (size > LIMITS.maxPlanBytes) throw new EvolutionError('PLAN_TOO_LARGE', { field: 'state-plan', bytes: size, max: LIMITS.maxPlanBytes })
  return { kind, actor, events, meta, usage, artifacts, dedupeKey, runId }
}

/** Execute a state plan inside HomeLock (caller holds it). Uses one B transaction; no ops/dirty. */
export function applyState(rt: KernelRuntime, input: StatePlan): StateReceipt {
  const plan = normalizeState(input)
  const db = rt.db
  const now = rt.now()
  if (plan.runId !== null && !rt.reader.getRun(plan.runId)) throw new EvolutionError('RUN_NOT_FOUND', { runId: plan.runId })
  const dedupeHash = plan.dedupeKey ? sha256Hex(plan.dedupeKey) : null
  const dedupeMetaKey = dedupeHash ? `${DEDUPE_PREFIX}${dedupeHash}` : null
  if (dedupeMetaKey) {
    const existing = rt.reader.getMeta(dedupeMetaKey)
    if (existing !== null) {
      try {
        const parsed = JSON.parse(existing) as { txId?: string; rev?: number; artifactIds?: string[] }
        if (typeof parsed.txId === 'string' && typeof parsed.rev === 'number') {
          return { txId: parsed.txId, rev: parsed.rev, class: 'B', kind: plan.kind, events: [], artifactIds: Array.isArray(parsed.artifactIds) ? parsed.artifactIds : [], deduped: true }
        }
      } catch {
        // corrupt dedupe record: treat as absent; the subsequent tx overwrites it
      }
    }
  }
  const artifactIds: string[] = []
  db.exec('BEGIN IMMEDIATE')
  try {
    const rev = currentRevision(db) + 1
    const txId = newTxId(now)
    db.prepare('INSERT INTO tx(tx_id, "class", kind, actor_type, actor_id, at, base_rev, rev, result_json, run_id) VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      txId, 'B', plan.kind, plan.actor.type, plan.actor.id ?? null, now, rev - 1, rev, null, plan.runId,
    )
    // meta CAS + writes
    for (const m of plan.meta) {
      const current = (db.prepare('SELECT value FROM meta WHERE key=?').get(m.key) as { value?: string } | undefined)?.value ?? null
      if (Object.hasOwn(m, 'expect') && current !== m.expect) {
        throw new EvolutionError('STALE', { key: m.key, expected: m.expect, actual: current, reason: 'meta-cas' })
      }
      if (m.value === null) db.prepare('DELETE FROM meta WHERE key=?').run(m.key)
      else db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(m.key, m.value)
    }
    // usage CAS + upsert
    for (const u of plan.usage) {
      const window = u.window ?? 'all'
      const row = db.prepare('SELECT count, meta_json, updated_rev FROM usage WHERE key=? AND window=?').get(u.key, window) as { count?: number; meta_json?: string | null; updated_rev?: number | null } | undefined
      const currentRev = row?.updated_rev ?? null
      if (Object.hasOwn(u, 'expectRev') && currentRev !== u.expectRev) {
        throw new EvolutionError('STALE', { key: u.key, window, expected: u.expectRev, actual: currentRev, reason: 'usage-cas' })
      }
      const count = u.count !== undefined ? u.count : (row?.count ?? 0)
      const metaJson = Object.hasOwn(u, 'meta') ? (u.meta === undefined ? null : JSON.stringify(u.meta)) : (row?.meta_json ?? null)
      db.prepare(
        'INSERT INTO usage(key, window, count, meta_json, updated_tx, updated_rev) VALUES(?,?,?,?,?,?) ON CONFLICT(key, window) DO UPDATE SET count=excluded.count, meta_json=excluded.meta_json, updated_tx=excluded.updated_tx, updated_rev=excluded.updated_rev',
      ).run(u.key, window, count, metaJson, txId, rev)
    }
    // artifacts (content immutable; idempotent when identical; conflict otherwise)
    for (const a of plan.artifacts) {
      const existing = db.prepare('SELECT kind, content_hash FROM artifact WHERE id=?').get(a.id) as { kind?: string; content_hash?: string } | undefined
      if (existing) {
        if (existing.kind !== a.kind || existing.content_hash !== a.hash) throw inval('artifact-conflict', { id: a.id })
        artifactIds.push(a.id)
        continue
      }
      insertContentInTx(db, a.hash, 'artifact', a.text, a.bytes, a.size, now)
      db.prepare('INSERT INTO artifact(id, kind, content_hash, created_at, meta_json) VALUES(?,?,?,?,?)').run(a.id, a.kind, a.hash, now, a.metaJson)
      artifactIds.push(a.id)
    }
    for (const e of plan.events) insertEventInTx(db, txId, plan.actor, now, e)
    if (dedupeMetaKey) {
      db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(dedupeMetaKey, JSON.stringify({ txId, rev, artifactIds }))
    }
    db.prepare('UPDATE tx SET result_json=? WHERE tx_id=?').run(JSON.stringify({ kind: plan.kind, artifactIds, metaKeys: plan.meta.map((m) => m.key), usageKeys: plan.usage.map((u) => `${u.key}:${u.window ?? 'all'}`) }), txId)
    setRevision(db, rev)
    db.exec('COMMIT')
    rt.notify(rev, txId, 'B', plan.kind)
    return { txId, rev, class: 'B', kind: plan.kind, events: plan.events, artifactIds, deduped: false }
  } catch (e) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // ignore
    }
    throw e
  }
}
