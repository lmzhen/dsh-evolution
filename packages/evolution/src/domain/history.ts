import { contentRowBytesBase64 } from '../shared/content.ts'
import { editRoundProvenance } from './edit-round.ts'
import { EvolutionError } from '../shared/errors.ts'
import { assertSkillId, parseLogicalPath, type HomePaths, type PathKind } from '../shared/paths.ts'
import type {
  Actor,
  ContentOp,
  FileDiff,
  HistoryPage,
  TxPlan,
  UndoBuild,
  VersionEntry,
  WriteOp,
} from '../kernel/plan.ts'
import type { HomeReader, PathRecord, TxOpRecord, TxRecord } from '../kernel/read.ts'
import type { PlanHandler, PlanPhase, ValidationContext } from '../kernel/home.ts'
import { buildHistoryChanges } from './history-changes/build.ts'

const MAX_HISTORY = 500
/** Restore lookup scans all A transactions instead of the visible history window. */
const RESTORE_SCAN_LIMIT = 100_000
/** Un-archive/audit-only transactions are visible in tx audit but not in skill version lists (DCR-G1b-06). */
const AUDIT_ONLY_TX_KINDS = new Set(['skill.unarchive', 'skill.restoreFromArchive'])

interface UndoCtx {
  reader: HomeReader
  paths: HomePaths
}

function txAt(reader: HomeReader, txId: string): TxRecord | null {
  return reader.getTx(txId)
}

function pathInfo(path: string): { kind: PathKind; skillId?: string } {
  const parsed = parseLogicalPath(path)
  return { kind: parsed.kind, ...(parsed.skillId ? { skillId: parsed.skillId } : {}) }
}

function currentHash(reader: HomeReader, path: string): { row: PathRecord | null; hash: string | null } {
  const row = reader.getPath(path)
  return { row, hash: row && !row.deleted ? row.contentHash : null }
}

function contentPayload(reader: HomeReader, hash: string): { hash: string; kind: string; text?: string; bytesBase64?: string } {
  const c = reader.getContent(hash)
  if (!c) throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'content-missing', hash })
  return c.text !== null
    ? { hash: c.hash, kind: c.kind, text: c.text }
    : { hash: c.hash, kind: c.kind, bytesBase64: contentRowBytesBase64(c) }
}

function actionFor(tx: TxRecord, op: TxOpRecord): VersionEntry['action'] {
  if (tx.kind === 'undo') return 'undo'
  if (tx.kind === 'restore') return 'restore'
  if (tx.kind === 'skill.archive' || tx.kind === 'archive') return 'archive'
  if (tx.kind === 'external.import' || tx.kind === 'external.delete') return 'external'
  if (tx.kind.startsWith('migration')) return 'migration'
  if (op.op === 'delete') return 'delete'
  if (op.beforeHash === null) return 'create'
  return 'update'
}

function charsOf(reader: HomeReader, hash: string | null): number {
  if (!hash) return 0
  const c = reader.getContent(hash)
  if (!c) return 0
  return c.text !== null ? c.text.length : c.size
}

function skillIdOfPath(path: string): string | null {
  try {
    const p = parseLogicalPath(path)
    return p.kind === 'skill' || p.kind === 'support' ? (p.skillId ?? null) : null
  } catch {
    return null
  }
}

function allATx(reader: HomeReader): TxRecord[] {
  return reader.listTx({ class: 'A', limit: 100_000 })
}

interface HistoryCursor { rev: number; path: string }
function decodeHistoryCursor(raw: string): HistoryCursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as { rev?: unknown; path?: unknown }
    if (typeof parsed.rev !== 'number' || !Number.isInteger(parsed.rev) || typeof parsed.path !== 'string') throw new Error('shape')
    return { rev: parsed.rev, path: parsed.path }
  } catch {
    throw new EvolutionError('PLAN_INVALID', { reason: 'history-cursor' })
  }
}
function encodeHistoryCursor(rev: number, path: string): string {
  return Buffer.from(JSON.stringify({ rev, path }), 'utf8').toString('base64url')
}

