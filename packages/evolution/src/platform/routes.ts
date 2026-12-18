/** Data plane for the two exact routes (10 §6.8) + the shared op layer reused by `/evolution`. Handlers get only
 * a `Request`; bodies are bounded (64 KiB streaming). No DB/file access: ops use injected read models and
 * the kernel facade (`deps.home`, incl. `home.decide`). G3 row services resolve lazily; absent → typed error. */
import {
  API_LIMITS, API_ROUTES, PARAM_CATALOG,
  type ApiEnvelope, type ApiErrorBody, type ApiErrorCode, type ApiRequest, type ApprovalAction, type ApprovalDecisionData,
  type ApprovalPendingData, type ApprovalPreviewData, type ApprovalRow, type BodyView, type CommandOp, type ContractErrorCode,
  type CuratorViewData, type DiagnosticFact, type DiagnosticsView, type DoctorReport, type FileDiff, type HealthRowsData,
  type HistoryBodyData, type HistoryDiffData,
  type HistoryVersionsData, type MaintenanceViewData, type MemoryViewData, type MutationAck, type OverviewData, type ParamApplies,
  type ParamRow, type ParamTier, type ParamsViewData, type QueryOp, type ReviewViewData, type SkillDetailData, type TextDiffHunk,
  type UndoData, type VersionActionKind, type VersionRow, type WriteAck,
} from '../shared/contract.ts'
import { isEvolutionError } from '../shared/errors.ts'
import { ROWS } from '../shared/capabilities.ts'
import { KNOWN_API_CODES, bad, optString, reqString, reqName, optInt, optBool, optEnum, reqEnum, OpError, approvalTtlOf, approvalGateOn, serviceOf, applyOrPropose, toJsonValue, run } from './op-kit.ts'
import { archivedSkillDetail, queryHistorySkills } from './skill-reads.ts'
export { OpError, approvalGateOn, serviceOf } from './op-kit.ts'

export interface ActorRef { type: string; id?: string }
export interface PlanLike { kind: string; actor: ActorRef; title: string; baseRevision: number; ops: unknown[]; preview?: { files?: FileDiff[] }; policy?: { requiresApproval?: boolean; pendingOnly?: boolean }; meta?: Record<string, unknown>; summary?: string }
export interface ProposalLike { proposalId: string; kind: string; status: string; applicable: boolean; plan: PlanLike | null; baseRevision: number; createdBy: ActorRef; createdAt: number; decidedBy: ActorRef | null; decidedAt: number | null; appliedTx: string | null; reason: string | null; runId: string | null }
export interface QuickStatsLike { revision: number; skills: number; pendingProposals: number; runningRuns: number; dirty: number; events: number }
export interface ReaderLike { revision(): number; contentRevision(): number; quickStats(): QuickStatsLike; getProposal(id: string): ProposalLike | null; listProposals(q?: { status?: string; kind?: string; limit?: number }): ProposalLike[]; getContent(hash: string): { text: string | null } | null; getMeta(key: string): string | null }
export interface HomePort {
  read<T>(fn: (reader: ReaderLike) => T): T
  apply(plan: PlanLike): Promise<{ txId: string; rev: number }>
  propose(plan: PlanLike): Promise<ProposalLike>
  decide(id: string, action: 'approve' | 'reject' | 'cancel', actor: ActorRef, opts?: { ttlMs?: number; now?: number }): Promise<ProposalLike>
  syncExternal(opts: { scope?: 'all' | 'paths'; mode?: 'fast' | 'hash'; waitMs?: number }): Promise<{ imported: string[]; deleted: string[]; issues: unknown[]; rev: number }>
  contentRevision(): number
}
export interface VersionLike { version: number; txId: string; unit: string; runId: string | null; at: number; action: string; path: string; hash: string | null; chars: number; summary?: string; undoable: boolean; reason?: string }
export interface SkillRowLike { name: string; description: string; whenToUse?: string | undefined; managed: boolean; pinned: boolean; protectedBy: string | null; protectionUnknown: boolean; unreadable: boolean; bodyChars?: number | undefined; supportFiles: number | null }
export interface SkillPort { listSummaries(): SkillRowLike[]; readDoc(skillId: string): { content: string; hash: string; doc: { frontmatter: Readonly<Record<string, unknown>>; body: string } | null } | null; listSupportFiles(skillId: string): { kind: 'present'; files: readonly string[]; dirs: number } | { kind: 'unknown'; reason: string } }
export interface HistoryPort { versions(input: { skillId: string; chain?: 'content' | 'support'; limit?: number }): VersionLike[]; summaryBySkill(): Map<string, { content: number; support: number; lastAt: number }>; buildRestorePlan(input: { skillId: string; to?: number | string; unit?: string; actor: ActorRef; reason?: string }): { kind: 'noop' | 'plan'; reason?: string; plan?: PlanLike } }
export interface MemoryReadLike { file: string; path: string; entries: string[]; chars: number; tokens: number; limit: number; tokenLimit?: number; state: string }
export interface MemoryPort {
  read(target: 'memory' | 'user'): MemoryReadLike
  write(input: { target: 'memory' | 'user'; operations: Array<Record<string, unknown>>; actor: ActorRef; origin?: string; requiresApproval?: boolean }): Promise<{ ok: boolean; noop?: boolean; message: string; proposal?: { proposalId: string }; receipt?: { txId: string; rev: number } }>
}
export interface UsageLike { view_count: number; state: string; archived_at: string | null }
export interface UsagePort {
  allUsage(): Map<string, UsageLike>
  usageObserved(): boolean
  usageOf(skillId: string): UsageLike
  /** Persist the restore mirror transition after a skill returns to the live tree (optional: older test doubles omit it). */
  markRestored?(skillId: string): Promise<void> | void
}
export interface FeedbackAggLike { skillId: string; positive: number; negative: number; lastNote?: string }
export interface FeedbackPort {
  aggregate(): FeedbackAggLike[]
  quality(skillId: string): { score: number | null; warn: boolean }
  qualityRows?(): Array<{ skillId: string; score: number | null; warn: boolean; positive: number; negative: number; lastNote?: string }>
}
export interface HealthPort { rows(): Array<{ name: string; verdict: string }>; assessHealth?(): { scan?: unknown; rows?: ReadonlyArray<unknown> } }
export type GraphParsedLike = { kind: 'skill'; name: string } | { kind: 'memory'; source: 'memory' | 'user'; index: number; snapshot?: string }
export interface GraphNodeReadLike { ok: boolean; code?: string; message: string; content?: string }
export interface GraphPort { readGraph(): { graph: unknown }; renderDirectory(graph: unknown): string; node(id: string): GraphNodeReadLike; parseNodeId(id: string): GraphParsedLike | null; memoryCheck(parsed: GraphParsedLike, entries: readonly string[]): { ok: boolean; entry?: string; message?: string } }
export interface PlanBuildLike { plan?: PlanLike | undefined; message: string; noop?: boolean | undefined }
export interface ArchivedSkillReadLike { skillId: string; archiveDir: string; description: string; whenToUse?: string | undefined; body: string; support: readonly string[]; archivedAt: number | null }
export interface WritePort {
  execute(request: { action: string; args: Record<string, unknown>; actor: ActorRef; origin: string }): Promise<{ ok: boolean; message: string; pending?: boolean; proposalId?: string; proposal_id?: string; txId?: string; rev?: number }>
  restage?(request: { action: string; args: Record<string, unknown>; actor: ActorRef; origin: string }): Promise<{ ok: boolean; message: string; pending?: boolean; proposalId?: string; proposal_id?: string; txId?: string; rev?: number }>
  planRestructure?(input: { actor: ActorRef; origin: string; name: string; moves: ReadonlyArray<{ heading: string; to_file: string }>; summary?: string }): unknown
  archive: {
    planRestore(input: { skillId: string; actor: ActorRef; origin: string }): PlanBuildLike
    listArchived?(): readonly ArchivedSkillReadLike[]
    readArchived?(skillId: string): ArchivedSkillReadLike | null
  }
}

