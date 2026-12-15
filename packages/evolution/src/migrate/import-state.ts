/** State import (C3 B02-B12, B22, D16; §4.1/§4.4-4.6/§2.1): authoritative review/curator/pending; pending approvals → pending proposal only when an add-only memory.write plan rebuilds, else cancelled+artifact+note; runs, jobDebts, discovery docs. */
import { join } from 'node:path'
import { sha256Hex } from '../shared/content.ts'
import { serializePlan, validatePlanShape } from '../kernel/plan.ts'
import { applyMemoryBatch, memoryFileFor, memoryLogicalPath, type MemoryOperation, type MemoryTarget } from '../domain/memory/memory-model.ts'
import { domainText } from './store-v2.ts'
import { labelFor, type ImportContext } from './ctx.ts'
import { decodeUtf8, readBytesOrNull, readJsonOrNull, readTextOrNull, statKind } from './fsutil.ts'
import { clip, toMs } from './model.ts'

export const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
export const idFor = (prefix: string, raw: string): string => { const id = `${prefix}:${raw}`; return id.length <= 120 ? id : `${id.slice(0, 100)}:${sha256Hex(raw).slice(0, 12)}` }

function reviewOf(v: unknown): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  if (isRec(v)) for (const [k, r] of Object.entries(v)) if (isRec(r)) out[k] = r
  return out
}

function collectState(ctx: ImportContext): { review: Record<string, Record<string, unknown>>; curator: Record<string, unknown> | null; pending: Record<string, Record<string, unknown>>; source: string; v1: number | null; domain: number | null; legacy: number | null } {
  const { roots, store } = ctx, b = ctx.b
  const readDoc = (path: string, name: string): Record<string, unknown> | null => {
    const raw = readBytesOrNull(path)
    if (raw === null) return null
    b.p.hashes[labelFor(ctx, path)] = sha256Hex(raw)
    const parsed = readJsonOrNull(path)
    if (parsed !== null && parsed.ok && isRec(parsed.value)) return parsed.value
    b.note('corrupt-legacy-file', name, 'unreadable JSON', labelFor(ctx, path)); return null
  }
  const v1 = readDoc(join(roots.evolutionHome, 'state', 'store.json'), 'state/store.json')
  const domain = readDoc(roots.oldRoots.storagesEvolution, 'storages/evolution.json')
  const legacy = readDoc(join(roots.evolutionHome, 'review-state.json'), 'review-state.json')
  const out = { review: {}, curator: null, pending: {}, source: 'empty', v1: v1 === null ? null : Object.keys(reviewOf(v1.review)).length, domain: domain === null ? null : Object.keys(reviewOf(isRec(domain.tables) ? domain.tables.review_state : null)).length, legacy: legacy === null ? null : Object.keys(reviewOf(legacy)).length } as { review: Record<string, Record<string, unknown>>; curator: Record<string, unknown> | null; pending: Record<string, Record<string, unknown>>; source: string; v1: number | null; domain: number | null; legacy: number | null }
  const sd = store.active ? store.domains.state : undefined
  if (ctx.generation === 'store-v2' && isRec(sd)) { out.review = reviewOf(sd.review); out.curator = isRec(sd.curator) ? sd.curator : null; out.pending = reviewOf(sd.pending); out.source = 'store-v2:state'; return out }
  if (ctx.generation === 'store-v1' && v1 !== null) { out.review = reviewOf(v1.review); out.curator = isRec(v1.curator) ? v1.curator : null; out.pending = reviewOf(v1.pending); out.source = 'state/store.json'; return out }
  if (ctx.generation === 'domain' && domain !== null) {
    const t = isRec(domain.tables) ? domain.tables : {}
    out.review = reviewOf(t.review_state)
    const cur = isRec(t.curator_state) ? t.curator_state.primary : null
    out.curator = isRec(cur) ? cur : null
    if (isRec(t.pending)) for (const v of Object.values(t.pending)) if (isRec(v) && typeof v.id === 'string') out.pending[v.id] = v
    out.source = 'storages/evolution.json'; return out
  }
  if (legacy !== null) { out.review = reviewOf(legacy); out.source = 'review-state.json(legacy-0.44)' }
  return out
}