function versionEntry(reader: HomeReader, tx: TxRecord, op: TxOpRecord, chain: 'content' | 'support'): VersionEntry {
  const isSkillPath = op.path.startsWith('skills/') && op.path.endsWith('/SKILL.md') && op.path.split('/').length === 3
  const skillId = skillIdOfPath(op.path)
  const action = actionFor(tx, op)
  const displayHash = action === 'archive' ? (op.beforeHash ?? op.afterHash) : op.afterHash
  let undoable = false
  let reason: string | undefined
  if (action === 'archive') {
    reason = 'archived'
  } else if (chain === 'content' && isSkillPath && op.afterHash) {
    const current = currentHash(reader, op.path)
    if (!current.row || current.row.deleted) reason = 'skill-missing'
    else if (current.hash === op.afterHash) reason = 'already-current'
    else if (!reader.getContent(op.afterHash)) reason = 'content-missing'
    else undoable = true
  } else if (chain === 'support') {
    reason = 'body-only'
  } else if (!op.afterHash) {
    reason = 'deleted-version'
  } else {
    reason = 'not-body'
  }
  return {
    version: tx.rev,
    txId: tx.txId,
    unit: tx.txId,
    runId: tx.runId,
    at: tx.at,
    action,
    path: op.path,
    hash: displayHash,
    chars: charsOf(reader, displayHash),
    ...(typeof tx.result?.summary === 'string' && (tx.result.summary as string).length > 0 ? { summary: tx.result.summary as string } : {}),
    undoable,
    ...(reason ? { reason } : {}),
    ...(skillId ? { skillId } : {}),
    provenance: editRoundProvenance({
      action, editRound: tx.editRound, proposal: tx.proposalId !== null,
      manual: tx.actor.type === 'user', runId: tx.runId,
    }),
  }
}

export function versionsFor(ctx: UndoCtx, input: { skillId: string; chain?: 'content' | 'support'; limit?: number; unbounded?: boolean }): VersionEntry[] {
  const skillId = assertSkillId(input.skillId)
  const chain = input.chain ?? 'content'
  const limit = Math.max(1, Math.min(input.unbounded === true ? RESTORE_SCAN_LIMIT : MAX_HISTORY, input.limit ?? 50))
  const out: VersionEntry[] = []
  for (const tx of allATx(ctx.reader)) {
    if (AUDIT_ONLY_TX_KINDS.has(tx.kind)) continue
    const ops = ctx.reader.listTxOps(tx.txId)
    for (const op of ops) {
      if (chain === 'content') {
        if (op.path !== `skills/${skillId}/SKILL.md`) continue
      } else {
        if (!op.path.startsWith(`skills/${skillId}/`) || op.path === `skills/${skillId}/SKILL.md`) continue
      }
      out.push(versionEntry(ctx.reader, tx, op, chain))
    }
  }
  out.sort((a, b) => b.version - a.version || a.path.localeCompare(b.path))
  return out.slice(0, limit)
}

export interface SkillHistorySummary { content: number; support: number; lastAt: number }

/** One A-tx scan for every skill's history list (bounded counts; newest timestamp includes all ops). */
export function historySummariesFor(reader: HomeReader): Map<string, SkillHistorySummary> {
  const out = new Map<string, SkillHistorySummary>()
  for (const tx of allATx(reader)) {
    if (AUDIT_ONLY_TX_KINDS.has(tx.kind)) continue
    for (const op of reader.listTxOps(tx.txId)) {
      if (!op.path.startsWith('skills/')) continue
      const skillId = skillIdOfPath(op.path)
      if (skillId === null) continue
      const rec = out.get(skillId) ?? { content: 0, support: 0, lastAt: 0 }
      if (op.path === `skills/${skillId}/SKILL.md`) rec.content = Math.min(500, rec.content + 1)
      else rec.support = Math.min(500, rec.support + 1)
      if (tx.at > rec.lastAt) rec.lastAt = tx.at
      out.set(skillId, rec)
    }
  }
  return out
}