/** Everything the op layer needs; `rows/runtime.ts` builds it from the real services. */
export interface ApiDeps {
  now(): number
  home: HomePort
  config: { get<T>(key: string): T }
  diagnostics: { snapshot(): ReadonlyArray<{ area: string; code: string; detail?: string; at: number; count: number }> }
  paths: { homeDir: string; skillsRoot: string; memoryRoot: string }
  skills: SkillPort
  history: HistoryPort
  memory: MemoryPort
  usage: UsagePort
  feedback: FeedbackPort
  health: HealthPort | null
  write: WritePort
  graph: GraphPort | null
  replay: { replay(): { report: string; available: boolean } } | null
  services: { get(name: string): unknown }
  text: { count(text: string): number; truncate(text: string, max: number): string; displayBody(text: string): string }
  refreshSkills(): Promise<{ imported: number; deleted: number; issues: number; rev: number }>
  observeWrites?: (actor: ActorRef, txId: string, at: number) => void
  commands: string[]
  routes: string[]
}

export type OpOutcome<T = unknown> = { ok: true; data: T } | { ok: false; error: ApiErrorBody }
const ACTION_KIND: Readonly<Record<string, VersionActionKind>> = { create: 'create', patch: 'patch', edit: 'patch', update: 'update', restore: 'restore', delete: 'delete', archive: 'archive', consolidate: 'consolidate', restructure: 'restructure', extract: 'extract', merge: 'merge', write_file: 'support-write', remove_file: 'support-remove', undo: 'undo' }
const contentVersions = (deps: ApiDeps, name: string, limit = 200): VersionLike[] => deps.history.versions({ skillId: name, chain: 'content', limit })
function versionRows(entries: readonly VersionLike[], chain: 'content' | 'support'): VersionRow[] {
  return entries.map((entry, index) => {
    const older = entries[index + 1]
    const delta = chain === 'content' && older !== undefined ? entry.chars - older.chars : undefined
    return { v: entry.version, txId: entry.txId, unit: entry.unit, at: entry.at, action: entry.action, actionKind: ACTION_KIND[entry.action] ?? 'other', path: entry.path, chars: entry.chars, undoable: entry.undoable, ...(delta !== undefined ? { charsDelta: delta } : {}), ...(entry.runId ? { runId: entry.runId } : {}), ...(entry.summary !== undefined ? { summary: entry.summary } : {}), ...(entry.reason !== undefined ? { reason: entry.reason } : {}), ...(chain === 'content' && entry.reason === 'already-current' ? { current: true } : {}) }
  })
}
function versionText(deps: ApiDeps, entry: VersionLike): string | null {
  return entry.hash === null || entry.hash === '' ? null : deps.home.read((reader) => reader.getContent(entry.hash as string))?.text ?? null
}
function bodyViewOf(deps: ApiDeps, raw: string): BodyView {
  const max = API_LIMITS.maxTextGraphemes
  const truncated = deps.text.count(raw) > max
  const visible = deps.text.displayBody(truncated ? deps.text.truncate(raw, max) : raw)
  const totalVisible = truncated ? deps.text.displayBody(raw) : visible
  return { display: visible, chars: raw.length, shown: deps.text.count(visible), total: deps.text.count(totalVisible), truncated }
}
function toApprovalRow(proposal: ProposalLike, ttl: number, now: number): ApprovalRow {
  const plan = proposal.plan
  const expired = ttl > 0 && now - proposal.createdAt > ttl
  const actions: ApprovalAction[] = expired ? [] : proposal.applicable && plan !== null ? ['approve', 'reject', 'cancel'] : ['reject', 'cancel']
  return { id: proposal.proposalId, kind: proposal.kind, title: plan?.title ?? proposal.kind, summary: plan?.summary ?? plan?.title ?? proposal.kind, status: 'pending', createdAt: proposal.createdAt, ...(ttl > 0 ? { expiresAt: proposal.createdAt + ttl } : {}), expired, applicable: proposal.applicable, operationCount: Array.isArray(plan?.ops) ? plan.ops.length : 0, actions }
}
function boundFile(deps: ApiDeps, file: FileDiff, limit: number): { file: FileDiff; cut: boolean } {
  let cut = false
  const bound = (text: string | undefined): string | undefined => {
    if (text === undefined || deps.text.count(text) <= limit) return text
    cut = true
    return deps.text.truncate(text, limit)
  }
  const beforeText = bound(file.beforeText)
  const afterText = bound(file.afterText)
  return { file: { ...file, ...(beforeText !== undefined ? { beforeText } : {}), ...(afterText !== undefined ? { afterText } : {}) }, cut }
}
function diffFacts(deps: ApiDeps, before: string, after: string, path: string): { linesAdded: number; linesRemoved: number; hunks: TextDiffHunk[]; truncated: boolean } {
  const oldLines = before === '' ? [] : before.split('\n')
  const newLines = after === '' ? [] : after.split('\n')
  let head = 0
  while (head < oldLines.length && head < newLines.length && oldLines[head] === newLines[head]) head += 1
  let tail = 0
  while (tail < oldLines.length - head && tail < newLines.length - head && oldLines[oldLines.length - 1 - tail] === newLines[newLines.length - 1 - tail]) tail += 1
  const oldRegion = oldLines.slice(head, oldLines.length - tail)
  const newRegion = newLines.slice(head, newLines.length - tail)
  if (oldRegion.length === 0 && newRegion.length === 0) return { linesAdded: 0, linesRemoved: 0, hunks: [], truncated: false }
  const window = (lines: readonly string[]): { text: string; cut: boolean } => {
    const joined = lines.slice(0, API_LIMITS.textDiffMaxLines).join('\n')
    if (deps.text.count(joined) <= API_LIMITS.textDiffMaxChars) return { text: joined, cut: lines.length > API_LIMITS.textDiffMaxLines }
    return { text: deps.text.truncate(joined, API_LIMITS.textDiffMaxChars), cut: true }
  }
  const oldWindow = window(oldRegion)
  const newWindow = window(newRegion)
  return { linesAdded: newRegion.length, linesRemoved: oldRegion.length, hunks: [{ path, oldText: oldWindow.text, newText: newWindow.text }], truncated: oldWindow.cut || newWindow.cut }
}