function memoryTextFor(ctx: ImportContext, target: MemoryTarget): string | null {
  if (ctx.store.active) { const v = domainText(ctx.store.domains, target === 'memory' ? 'memoryFile' : 'userFile'); if (v !== null) return v }
  const bytes = readBytesOrNull(join(ctx.roots.memoryRoot, memoryFileFor(target)))
  return bytes === null ? null : decodeUtf8(bytes)
}

function memoryReplayPlan(ctx: ImportContext, id: string, record: Record<string, unknown>): { planJson: string } | { reason: string } {
  const args = isRec(record.args) ? record.args : null
  if (args === null || Object.keys(args).length === 0) return { reason: 'args-empty' }
  const targetRaw = typeof args.target === 'string' ? args.target : 'memory'
  if (targetRaw !== 'memory' && targetRaw !== 'user') return { reason: 'target-invalid' }
  const target = targetRaw as MemoryTarget
  const rawOps: unknown[] = Array.isArray(args.operations) ? args.operations : typeof args.action === 'string' ? [{ action: args.action, facts: args.facts, content: args.content, old_text: args.old_text }] : []
  if (rawOps.length === 0) return { reason: 'args-unparsable' }
  const operations: MemoryOperation[] = []
  for (const o of rawOps) {
    if (!isRec(o) || typeof o.action !== 'string') return { reason: 'args-unparsable' }
    operations.push({ action: o.action, ...(typeof o.facts === 'string' ? { facts: o.facts } : {}), ...(typeof o.content === 'string' ? { content: o.content } : {}), ...(typeof o.old_text === 'string' ? { old_text: o.old_text } : {}) })
  }
  if (operations.some((o) => o.action !== 'add')) return { reason: 'needs-read-evidence' }
  const current = memoryTextFor(ctx, target), currentHash = current === null ? null : sha256Hex(current)
  const file = memoryFileFor(target), logical = memoryLogicalPath(target)
  const batch = applyMemoryBatch({ raw: current, operations, opts: { target, date: new Date(ctx.now).toISOString().slice(0, 10) }, size: current === null ? null : Buffer.byteLength(current, 'utf8') })
  if (!batch.ok || batch.nextContent === null) return { reason: `memory-batch:${batch.code ?? 'invalid'}` }
  const nextText = batch.nextContent, nextHash = sha256Hex(nextText)
  try {
    return { planJson: serializePlan(validatePlanShape({ kind: 'memory.write', actor: { type: 'agent', id: 'legacy-approval' }, title: clip(`migrated pending approval ${id}`, 200), rationale: `0.69.1 pending approval ${id} replayed as a pending memory.write proposal (not auto-applied)`, baseRevision: 0, inputs: [{ resource: `memory:${file}`, hash: currentHash, paths: [logical] }], ops: [{ op: 'write', path: logical, pathKind: 'memory', content: { hash: nextHash, kind: 'memory', text: nextText }, expectedBefore: currentHash }], events: [{ type: 'memory.changed', payload: { action: 'updated', target, path: logical, hash: nextHash } }], preview: { files: [] }, policy: { requiresApproval: true }, meta: { origin: 'foreground', target, operations, legacyApprovalId: id } })) }
  } catch (e) { return { reason: `plan-invalid:${e instanceof Error ? e.message : String(e)}` } }
}

