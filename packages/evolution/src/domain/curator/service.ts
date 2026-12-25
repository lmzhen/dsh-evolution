/**
 * CuratorService — deterministic curation over the shared home (old `evolution-curator` service
 * semantics, 10 §6.5/§6.6). Public surface: `scan/run/pause/status/report/scope/suppressed/
 * suppress/unsuppress/consolidate/restore/healthView/mutations`. The pass body lives in
 * `curator/run.ts`; the read-only scan in `curator/scan.ts`; models/report in `curator/report.ts`;
 * lifecycle rules in `curator/lifecycle.ts`; quality scoring/write-back in `domain/review/quality.ts`.
 *
 * Single source of truth: every content change is a `TxPlan` through the kernel (`skill.archive` /
 * `skill.consolidate` / `skill.restoreFromArchive`) validated by the shared WritePolicy (approval
 * gate, pin/protection, evidence/CAS, derived-op recompute); nothing here writes files or SQL.
 * Job single-flight is the kernel `run` unique constraint; state lives in the kernel's meta/usage/
 * artifact/event tables. `dryRun` computes on clones and writes only the audit artifact/event.
 */
import { isEvolutionError } from '../../shared/errors.ts'
import type { Actor } from '../../kernel/plan.ts'
import type { CuratorStatusData, CuratorViewData } from '../../shared/contract.ts'
import type { ModelRoute } from '../../shared/model-whitelist.ts'
import { isLlmReport } from '../../shared/curator-summary.ts'
import { curatorSkipMessage, type GovernanceGate } from '../model-whitelist/gate.ts'
import type { DomainHost } from '../policy/ports.ts'
import { ArchiveService } from '../skills/archive-service.ts'
import { isSkillName } from '../skills/skill-identity.ts'
import { SkillService } from '../skills/skill-service.ts'
import { parseSuppressed, SUPPRESSED_META_KEY } from '../skills/usage-model.ts'
import { UsageService } from '../skills/usage-service.ts'
import type { WriteOrigin } from '../skills/plan-common.ts'
import { buildConsolidateTxPlan, normalizeConsolidateNames } from './consolidate.ts'
import { buildCuratorPrompt, curatorArtifactId, emptyCuratorState, normalizeCuratorState, parseCuratorNominations, type CuratorArchivedEntry, type CuratorConsolidatedEntry, type CuratorFailedEntry, type CuratorNominations, type CuratorReport, type CuratorReportEnvelope, type CuratorStateRecord } from './report.ts'
import { runCuratorPass } from './run.ts'
import { scanCurator, type CuratorScan } from './scan.ts'
import { PROTECTED_BUILTIN_SKILLS, readCuratorSettings, type CuratorSettings } from './settings.ts'
export type { CuratorScan } from './scan.ts'

/** Optional model port for the LLM nomination pass (old `curator.llmReview`). No port → typed unavailable. */
export interface CuratorModelPort {
  available?(): boolean
  complete(input: { prompt: string; maxTokens: number; timeoutMs: number; signal?: AbortSignal }, route?: ModelRoute): Promise<{ text: string }>
  completeLegacy?(input: { prompt: string; maxTokens: number; timeoutMs: number; signal?: AbortSignal }): Promise<{ text: string }>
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
  model?: CuratorModelPort
  /** Lazy whitelist gate; absent = legacy behavior (tests/off). */
  gate?: () => GovernanceGate
  activity?: CuratorActivityPort
  now?: () => number
  owner?: { instanceId: string; pid: number }
  warn?: (message: string) => void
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
  code?: string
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

export type CuratorStatus = CuratorStatusData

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
  readonly #model: CuratorModelPort | undefined
  readonly #gate: (() => GovernanceGate) | undefined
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
    this.#model = deps.model
    this.#gate = deps.gate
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

  /** One read-model assembly for `curator.view`: status+plan+suppressed, and the report LLM subset/degraded flag. */
  viewPayload(): CuratorViewData {
    const base = this.status()
    const scan = this.scan()
    const status: CuratorStatus = {
      ...base,
      plan: [
        ...scan.staleCandidates.map((name) => ({ name, kind: 'stale' as const })),
        ...scan.archiveCandidates.map((name) => ({ name, kind: 'archive' as const })),
        ...scan.wouldReactivate.map((name) => ({ name, kind: 'reactivate' as const })),
      ],
      lifecycle: [
        ...scan.staleCandidates.map((name) => ({ name, state: 'stale' as const })),
        ...scan.archiveCandidates.map((name) => ({ name, state: 'archived' as const })),
      ],
    }
    const suppressed = this.suppressed()
    if (base.reportRunId === undefined || base.reportRunId === '') return { status, suppressed }
    try {
      const envelope = this.report(base.reportRunId)
      if (envelope === null) return { status, suppressed, reportDegraded: true }
      const llm = envelope.report.llm
      return isLlmReport(llm) ? { status, suppressed, llm } : { status, suppressed }
    } catch {
      return { status, suppressed, reportDegraded: true }
    }
  }

  /** Persisted suppressed names (`curator.suppressed`; old `.curator-suppressed.json` semantics). */
  suppressed(): { names: string[]; version: number | null; future: boolean } {
    const read = this.#host.home.read((reader) => parseSuppressed(reader.getMeta(SUPPRESSED_META_KEY)))
    return { names: [...read.names].sort(), version: read.version, future: read.future }
  }