function runTxReach(reader: HomeReader, runId: string): Set<string> {
  const all = allATx(reader)
  const set = new Set<string>()
  for (const tx of all) if (tx.runId === runId) set.add(tx.txId)
  // recursive undo_of closure (M7): undo of undo of a run tx is included
  let changed = true
  while (changed) {
    changed = false
    for (const tx of all) {
      if (tx.undoOf && set.has(tx.undoOf) && !set.has(tx.txId)) {
        set.add(tx.txId)
        changed = true
      }
    }
  }
  return set
}

export function historyFor(
  ctx: UndoCtx,
  q: { skillId?: string; path?: string; runId?: string; limit?: number; cursor?: string } = {},
): HistoryPage {
  const limit = Math.max(1, Math.min(MAX_HISTORY, q.limit ?? 100))
  const cursor = q.cursor !== undefined ? decodeHistoryCursor(q.cursor) : null
  if (q.skillId !== undefined) assertSkillId(q.skillId)
  if (q.path !== undefined) parseLogicalPath(q.path)
  const runSet = q.runId !== undefined ? runTxReach(ctx.reader, q.runId) : null
  const entries: VersionEntry[] = []
  const txs = allATx(ctx.reader)
  for (const tx of txs) {
    if (AUDIT_ONLY_TX_KINDS.has(tx.kind)) continue
    if (runSet && !runSet.has(tx.txId)) continue
    const ops = ctx.reader.listTxOps(tx.txId)
    for (const op of ops) {
      if (q.path !== undefined && op.path !== q.path) continue
      if (q.skillId !== undefined) {
        const id = skillIdOfPath(op.path)
        if (id !== q.skillId) continue
      }
      if (cursor !== null && (tx.rev > cursor.rev || (tx.rev === cursor.rev && op.path <= cursor.path))) continue
      const chain: 'content' | 'support' = op.path === `skills/${skillIdOfPath(op.path) ?? ''}/SKILL.md` ? 'content' : 'support'
      entries.push(versionEntry(ctx.reader, tx, op, chain))
    }
  }
  entries.sort((a, b) => b.version - a.version || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const page = entries.slice(0, limit)
  const last = page[page.length - 1]
  const nextCursor = entries.length > limit && last !== undefined ? encodeHistoryCursor(last.version, last.path) : null
  return { items: page, nextCursor }
}

function resolveUndoTx(ctx: UndoCtx, input: { txId?: string; runId?: string }): TxRecord {
  if (input.txId !== undefined && input.runId !== undefined) throw new EvolutionError('PLAN_INVALID', { reason: 'txId-runId-mutex' })
  if (typeof input.txId === 'string') {
    const tx = txAt(ctx.reader, input.txId)
    if (!tx) throw new EvolutionError('TX_NOT_FOUND', { txId: input.txId })
    return tx
  }
  if (typeof input.runId === 'string') {
    const txs = ctx.reader.listTx({ runId: input.runId, class: 'A', limit: 100_000 })
    if (txs.length === 0) throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'run-has-no-content-tx', runId: input.runId })
    return txs[0]!
  }
  throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'undo-target-missing' })
}

interface DerivedOp {
  op: ContentOp
  pathKind: PathKind
  skillId?: string
  beforeMode: number | null
}

