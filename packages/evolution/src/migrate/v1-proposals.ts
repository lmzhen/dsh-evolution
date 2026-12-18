/** Import executable pending proposals from a 1.0 home into E2 typed proposals. */
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { EvolutionError } from '../shared/error.ts'
import { decodeBase64Strict } from '../shared/content.ts'
import { makeEntry, utf8 } from '../shared/codec.ts'
import type { Actor, Change, Entry, EntryAttrs, Origin, ProposalRecord } from '../shared/model.ts'
import { normalizeAttrs, normalizeLogicalPath } from '../shared/path-rules.ts'
import type { Vault } from '../vault/vault.ts'

const OLD_APPLICATION_ID = 0x45564f4c

export interface V1ProposalImportReport {
  readonly imported: number
  readonly stale: number
  readonly skipped: ReadonlyArray<{ readonly proposalId: string; readonly kind: string; readonly reason: string }>
}

interface OldProposalRow {
  readonly proposal_id: string
  readonly kind: string
  readonly plan_json: string | null
  readonly status: string
  readonly created_by_type: string
  readonly created_by_id: string | null
  readonly created_at: number
}

interface OldPlan {
  readonly kind?: unknown
  readonly title?: unknown
  readonly rationale?: unknown
  readonly summary?: unknown
  readonly actor?: { readonly type?: unknown; readonly id?: unknown }
  readonly ops?: readonly Record<string, unknown>[]
  readonly policy?: Record<string, unknown>
  readonly meta?: Record<string, unknown>
}

const MARKER_ATTR: Readonly<Record<string, keyof EntryAttrs>> = {
  '.pinned': 'pinned', '.bundled': 'bundled', '.hub-installed': 'hubInstalled', '.hermes-managed': 'managed',
}

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function e2Actor(type: unknown, id: unknown): Actor {
  const actorId = typeof id === 'string' && id.length > 0 ? id : undefined
  if (type === 'user') return { kind: 'human', ...(actorId === undefined ? {} : { id: actorId }) }
  if (type === 'system' || type === 'migration') return { kind: 'system', ...(actorId === undefined ? {} : { id: actorId }) }
  if (type === 'external') return { kind: 'external', ...(actorId === undefined ? {} : { id: actorId }) }
  if (type === 'agent') return { kind: 'job', ...(actorId === undefined ? {} : { id: actorId, jobId: actorId }) }
  return { kind: 'model', ...(actorId === undefined ? {} : { id: actorId, sessionId: actorId }) }
}

function e2Origin(value: unknown, actor: Actor): Origin {
  if (actor.kind === 'system') return 'system'
  if (value === 'user') return 'ui'
  if (value === 'command') return 'cli'
  if (value === 'subagent' || value === 'background_review') return 'job'
  return 'tool'
}

function opText(op: Record<string, unknown>): string | null {
  if (op.op !== 'write' || !plain(op.content)) return null
  if (typeof op.content.text === 'string') return op.content.text
  if (typeof op.content.bytesBase64 === 'string') {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(decodeBase64Strict(op.content.bytesBase64)) } catch { return null }
  }
  return null
}

function opBytes(op: Record<string, unknown>): Uint8Array | null {
  if (op.op !== 'write' || !plain(op.content)) return null
  if (typeof op.content.text === 'string') return utf8(op.content.text)
  if (typeof op.content.bytesBase64 === 'string') return decodeBase64Strict(op.content.bytesBase64)
  return null
}

function markerFlags(attrs: EntryAttrs | undefined): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  if (attrs?.pinned === true) out['.pinned'] = true
  if (attrs?.bundled === true) out['.bundled'] = true
  if (attrs?.hubInstalled === true) out['.hub-installed'] = true
  if (attrs?.managed === true) out['.hermes-managed'] = true
  return out
}

function applyMarkers(attrs: EntryAttrs | undefined, flags: ReadonlyMap<string, boolean>): EntryAttrs | undefined {
  const next: Record<string, unknown> = { ...(attrs ?? {}) }
  for (const [file, on] of flags) {
    const key = MARKER_ATTR[file]
    if (key === undefined) continue
    if (on) next[key] = true
    else delete next[key]
  }
  return normalizeAttrs(next as EntryAttrs)
}