export function buildParamsView(deps: ApiDeps, group?: string): ParamsViewData {
  const groups: string[] = []
  for (const entry of PARAM_CATALOG) if (!groups.includes(entry[2])) groups.push(entry[2])
  if (group !== undefined && !groups.includes(group)) throw new OpError('UNKNOWN_GROUP', { group, groups })
  const params: ParamRow[] = []
  for (const [legacy, target, entryGroup, tier, applies] of PARAM_CATALOG) {
    if (group !== undefined && entryGroup !== group) continue
    const removed = target === ''
    const id = removed ? legacy : target
    const owner = removed ? (legacy.startsWith('install.') ? 'installer' : 'removed') : target.split('.')[0]!
    let value: unknown
    let source: string
    if (removed) source = 'unregistered'
    else { value = deps.config.get<unknown>(target); source = value === undefined ? 'default' : 'row' }
    params.push({ id, group: entryGroup, tier: tier as ParamTier, applies: applies as ParamApplies, owner, source, ...(value !== undefined ? { value } : {}), ...(legacy !== id ? { alias: legacy } : {}) })
  }
  return { params, groups }
}

const SERVICE_NAMES = ['evolution', 'evolutionMemory', 'evolutionSkills', 'evolutionSkillAuthoring', 'evolutionSearch', 'evolutionSkillHealth', 'evolutionReview', 'evolutionCurator', 'evolutionMerge', 'evolutionMaintenance'] as const
function serviceStates(deps: ApiDeps): Array<{ name: string; state: 'available' | 'unavailable' | 'absent' }> {
  return SERVICE_NAMES.map((name) => {
    const value = deps.services.get(name)
    if (value === undefined || value === null) return { name, state: 'absent' as const }
    return { name, state: typeof value === 'object' && (value as { status?: unknown }).status === 'unavailable' ? 'unavailable' as const : 'available' as const }
  })
}
export function buildDiagnostics(deps: ApiDeps): DiagnosticsView {
  const facts: DiagnosticFact[] = []
  const runtime: DiagnosticFact[] = []
  let stats: QuickStatsLike | null = null
  let migration: string | null = null
  try { const read = deps.home.read((reader) => ({ quick: reader.quickStats(), migration: reader.getMeta('migration.state') })); stats = read.quick; migration = read.migration } catch (error) { facts.push({ key: 'home', status: 'error', detail: error instanceof Error ? error.message : String(error) }) }
  if (stats !== null) {
    facts.push({ key: 'home', status: 'ok', detail: `rev=${stats.revision} skills=${stats.skills} events=${stats.events}` }, { key: 'dirty', status: stats.dirty === 0 ? 'ok' : 'warn', detail: `${stats.dirty} dirty path(s)` }, { key: 'migration', status: migration === null || migration === 'active' ? 'ok' : 'warn', detail: `migration.state=${migration ?? 'none'}` })
  }
  facts.push({ key: 'lock', status: 'unknown', detail: 'home.lock is held by this process; lock diagnosis is not exposed by the public kernel API' })
  facts.push({ key: 'capabilities', status: 'ok', detail: `${ROWS.length} rows declared: ${ROWS.map((row) => row.id).join(', ')}` })
  const states = serviceStates(deps)
  const available = states.filter((item) => item.state === 'available').length
  facts.push({ key: 'services', status: available >= 2 ? 'ok' : 'warn', detail: states.map((item) => `${item.name}=${item.state}`).join(', ') })
  runtime.push({ key: 'rows', status: 'ok', detail: ROWS.map((row) => row.id).join(', ') }, { key: 'commands', status: deps.commands.length > 0 ? 'ok' : 'warn', detail: deps.commands.join(', ') || 'none registered' }, { key: 'routes', status: deps.routes.length > 0 ? 'ok' : 'warn', detail: deps.routes.join(', ') || 'none registered' }, { key: 'services', status: 'ok', detail: states.map((item) => `${item.name}=${item.state}`).join(', ') }, { key: 'diagnostics', status: 'ok', detail: `${deps.diagnostics.snapshot().length} diagnostic entry(ies)` }, { key: 'host', status: 'unknown', detail: 'platform runtime version is not exposed through public APIs' })
  return { schemaVersion: 2, generatedAt: deps.now(), facts, runtime }
}
export function buildDoctorReport(deps: ApiDeps): DoctorReport {
  const view = buildDiagnostics(deps)
  let quick: QuickStatsLike
  let contentRevision: number
  try {
    const read = deps.home.read((reader) => ({ quick: reader.quickStats(), contentRevision: reader.contentRevision() }))
    quick = read.quick
    contentRevision = read.contentRevision
  } catch (error) { throw new OpError('SERVICE_UNAVAILABLE', { service: 'evolution', reason: error instanceof Error ? error.message : String(error) }) }
  const services: DoctorReport['services'] = {}
  for (const item of serviceStates(deps)) services[item.name] = item.state
  return { generatedAt: deps.now(), view, home: { homeDir: deps.paths.homeDir, skillsRoot: deps.paths.skillsRoot, memoryRoot: deps.paths.memoryRoot, revision: quick.revision, contentRevision, skills: quick.skills, pendingProposals: quick.pendingProposals, runningRuns: quick.runningRuns, dirty: quick.dirty, events: quick.events }, services, diagnostics: deps.diagnostics.snapshot().map((entry) => ({ area: entry.area, code: entry.code, ...(entry.detail !== undefined ? { detail: entry.detail } : {}), at: entry.at, count: entry.count })) }
}