function deriveUndoOps(ctx: UndoCtx, tx: TxRecord, ops: TxOpRecord[]): { ops: DerivedOp[]; allAlready: boolean } {
  if (tx.class !== 'A') throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'not-content-tx', txId: tx.txId })
  if (ops.length === 0) throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'tx-has-no-ops', txId: tx.txId })
  const reversed = [...ops].reverse()
  let already = 0
  for (const op of reversed) {
    const cur = currentHash(ctx.reader, op.path)
    if (cur.hash === op.afterHash) continue
    if (cur.hash === op.beforeHash && op.afterHash !== op.beforeHash) {
      already++
      continue
    }
    throw new EvolutionError('STALE', { path: op.path, expected: op.afterHash, actual: cur.hash, reason: 'undo-current-mismatch' })
  }
  if (already === reversed.length) return { ops: [], allAlready: true }
  if (already > 0) throw new EvolutionError('STALE', { reason: 'undo-partial', txId: tx.txId })
  const derived: DerivedOp[] = []
  for (const op of reversed) {
    const cur = currentHash(ctx.reader, op.path)
    const info = pathInfo(op.path)
    const currentRow = cur.row
    const skillId = info.kind === 'archive' ? (currentRow?.skillId ?? undefined) : info.skillId
    const pathKind = currentRow?.kind ?? info.kind
    if (cur.hash === op.afterHash) {
      if (op.op === 'write') {
        const after = op.afterHash
        if (after === null) throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'write-without-after', path: op.path })
        if (op.beforeHash === null) {
          derived.push({ op: { op: 'delete', path: op.path, pathKind, ...(skillId ? { skillId } : {}), expectedBefore: after }, pathKind, ...(skillId ? { skillId } : {}), beforeMode: op.beforeMode })
        } else {
          const payload = contentPayload(ctx.reader, op.beforeHash)
          derived.push({
            op: {
              op: 'write', path: op.path, pathKind, ...(skillId ? { skillId } : {}),
              content: { ...payload, ...(op.beforeMode !== null ? { mode: op.beforeMode } : {}) },
              expectedBefore: after,
              ...(op.beforeMode !== null ? { mode: op.beforeMode } : {}),
            },
            pathKind, ...(skillId ? { skillId } : {}), beforeMode: op.beforeMode,
          })
        }
      } else {
        // reverse a delete: restore before
        if (!op.beforeHash) throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'delete-without-before', path: op.path })
        const payload = contentPayload(ctx.reader, op.beforeHash)
        derived.push({
          op: {
            op: 'write', path: op.path, pathKind, ...(skillId ? { skillId } : {}),
            content: { ...payload, ...(op.beforeMode !== null ? { mode: op.beforeMode } : {}) },
            expectedBefore: null,
            ...(op.beforeMode !== null ? { mode: op.beforeMode } : {}),
          },
          pathKind, ...(skillId ? { skillId } : {}), beforeMode: op.beforeMode,
        })
      }
    }
    // else: already at before (partial/whole) -> skip
  }
  return { ops: derived, allAlready: false }
}

function fileDiffForOp(op: ContentOp, reader: HomeReader): FileDiff {
  const cur = currentHash(reader, op.path)
  const beforeHash = cur.hash
  if (op.op === 'write') {
    const before = beforeHash ? reader.getContent(beforeHash) : null
    const after = reader.getContent(op.content.hash)
    return {
      path: op.path,
      kind: beforeHash === null ? 'added' : 'modified',
      ...(beforeHash ? { beforeHash } : {}),
      afterHash: op.content.hash,
      ...(before?.text !== null && before?.text !== undefined ? { beforeText: before.text } : {}),
      ...(after?.text !== null && after?.text !== undefined ? { afterText: after.text } : {}),
      ...(after && after.text === null ? { binary: true } : {}),
    }
  }
  const before = beforeHash ? reader.getContent(beforeHash) : null
  return {
    path: op.path,
    kind: 'deleted',
    ...(beforeHash ? { beforeHash } : {}),
    ...(before?.text !== null && before?.text !== undefined ? { beforeText: before.text } : {}),
  }
}

function skillEventsFor(ops: ContentOp[], action: 'undo' | 'restore', reader: HomeReader): TxPlan['events'] {
  const seen = new Set<string>()
  const events: TxPlan['events'] = []
  for (const op of ops) {
    const info = pathInfo(op.path)
    const skillId = info.kind === 'archive' ? (reader.getPath(op.path)?.skillId ?? null) : info.skillId ?? null
    if (!skillId) continue
    const key = `${skillId}:${action}`
    if (seen.has(key)) continue
    seen.add(key)
    events.push({ type: 'skill.changed', payload: { action, skillId, path: op.path, ...(op.op === 'write' ? { hash: op.content.hash } : {}) } })
  }
  return events
}