function diffMaps(before: ReadonlyMap<string, Entry>, after: ReadonlyMap<string, Entry>): Change[] {
  const changes: Change[] = []
  const key = (attrs: EntryAttrs | undefined): string => JSON.stringify(normalizeAttrs(attrs) ?? {})
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const b = before.get(path)
    const a = after.get(path)
    if (b === undefined && a !== undefined) changes.push({ op: 'put', path, blob: a.blob, ...(a.attrs === undefined ? {} : { attrs: a.attrs }), ...(a.mode === undefined ? {} : { mode: a.mode }) })
    else if (b !== undefined && a === undefined) changes.push({ op: 'delete', path })
    else if (b !== undefined && a !== undefined) {
      if (b.blob !== a.blob || b.mode !== a.mode) changes.push({ op: 'put', path, blob: a.blob, ...(a.attrs === undefined ? {} : { attrs: a.attrs }), ...(a.mode === undefined ? {} : { mode: a.mode }) })
      else if (key(b.attrs) !== key(a.attrs)) changes.push({ op: 'setAttrs', path, attrs: a.attrs ?? {} })
    }
  }
  return changes
}

interface ArchiveInfo { readonly skillId: string; archivedAt?: number; reason?: string; markers?: string[] }

function collectArchiveInfo(plan: OldPlan): Map<string, ArchiveInfo> {
  const byDir = new Map<string, { skillId?: string; archivedAt?: number; reason?: string; markers?: string[] }>()
  const entry = (dir: string) => { const found = byDir.get(dir); if (found !== undefined) return found; const made: { skillId?: string; archivedAt?: number; reason?: string; markers?: string[] } = {}; byDir.set(dir, made); return made }
  const metaArchive = plain(plan.meta?.archive) ? plan.meta.archive : null
  if (metaArchive !== null && typeof metaArchive.archiveDir === 'string' && typeof metaArchive.skillId === 'string') {
    const item = entry(metaArchive.archiveDir)
    item.skillId = metaArchive.skillId
    if (typeof metaArchive.archivedAt === 'number') item.archivedAt = metaArchive.archivedAt
    if (typeof metaArchive.reason === 'string') item.reason = metaArchive.reason
  }
  const metaRestore = plain(plan.meta?.restore) ? plan.meta.restore : null
  if (metaRestore !== null && typeof metaRestore.archiveDir === 'string' && typeof metaRestore.skillId === 'string') {
    const item = entry(metaRestore.archiveDir)
    item.skillId = metaRestore.skillId
  }
  for (const op of plan.ops ?? []) {
    if (!plain(op) || typeof op.path !== 'string') continue
    const match = /^archive\/([^/]+)\/(\.archive-name|\.archive-reason|\.archive-markers)$/.exec(op.path)
    if (match === null) continue
    const item = entry(match[1]!)
    const text = opText(op)
    if (text === null) continue
    if (match[2] === '.archive-name') {
      const name = text.trim()
      if (name !== '') item.skillId = name
    }
    else if (match[2] === '.archive-reason') {
      const line = text.trim()
      const separator = line.indexOf(': ')
      if (separator > 0) {
        const at = Date.parse(line.slice(0, separator))
        if (Number.isFinite(at)) item.archivedAt = at
        const reason = line.slice(separator + 2).trim()
        if (reason !== '') item.reason = reason
      } else if (line !== '') item.reason = line
    } else if (match[2] === '.archive-markers') item.markers = text.split('\n').map((value) => value.trim()).filter((value) => value !== '')
  }
  const out = new Map<string, ArchiveInfo>()
  for (const [dir, info] of byDir) out.set(dir, { ...info, skillId: info.skillId ?? dir })
  return out
}

function mapOldPath(path: string, archiveInfo: ReadonlyMap<string, ArchiveInfo>): string | null {
  if (path.startsWith('markers/')) return null
  if (path.startsWith('skills/') || path.startsWith('memory/')) return path
  if (!path.startsWith('archive/')) return null
  const parts = path.split('/')
  if (parts.length < 3) return null
  if (parts.length === 3 && parts[2]!.startsWith('.archive-')) return null
  const info = archiveInfo.get(parts[1]!)
  const skillId = info?.skillId ?? parts[1]!
  return ['archive', skillId, ...parts.slice(2)].join('/')
}

interface Simulated { readonly changes: Change[]; readonly stale: boolean }