async function queryOverview(deps: ApiDeps): Promise<OverviewData> {
  const now = deps.now()
  const ttl = approvalTtlOf(deps)
  const memory = deps.memory.read('memory')
  const user = deps.memory.read('user')
  const pending = deps.home.read((reader) => reader.listProposals({ status: 'pending' })).filter((row) => ttl === 0 || now - row.createdAt <= ttl).length
  let mergePending: number | null = null
  try {
    const counts = (deps.services.get('evolutionMerge') as { view?: () => { counts?: { pending?: unknown } } } | undefined)?.view?.()?.counts
    mergePending = typeof counts?.pending === 'number' ? counts.pending : null
  } catch { mergePending = null }
  let healthWarn: number | null = null
  try { healthWarn = deps.health === null ? null : deps.health.rows().filter((row) => row.verdict !== 'healthy' && row.verdict !== 'unreadable').length } catch { healthWarn = null }
  let reviewFindings: number | null = null
  try {
    const findings = (deps.services.get('evolutionReview') as { view?: () => { findings?: unknown[] } } | undefined)?.view?.()?.findings
    reviewFindings = Array.isArray(findings) ? findings.length : null
  } catch { reviewFindings = null }
  return { skills: deps.skills.listSummaries().length, memoryEntries: memory.entries.length + user.entries.length, pendingApprovals: pending, mergePending, healthWarn, reviewFindings }
}
function queryHistoryVersions(deps: ApiDeps, params: Record<string, unknown>): HistoryVersionsData {
  const name = reqName(params)
  const content = deps.history.versions({ skillId: name, chain: 'content', limit: 200 })
  const support = deps.history.versions({ skillId: name, chain: 'support', limit: 200 })
  if (content.length === 0 && support.length === 0 && !deps.skills.listSummaries().some((row) => row.name === name) && deps.write.archive.readArchived?.(name) == null) throw new OpError('NOT_FOUND', { skillId: name })
  return { name, content: versionRows(content, 'content'), support: versionRows(support, 'support') }
}
function queryHistoryDiff(deps: ApiDeps, params: Record<string, unknown>): HistoryDiffData {
  const name = reqName(params)
  const v = optInt(params, 'v', { min: 1 })
  if (v === undefined) throw bad('v', 'required')
  const against = optInt(params, 'against', { min: 1 })
  const entries = contentVersions(deps, name, 500)
  const index = entries.findIndex((entry) => entry.version === v)
  if (index < 0) throw new OpError('NOT_FOUND', { skillId: name, v })
  const target = entries[index]!
  const targetText = versionText(deps, target)
  if (targetText === null) throw new OpError('NOT_FOUND', { skillId: name, v, reason: 'content-missing' })
  const againstEntry = against !== undefined ? entries.find((entry) => entry.version === against) : entries[index + 1]
  if (against !== undefined && againstEntry === undefined) throw new OpError('NOT_FOUND', { skillId: name, v, against })
  return { v, against: againstEntry?.version ?? null, ...diffFacts(deps, againstEntry === undefined ? '' : versionText(deps, againstEntry) ?? '', targetText, target.path) }
}
function queryHistoryBody(deps: ApiDeps, params: Record<string, unknown>): HistoryBodyData {
  const name = reqName(params)
  const v = optInt(params, 'v', { min: 1 })
  const entries = contentVersions(deps, name, 500)
  if (entries.length === 0) throw new OpError('NOT_FOUND', { skillId: name, reason: 'no-history' })
  const entry = v === undefined ? entries[0]! : entries.find((item) => item.version === v)
  if (entry === undefined) throw new OpError('NOT_FOUND', { skillId: name, v })
  const text = versionText(deps, entry)
  if (text === null) throw new OpError('NOT_FOUND', { skillId: name, v: entry.version, reason: 'content-missing' })
  return { v: entry.version, ...bodyViewOf(deps, text) }
}
function querySkillsDetail(deps: ApiDeps, params: Record<string, unknown>): SkillDetailData {
  const name = reqName(params)
  const summary = deps.skills.listSummaries().find((row) => row.name === name)
  if (summary === undefined) {
    const archived = archivedSkillDetail(deps, name, (text) => bodyViewOf(deps, text))
    if (archived !== undefined) return archived
    throw new OpError('NOT_FOUND', { skillId: name })
  }
  const listing = deps.skills.listSupportFiles(name)
  // `skills.detail` is only reachable for a live skill (`listSummaries` is the live tree). The usage
  // row's `state`/`archived_at` is a write-side mirror that archive/restore plans do not update
  // themselves; a live skill is always active here, so a stale archived mirror must never surface
  // as an archived badge/detail (tool delete → restore regression; Unit live-tree truth).
  return { name, description: summary.description, ...(summary.whenToUse !== undefined ? { whenToUse: summary.whenToUse } : {}), managed: summary.managed, pinned: summary.pinned, protectedBy: summary.protectedBy, protectionUnknown: summary.protectionUnknown, body: bodyViewOf(deps, deps.skills.readDoc(name)?.content ?? ''), support: listing.kind === 'present' ? listing.files.map((file) => ({ path: file })) : [], versions: [...versionRows(deps.history.versions({ skillId: name, chain: 'content', limit: 50 }), 'content'), ...versionRows(deps.history.versions({ skillId: name, chain: 'support', limit: 50 }), 'support')], state: 'active', archivedAt: null }
}
function queryMemoryView(deps: ApiDeps, params: Record<string, unknown>): MemoryViewData {
  const kind = reqEnum(params, 'kind', ['memory', 'user'] as const)
  const view = deps.memory.read(kind)
  return { kind, file: view.file, path: view.path, entries: view.entries.map((text, index) => ({ index, text, chars: text.length })), chars: view.chars, tokens: view.tokens, limit: view.limit, ...(view.tokenLimit !== undefined ? { tokenLimit: view.tokenLimit } : {}), state: view.state }
}
function queryApprovalPending(deps: ApiDeps, params: Record<string, unknown>): ApprovalPendingData {
  const status = optEnum(params, 'status', ['pending', 'executing', 'all'] as const) ?? 'pending'
  if (status === 'executing') return { rows: [] }
  const ttl = approvalTtlOf(deps)
  const now = deps.now()
  return {
    rows: deps.home.read((reader) => reader.listProposals({ status: 'pending', limit: 500 }))
      .map((proposal) => toApprovalRow(proposal, ttl, now))
      .filter((row) => status === 'all' || !row.expired),
  }
}
function queryApprovalPreview(deps: ApiDeps, params: Record<string, unknown>): ApprovalPreviewData {
  const id = reqString(params, 'id').trim()
  const proposal = deps.home.read((reader) => reader.getProposal(id))
  if (proposal === null) throw new OpError('NOT_FOUND', { proposalId: id })
  if (proposal.status !== 'pending') return { available: false, id, reason: `status:${proposal.status}`, code: proposal.status === 'stale' ? 'PROPOSAL_STALE' : 'PROPOSAL_NOT_PENDING' }
  const ttl = approvalTtlOf(deps)
  if (ttl > 0 && deps.now() - proposal.createdAt > ttl) return { available: false, id, reason: 'expired', code: 'PROPOSAL_EXPIRED' }
  if (!proposal.applicable || proposal.plan === null) return { available: false, id, reason: 'not-applicable', code: 'PLAN_NOT_APPLICABLE' }
  const all = Array.isArray(proposal.plan.preview?.files) ? proposal.plan.preview.files : []
  const bounded = all.slice(0, API_LIMITS.maxPreviewFiles).map((file) => boundFile(deps, file, API_LIMITS.maxTextGraphemes))
  return { available: true, id, kind: proposal.kind, files: bounded.map((item) => item.file), truncated: all.length > API_LIMITS.maxPreviewFiles || bounded.some((item) => item.cut), totalFiles: all.length }
}
function querySkillHealthRows(deps: ApiDeps, params: Record<string, unknown>): HealthRowsData {
  const limit = optInt(params, 'limit', { min: 1, max: API_LIMITS.maxListLimit }) ?? API_LIMITS.maxListLimit
  let rows: ReadonlyArray<unknown>
  let scan: unknown = null
  try {
    const health = serviceOf<HealthPort>(deps, 'evolutionSkillHealth')
    const report = health.assessHealth?.()
    if (report !== undefined && Array.isArray(report.rows)) {
      rows = report.rows
      scan = report.scan ?? null
    } else {
      rows = health.rows()
      scan = report?.scan ?? null
    }
  } catch (error) {
    if (!(error instanceof OpError) || deps.health === null) throw error
    const report = deps.health.assessHealth?.()
    if (report !== undefined && Array.isArray(report.rows)) {
      rows = report.rows
      scan = report.scan ?? null
    } else {
      rows = deps.health.rows()
      scan = report?.scan ?? null
    }
  }
  const jsonRows = toJsonValue(rows.slice(0, limit))
  return { rows: Array.isArray(jsonRows) ? jsonRows : [], truncated: rows.length > limit, readAt: deps.now(), scan: toJsonValue(scan ?? { status: 'unknown' }) as HealthRowsData['scan'] }
}
function feedbackViewOf(deps: ApiDeps): ReviewViewData['feedback'] {
  if (typeof deps.feedback.qualityRows === 'function') {
    return deps.feedback.qualityRows().map((row) => ({
      target: row.skillId, positive: row.positive, negative: row.negative, score: row.score, warn: row.warn,
      ...(row.lastNote !== undefined ? { note: row.lastNote } : {}),
    }))
  }
  return deps.feedback.aggregate().map((row) => {
    const quality = deps.feedback.quality(row.skillId)
    return { target: row.skillId, positive: row.positive, negative: row.negative, score: quality.score, warn: quality.warn, ...(row.lastNote !== undefined ? { note: row.lastNote } : {}) }
  })
}