export function buildUndoPlan(ctx: UndoCtx, input: { txId?: string; runId?: string; actor: Actor; reason?: string }): UndoBuild {
  const tx = resolveUndoTx(ctx, input)
  const ops = ctx.reader.listTxOps(tx.txId)
  const derived = deriveUndoOps(ctx, tx, ops)
  if (derived.allAlready) return { kind: 'noop', reason: 'already-at-before' }
  if (derived.ops.length === 0) return { kind: 'noop', reason: 'nothing-to-undo' }
  const events = skillEventsFor(derived.ops.map((d) => d.op), 'undo', ctx.reader)
  if (tx.kind.startsWith('merge') && events.length < 64) {
    events.push({ type: 'merge.undone', payload: { targetTxId: tx.txId, targetRunId: tx.runId } })
  }
  const base = ctx.reader.revision()
  const plan: TxPlan = {
    kind: 'undo',
    actor: input.actor,
    title: `undo ${tx.kind} ${tx.txId}`,
    rationale: input.reason ?? `Undo transaction ${tx.txId} (rev ${tx.rev})`,
    baseRevision: base,
    inputs: [],
    ops: derived.ops.map((d) => d.op),
    events,
    preview: { files: derived.ops.map((d) => fileDiffForOp(d.op, ctx.reader)) },
    policy: { requiresApproval: false, pendingOnly: false, reasons: [] },
    meta: { undoOf: tx.txId },
    summary: `undo ${tx.kind}`,
  }
  return { kind: 'plan', plan }
}

export function buildRestorePlan(
  ctx: UndoCtx,
  input: { skillId: string; to?: number | string; unit?: string; actor: Actor; reason?: string },
): UndoBuild {
  const skillId = assertSkillId(input.skillId)
  if (input.to !== undefined && input.unit !== undefined) throw new EvolutionError('PLAN_INVALID', { reason: 'to-unit-mutex' })
  if (input.unit !== undefined) {
    const build = buildUndoPlan(ctx, { txId: input.unit, actor: input.actor, reason: input.reason ?? `restore unit ${input.unit}` })
    if (build.kind !== 'plan' || build.plan === undefined) return build
    const touches = build.plan.ops.some((op) => op.skillId === skillId || op.path.startsWith(`skills/${skillId}/`) || op.path.startsWith(`markers/${skillId}/`))
    if (!touches) throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'unit-not-for-skill', skillId, unit: input.unit })
    return build
  }
  const skillPath = `skills/${skillId}/SKILL.md`
  const versions = versionsFor(ctx, { skillId, chain: 'content', limit: RESTORE_SCAN_LIMIT, unbounded: true })
  const current = currentHash(ctx.reader, skillPath)
  let target: VersionEntry | undefined
  let targetVersion: number | null = null
  if (input.to !== undefined) {
    const raw = typeof input.to === 'number' ? String(input.to) : input.to
    const m = /^v?(\d+)$/.exec(raw)
    if (!m) throw new EvolutionError('PLAN_INVALID', { reason: 'bad-version', to: input.to })
    targetVersion = Number(m[1])
    if (!Number.isSafeInteger(targetVersion) || targetVersion <= 0) throw new EvolutionError('PLAN_INVALID', { reason: 'bad-version', to: input.to })
    target = versions.find((v) => v.version === targetVersion)
    if (!target) throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'version-not-found', skillId, to: input.to })
    if (target.hash === null) throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'deleted-version', skillId, to: input.to })
    if (!target.undoable && target.reason === 'content-missing') throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'content-missing', skillId, to: input.to })
  } else {
    target = versions.find((v) => v.undoable)
    if (!target) return { kind: 'noop', reason: 'no-different-content-version' }
    targetVersion = target.version
  }
  if (!target || !target.hash) return { kind: 'noop', reason: 'no-target-version' }
  if (!current.row || current.row.deleted) throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'skill-missing', skillId })
  if (current.hash === target.hash) return { kind: 'noop', reason: 'already-at-target' }
  const payload = contentPayload(ctx.reader, target.hash)
  const mode = current.row.mode
  const op: WriteOp = {
    op: 'write',
    path: skillPath,
    pathKind: 'skill',
    skillId,
    content: { ...payload, mode },
    expectedBefore: current.hash,
    mode,
  }
  const events = skillEventsFor([op], 'restore', ctx.reader)
  const plan: TxPlan = {
    kind: 'restore',
    actor: input.actor,
    title: `restore ${skillId} to ${versionLabel(target)}`,
    rationale: input.reason ?? `Restore ${skillPath} to content version ${targetVersion}`,
    baseRevision: ctx.reader.revision(),
    inputs: [],
    ops: [op],
    events,
    preview: { files: [fileDiffForOp(op, ctx.reader)] },
    policy: { requiresApproval: false, pendingOnly: false, reasons: [] },
    meta: { restoreOf: { skillId, targetVersion, targetHash: target.hash } },
    summary: `restore ${skillId}`,
  }
  return { kind: 'plan', plan }
}

