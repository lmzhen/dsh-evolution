/**
 * CuratorService — deterministic curation over the shared home (old `evolution-curator` service
 * semantics, 10 §6.5/§6.6). Public surface: `scan/run/pause/status/report/scope/suppressed/
 * suppress/unsuppress/consolidate/restore/healthView/mutations`. The pass body lives in
 * `curator/run.ts`; models/report in `curator/report.ts`; lifecycle rules in `curator/lifecycle.ts`;
 * quality scoring/write-back in `domain/review/quality.ts`.
 *
 * Single source of truth: every content change is a `TxPlan` through the kernel (`skill.archive` /
 * `skill.consolidate` / `skill.restoreFromArchive`) validated by the shared WritePolicy (approval
 * gate, pin/protection, evidence/CAS, derived-op recompute); nothing here writes files or SQL.
 * Job single-flight is the kernel `run` unique constraint; state lives in the kernel's meta/usage/
 * artifact/event tables. `dryRun` computes on clones and writes only the audit artifact/event.
 */
import { isEvolutionError } from '../../shared/errors.ts'
import type { Actor } from '../../kernel/plan.ts'
import type { DomainHost } from '../policy/ports.ts'
import { readProtection } from '../policy/protection.ts'
import { ArchiveService } from '../skills/archive-service.ts'
import { HealthService } from '../skills/health/health.ts'
import { isSkillName } from '../skills/skill-identity.ts'
import { SkillService } from '../skills/skill-service.ts'
import { emptyRecord, parseSuppressed, SUPPRESSED_META_KEY, usageObserved, type UsageMap, type UsageRecord } from '../skills/usage-model.ts'
import { UsageService } from '../skills/usage-service.ts'
import { FeedbackService } from '../skills/feedback-service.ts'
import type { WriteOrigin } from '../skills/plan-common.ts'
import { buildConsolidateTxPlan, normalizeConsolidateNames } from './consolidate.ts'
import { computeLifecycleTransitions, computeScopeView, type CuratorLifecycleConfig, type CuratorTransitionResult, type ScopeView } from './lifecycle.ts'
import { buildCuratorPrompt, curatorArtifactId, emptyCuratorState, normalizeCuratorState, parseCuratorNominations, reconcileFeedbackWarn, type CuratorArchivedEntry, type CuratorConsolidatedEntry, type CuratorFailedEntry, type CuratorNominations, type CuratorReport, type CuratorReportEnvelope, type CuratorStateRecord } from './report.ts'
import { computeQualityScores, referenceCounts, type QualityScore } from '../review/quality.ts'
import { runCuratorPass } from './run.ts'
import { PROTECTED_BUILTIN_SKILLS, readCuratorSettings, type CuratorSettings } from './settings.ts'

/** Optional model port for the LLM nomination pass (old `curator.llmReview`). No port → typed unavailable. */
export interface CuratorModelPort {
  complete(input: { prompt: string; maxTokens: number; timeoutMs: number; signal?: AbortSignal }): Promise<{ text: string }>
}

/** Optional platform probe: whether any session was active recently (old `minIdleHours` gate). */
export interface CuratorActivityPort {
  /** true = a session is active; false = none; null = cannot be measured (fail-open per config). */
  recentSessionActive(): boolean | null
}

export interface CuratorServiceDeps {
  skill?: SkillService
  usage?: UsageService
  archive?: ArchiveService
  health?: HealthService
  model?: CuratorModelPort
  activity?: CuratorActivityPort
  now?: () => number
  owner?: { instanceId: string; pid: number }
  warn?: (message: string) => void
}

export interface CuratorScan {
  at: number
  settings: CuratorSettings
  tree: string[]
  unreadable: string[]
  usageObserved: boolean
  suppressed: string[]
  protectedNames: Record<string, string>
  bundledNames: string[]
  scope: ScopeView
  transitions: CuratorTransitionResult
  staleCandidates: string[]
  archiveCandidates: string[]
  wouldReactivate: string[]
  quality: Array<{ skillId: string; score: number; warn: boolean; factors: QualityScore['factors'] }>
  qualityWarned: string[]
  feedbackWarned: string[]
}

export interface CuratorRunOptions {
  dryRun?: boolean
  ignoreGates?: boolean
  actor?: Actor
  origin?: WriteOrigin
  timeoutMs?: number
}