export function runQueryOp(op: string, params: Record<string, unknown>, deps: ApiDeps): Promise<OpOutcome> {
  return run(async () => {
    switch (op as QueryOp) {
      case 'overview': return queryOverview(deps)
      case 'skills.detail': return querySkillsDetail(deps, params)
      case 'memory.view': return queryMemoryView(deps, params)
      case 'params.view': return buildParamsView(deps, optString(params, 'group'))
      case 'doctor.view': return buildDoctorReport(deps)
      case 'diagnostics.view': return buildDiagnostics(deps)
      case 'history.skills': return queryHistorySkills(deps)
      case 'history.versions': return queryHistoryVersions(deps, params)
      case 'history.diff': return queryHistoryDiff(deps, params)
      case 'history.body': return queryHistoryBody(deps, params)
      case 'approval.pending': return queryApprovalPending(deps, params)
      case 'approval.preview': return queryApprovalPreview(deps, params)
      case 'skillHealth.rows': return querySkillHealthRows(deps, params)
      case 'merge.view': return await serviceOf<{ view(): unknown }>(deps, 'evolutionMerge').view()
      case 'merge.rows': return await serviceOf<{ rows(query: unknown): unknown }>(deps, 'evolutionMerge').rows({ ...(optEnum(params, 'queue', ['verify', 'pending', 'fuse', 'skipped'] as const) !== undefined ? { queue: optEnum(params, 'queue', ['verify', 'pending', 'fuse', 'skipped'] as const) } : {}), ...(params.expired !== undefined ? { expired: optBool(params, 'expired') } : {}), ...(params.cursor !== undefined ? { cursor: optString(params, 'cursor') } : {}), ...(params.limit !== undefined ? { limit: optInt(params, 'limit', { min: 1, max: API_LIMITS.maxListLimit }) } : {}) })
      case 'merge.body': {
        const query = { id: reqString(params, 'id').trim(), name: reqName(params), side: reqEnum(params, 'side', ['a', 'b', 'live', 'archive'] as const) }
        try { return await serviceOf<{ body(query: unknown): unknown }>(deps, 'evolutionMerge').body(query) } catch (error) {
          // g3-merge reports a missing/unreadable body as SKILL_NOT_FOUND; the wire op answers NOT_FOUND.
          if (isEvolutionError(error) && error.code === 'SKILL_NOT_FOUND') throw new OpError('NOT_FOUND', { ...error.params, reason: 'merge-body-not-found' })
          throw error
        }
      }
      case 'merge.history': return await serviceOf<{ history(): unknown }>(deps, 'evolutionMerge').history()
      case 'review.view': return { feedback: feedbackViewOf(deps), view: toJsonValue(serviceOf<{ view(): unknown }>(deps, 'evolutionReview').view()) } satisfies ReviewViewData
      case 'curator.view': {
        const svc = serviceOf<{ status(): unknown; suppressed(): unknown; scan?(): unknown }>(deps, 'evolutionCurator')
        const base = toJsonValue(svc.status())
        const scan = typeof svc.scan === 'function' ? toJsonValue(svc.scan()) : null
        let status: unknown = base
        if (typeof scan === 'object' && scan !== null && !Array.isArray(scan)) {
          const record = scan as Record<string, unknown>
          const names = (key: string): string[] => Array.isArray(record[key]) ? (record[key] as unknown[]).filter((item): item is string => typeof item === 'string') : []
          const stale = names('staleCandidates'), archive = names('archiveCandidates'), reactivate = names('wouldReactivate')
          const baseRecord = typeof base === 'object' && base !== null && !Array.isArray(base) ? base as Record<string, unknown> : {}
          status = {
            ...baseRecord,
            plan: [
              ...stale.map((name) => ({ name, kind: 'stale' })),
              ...archive.map((name) => ({ name, kind: 'archive' })),
              ...reactivate.map((name) => ({ name, kind: 'reactivate' })),
            ],
            lifecycle: [
              ...stale.map((name) => ({ name, state: 'stale' })),
              ...archive.map((name) => ({ name, state: 'archived' })),
            ],
            scan: record,
          }
        }
        return { status: toJsonValue(status), suppressed: toJsonValue(svc.suppressed()) } satisfies CuratorViewData
      }
      case 'maintenance.view': {
        const svc = serviceOf<{ status(runId?: string): unknown; report(runId?: string): unknown; latestReport?(): unknown; facts(): unknown; reachability?(): unknown }>(deps, 'evolutionMaintenance')
        const facts = svc.facts()
        const reach = typeof facts === 'object' && facts !== null ? (facts as { reachability?: unknown }).reachability : undefined
        return { status: toJsonValue(svc.status()), report: toJsonValue(svc.report() ?? svc.latestReport?.() ?? null), facts: toJsonValue(facts), reachability: toJsonValue(reach ?? svc.reachability?.() ?? null) } satisfies MaintenanceViewData
      }
      default: throw new OpError('UNKNOWN_OP', { op })
    }
  })
}