function importApprovals(ctx: ImportContext, pending: Record<string, Record<string, unknown>>): void {
  const b = ctx.b
  for (const [id, record] of Object.entries(pending)) {
    const status = typeof record.status === 'string' ? record.status : 'pending', kind = typeof record.kind === 'string' ? record.kind : 'unknown', createdAt = toMs(record.createdAt, ctx.now), rawText = JSON.stringify(record, null, 2)
    if (status === 'approved' || status === 'rejected') {
      const artifactId = b.artifact('approval-resolved', rawText, createdAt, { legacyId: id, status, kind })
      b.record('approval.resolved', { id, kind, status, summary: typeof record.summary === 'string' ? clip(record.summary, 200) : '', resolvedAt: record.resolvedAt ?? null, artifactId }, createdAt)
      ctx.data.push({ legacyPath: `state:pending:${id}`, target: 'artifact+event', action: 'imported', count: 1 }); continue
    }
    b.p.counts.approvalPending += 1
    const memoryOk = status === 'pending' && kind === 'memory' ? memoryReplayPlan(ctx, id, record) : null
    if (memoryOk !== null && 'planJson' in memoryOk) {
      const artifactId = b.artifact('approval-record', rawText, createdAt, { legacyId: id, kind, status })
      b.proposal({ proposalId: idFor('migrated:approval', id), kind: 'memory.write', planJson: memoryOk.planJson, applicable: true, reportArtifactId: artifactId, status: 'pending', createdAt })
      b.unresolved({ type: 'pending-approval', id, disposition: 'proposal', note: 'pending-approval-converted' })
      b.note('pending-approval-converted', id, `old pending ${kind} approval rebuilt as pending memory.write proposal (requiresApproval=true; not applied)`, `state:pending:${id}`)
      ctx.data.push({ legacyPath: `state:pending:${id}`, target: 'proposal(pending)+artifact+event', action: 'converted', count: 1 }); continue
    }
    const why = memoryOk !== null && 'reason' in memoryOk ? memoryOk.reason : status === 'executing' ? 'executing state owned by the dead process' : kind !== 'memory' ? `kind=${kind} has no safe TxPlan rebuild` : 'no safe TxPlan rebuild'
    b.note('pending-approval-unreplayable', id, `old ${status} ${kind} approval not replayable (${why}); cancelled proposal + artifact`, `state:pending:${id}`)
    const artifactId = b.artifact('approval-unreplayable', rawText, createdAt, { legacyId: id, kind, status })
    b.proposal({ proposalId: idFor('migrated:approval', id), kind: 'approval', planJson: null, applicable: false, reportArtifactId: artifactId, status: 'cancelled', createdAt, reason: status === 'executing' ? 'executing-approval-unreplayable' : 'pending-approval-unreplayable' })
    b.unresolved({ type: status === 'executing' ? 'executing-approval' : 'pending-approval', id, disposition: 'cancelled', note: 'pending-approval-unreplayable' })
    ctx.data.push({ legacyPath: `state:pending:${id}`, target: 'proposal(cancelled)+artifact+event', action: 'cancelled', count: 1 })
  }
}

function importReview(ctx: ImportContext, review: Record<string, Record<string, unknown>>): void {
  const b = ctx.b
  let inFlight = 0, withDebt = 0
  for (const [sid, rec] of Object.entries(review)) {
    for (const item of Array.isArray(rec.inFlightReview) ? rec.inFlightReview : []) {
      inFlight += 1
      const r = isRec(item) ? item : {}, reviewId = typeof r.reviewId === 'string' ? r.reviewId : `${sid}:unknown`
      b.unresolved({ type: 'review-in-flight', id: reviewId, disposition: 'cancelled', note: 'review-in-flight-cancelled' })
      b.note('review-in-flight-cancelled', reviewId, `in-flight ${typeof r.kind === 'string' ? r.kind : 'review'} owned by the dead process; cleared (not replayed)`, `state:review:${sid}`)
    }
    if (isRec(rec.pendingDebt) && (rec.pendingDebt.memory === true || rec.pendingDebt.skill === true)) withDebt += 1
    const kept: Record<string, unknown> = { ...rec }; delete kept.inFlightReview
    const value = JSON.stringify(kept), key = `review_state:${sid}`
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/.test(key) || Buffer.byteLength(value, 'utf8') > 256 * 1024) {
      b.note('review-state-in-artifact', sid, `session key/value exceeds meta limits; full record stored as artifact ${b.artifact('review-state', JSON.stringify(rec, null, 2), ctx.now, { sessionId: sid })}`, `state:review:${sid}`)
      continue
    }
    b.meta(key, value)
  }
  b.p.counts.reviewSessions = Object.keys(review).length; b.p.counts.reviewInFlightCancelled = inFlight
  if (withDebt > 0) b.note('review-debt-preserved', `${withDebt} session(s)`, 'pendingDebt latched in meta review_state:<sid>; in-flight reviews cleared', 'state:review')
  if (Object.keys(review).length > 0) ctx.data.push({ legacyPath: 'state:review', target: 'meta(review_state:<sid>)', action: 'imported', count: Object.keys(review).length })
}