export interface CuratorRunResult {
  ok: boolean
  runId?: string
  skipped?: string
  dryRun?: boolean
  stale: string[]
  archived: CuratorArchivedEntry[]
  pending: CuratorArchivedEntry[]
  consolidated: CuratorConsolidatedEntry[]
  failed: CuratorFailedEntry[]
  reportArtifactId?: string
  resultRef?: string
  report?: CuratorReport
  llm?: CuratorReport['llm']
  message: string
}

export interface CuratorStatus extends CuratorStateRecord {
  runs: Array<{ runId: string; status: string; at: number; result: Record<string, unknown> | null }>
}

export interface CuratorConsolidateResult {
  ok: boolean
  message: string
  pending?: boolean
  proposalId?: string
  txId?: string
  rev?: number
  code?: string
  archived?: string[]
}

const RUN_TTL_MS = 10 * 60_000

function errorReason(error: unknown): { reason: string; code?: string } {
  if (isEvolutionError(error)) {
    const detail = error.params.reason ?? error.params.skillId ?? error.params.path
    return { reason: `${error.code}${detail === undefined ? '' : `: ${String(detail)}`}`, code: error.code }
  }
  return { reason: error instanceof Error ? error.message : String(error) }
}

interface EnteredRun {
  runId: string
  owner: { instanceId: string; pid: number }
  actor: Actor
  origin: WriteOrigin
  dryRun: boolean
  persisted: CuratorStateRecord
}

export class CuratorService {
  readonly #host: DomainHost
  readonly #skill: SkillService
  readonly #usage: UsageService
  readonly #archive: ArchiveService
  readonly #health: HealthService
  readonly #model: CuratorModelPort | undefined
  readonly #activity: CuratorActivityPort | undefined
  readonly #now: () => number
  readonly #owner: { instanceId: string; pid: number } | undefined
  readonly #warn: (message: string) => void
  readonly #warned = new Set<string>()

  constructor(host: DomainHost, deps: CuratorServiceDeps = {}) {
    this.#host = host
    this.#skill = deps.skill ?? new SkillService(host)
    this.#usage = deps.usage ?? new UsageService(host)
    this.#archive = deps.archive ?? new ArchiveService(host)
    this.#health = deps.health ?? new HealthService(host, { skill: this.#skill })
    this.#model = deps.model
    this.#activity = deps.activity
    this.#now = deps.now ?? host.now
    this.#owner = deps.owner
    this.#warn = deps.warn ?? ((message) => host.diagnostics.record('curator', { code: 'warn', detail: message }))
  }