const USER: ActorRef = { type: 'user' }
const DECISIONS = { 'approval.approve': 'approve', 'approval.reject': 'reject', 'approval.cancel': 'cancel' } as const
function mapServiceCode(code: string | undefined): ContractErrorCode {
  if (code === undefined || code === '') return 'BAD_REQUEST'
  return KNOWN_API_CODES.has(code) ? code as ContractErrorCode : 'VALIDATION_FAILED'
}
function serviceResult(result: { ok: boolean; message: string; code?: string }): MutationAck {
  if (result.ok === false) throw new OpError(mapServiceCode(result.code), { message: result.message, ...(result.code !== undefined ? { serviceCode: result.code } : {}) })
  return result as MutationAck
}
function writeAckOf(result: { message: string; pending?: boolean; proposalId?: string; proposal_id?: string; txId?: string; rev?: number }): WriteAck {
  const proposalId = result.proposalId ?? result.proposal_id
  return { message: result.message, ...(result.pending === true ? { pending: true } : {}), ...(proposalId !== undefined ? { proposalId } : {}), ...(result.txId !== undefined ? { txId: result.txId } : {}), ...(typeof result.rev === 'number' ? { rev: result.rev } : {}) }
}

async function restageApprovalOp(id: string, deps: ApiDeps): Promise<{ id: string; status: string; proposalId: string; restagedFrom: string; message: string }> {
  const existing = deps.home.read((reader) => reader.getProposal(id))
  if (existing === null) throw new OpError('PROPOSAL_NOT_FOUND', { proposalId: id })
  if (existing.status !== 'stale') throw new OpError('PROPOSAL_NOT_PENDING', { proposalId: id, status: existing.status })
  if (existing.plan === null) throw new OpError('PLAN_NOT_APPLICABLE', { proposalId: id })
  const restage = (existing.plan.meta as { restage?: { type?: unknown; action?: unknown; args?: unknown; name?: unknown; v?: unknown; unitId?: unknown } } | undefined)?.restage
  if (restage?.type === 'history.undo' && typeof restage.name === 'string') {
    const v = typeof restage.v === 'number' ? restage.v : undefined
    const unitId = typeof restage.unitId === 'string' ? restage.unitId : undefined
    const build = unitId !== undefined
      ? deps.history.buildRestorePlan({ skillId: restage.name, unit: unitId, actor: USER })
      : deps.history.buildRestorePlan({ skillId: restage.name, ...(v !== undefined ? { to: `v${v}` } : {}), actor: USER })
    if (build.kind === 'noop' || build.plan === undefined) throw new OpError('PLAN_NOT_APPLICABLE', { proposalId: id })
    const plan = build.plan
    plan.policy = { ...(plan.policy ?? {}), requiresApproval: true }
    plan.meta = { ...(plan.meta ?? {}), restage: { type: 'history.undo', name: restage.name, ...(v !== undefined ? { v } : {}), ...(unitId !== undefined ? { unitId } : {}) } }
    const proposal = await deps.home.propose(plan)
    return { id, status: 'pending', proposalId: proposal.proposalId, restagedFrom: id, message: `已重新暂存（${proposal.proposalId}）` }
  }
  if (restage === undefined || typeof restage.action !== 'string' || typeof restage.args !== 'object' || restage.args === null || deps.write.restage === undefined) {
    throw new OpError('PLAN_NOT_APPLICABLE', { proposalId: id })
  }
  const result = await deps.write.restage({ action: restage.action, args: restage.args as Record<string, unknown>, actor: USER, origin: 'command' })
  if (result.pending !== true || result.proposalId === undefined) throw new OpError('PLAN_NOT_APPLICABLE', { proposalId: id })
  return { id, status: 'pending', proposalId: result.proposalId, restagedFrom: id, message: `已重新暂存（${result.proposalId}）` }
}