  /** Read-only scan: quality scores, lifecycle transitions, scope view; no writes. */
  scan(): CuratorScan {
    return scanCurator({ host: this.#host, skill: this.#skill, usage: this.#usage, now: this.#now, settings: this.#settings() })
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
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const prev = this.#host.home.read((reader) => reader.getMeta('curator.state'))
      let latest: CuratorStateRecord
      try { latest = prev === null ? emptyCuratorState() : normalizeCuratorState(JSON.parse(prev)) } catch { latest = emptyCuratorState() }
      const next: CuratorStateRecord = { ...latest, paused }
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

  async #nominate(scan: CuratorScan): Promise<{ status: 'ran'; nominations: CuratorNominations; archiveCandidates: string[] } | { status: 'unavailable'; code: string; detail: string } | { status: 'skipped'; reason: string; route?: ModelRoute | undefined; message: string }> {
    const model = this.#model
    if (model === undefined || model.available?.() === false) {
      return { status: 'unavailable', code: 'NEEDS_LIVE_SESSION', detail: 'curator.llmReview is on, but no live model port (AuxModel) is attached to this runtime; deterministic rules ran alone' }
    }
    const gate = this.#gate?.()
    if (gate !== undefined && gate.allowed === false) {
      return { status: 'skipped', reason: gate.reason, ...(gate.route === undefined ? {} : { route: gate.route }), message: curatorSkipMessage('nominate', gate.reason, gate.route) }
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
      const input = { prompt, maxTokens: settings.curatorReviewMaxTokens, timeoutMs: settings.curatorReviewTimeoutMs }
      let text: string
      if (gate !== undefined && gate.allowed === true && 'route' in gate) text = (await model.complete(input, gate.route)).text
      else if (gate !== undefined && gate.allowed === true && model.completeLegacy !== undefined) text = (await model.completeLegacy(input)).text
      else if (gate === undefined && model.completeLegacy !== undefined) text = (await model.completeLegacy(input)).text
      else text = (await model.complete(input)).text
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
    const leaseTimer = setInterval(() => { void this.#host.home.run.heartbeat(runId, owner, RUN_TTL_MS).catch(() => undefined) }, Math.max(1_000, Math.floor(RUN_TTL_MS / 3)))
    leaseTimer.unref?.()
    try {
    const scan = this.scan()
    let llm: CuratorReport['llm']
    let skipMessage: string | undefined
    let archiveCandidates = scan.archiveCandidates
    let nominations: CuratorNominations = { prunings: [], consolidations: [], warnings: [] }
    if (settings.llmReview) {
      const outcome = await this.#nominate(scan)
      if (outcome.status === 'skipped') {
        skipMessage = outcome.message
        llm = { enabled: true, status: 'skipped', code: 'MODEL_WHITELIST', message: outcome.message, op: 'nominate', reason: outcome.reason, ...(outcome.route === undefined ? {} : { route: `${outcome.route.provider}/${outcome.route.model}` }) }
        try { this.#host.diagnostics.record('curator', { code: 'curator.model-whitelist-skip', detail: JSON.stringify({ op: 'nominate', ...(outcome.route === undefined ? {} : { route: `${outcome.route.provider}/${outcome.route.model}` }), reason: outcome.reason }) }) } catch { /* advisory */ }
      } else if (outcome.status === 'unavailable') {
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
      pass = await runCuratorPass({ host: this.#host, archive: this.#archive, actor, origin, dryRun, runId, startedAt: now, scan, archiveCandidates, nominations, persisted, now: this.#now, ...(llm === undefined ? {} : { llm }),
        assertLease: async () => { const view = this.#host.home.run.get(runId); if (view?.status !== 'running' || !(await this.#host.home.run.heartbeat(runId, owner, RUN_TTL_MS))) throw new Error('RUN_NOT_ACTIVE: curator lease lost') } })
    } catch (error) {
      const failure = errorReason(error)
      const reason = failure.reason
      await this.#host.home.run.finish(runId, owner, 'failed', { status: 'failed', at: this.#now(), error: reason })
      return { ok: false, code: failure.code ?? 'PLAN_INVALID', runId, dryRun, stale: [...scan.staleCandidates], archived: [], pending: [], consolidated: [], failed: [{ name: '(run)', reason }], message: `curator 运行失败：${reason}` }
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
    const message = skipMessage ?? `${dryRun ? 'dry-run ' : ''}完成：stale ${scan.staleCandidates.length}，归档 ${pass.archived.length}，待批 ${pass.pending.length}，合并 ${pass.consolidated.length}，失败 ${pass.failed.length}。`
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
    } finally { clearInterval(leaseTimer) }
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

  /** `/evolution curator scope`: the scope view + observation context (alias over `scan()`; no writes). */
  scope(): Pick<CuratorScan, 'at' | 'usageObserved' | 'suppressed' | 'protectedNames' | 'bundledNames' | 'scope' | 'transitions' | 'staleCandidates' | 'archiveCandidates' | 'wouldReactivate'> {
    const s = this.scan()
    return { at: s.at, usageObserved: s.usageObserved, suppressed: s.suppressed, protectedNames: s.protectedNames, bundledNames: s.bundledNames, scope: s.scope, transitions: s.transitions, staleCandidates: s.staleCandidates, archiveCandidates: s.archiveCandidates, wouldReactivate: s.wouldReactivate }
  }
}