function importCurator(ctx: ImportContext, curator: Record<string, unknown> | null): void {
  if (curator === null) return
  const b = ctx.b, paused = curator.paused === true
  const value = { paused, lastRunAt: typeof curator.lastRunAt === 'number' ? curator.lastRunAt : null, runCount: typeof curator.runCount === 'number' ? curator.runCount : 0, lastSummary: typeof curator.lastSummary === 'string' ? clip(curator.lastSummary, 400) : '' }
  b.meta('curator.state', JSON.stringify(value)); b.p.counts.curatorPaused = paused; b.record('curator.state', value, ctx.now)
  if (paused) { b.note('curator-paused-preserved', 'curator', 'old curator paused=true preserved in meta curator.state; auto-maintenance stays paused', 'state:curator'); b.unresolved({ type: 'curator-paused', id: 'curator', disposition: 'preserved', note: 'curator-paused-preserved' }) }
  ctx.data.push({ legacyPath: 'state:curator', target: 'meta(curator.state)+event', action: 'imported', count: 1 })
}

function importRuns(ctx: ImportContext): void {
  const b = ctx.b
  let doc: Record<string, unknown> | null = null, source = 'runs.json'
  if (ctx.store.active && isRec(ctx.store.domains.runs)) { doc = ctx.store.domains.runs; source = 'store-v2:runs' } else {
    const path = join(ctx.roots.evolutionHome, 'runs.json'), raw = readTextOrNull(path)
    if (raw !== null) b.p.hashes[labelFor(ctx, path)] = sha256Hex(raw)
    const parsed = readJsonOrNull(path)
    if (parsed !== null && parsed.ok && isRec(parsed.value)) doc = parsed.value
    else if (parsed !== null && !parsed.ok) b.note('corrupt-legacy-file', 'runs.json', 'unreadable', 'evolution/runs.json')
  }
  if (doc === null) return
  for (const row of Array.isArray(doc.runs) ? doc.runs : []) {
    if (!isRec(row) || typeof row.id !== 'string' || typeof row.kind !== 'string' || typeof row.state !== 'string') {
      b.record('run.foreign', { artifactId: b.artifact('run-foreign', JSON.stringify(row, null, 2), ctx.now, { source }), source }, ctx.now)
      b.note('run-foreign-preserved', source, 'unrecognized run row preserved as artifact', 'evolution/runs.json'); continue
    }
    const id = row.id, oldState = row.state, startedAt = toMs(row.startedAt, ctx.now), endedAt = toMs(row.endedAt, startedAt)
    let status: 'succeeded' | 'failed' | 'cancelled' | 'interrupted'
    if (oldState === 'running') { status = 'interrupted'; b.note('run-orphaned', id, `old ${row.kind} run still running when the old runtime stopped; imported as interrupted (never resumed)`, `evolution/runs.json#${id}`); b.unresolved({ type: 'run', id, disposition: 'cancelled', note: 'run-orphaned' }) }
    else if (['succeeded', 'failed', 'cancelled', 'interrupted'].includes(oldState)) status = oldState as typeof status
    else { status = 'interrupted'; b.conflict(`evolution/runs.json#${id}`, 'run-state-unknown', `state=${oldState}; imported as interrupted`) }
    const owner = isRec(row.owner) ? row.owner : null
    const result = { legacy: true, legacySource: source, legacyState: oldState, ...(typeof row.command === 'string' ? { command: row.command } : {}), ...(typeof row.stage === 'string' ? { stage: row.stage } : {}), ...(isRec(row.progress) ? { progress: row.progress } : {}), ...(typeof row.pid === 'number' ? { pid: row.pid } : {}), ...(typeof row.resultRef === 'string' ? { legacyResultRef: row.resultRef } : {}), ...(typeof row.failure === 'string' ? { failure: row.failure } : {}), ...(typeof row.supersededAt === 'number' ? { supersededAt: row.supersededAt } : {}), ...(typeof row.parentRunId === 'string' ? { parentRunId: row.parentRunId } : {}), ...(typeof row.endedAt === 'number' ? { endedAt: row.endedAt } : {}) }
    b.run({ runId: id, kind: row.kind, key: `legacy:${row.kind}:${id}`.slice(0, 120), ownerInstance: owner !== null && typeof owner.instanceId === 'string' ? owner.instanceId : 'legacy', ownerPid: owner !== null && typeof owner.pid === 'number' ? owner.pid : (typeof row.pid === 'number' ? row.pid : 0), status, leaseExpiresAt: 0, stageDir: null, result, createdAt: startedAt, updatedAt: endedAt })
    b.p.counts.runs += 1
    b.record('run', { id, kind: row.kind, status, oldState, startedAt, endedAt, legacyResultRef: row.resultRef ?? null }, startedAt)
  }
  const foreign = Array.isArray(doc.foreign) ? doc.foreign : []
  if (foreign.length > 0) { b.record('run.foreign', { artifactId: b.artifact('run-foreign', JSON.stringify(foreign, null, 2), ctx.now, { count: foreign.length }), count: foreign.length }, ctx.now); b.note('run-foreign-preserved', `${foreign.length} foreign run row(s)`, 'unrecognized rows preserved verbatim as artifact', source) }
  ctx.data.push({ legacyPath: source, target: 'run+event', action: 'imported', count: b.p.counts.runs })
}