function versionLabel(v: VersionEntry): string {
  return `v${v.version}`
}

function comparePlanOps(plan: TxPlan, expected: DerivedOp[]): void {
  if (plan.ops.length !== expected.length) throw new EvolutionError('PLAN_INVALID', { reason: 'builtin-ops-count', expected: expected.length, actual: plan.ops.length })
  for (let i = 0; i < expected.length; i++) {
    const got = plan.ops[i]!
    const exp = expected[i]!.op
    if (got.path !== exp.path || got.op !== exp.op || got.expectedBefore !== exp.expectedBefore) {
      throw new EvolutionError('PLAN_INVALID', { reason: 'builtin-op-mismatch', index: i })
    }
    if (got.op === 'write' && exp.op === 'write' && got.content.hash !== exp.content.hash) {
      throw new EvolutionError('PLAN_INVALID', { reason: 'builtin-content-mismatch', index: i })
    }
    if (got.mode !== exp.mode) throw new EvolutionError('PLAN_INVALID', { reason: 'builtin-mode-mismatch', index: i })
    if (got.op === 'delete' && exp.op === 'delete' && got.expectedBefore !== exp.expectedBefore) {
      throw new EvolutionError('PLAN_INVALID', { reason: 'builtin-delete-mismatch', index: i })
    }
  }
}

function comparePlanEvents(plan: TxPlan, expected: TxPlan['events']): void {
  if (JSON.stringify(plan.events) !== JSON.stringify(expected)) {
    throw new EvolutionError('PLAN_INVALID', { reason: 'builtin-events-mismatch' })
  }
}

/** Builtin handler: undo is only accepted when the plan exactly matches a fresh derivation from tx/current. */
export function validateBuiltinUndoPlan(plan: TxPlan, ctx: ValidationContext, _phase: PlanPhase): void {
  const undoOf = plan.meta?.undoOf
  if (typeof undoOf !== 'string') throw new EvolutionError('PLAN_INVALID', { reason: 'undoOf-required' })
  const reader = ctx.reader
  const tx = reader.getTx(undoOf)
  if (!tx) throw new EvolutionError('TX_NOT_FOUND', { undoOf })
  const ops = reader.listTxOps(undoOf)
  const derived = deriveUndoOps({ reader, paths: {} as HomePaths }, tx, ops)
  if (derived.allAlready) throw new EvolutionError('STALE', { reason: 'undo-already-applied', undoOf })
  comparePlanOps(plan, derived.ops)
  const expectedEvents = skillEventsFor(derived.ops.map((d) => d.op), 'undo', reader)
  if (tx.kind.startsWith('merge') && expectedEvents.length < 64) {
    expectedEvents.push({ type: 'merge.undone', payload: { targetTxId: tx.txId, targetRunId: tx.runId } })
  }
  comparePlanEvents(plan, expectedEvents)
  if (plan.meta?.undoOf !== undoOf) throw new EvolutionError('PLAN_INVALID', { reason: 'undoOf-mismatch' })
}