async function dispatchCommandOp(op: string, params: Record<string, unknown>, deps: ApiDeps): Promise<unknown> {
  switch (op as CommandOp) {
      case 'approval.approve': case 'approval.reject': case 'approval.cancel': {
        const id = reqString(params, 'id').trim()
        const action = DECISIONS[op as keyof typeof DECISIONS]
        const ttl = approvalTtlOf(deps)
        const view = await deps.home.decide(id, action, USER, { ...(ttl > 0 ? { ttlMs: ttl } : {}), now: deps.now() })
        const applied = view.status === 'applied' && view.appliedTx !== null
        if (applied) deps.observeWrites?.(view.createdBy, view.appliedTx as string, deps.now())
        return { id, status: action === 'approve' ? 'applied' : action === 'reject' ? 'rejected' : 'cancelled', proposalId: id, ...(applied ? { txId: view.appliedTx as string } : {}), message: action === 'approve' ? `已批准并应用（${id}）` : action === 'reject' ? `已拒绝（${id}）` : `已取消（${id}）` } satisfies ApprovalDecisionData
      }
      case 'approval.restage': return await restageApprovalOp(reqString(params, 'id').trim(), deps)
      case 'history.undo': {
        const name = reqName(params)
        const v = optInt(params, 'v', { min: 1 })
        const unitId = optString(params, 'unitId')
        if (v !== undefined && unitId !== undefined) throw bad('unitId', 'v-unit-mutex')
        const build = unitId !== undefined ? deps.history.buildRestorePlan({ skillId: name, unit: unitId, actor: USER }) : deps.history.buildRestorePlan({ skillId: name, ...(v !== undefined ? { to: `v${v}` } : {}), actor: USER })
        if (build.kind === 'noop' || build.plan === undefined) return { name, action: 'restore', ...(v !== undefined ? { targetVersion: v } : {}), pending: false, message: `无需恢复：${build.reason ?? 'noop'}` } satisfies UndoData
        const plan = build.plan
        const meta = (plan.meta ?? {}) as { restoreOf?: { targetVersion?: unknown } }
        const targetVersion = typeof meta.restoreOf?.targetVersion === 'number' ? meta.restoreOf.targetVersion : v
        plan.policy = { ...(plan.policy ?? {}), requiresApproval: approvalGateOn(deps) }
        plan.meta = { ...(plan.meta ?? {}), restage: { type: 'history.undo', name, ...(v !== undefined ? { v } : {}), ...(unitId !== undefined ? { unitId } : {}) } }
        const outcome = await applyOrPropose(deps, plan)
        return { name, action: plan.kind === 'undo' ? 'undo' : 'restore', ...(targetVersion !== undefined ? { targetVersion } : {}), ...outcome, message: outcome.pending ? `已提交待审批（${outcome.proposalId}）` : `已恢复（${name}）` } satisfies UndoData
      }
      case 'skills.pin': case 'skills.unpin': return writeAckOf(await deps.write.execute({ action: op === 'skills.pin' ? 'pin' : 'unpin', args: { name: reqName(params) }, actor: USER, origin: 'command' }))
      case 'skills.archive': {
        const absorbed = optString(params, 'absorbedInto')
        const summary = optString(params, 'summary')
        return writeAckOf(await deps.write.execute({ action: 'delete', args: { name: reqName(params), ...(absorbed !== undefined && absorbed !== '' ? { absorbed_into: absorbed } : {}), ...(summary !== undefined && summary !== '' ? { summary } : {}) }, actor: USER, origin: 'command' }))
      }
      case 'skills.restore': {
        const name = reqName(params)
        const build = deps.write.archive.planRestore({ skillId: name, actor: USER, origin: 'command' })
        if (build.noop === true || build.plan === undefined) return { message: build.message } satisfies WriteAck
        // skill.restoreFromArchive is a NO_APPROVAL kind (write-policy): restore applies directly.
        const receipt = await deps.home.apply(build.plan)
        // Persist the usage mirror transition after the restore tx. The live tree is authoritative
        // (usage reads derive active for live skills), so a mirror failure must not fail the restore.
        try { await deps.usage.markRestored?.(name) } catch { /* mirror is best-effort; live-tree reads self-heal */ }
        return { message: build.message, txId: receipt.txId, rev: receipt.rev } satisfies WriteAck
      }
      case 'merge.decision': {
        const rowId = reqString(params, 'rowId').trim()
        const verb = reqEnum(params, 'verb', ['approve', 'reject'] as const)
        const sessionId = optString(params, 'sessionId')
        const result = await serviceOf<{ decision(q: { rowId: string; verb: 'approve' | 'reject'; sessionId?: string }): { ok: boolean; message: string; code?: string; runId?: string; txId?: string } }>(deps, 'evolutionMerge').decision({ rowId, verb, ...(sessionId !== undefined ? { sessionId } : {}) })
        if (result.ok === false) throw new OpError(mapServiceCode(result.code), { rowId, verb, ...(result.code !== undefined ? { code: result.code } : {}), ...(result.message !== '' ? { message: result.message } : {}) })
        return result
      }
      case 'curator.run': return await serviceOf<{ run(input: { ignoreGates?: boolean }): unknown }>(deps, 'evolutionCurator').run({ ignoreGates: true })
      case 'curator.pause': {
        const paused = optBool(params, 'paused')
        if (paused === undefined) throw bad('paused', 'required')
        return await serviceOf<{ pause(paused: boolean): unknown }>(deps, 'evolutionCurator').pause(paused)
      }
      case 'curator.suppress': {
        const reason = optString(params, 'reason')
        return serviceResult(await serviceOf<{ suppress(name: string, reason?: string): { ok: boolean; message: string; names?: unknown } }>(deps, 'evolutionCurator').suppress(reqName(params), reason))
      }
      case 'curator.unsuppress': return serviceResult(await serviceOf<{ unsuppress(name: string): { ok: boolean; message: string; names?: unknown } }>(deps, 'evolutionCurator').unsuppress(reqName(params)))
      case 'maintenance.run': {
        const mode = optEnum(params, 'mode', ['run', 'probe', 'facts'] as const) ?? 'run'
        const timeoutMs = optInt(params, 'timeoutMs', { min: 1 })
        return await serviceOf<{ run(input: { factsOnly?: boolean; timeoutMs?: number }): unknown }>(deps, 'evolutionMaintenance').run({ ...(mode === 'facts' ? { factsOnly: true } : {}), ...(timeoutMs !== undefined ? { timeoutMs } : {}) })
      }
      case 'maintenance.cancel': return serviceResult(await serviceOf<{ cancel(runId?: string): { ok: boolean; message: string; code?: string } }>(deps, 'evolutionMaintenance').cancel(optString(params, 'runId')))
      case 'maintenance.handoff': {
        const runId = optString(params, 'runId')
        const result = await serviceOf<{ handoff(runId?: string): { ok: boolean; message?: string; code?: string } }>(deps, 'evolutionMaintenance').handoff(runId)
        if (result.ok === false) throw new OpError(mapServiceCode(result.code), { runId: runId ?? null, ...(result.code !== undefined ? { code: result.code } : {}) })
        return result as MutationAck
      }
      default: throw new OpError('UNKNOWN_OP', { op })
  }
}