function simulate(old: OldPlan, vault: Vault, current: Map<string, Entry>): Simulated | { readonly skip: string } {
  const archiveInfo = collectArchiveInfo(old)
  const archiveByDir = new Map<string, ArchiveInfo>()
  for (const info of archiveInfo.values()) archiveByDir.set(info.skillId, info)
  const target = new Map(current)
  const markerState = new Map<string, Map<string, boolean>>()
  const baseFlags = new Map<string, Map<string, boolean>>()
  const skillFlags = (skillId: string): Map<string, boolean> => {
    let flags = baseFlags.get(skillId)
    if (flags === undefined) {
      const attrs = current.get(`skills/${skillId}/SKILL.md`)?.attrs
      flags = new Map(Object.entries(markerFlags(attrs)))
      baseFlags.set(skillId, flags)
    }
    return flags
  }
  let stale = false
  for (const raw of old.ops ?? []) {
    if (!plain(raw) || (raw.op !== 'write' && raw.op !== 'delete') || typeof raw.path !== 'string') return { skip: 'plan-op-invalid' }
    const marker = /^markers\/([^/]+)\/(\.[^/]+)$/.exec(raw.path)
    if (marker !== null) {
      if (MARKER_ATTR[marker[2]!] === undefined) continue
      const flags = markerState.get(marker[1]!) ?? new Map<string, boolean>()
      flags.set(marker[2]!, raw.op === 'write')
      markerState.set(marker[1]!, flags)
      continue
    }
    if (/^archive\/[^/]+\/\.archive-(?:name|reason|markers)$/.test(raw.path)) continue
    const mapped = mapOldPath(raw.path, archiveInfo)
    if (mapped === null) return { skip: 'plan-path-unsupported' }
    let normalized: string
    try { normalized = normalizeLogicalPath(mapped) } catch { return { skip: 'plan-path-invalid' } }
    if (typeof raw.expectedBefore === 'string' || raw.expectedBefore === null) {
      const expected = raw.expectedBefore
      if (expected !== (current.get(normalized)?.blob ?? null)) stale = true
    }
    if (raw.op === 'delete') { target.delete(normalized); continue }
    const bytes = opBytes(raw)
    if (bytes === null) return { skip: 'plan-content-invalid' }
    const blob = vault.io.hash(bytes)
    if (plain(raw.content) && typeof raw.content.hash === 'string' && raw.content.hash !== blob) return { skip: 'plan-content-hash' }
    vault.putBlob(bytes, 'memory')
    const base = current.get(normalized)
    target.set(normalized, makeEntry(normalized, blob, base?.attrs, base?.mode))
  }
  const applyForSkill = (flags: ReadonlyMap<string, boolean>, prefix: string): void => {
    for (const [path, entry] of [...target]) {
      if (!path.startsWith(prefix)) continue
      target.set(path, makeEntry(path, entry.blob, applyMarkers(entry.attrs, flags), entry.mode))
    }
  }
  for (const [skillId, flags] of markerState) applyForSkill(flags, `skills/${skillId}/`)
  for (const [skillId, info] of archiveByDir) {
    if (info.archivedAt === undefined && info.reason === undefined && info.markers === undefined) continue
    const flags = new Map<string, boolean>()
    if (info.markers !== undefined) for (const marker of info.markers) flags.set(marker, true)
    else for (const [file, on] of skillFlags(skillId)) if (on) flags.set(file, true)
    for (const [path, entry] of [...target]) {
      if (!path.startsWith(`archive/${skillId}/`)) continue
      const attrs: Record<string, unknown> = { ...(entry.attrs ?? {}), ...(applyMarkers(undefined, flags) ?? {}) }
      if (info.archivedAt !== undefined) attrs.archivedAt = info.archivedAt
      if (info.reason !== undefined) attrs.archiveReason = info.reason
      target.set(path, makeEntry(path, entry.blob, normalizeAttrs(attrs as EntryAttrs), entry.mode))
    }
  }
  const restore = plain(old.meta?.restore) ? old.meta.restore : null
  if (restore !== null && typeof restore.skillId === 'string') {
    const archiveDoc = current.get(`archive/${restore.skillId}/SKILL.md`)
    const flags = new Map(Object.entries(markerFlags(archiveDoc?.attrs)))
    if (flags.size > 0 && !markerState.has(restore.skillId)) applyForSkill(flags, `skills/${restore.skillId}/`)
  }
  return { changes: diffMaps(current, target), stale }
}