/** Builtin handler: restore body-only and verify it equals a fresh derivation. */
export function validateBuiltinRestorePlan(plan: TxPlan, ctx: ValidationContext, _phase: PlanPhase): void {
  const restoreOf = plan.meta?.restoreOf
  if (!restoreOf || typeof restoreOf !== 'object') throw new EvolutionError('PLAN_INVALID', { reason: 'restoreOf-required' })
  const r = restoreOf as Record<string, unknown>
  if (typeof r.skillId !== 'string') throw new EvolutionError('PLAN_INVALID', { reason: 'restoreOf-skillId' })
  if (typeof r.targetVersion !== 'number' || !Number.isInteger(r.targetVersion)) throw new EvolutionError('PLAN_INVALID', { reason: 'restoreOf-version' })
  const reader = ctx.reader
  const skillId = assertSkillId(r.skillId)
  const skillPath = `skills/${skillId}/SKILL.md`
  const versions = versionsFor({ reader, paths: {} as HomePaths }, { skillId, chain: 'content', limit: RESTORE_SCAN_LIMIT, unbounded: true })
  const target = versions.find((v) => v.version === r.targetVersion)
  if (!target || !target.hash) throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'version-not-found', skillId, to: r.targetVersion })
  if (typeof r.targetHash === 'string' && r.targetHash !== target.hash) throw new EvolutionError('PLAN_INVALID', { reason: 'restoreOf-hash' })
  const current = currentHash(reader, skillPath)
  if (!current.row || current.row.deleted) throw new EvolutionError('UNDO_UNAVAILABLE', { reason: 'skill-missing', skillId })
  if (current.hash === target.hash) throw new EvolutionError('STALE', { reason: 'restore-already-current', skillId })
  const payload = contentPayload(reader, target.hash)
  const expected: DerivedOp = {
    op: {
      op: 'write',
      path: skillPath,
      pathKind: 'skill',
      skillId,
      content: { ...payload, mode: current.row.mode },
      expectedBefore: current.hash,
      mode: current.row.mode,
    },
    pathKind: 'skill',
    skillId,
    beforeMode: current.row.mode,
  }
  comparePlanOps(plan, [expected])
  comparePlanEvents(plan, skillEventsFor([expected.op], 'restore', reader))
}

export interface HistoryHost {
  paths: HomePaths
  read<T>(fn: (reader: HomeReader) => T): T
  registerPlanHandler(handler: PlanHandler): void
}

/** Domain wiring: register the builtin `undo` / `restore` plan validators on a kernel instance. */
export function registerHistoryHandlers(host: Pick<HistoryHost, 'registerPlanHandler'>): void {
  host.registerPlanHandler({ kind: 'undo', validate: validateBuiltinUndoPlan })
  host.registerPlanHandler({ kind: 'restore', validate: validateBuiltinRestorePlan })
}

/** Skill-content history/undo/restore service over the kernel's read facade (G1b domain module). */
export class HistoryService {
  readonly #host: HistoryHost

  constructor(host: HistoryHost) {
    this.#host = host
    registerHistoryHandlers(host)
  }

  versions(input: { skillId: string; chain?: 'content' | 'support'; limit?: number }): VersionEntry[] {
    return this.#host.read((reader) => versionsFor({ reader, paths: this.#host.paths }, input))
  }

  summaryBySkill(): Map<string, SkillHistorySummary> {
    return this.#host.read((reader) => historySummariesFor(reader))
  }

  history(q: { skillId?: string; path?: string; runId?: string; limit?: number; cursor?: string } = {}): HistoryPage {
    return this.#host.read((reader) => historyFor({ reader, paths: this.#host.paths }, q))
  }

  buildUndoPlan(input: { txId?: string; runId?: string; actor: Actor; reason?: string }): UndoBuild {
    return this.#host.read((reader) => buildUndoPlan({ reader, paths: this.#host.paths }, input))
  }

  buildRestorePlan(input: { skillId: string; to?: number | string; unit?: string; actor: Actor; reason?: string }): UndoBuild {
    return this.#host.read((reader) => buildRestorePlan({ reader, paths: this.#host.paths }, input))
  }

  changePreview(oldRaw: string | null, newRaw: string): ReturnType<typeof buildHistoryChanges> {
    return buildHistoryChanges(oldRaw, newRaw)
  }
}