  #settings(): CuratorSettings {
    return readCuratorSettings(this.#host.config, (message) => {
      if (this.#warned.has(message)) return
      this.#warned.add(message)
      this.#warn(message)
    })
  }

  /** Live curator settings (clamped; `archiveAfterDays >= staleAfterDays` corrected once). */
  settings(): CuratorSettings {
    return this.#settings()
  }

  /* ---------------- read models ---------------- */

  #stateRecord(): { state: CuratorStateRecord; persisted: boolean } {
    const raw = this.#host.home.read((reader) => reader.getMeta('curator.state'))
    if (raw === null) return { state: emptyCuratorState(), persisted: false }
    try {
      return { state: normalizeCuratorState(JSON.parse(raw)), persisted: true }
    } catch {
      return { state: emptyCuratorState(), persisted: true }
    }
  }

  /** Curator status: persisted state + the newest curator runs (read-only). */
  status(): CuratorStatus {
    const { state } = this.#stateRecord()
    const runs = this.#host.home.read((reader) => reader.listRuns({ kind: 'curator', limit: 10 }))
      .map((run) => ({ runId: run.runId, status: run.status, at: run.updatedAt, result: run.result }))
    return { ...state, runs }
  }

  /** Persisted suppressed names (`curator.suppressed`; old `.curator-suppressed.json` semantics). */
  suppressed(): { names: string[]; version: number | null; future: boolean } {
    const read = this.#host.home.read((reader) => parseSuppressed(reader.getMeta(SUPPRESSED_META_KEY)))
    return { names: [...read.names].sort(), version: read.version, future: read.future }
  }

  /** Read-only scan: quality scores, lifecycle transitions, scope view; no writes. */
  scan(): CuratorScan {
    const settings = this.#settings()
    const now = this.#now()
    const tree = this.#skill.list()
    const usage: UsageMap = this.#usage.allUsage()
    const suppressedRead = this.#usage.suppressed()
    const suppressed = [...suppressedRead.names]
    const markers = this.#host.home.read((reader) => {
      const out: Record<string, { bundled: boolean; hubInstalled: boolean; pinned: boolean; known: boolean }> = {}
      for (const name of tree) {
        const state = readProtection(reader, name)
        out[name] = state.known ? { bundled: state.bundled, hubInstalled: state.hubInstalled, pinned: state.pinned, known: true } : { bundled: false, hubInstalled: false, pinned: false, known: false }
      }
      return out
    })
    const protectedNames: Record<string, string> = {}
    const bundledNames: string[] = []
    for (const name of tree) {
      const marker = markers[name]
      if (marker?.bundled === true) { protectedNames[name] = 'bundled'; bundledNames.push(name) }
      else if (marker?.hubInstalled === true) protectedNames[name] = 'hub-installed'
      else if (marker?.pinned === true) protectedNames[name] = 'pinned'
    }
    for (const name of settings.protectedSkillNames) {
      if (tree.includes(name) && protectedNames[name] === undefined) protectedNames[name] = 'protected-name'
    }
    // Seed the in-memory map: a live skill always gets a record (created_at=now → not idle), a
    // stale `archived` record whose directory is live heals to active, pinned mirrors the marker.
    const unreadable: string[] = []
    const contents = new Map<string, string>()
    const supportDirs = new Map<string, number>()
    for (const name of tree) {
      if (!usage.has(name)) usage.set(name, emptyRecord(now))
      const record = usage.get(name) as UsageRecord
      if (record.state === 'archived') {
        record.state = 'active'
        record.archived_at = null
      }
      record.pinned = markers[name]?.pinned === true
      const text = this.#skill.read(name)
      if (text === null) unreadable.push(name)
      else contents.set(name, text)
      supportDirs.set(name, this.#skill.countSupportDirs(name) ?? 0)
    }
    // Reconcile the usage mirror with the live tree: a record whose skill is no longer live is
    // archived (1.0 archive plans do not rewrite usage; old curators set `state:'archived'` on the
    // sidecar). Scoring/lifecycle/scope run over the live set only, so a non-live record can never
    // be re-nominated and quality write-back never touches an archived skill's row.
    const treeSet = new Set(tree)
    for (const [name, record] of usage) if (!treeSet.has(name)) record.state = 'archived'
    const liveUsage: UsageMap = new Map([...usage].filter(([name]) => treeSet.has(name)))
    const scores = computeQualityScores({ usage: liveUsage, referenceCounts: referenceCounts(contents), supportDirs, nowMs: now })
    for (const [name, score] of scores) {
      const record = liveUsage.get(name)
      if (record === undefined) continue
      record.quality_score = Math.round(score.score * 1e6) / 1e6
      record.quality_warn = score.warn
    }
    const qualityWarned = [...scores.entries()].filter(([, score]) => score.warn).map(([name]) => name).sort()
    const feedbackWarned = reconcileFeedbackWarn(liveUsage, tree, new FeedbackService(this.#host.home, { config: this.#host.config, now: () => this.#now() }))
    const config: CuratorLifecycleConfig = {
      staleAfterDays: settings.staleAfterDays,
      archiveAfterDays: settings.archiveAfterDays,
      qualityWarnStaleAfterDays: settings.qualityWarnStaleAfterDays,
      excludeSkillNames: settings.excludeSkillNames,
      referencedSkillNames: settings.referencedSkillNames,
      suppressedNames: suppressed,
      manageUnmanaged: settings.manageUnmanaged,
      pruneBuiltins: settings.pruneBuiltins,
      bundledNames: new Set(bundledNames),
      // Bundled markers are gated by `pruneBuiltins` in `lifecycleCandidate` (still in scope `protected`).
      protectedNames: new Set([
        ...Object.keys(protectedNames).filter((name) => protectedNames[name] !== 'bundled'),
        ...PROTECTED_BUILTIN_SKILLS,
      ]),
    }
    // Scope predicts the pass against the pre-transition states; transitions mutate the map after.
    const scope = computeScopeView(new Map([...liveUsage].map(([name, record]) => [name, { ...record }])), config)
    const transitions = computeLifecycleTransitions(liveUsage, config, now)
    return {
      at: now,
      settings,
      tree,
      unreadable,
      usageObserved: usageObserved(usage),
      suppressed,
      protectedNames,
      bundledNames,
      scope,
      transitions,
      staleCandidates: [...transitions.markStale],
      archiveCandidates: [...transitions.archive],
      wouldReactivate: [...transitions.reactivate],
      quality: [...scores.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([skillId, score]) => ({ skillId, score: score.score, warn: score.warn, factors: score.factors })),
      qualityWarned,
      feedbackWarned,
    }
  }

  /** Curator health view: the shared health rows + usage observation window + scan completeness. */
  healthView(): { rows: ReturnType<HealthService['rows']>; usageObserved: boolean; scan: ReturnType<HealthService['assessHealth']>['scan'] | null; verdicts: Record<string, string>; unreadable: string[] } {
    try {
      const report = this.#health.assessHealth()
      const verdicts: Record<string, string> = {}
      for (const row of report.rows) verdicts[row.name] = row.verdict
      return { rows: report.rows, usageObserved: this.#usage.usageObserved(), scan: report.scan, verdicts, unreadable: [...report.scan.unreadable] }
    } catch {
      return { rows: [], usageObserved: false, scan: null, verdicts: {}, unreadable: [] }
    }
  }

  /** Recent curator-relevant mutations from the audit stream (`/evolution mutations`). */
  mutations(limit = 5): Array<{ at: number; skillId: string | null; action: string; summary: string }> {
    const max = Math.max(1, Math.min(50, Math.floor(limit)))
    const events = this.#host.home.read((reader) => reader.listEvents({ types: ['skill.changed', 'curator.action'], limit: 200 }))
    const out: Array<{ at: number; skillId: string | null; action: string; summary: string }> = []
    for (const event of [...events].reverse()) {
      if (out.length >= max) break
      if (event.type === 'skill.changed') {
        const skillId = typeof event.payload.skillId === 'string' ? event.payload.skillId : null
        const action = typeof event.payload.action === 'string' ? event.payload.action : 'changed'
        out.push({ at: event.at, skillId, action, summary: `${action} ${skillId ?? ''}`.trim() })
      } else if (event.type === 'curator.action' && event.payload.action === 'archive') {
        const skillId = typeof event.payload.skillId === 'string' ? event.payload.skillId : null
        out.push({ at: event.at, skillId, action: 'archive', summary: `archive ${skillId ?? ''}`.trim() })
      }
    }
    return out.slice(0, max)
  }

  /* ---------------- suppressed control ---------------- */

  async #writeSuppressed(actor: Actor, mutate: (names: Set<string>) => { changed: boolean; message: string }): Promise<{ ok: boolean; message: string; names: string[] }> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const prevRaw = this.#host.home.read((reader) => reader.getMeta(SUPPRESSED_META_KEY))
      const current = parseSuppressed(prevRaw)
      const names = new Set(current.names)
      const result = mutate(names)
      const sorted = [...names].sort()
      if (!result.changed) return { ok: true, message: result.message, names: sorted }
      try {
        await this.#host.home.state({
          kind: 'curator.state',
          actor,
          meta: [{ key: SUPPRESSED_META_KEY, value: JSON.stringify({ version: 1, names: sorted }), expect: prevRaw }],
        })
        return { ok: true, message: result.message, names: sorted }
      } catch (error) {
        if (isEvolutionError(error) && error.code === 'STALE' && attempt < 2) continue
        throw error
      }
    }
    throw new Error('curator.suppressed write retry exhausted')
  }

  /** Add one skill name to the curator-suppressed set (never auto-transitioned; old suppression semantics). */
  async suppress(name: string, reason?: string): Promise<{ ok: boolean; message: string; names: string[] }> {
    if (!isSkillName(name)) return { ok: false, message: `技能名不合法：${name}`, names: this.suppressed().names }
    return this.#writeSuppressed({ type: 'user' }, (names) => {
      if (names.has(name)) return { changed: false, message: `「${name}」已在不再整理名单中${reason === undefined ? '' : `（${reason}）`}。` }
      names.add(name)
      return { changed: true, message: `已将「${name}」加入不再整理名单${reason === undefined ? '' : `（${reason}）`}；curator 不再自动整理它。` }
    })
  }

  /** Remove one skill name from the curator-suppressed set. */
  async unsuppress(name: string): Promise<{ ok: boolean; message: string; names: string[] }> {
    if (!isSkillName(name)) return { ok: false, message: `技能名不合法：${name}`, names: this.suppressed().names }
    return this.#writeSuppressed({ type: 'user' }, (names) => {
      if (!names.has(name)) return { changed: false, message: `「${name}」不在不再整理名单中。` }
      names.delete(name)
      return { changed: true, message: `已将「${name}」移出不再整理名单。` }
    })
  }

  /* ---------------- pause/resume + reports ---------------- */

  /** Pause/resume automatic passes (a manual `run({ignoreGates:true})` still runs; old `setPaused`). */
  async pause(paused: boolean, actor: Actor = { type: 'user' }): Promise<{ ok: boolean; state: CuratorStateRecord; message: string; persisted: boolean }> {
    const { state } = this.#stateRecord()
    const next: CuratorStateRecord = { ...state, paused }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const prev = this.#host.home.read((reader) => reader.getMeta('curator.state'))
      try {
        await this.#host.home.state({
          kind: 'curator.state',
          actor,
          meta: [{ key: 'curator.state', value: JSON.stringify(next), expect: prev }],
        })
        return { ok: true, state: next, message: paused ? 'curator 已暂停：自动整理不会运行；手动 run 仍可执行。' : 'curator 已恢复：自动整理将按间隔运行。', persisted: true }
      } catch (error) {
        if (isEvolutionError(error) && error.code === 'STALE' && attempt < 2) continue
        throw error
      }
    }
    throw new Error('curator.state write retry exhausted')
  }

  /** Read one report artifact by run id, or the latest one referenced by `curator.state`. */
  report(runId?: string): CuratorReportEnvelope | null {
    const { state } = this.#stateRecord()
    const id = runId ?? state.reportRunId
    if (id === undefined || id === '') return null
    const artifact = this.#host.home.read((reader) => reader.getArtifact(curatorArtifactId(id)))
    if (artifact === null || artifact.kind !== 'curator.report') return null
    const content = this.#host.home.read((reader) => reader.getContent(artifact.contentHash))
    if (content === null || content.text === null) return null
    try {
      const report = JSON.parse(content.text) as CuratorReport
      return { runId: id, artifactId: artifact.id, resultRef: `artifact:${artifact.id}`, report }
    } catch {
      return null
    }
  }

  /* ---------------- LLM nomination (optional; typed unavailable without a live model port) ---------------- */

  async #nominate(scan: CuratorScan): Promise<{ status: 'ran'; nominations: CuratorNominations; archiveCandidates: string[] } | { status: 'unavailable'; code: string; detail: string }> {
    const model = this.#model
    if (model === undefined) {
      return { status: 'unavailable', code: 'NEEDS_LIVE_SESSION', detail: 'curator.llmReview is on, but no live model port (AuxModel) is attached to this runtime; deterministic rules ran alone' }
    }
    const settings = scan.settings
    const pool = [...new Set([...scan.staleCandidates, ...scan.archiveCandidates])]
    const protectedNames = [...new Set([...Object.keys(scan.protectedNames), ...settings.excludeSkillNames, ...settings.referencedSkillNames, ...scan.suppressed, ...PROTECTED_BUILTIN_SKILLS])].sort()
    const prompt = buildCuratorPrompt({
      candidates: pool,
      protectedNames,
      boundaries: ['An archive/pruning may only name a stale candidate; a consolidation source/target must be in the candidate pool.'],
    })
    try {
      const { text } = await model.complete({ prompt, maxTokens: settings.curatorReviewMaxTokens, timeoutMs: settings.curatorReviewTimeoutMs })
      const parsed = parseCuratorNominations(text)
      const blocked = new Set(protectedNames)
      const treeSet = new Set(scan.tree)
      const warnings = [...parsed.warnings]
      const prunings = parsed.prunings.filter((name) => {
        if (!scan.staleCandidates.includes(name)) { warnings.push(`pruning "${name}" is not a stale candidate and was ignored`); return false }
        if (blocked.has(name)) { warnings.push(`pruning "${name}" is protected and was ignored`); return false }
        return true
      })
      const consolidations = parsed.consolidations.filter((item) => {
        if (blocked.has(item.from) || blocked.has(item.into)) { warnings.push(`consolidation ${item.from}->${item.into} touches a protected skill and was ignored`); return false }
        if (!treeSet.has(item.from) || !treeSet.has(item.into) || !pool.includes(item.from) || !pool.includes(item.into)) {
          warnings.push(`consolidation ${item.from}->${item.into} is outside the candidate pool and was ignored`)
          return false
        }
        return true
      })
      return { status: 'ran', nominations: { prunings, consolidations, warnings }, archiveCandidates: [...new Set([...scan.archiveCandidates, ...prunings])] }
    } catch (error) {
      return { status: 'unavailable', code: 'NEEDS_LIVE_SESSION', detail: `curator nomination model call failed: ${error instanceof Error ? error.message : String(error)}` }
    }
  }

  /* ---------------- run ---------------- */

  /** Gates + run claim: returns a skipped result, or the entered run context. */
  async #enterRun(options: CuratorRunOptions, settings: CuratorSettings, now: number, persisted: CuratorStateRecord): Promise<{ skipped: CuratorRunResult } | { entered: EnteredRun }> {
    const dryRun = options.dryRun === true
    const ignoreGates = options.ignoreGates === true
    if (!ignoreGates) {
      if (persisted.paused) return { skipped: this.#skipped('paused', 'curator 已暂停；手动 run 可用 ignoreGates 强制执行。') }
      if (persisted.lastRunAt !== null && now - persisted.lastRunAt < settings.curatorIntervalHours * 3_600_000) {
        return { skipped: this.#skipped('interval', `距上次整理不足 ${settings.curatorIntervalHours} 小时。`) }
      }
      if (settings.minIdleHours > 0) {
        const active = this.#activity?.recentSessionActive() ?? null
        if (active === true || (active === null && !settings.minIdleFailOpen)) return { skipped: this.#skipped('active-session', '有会话活跃或活动不可测（fail-closed）；本次自动整理跳过。') }
      }
      if (persisted.lastRunAt === null) {
        try {
          await this.#host.home.state({
            kind: 'curator.state',
            actor: { type: 'system' },
            meta: [{ key: 'curator.state', value: JSON.stringify({ ...emptyCuratorState(), lastRunAt: now, lastSummary: 'first-run-deferred' }), expect: null }],
          })
        } catch {
          // best-effort baseline seed; a concurrent write wins and the next tick defers again
        }
        return { skipped: this.#skipped('first-run-deferred', '首次运行只记录时间基线，不执行整理。') }
      }
    }
    const owner = this.#owner ?? { instanceId: this.#host.home.instanceId, pid: process.pid }
    const claim = await this.#host.home.run.claim({ kind: 'curator', key: 'curator', owner, ttlMs: RUN_TTL_MS })
    if (!claim.claimed || claim.runId === undefined) return { skipped: this.#skipped('already-running', '已有 curator 运行在进行中。') }
    const actor: Actor = options.actor ?? { type: 'system' }
    const origin: WriteOrigin = options.origin ?? (actor.type === 'user' ? 'command' : 'system')
    return { entered: { runId: claim.runId, owner, actor, origin, dryRun, persisted } }
  }

  /**
   * Run one curation pass. Deterministic rules always run; the LLM nomination is optional and
   * degrades to typed `NEEDS_LIVE_SESSION`. Every archive/consolidate is a validated TxPlan;
   * with approval enabled the plan is staged as a pending proposal instead of applied.
   */
  async run(options: CuratorRunOptions = {}): Promise<CuratorRunResult> {
    const settings = this.#settings()
    const now = this.#now()
    const { state: persisted } = this.#stateRecord()
    const gate = await this.#enterRun(options, settings, now, persisted)
    if ('skipped' in gate) return gate.skipped
    const { runId, owner, actor, origin, dryRun } = gate.entered
    const scan = this.scan()
    let llm: CuratorReport['llm']
    let archiveCandidates = scan.archiveCandidates
    let nominations: CuratorNominations = { prunings: [], consolidations: [], warnings: [] }
    if (settings.llmReview) {
      const outcome = await this.#nominate(scan)
      if (outcome.status === 'unavailable') {
        llm = { enabled: true, status: 'unavailable', code: outcome.code, warnings: [outcome.detail] }
      } else {
        nominations = outcome.nominations
        archiveCandidates = outcome.archiveCandidates
        llm = { enabled: true, status: 'ran', ...(nominations.warnings.length === 0 ? {} : { warnings: [...nominations.warnings] }) }
      }
    } else {
      llm = { enabled: false, status: 'off' }
    }
    let pass: Awaited<ReturnType<typeof runCuratorPass>>
    try {
      pass = await runCuratorPass({ host: this.#host, archive: this.#archive, actor, origin, dryRun, runId, startedAt: now, scan, archiveCandidates, nominations, persisted, now: this.#now, ...(llm === undefined ? {} : { llm }) })
    } catch (error) {
      const reason = errorReason(error).reason
      await this.#host.home.run.finish(runId, owner, 'failed', { status: 'failed', at: this.#now(), error: reason })
      return { ok: false, runId, dryRun, stale: [...scan.staleCandidates], archived: [], pending: [], consolidated: [], failed: [{ name: '(run)', reason }], message: `curator 运行失败：${reason}` }
    }
    const runStatus: 'succeeded' = 'succeeded'
    await this.#host.home.run.finish(runId, owner, runStatus, {
      reportId: pass.reportId,
      resultRef: pass.resultRef,
      status: runStatus,
      stale: scan.staleCandidates.length,
      archived: pass.archived.length,
      pending: pass.pending.length,
      consolidated: pass.consolidated.length,
      failed: pass.failed.length,
      dryRun,
      ...(llm === undefined ? {} : { llm: llm.status }),
    })
    const message = `${dryRun ? 'dry-run ' : ''}完成：stale ${scan.staleCandidates.length}，归档 ${pass.archived.length}，待批 ${pass.pending.length}，合并 ${pass.consolidated.length}，失败 ${pass.failed.length}。`
    return {
      ok: true,
      runId,
      dryRun,
      stale: [...scan.staleCandidates],
      archived: pass.archived,
      pending: pass.pending,
      consolidated: pass.consolidated,
      failed: pass.failed,
      ...(pass.wroteState ? { reportArtifactId: pass.reportId, resultRef: pass.resultRef } : {}),
      report: pass.report,
      ...(llm === undefined ? {} : { llm }),
      message,
    }
  }

  #skipped(skipped: string, message: string): CuratorRunResult { return { ok: true, skipped, stale: [], archived: [], pending: [], consolidated: [], failed: [], message } }

  /* ---------------- explicit restore / consolidate ---------------- */

  /** Restore one archived skill (`skill.restoreFromArchive` plan; approval gate as usual). */
  async restore(skillId: string, opts: { archiveDir?: string; actor?: Actor; origin?: WriteOrigin; sessionPolicy?: 'never' | 'ask' } = {}): Promise<CuratorConsolidateResult> {
    if (!isSkillName(skillId)) return { ok: false, code: 'SKILL_INVALID', message: `技能名不合法：${skillId}` }
    const actor: Actor = opts.actor ?? { type: 'system' }
    const origin: WriteOrigin = opts.origin ?? (actor.type === 'user' ? 'command' : 'system')
    try {
      const build = this.#archive.planRestore({ skillId, actor, origin, ...(opts.archiveDir === undefined ? {} : { archiveDir: opts.archiveDir }), ...(opts.sessionPolicy === undefined ? {} : { sessionPolicy: opts.sessionPolicy }) })
      if (build.plan === undefined) return { ok: false, message: build.message }
      if (build.plan.policy.requiresApproval) {
        const proposal = await this.#host.home.propose(build.plan)
        return { ok: true, pending: true, proposalId: proposal.proposalId, message: `恢复计划已提交待批（${proposal.proposalId}）。` }
      }
      const receipt = await this.#host.home.apply(build.plan)
      return { ok: true, txId: receipt.txId, rev: receipt.rev, archived: [skillId], message: `已恢复技能「${skillId}」。` }
    } catch (error) {
      const { reason, code } = errorReason(error)
      return { ok: false, code: code ?? 'ERROR', message: reason }
    }
  }

  /**
   * Build + submit one consolidate (target ← sources): a single `skill.consolidate` TxPlan
   * (target writes + all source archives atomically). With approval enabled it is staged as a
   * pending proposal; otherwise applied directly.
   */
  async consolidate(target: string, sources: readonly string[], opts: { mode?: 'append' | 'reference'; referenceRewrite?: 'off' | 'plan' | 'apply'; actor?: Actor; origin?: WriteOrigin; sessionPolicy?: 'never' | 'ask'; allowBundled?: boolean; summary?: string } = {}): Promise<CuratorConsolidateResult> {
    const names = normalizeConsolidateNames(target, sources)
    if (!names.ok) return { ok: false, code: 'SKILL_INVALID', message: names.message }
    const actor: Actor = opts.actor ?? { type: 'system' }
    const origin: WriteOrigin = opts.origin ?? (actor.type === 'user' ? 'command' : 'system')
    const scan = this.scan()
    // Gate sets (exclude/referenced/suppressed/protected builtins) are a pre-check for a clear
    // message; marker/config protection is enforced by the WritePolicy validator at apply/decide.
    const blocked = [names.target, ...names.sources].filter((name) => PROTECTED_BUILTIN_SKILLS.has(name)
      || scan.settings.excludeSkillNames.includes(name)
      || scan.settings.referencedSkillNames.includes(name)
      || scan.suppressed.includes(name))
    if (blocked.length > 0) return { ok: false, code: 'PROTECTED', message: `以下技能受保护、无法合并（被排除／被引用／被抑制／受保护的内置）：${blocked.join(', ')}` }
    const allowBundled = opts.allowBundled === true && actor.type === 'system'
    const built = buildConsolidateTxPlan(this.#host, {
      target: names.target,
      sources: names.sources,
      ...(opts.mode === undefined ? {} : { mode: opts.mode }),
      ...(opts.referenceRewrite === undefined ? {} : { referenceRewrite: opts.referenceRewrite }),
      actor,
      origin,
      ...(opts.sessionPolicy === undefined ? {} : { sessionPolicy: opts.sessionPolicy }),
      allowBundled,
      ...(opts.summary === undefined ? {} : { summary: opts.summary }),
    })
    if (!built.ok) return { ok: false, code: built.code, message: built.message }
    try {
      if (built.plan.policy.requiresApproval) {
        const proposal = await this.#host.home.propose(built.plan)
        return { ok: true, pending: true, proposalId: proposal.proposalId, message: `合并计划已提交待批（${proposal.proposalId}）：${names.sources.join(', ')} → ${names.target}。` }
      }
      const receipt = await this.#host.home.apply(built.plan)
      return { ok: true, txId: receipt.txId, rev: receipt.rev, archived: [...names.sources], message: built.message }
    } catch (error) {
      const { reason, code } = errorReason(error)
      return { ok: false, code: code ?? 'ERROR', message: reason }
    }
  }

  /** `/evolution propose`: 0.69.1 keep-proposals are replaced by direct archive/consolidate TxPlans in 1.0. */
  async proposeKeeps(): Promise<{ ok: false; code: 'NOT_IMPLEMENTED'; message: string }> {
    return { ok: false, code: 'NOT_IMPLEMENTED', message: '1.0 没有独立的 keep 提案通道：整理建议直接以 archive/consolidate 的 TxPlan/Proposal 呈现（详见 curator scan/report）；请使用 scan()/report()。' }
  }

  /** `/evolution restore` (whole-tree snapshot) is not a 1.0 concept: undo/restore are per-tx plans. */
  async restoreSnapshot(): Promise<{ ok: false; code: 'NOT_IMPLEMENTED'; message: string }> {
    return { ok: false, code: 'NOT_IMPLEMENTED', message: '1.0 没有整树快照/回滚：每个内容变更都是带版本的事务，可用 skill undo / skill restore 或历史版本的 TxPlan 恢复。' }
  }

  /** `/evolution curator scope`: the scope view + observation context (alias over `scan()`; no writes). */
  scope(): Pick<CuratorScan, 'at' | 'usageObserved' | 'suppressed' | 'protectedNames' | 'bundledNames' | 'scope' | 'transitions' | 'staleCandidates' | 'archiveCandidates' | 'wouldReactivate'> {
    const s = this.scan()
    return { at: s.at, usageObserved: s.usageObserved, suppressed: s.suppressed, protectedNames: s.protectedNames, bundledNames: s.bundledNames, scope: s.scope, transitions: s.transitions, staleCandidates: s.staleCandidates, archiveCandidates: s.archiveCandidates, wouldReactivate: s.wouldReactivate }
  }
}
