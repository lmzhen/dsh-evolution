/** G2 migration model: report/plan types + pure in-memory plan builder (15 §7, 22 §9, 24 R3). */
import { prepareContent, sha256Hex } from '../shared/content.ts'
import { isEventType, type EventType } from '../shared/events.ts'
import { EvolutionError } from '../shared/errors.ts'
import { LIMITS } from '../shared/limits.ts'
import { isWithin, parseLogicalPath, type PathKind } from '../shared/paths.ts'
import type { Actor, ProposalStatus, RunStatus } from '../kernel/plan.ts'
import { posixRel } from './fsutil.ts'
import type { MigrateRoots } from './paths.ts'
import type { OldGeneration, StoreV2Read } from './store-v2.ts'

/** Shared import context for the per-domain importers; `labelFor` = `<DSH_HOME>`-relative when inside. */
export interface ImportContext { roots: MigrateRoots; store: StoreV2Read; generation: OldGeneration; b: PlanBuilder; now: number; data: any[] }
export function labelFor(ctx: ImportContext, abs: string): string { return isWithin(ctx.roots.dshHome, abs) ? posixRel(ctx.roots.dshHome, abs) : abs }

export type MigrationMode = 'dry-run' | 'commit' | 'resume'
export type MigrationStatus = 'success' | 'partial' | 'failed' | 'dry-run' | 'already-migrated' | 'empty'
export type MigrateCrashPoint = 'after-backup' | 'before-activate' | 'after-activate' | 'mid-legacy-move' | 'after-legacy-move' | 'after-rename' | 'mid-rebuild' | 'before-active' | 'after-active'
export interface MigrateOptions { dshHome?: string; evolutionHome?: string; skillsRoot?: string; memoryRoot?: string; profileDir?: string; mode?: MigrationMode; backupDir?: string; reportPath?: string; now?: () => number; env?: NodeJS.ProcessEnv; crashAt?: MigrateCrashPoint; onStep?: (step: string) => void; lock?: import('../kernel/lock.ts').LockPort }
export interface MigrationResult { status: MigrationStatus; exitCode: number; report: MigrationReport; reportPath: string | null }
export type MigrationReport = Record<string, any> & { status: MigrationStatus; dryRun: boolean; resume: boolean; counts: Record<string, any>; checks: CheckEntry[]; warnings: string[] }
export interface CheckEntry { name: string; ok: boolean; expected?: unknown; actual?: unknown; detail?: string }
export interface NoteEntry { code: string; subject: string; detail?: string; legacyPath?: string; action?: string }

export interface PlanContent { hash: string; kind: string; text: string | null; bytes: Uint8Array | null; size: number }; export interface PlanPath { path: string; kind: PathKind; skillId: string | null; hash: string; mode: number; source: string }
export interface PlanEvent { type: EventType; at: number; payload: Record<string, unknown>; preferredSeq?: number }; export interface PlanArtifact { id: string; kind: string; hash: string; createdAt: number; meta: Record<string, unknown> }
export interface PlanProposal { proposalId: string; kind: string; planJson: string | null; applicable: boolean; reportArtifactId: string | null; status: ProposalStatus; createdAt: number; reason: string | null }; export interface PlanRun { runId: string; kind: string; key: string; ownerInstance: string; ownerPid: number; status: RunStatus; leaseExpiresAt: number; stageDir: string | null; result: Record<string, unknown> | null; createdAt: number; updatedAt: number }
export interface PlanUsage { key: string; window: string; count: number; meta: unknown }; export interface PlanMeta { key: string; value: string }
export interface MigrationPlan {
  contents: PlanContent[]; paths: PlanPath[]; events: PlanEvent[]; artifacts: PlanArtifact[]; proposals: PlanProposal[]; runs: PlanRun[]; usages: PlanUsage[]; metas: PlanMeta[]
  counts: Record<string, any>; checks: CheckEntry[]; rows: any[]; settings: any[]; data: any[]; divergences: any[]; unresolved: any[]; conflicts: any[]; unmapped: any[]; notes: NoteEntry[]; hashes: Record<string, string>; legacyMap: Record<string, any>; profile: Record<string, any>; source: Record<string, any>
}

const META_KEY_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/
const ART_ID_RE = /^[A-Za-z0-9_][A-Za-z0-9_.:-]{0,127}$/
export const MIG_ACTOR: Actor = { type: 'migration', id: 'migration' }