function importJobDebts(ctx: ImportContext): void {
  const b = ctx.b
  if (!ctx.store.active || !Array.isArray(ctx.store.domains.jobDebts)) return
  let n = 0
  for (const raw of ctx.store.domains.jobDebts) {
    if (!isRec(raw)) continue
    const kind = typeof raw.kind === 'string' ? raw.kind : 'unknown', key = typeof raw.key === 'string' ? raw.key : '', status = typeof raw.status === 'string' ? raw.status : 'failed', id = `${kind}:${key}`, metaKey = `job.debt:${sha256Hex(id).slice(0, 24)}`
    const value = { kind, key, status, attempts: typeof raw.attempts === 'number' ? raw.attempts : 0, message: typeof raw.message === 'string' ? clip(raw.message, 300) : '', updatedAt: raw.updatedAt ?? null, legacy: true }
    b.meta(metaKey, JSON.stringify(value)); b.record('job-debt', { ...value, id }, toMs(raw.updatedAt, ctx.now))
    b.note('job-debt-carried', id, `old background failure debt (${status}, attempts=${value.attempts}) preserved as meta ${metaKey} + event; not auto-retried`, 'store-v2:jobDebts')
    b.unresolved({ type: 'job-debt', id, disposition: 'preserved', note: 'job-debt-carried' }); n += 1
  }
  if (n > 0) { b.p.counts.jobDebts = n; ctx.data.push({ legacyPath: 'store-v2:jobDebts', target: 'meta(job.debt:*)+event', action: 'imported', count: n }) }
}