export function runCommandOp(op: string, params: Record<string, unknown>, deps: ApiDeps): Promise<OpOutcome> {
  return run(() => dispatchCommandOp(op, params, deps))
}

function jsonResponse(status: number, body: ApiEnvelope, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } })
}
type BodyRead = { ok: true; value: ApiRequest } | { ok: false; status: number; code: ApiErrorCode; params: Record<string, unknown> }
async function readBoundedJson(request: Request): Promise<BodyRead> {
  const length = request.headers.get('content-length')
  if (length !== null && Number.isFinite(Number(length)) && Number(length) > API_LIMITS.maxBodyBytes) return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', params: { limit: API_LIMITS.maxBodyBytes } }
  const stream = request.body
  if (stream === null || typeof stream.getReader !== 'function') return { ok: false, status: 400, code: 'BAD_REQUEST', params: { reason: 'body-missing' } }
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      if (chunk.value === undefined) continue
      total += chunk.value.byteLength
      if (total > API_LIMITS.maxBodyBytes) {
        try { await reader.cancel() } catch { /* already closed */ }
        return { ok: false, status: 413, code: 'PAYLOAD_TOO_LARGE', params: { limit: API_LIMITS.maxBodyBytes } }
      }
      chunks.push(chunk.value)
    }
  } catch { return { ok: false, status: 400, code: 'BAD_REQUEST', params: { reason: 'body-read-failed' } } }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  let parsed: unknown
  try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) } catch { return { ok: false, status: 400, code: 'BAD_REQUEST', params: { reason: 'json-invalid' } } }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { ok: false, status: 400, code: 'BAD_REQUEST', params: { reason: 'body-shape' } }
  const body = parsed as { op?: unknown; params?: unknown }
  if (typeof body.op !== 'string' || body.op === '') return { ok: false, status: 400, code: 'BAD_REQUEST', params: { field: 'op', reason: 'required' } }
  if (body.params !== undefined && (typeof body.params !== 'object' || body.params === null || Array.isArray(body.params))) return { ok: false, status: 400, code: 'BAD_REQUEST', params: { field: 'params', reason: 'object-required' } }
  return { ok: true, value: { op: body.op, ...(body.params !== undefined ? { params: body.params as Record<string, unknown> } : {}) } }
}
function currentRev(deps: ApiDeps): number {
  try { return deps.home.read((reader) => reader.revision()) } catch { return 0 }
}

export async function handleEvolutionRequest(request: Request, deps: ApiDeps): Promise<Response> {
  let pathname: string
  try { pathname = new URL(request.url).pathname } catch { return jsonResponse(400, { ok: false, error: { code: 'BAD_REQUEST', params: { reason: 'url-invalid' } } }) }
  const isQuery = pathname === API_ROUTES.query
  if (!isQuery && pathname !== API_ROUTES.command) return jsonResponse(404, { ok: false, error: { code: 'NOT_FOUND', params: { path: pathname } } })
  if (request.method !== 'POST') return jsonResponse(405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', params: { method: request.method } } }, { allow: 'POST' })
  const read = await readBoundedJson(request)
  if (!read.ok) return jsonResponse(read.status, { ok: false, error: { code: read.code, params: read.params } })
  const outcome = isQuery ? await runQueryOp(read.value.op, read.value.params ?? {}, deps) : await runCommandOp(read.value.op, read.value.params ?? {}, deps)
  if (!outcome.ok) return jsonResponse(200, { ok: false, error: outcome.error })
  return jsonResponse(200, { ok: true, rev: currentRev(deps), data: outcome.data })
}

export interface RouteContextLike {
  get(name: string): unknown
  inject?(deps: string[], callback: (scope: RouteContextLike) => void): unknown
  effect?(execute: () => (() => void) | void): unknown
}
interface FetchRegistryLike { register(route: { path: string; methods: readonly string[]; requestBody: 'buffered' | 'streaming'; fetch: (request: Request) => Promise<Response> }): (() => Promise<void> | void) | void }

export function registerEvolutionRoutes(ctx: RouteContextLike, deps: ApiDeps): void {
  ctx.inject?.(['connection'], (scope) => {
    const registry = (scope.get('connection') as { fetch?: FetchRegistryLike } | undefined)?.fetch
    if (registry === undefined || typeof registry.register !== 'function') return
    scope.effect?.(() => {
      const disposers: Array<() => Promise<void> | void> = []
      for (const path of [API_ROUTES.query, API_ROUTES.command]) {
        const dispose = registry.register({ path, methods: ['POST'], requestBody: 'streaming', fetch: (request: Request) => handleEvolutionRequest(request, deps) })
        if (typeof dispose === 'function') disposers.push(dispose)
      }
      if (!deps.routes.includes('query')) deps.routes.push('query', 'command')
      return () => { for (const dispose of disposers) void dispose() }
    })
  })
}