export function clip(text: string, max: number): string { return text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…` }
export function toMs(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value)
  if (typeof value === 'string') { const p = Date.parse(value); if (Number.isFinite(p)) return p; const n = Number(value); if (Number.isFinite(n)) return Math.trunc(n) }
  return fallback
}
export function makeProposal(input: { proposalId: string; kind: string; planJson: string | null; applicable: boolean; reportArtifactId: string | null; status: ProposalStatus; createdAt: number; reason?: string | null }): PlanProposal {
  if (input.applicable === (input.planJson === null)) throw new EvolutionError('PLAN_INVALID', { reason: 'proposal-plan-applicable', proposalId: input.proposalId })
  if (!input.applicable && input.reportArtifactId === null && !['stale', 'cancelled', 'rejected'].includes(input.status)) throw new EvolutionError('PLAN_INVALID', { reason: 'proposal-artifact-required', proposalId: input.proposalId })
  return { proposalId: input.proposalId, kind: input.kind, planJson: input.planJson, applicable: input.applicable, reportArtifactId: input.reportArtifactId, status: input.status, createdAt: input.createdAt, reason: input.reason ?? null }
}

/** Collects target rows + audit trail; `stage.ts` persists it as migration.batch transactions. */
export class PlanBuilder {
  readonly migrationId: string
  readonly now: () => number
  readonly p: MigrationPlan
  readonly #c = new Map<string, PlanContent>()
  readonly #arts = new Set<string>()
  readonly #paths = new Set<string>()
  readonly #metas = new Map<string, number>()
  readonly #props = new Set<string>()
  readonly #runs = new Set<string>()
  constructor(migrationId: string, now: () => number) {
    this.migrationId = migrationId; this.now = now
    this.p = { contents: [], paths: [], events: [], artifacts: [], proposals: [], runs: [], usages: [], metas: [], counts: {}, checks: [], rows: [], settings: [], data: [], divergences: [], unresolved: [], conflicts: [], unmapped: [], notes: [], hashes: {}, legacyMap: {}, profile: {}, source: {} }
  }
  content(kind: string, data: string | Uint8Array | null): string | null {
    if (data === null) return null
    const prepared = typeof data === 'string' ? prepareContent({ kind, text: data }) : prepareContent({ kind, bytesBase64: Buffer.from(data).toString('base64') })
    if (prepared.size > LIMITS.maxContentBytes) return null
    if (!this.#c.has(prepared.hash)) this.#c.set(prepared.hash, { hash: prepared.hash, kind: prepared.kind, text: prepared.text, bytes: prepared.bytes ? new Uint8Array(prepared.bytes) : null, size: prepared.size })
    return prepared.hash
  }
  path(logical: string, kind: PathKind, skillId: string | null, hash: string, opts: { mode?: number; source?: string } = {}): boolean {
    const parsed = parseLogicalPath(logical)
    if (parsed.kind !== kind) throw new EvolutionError('PATH_INVALID', { reason: 'kind-mismatch', path: logical, kind })
    if (this.#paths.has(parsed.path)) { this.conflict(logical, 'duplicate-path', opts.source ?? ''); return false }
    this.#paths.add(parsed.path)
    this.p.paths.push({ path: parsed.path, kind, skillId: skillId ?? parsed.skillId ?? null, hash, mode: opts.mode ?? 0o644, source: opts.source ?? '' })
    return true
  }
  hasPath(logical: string): boolean { return this.#paths.has(logical) }
  artifact(kind: string, text: string, createdAt: number, meta: Record<string, unknown> = {}, idHint?: string): string {
    const hash = sha256Hex(text)
    if (!this.#c.has(hash)) this.content('artifact', text)
    let id = idHint !== undefined && ART_ID_RE.test(idHint) && !this.#arts.has(idHint) ? idHint : `mig-${kind.replace(/[^A-Za-z0-9_.-]+/g, '-')}-${hash.slice(0, 16)}`.slice(0, 110)
    for (let n = 2; this.#arts.has(id); n += 1) id = `${id.slice(0, 104)}-${n}`
    if (!ART_ID_RE.test(id)) id = `mig-art-${hash.slice(0, 16)}`
    this.#arts.add(id)
    this.p.artifacts.push({ id, kind, hash, createdAt, meta })
    return id
  }
  event(type: EventType, at: number, payload: Record<string, unknown>, preferredSeq?: number): void {
    if (!isEventType(type)) throw new EvolutionError('EVENT_INVALID', { type })
    if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > LIMITS.maxEventPayloadBytes) throw new EvolutionError('EVENT_INVALID', { reason: 'payload-too-large', type })
    this.p.events.push({ type, at, payload, ...(preferredSeq === undefined ? {} : { preferredSeq }) })
  }
  record(category: string, data: Record<string, unknown>, at: number, preferredSeq?: number): void {
    const payload = { category, ...data }
    let ok = true
    try { ok = Buffer.byteLength(JSON.stringify(payload), 'utf8') <= LIMITS.maxEventPayloadBytes } catch { ok = false }
    if (ok) { this.event('legacy.record', at, payload, preferredSeq); return }
    this.event('legacy.record', at, { category, artifactId: this.artifact('legacy-record', JSON.stringify(data, null, 2), at, { category }), truncated: true }, preferredSeq)
  }
  note(code: string, subject: string, detail?: string, legacyPath?: string, action?: string): void {
    const n: NoteEntry = { code, subject: clip(subject, 200), ...(detail === undefined ? {} : { detail: clip(detail, 400) }), ...(legacyPath === undefined ? {} : { legacyPath: clip(legacyPath, 300) }), ...(action === undefined ? {} : { action }) }
    this.p.notes.push(n)
    this.event('migration.note', this.now(), { ...n })
  }
  conflict(legacyPath: string, reason: string, detail?: string): void { this.p.conflicts.push({ legacyPath, reason, ...(detail === undefined ? {} : { detail: clip(detail, 300) }) }) }
  unmapped(legacyPath: string, reason: string, detail?: string): void { this.p.unmapped.push({ legacyPath, reason, ...(detail === undefined ? {} : { detail: clip(detail, 300) }) }) }
  divergence(item: string, store: string, disk: string, resolution: string): void { this.p.divergences.push({ item, store, disk, resolution }) }
  unresolved(entry: { type: string; id: string; disposition: string; note?: string }): void { this.p.unresolved.push(entry) }
  meta(key: string, value: unknown): void {
    if (!META_KEY_RE.test(key)) throw new EvolutionError('PLAN_INVALID', { reason: 'meta-key', key })
    const text = typeof value === 'string' ? value : JSON.stringify(value)
    if (Buffer.byteLength(text, 'utf8') > LIMITS.maxMetaValueBytes) throw new EvolutionError('META_TOO_LARGE', { key, max: LIMITS.maxMetaValueBytes })
    const i = this.#metas.get(key)
    if (i !== undefined) this.p.metas[i] = { key, value: text }
    else { this.#metas.set(key, this.p.metas.length); this.p.metas.push({ key, value: text }) }
  }
  usage(key: string, window: string, count: number, meta: unknown): void { this.p.usages.push({ key, window, count, meta }) }
  proposal(input: Parameters<typeof makeProposal>[0]): PlanProposal {
    if (this.#props.has(input.proposalId)) throw new EvolutionError('PLAN_INVALID', { reason: 'duplicate-proposal', proposalId: input.proposalId })
    this.#props.add(input.proposalId)
    const p = makeProposal(input)
    this.p.proposals.push(p)
    return p
  }
  run(r: PlanRun): void {
    if (this.#runs.has(r.runId)) { this.conflict(r.runId, 'duplicate-run-id', 'kept first'); return }
    this.#runs.add(r.runId); this.p.runs.push(r)
  }
  check(name: string, ok: boolean, detail?: string, expected?: unknown, actual?: unknown): void { this.p.checks.push({ name, ok, ...(detail === undefined ? {} : { detail }), ...(expected === undefined ? {} : { expected }), ...(actual === undefined ? {} : { actual }) }) }
  finish(): MigrationPlan { this.p.contents = [...this.#c.values()]; return this.p }
}

export function emptyCounts(): Record<string, any> {
  const z = ['skills', 'skillFiles', 'skillMarkers', 'archivedSkills', 'historyBlobs', 'historyIndexes', 'mutations', 'usageRecords', 'memoryFiles', 'events', 'eventsArchived', 'shadowEvents', 'activityItems', 'activityReviews', 'reports', 'extractProposals', 'curatorReports', 'mergeReports', 'runs', 'runMeta', 'mergeRows', 'approvalPending', 'approvalExecuted', 'leases', 'droppedLocks', 'legacyMoved', 'legacyBytes', 'contentRows', 'pathRows', 'eventsStored', 'artifacts', 'proposals', 'usageRows', 'metaRows', 'legacyMapEntries']
  return { ...Object.fromEntries(z.map((k) => [k, 0])), unitJournals: { skills: 0, unitsSkill: 0, merge: 0 }, unitSnapshots: {} }
}