function importDiscovery(ctx: ImportContext): void {
  const b = ctx.b, r = ctx.roots.oldRoots
  const defs = [{ domain: 'domainMap', path: r.domainMapPath, label: 'domain-map.json', kind: 'discovery-domain-map', cache: false }, { domain: 'projectionJournal', path: r.projectionJournalPath, label: 'projection-journal.json', kind: 'discovery-projection-journal', cache: false }, { domain: 'viewSnapshots', path: r.viewSnapshotsPath, label: 'view-snapshots.json', kind: 'discovery-view-snapshots', cache: true }] as const
  for (const d of defs) {
    const diskText = readTextOrNull(d.path), diskLabel = labelFor(ctx, d.path)
    if (diskText !== null) b.p.hashes[diskLabel] = sha256Hex(diskText)
    const domainValue = ctx.store.active ? domainText(ctx.store.domains, d.domain) : null, text = domainValue ?? diskText
    if (text === null) continue
    if (domainValue !== null && diskText !== null && diskText !== domainValue) b.divergence(d.label, `domain=${domainValue.length} chars`, `disk=${diskText.length} chars`, 'domain-wins; stale file archived')
    if (d.cache) { b.artifact(d.kind, text, ctx.now, { rebuildable: true, legacyPath: diskLabel }); b.note('view-snapshots-dropped', d.label, 'view snapshots are a rebuildable cache (C3 D16); archived as artifact, not state', diskLabel); ctx.data.push({ legacyPath: diskLabel, target: 'artifact(cache)/legacy-0.69', action: 'dropped', count: 1 }); continue }
    const artifactId = b.artifact(d.kind, text, ctx.now, { legacyPath: diskLabel })
    b.record(d.label === 'domain-map.json' ? 'discovery.domain-map' : 'discovery.projection-journal', { artifactId, chars: text.length }, ctx.now)
    ctx.data.push({ legacyPath: diskLabel, target: 'artifact+event', action: 'imported', count: 1 })
  }
}

export function importState(ctx: ImportContext): void {
  const b = ctx.b, docs = collectState(ctx), authority = Object.keys(docs.review).length
  b.p.counts.stateSource = docs.source; b.p.counts.reviewSessions = authority
  if (ctx.generation === 'store-v2') for (const [name, count] of [['state/store.json', docs.v1], ['storages/evolution.json', docs.domain], ['review-state.json', docs.legacy]] as const) {
    if (count !== null && count !== authority) { b.divergence('state.review', `authority=${authority} sessions (${docs.source})`, `${name}=${count} sessions`, 'authority wins; older copy archived only'); b.note('state-generation-older', name, `${count} review sessions vs ${authority} in ${docs.source}; older copy archived only`, `evolution/${name}`) }
  }
  const pendingPath = join(ctx.roots.evolutionHome, 'state', '.migrate-store-v2.pending.json'), pendingRaw = readTextOrNull(pendingPath)
  if (pendingRaw !== null) {
    b.p.hashes[labelFor(ctx, pendingPath)] = sha256Hex(pendingRaw); b.artifact('state-v2-pending', pendingRaw, ctx.now, { legacyPath: labelFor(ctx, pendingPath) })
    b.note('state-v2-staged-not-promoted', '.migrate-store-v2.pending.json', 'old runtime staged a v2 promotion that never activated; not promoted; preserved as artifact', labelFor(ctx, pendingPath))
    ctx.data.push({ legacyPath: labelFor(ctx, pendingPath), target: 'artifact+event', action: 'archived', count: 1 })
  }
  if (ctx.store.activation?.mode === 'legacy') b.note('state-v2-staged-not-promoted', 'state activation mode=legacy', 'old runtime rolled back from store-v2; store-v2 treated as inactive, legacy medium is the authority', 'state/.migrated-to-store-v2.json')
  else if (ctx.store.activation?.mode === 'store-v2' && !ctx.store.active) b.note('corrupt-legacy-file', 'store-v2', `activation present but unusable (${ctx.store.errors[0] ?? 'unknown'}); fell back to the older medium`, 'store-v2')
  importReview(ctx, docs.review); importCurator(ctx, docs.curator); importApprovals(ctx, docs.pending); importRuns(ctx); importJobDebts(ctx); importDiscovery(ctx)
}

export { statKind }