function buildProposalRecord(row: OldProposalRow, plan: OldPlan, vault: Vault, current: Map<string, Entry>): { record: ProposalRecord } | { skip: string } {
  if (typeof plan.kind === 'string' && plan.kind !== row.kind) return { skip: 'plan-kind-mismatch' }
  if (!Array.isArray(plan.ops) || plan.ops.length === 0) return { skip: 'plan-ops-missing' }
  const simulated = simulate(plan, vault, current)
  if ('skip' in simulated) return simulated
  const actor = e2Actor(plan.actor?.type ?? row.created_by_type, plan.actor?.id ?? row.created_by_id)
  const origin = e2Origin(plan.meta?.origin, actor)
  const title = typeof plan.title === 'string' ? plan.title : `migrated pending approval ${row.proposal_id}`
  const rationale = typeof plan.rationale === 'string' ? plan.rationale : ''
  let meta: Record<string, unknown> | undefined
  if (row.kind === 'memory.write') {
    const target = simulated.changes.some((change) => 'path' in change && change.path === 'memory/USER.md') ? 'user' : 'memory'
    const operations = Array.isArray(plan.meta?.operations) ? plan.meta.operations.filter(plain) : []
    meta = { target, operations, ...(typeof plan.meta?.origin === 'string' ? { origin: plan.meta.origin } : {}) }
  } else if (plain(plan.meta)) meta = plan.meta
  const reasons = Array.isArray(plan.policy?.reasons) ? plan.policy.reasons.filter((value): value is string => typeof value === 'string') : []
  const policyMeta = {
    schemaVersion: 1, intent: row.kind, title, rationale,
    policy: { requiresApproval: true, ...(plan.policy?.pendingOnly === true ? { pendingOnly: true } : {}), reasons },
    ...(meta === undefined ? {} : { meta }),
    ...(typeof plan.summary === 'string' ? { summary: plan.summary } : {}),
  }
  const stale = simulated.stale
  const record: ProposalRecord = {
    id: row.proposal_id, base: vault.headSeq(), changes: simulated.changes, intent: row.kind,
    summary: typeof plan.summary === 'string' ? plan.summary : title,
    ...(typeof plan.rationale === 'string' ? { reason: plan.rationale } : {}),
    actor, origin, policy: { proposalMeta: policyMeta },
    state: stale ? 'superseded' : 'pending', expiresAt: null, createdAt: row.created_at,
    ...(stale ? { decidedAt: row.created_at, decidedBy: { kind: 'system' } as Actor, decidedReason: 'STALE' } : {}),
  }
  return { record }
}

export async function importV1PendingProposals(vault: Vault, sourceHome: string): Promise<V1ProposalImportReport> {
  const file = join(sourceHome, 'home.db')
  let db: DatabaseSync
  try { db = new DatabaseSync(file, { readOnly: true }) } catch (error) {
    throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, cause: error instanceof Error ? error.message : String(error) })
  }
  try {
    const appId = Number((db.prepare('PRAGMA application_id').get() as Record<string, unknown> | undefined)?.application_id ?? 0)
    const version = Number((db.prepare('PRAGMA user_version').get() as Record<string, unknown> | undefined)?.user_version ?? 0)
    if (appId !== OLD_APPLICATION_ID || version !== 1) throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, applicationId: appId, version })
    const hasProposal = (db.prepare('PRAGMA table_info(proposal)').all() as Array<{ name?: string }>).some((column) => column.name === 'proposal_id')
    if (!hasProposal) return { imported: 0, stale: 0, skipped: [] }
    const rows = db.prepare("SELECT proposal_id, kind, plan_json, status, created_by_type, created_by_id, created_at FROM proposal WHERE status = 'pending' ORDER BY created_at, proposal_id").all() as unknown as OldProposalRow[]
    const current = new Map(vault.snapshot().manifest.entries.map((entry) => [entry.path, entry]))
    let imported = 0
    let stale = 0
    const skipped: Array<{ proposalId: string; kind: string; reason: string }> = []
    for (const row of rows) {
      if (row.plan_json === null) { skipped.push({ proposalId: row.proposal_id, kind: row.kind, reason: 'plan-null' }); continue }
      let parsed: unknown
      try { parsed = JSON.parse(row.plan_json) } catch { skipped.push({ proposalId: row.proposal_id, kind: row.kind, reason: 'plan-json-invalid' }); continue }
      if (!plain(parsed)) { skipped.push({ proposalId: row.proposal_id, kind: row.kind, reason: 'plan-shape' }); continue }
      const built = buildProposalRecord(row, parsed as OldPlan, vault, current)
      if ('skip' in built) { skipped.push({ proposalId: row.proposal_id, kind: row.kind, reason: built.skip }); continue }
      await vault.withHomeLock(async () => {
        vault.db.runTransaction(() => {
          vault.db.insertProposal(built.record)
          vault.db.appendEvent(built.record.state === 'pending' ? 'proposal.staged' : 'proposal.superseded', built.record.actor, {
            proposalId: built.record.id, intent: built.record.intent, ...(built.record.state === 'pending' ? {} : { code: 'STALE' }),
          })
        })
      })
      if (built.record.state === 'pending') imported += 1
      else stale += 1
    }
    if (skipped.length > 0) {
      await vault.appendEvents(skipped.map((item) => ({ kind: 'migration.note', actor: { kind: 'system' }, payload: { code: 'proposal-skipped', ...item } })))
    }
    return { imported, stale, skipped }
  } finally {
    db.close()
  }
}
