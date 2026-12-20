/**
 * Maintenance orchestration (old `evolution-maintenance` maintain scan/facts/handoff/probe, 10 §6.6;
 * CM-03/05/06/08). One scan = health snapshot/drift (the SAME calculators as `skill-health` and
 * `maintenance_probe`) → reachability readings → report artifact + `maintenance.report` event +
 * `maintenance.last` meta + run result (`resultRef` = `artifact:maintain-<runId>`, a queryable
 * resource — no nonexistent report paths, CM-03) → optional handoff payload.
 *
 * Single-flight is the kernel run unique constraint (`kind='maintain'`, `key='maintain'`, CM-05);
 * the cooldown is read from the newest maintain run; TTL/cancel are run state + an in-process
 * AbortSignal. Unreadable skills / unknown support listings / partial scans are explicit failures
 * in the report and `noIssues` is true ONLY when the audit is complete and no signal is over
 * (CM-08). The domain never writes files or injects into a session: the handoff returns the
 * prompt + run/report/resultRef pointers for the platform to deliver.
 */
import { isEvolutionError } from '../../shared/errors.ts'
import type { Actor } from '../../kernel/plan.ts'
import type { DomainHost } from '../policy/ports.ts'
import type { HealthReport, ProbeResult } from '../skills/health/health-model.ts'
import type { MaintainFindingData, MaintainFactsData, MaintainReportData, MaintainReportEnvelopeData, MaintainStatusData } from '../../shared/contract.ts'
import { HealthService } from '../skills/health/health.ts'
import { reachabilityReport, type ReachabilityReport } from './reachability.ts'

export const MAINTENANCE_DEFAULTS = {
  maintainCooldownMs: 30_000,
  maintainTimeoutMs: 600_000,
  maintainHandoffOnSettle: false,
} as const

export interface MaintenanceSettings {
  maintainCooldownMs: number
  maintainTimeoutMs: number
  maintainHandoffOnSettle: boolean
}

/** Structural health port (HealthService is compatible; tests may substitute a slow stub). */
export interface MaintenanceHealthPort {
  assessHealth(): HealthReport
  probe(signal: string, target?: string): ProbeResult
}

export interface MaintenanceServiceDeps {
  health?: MaintenanceHealthPort
  now?: () => number
  owner?: { instanceId: string; pid: number }
  /** DCR-12: invoked after a successful scan when handoff-on-settle produced a prompt. */
  onHandoff?: (handoff: { runId: string; reportId: string; resultRef: string; prompt: string }) => void
}

export type MaintainFinding = MaintainFindingData
export type MaintainFacts = MaintainFactsData
export type MaintainReport = MaintainReportData
export type MaintainReportEnvelope = MaintainReportEnvelopeData
export type MaintainStatus = MaintainStatusData

export interface MaintainRunResult {
  ok: boolean
  runId?: string
  skipped?: string
  busy?: boolean
  mode?: 'run' | 'facts'
  reportId?: string
  resultRef?: string
  report?: MaintainReport
  facts?: unknown
  handoff?: { enabled: boolean; prompt?: string }
  message: string
  code?: string
  activeRunId?: string
}

export interface MaintainHandoff {
  ok: boolean
  code?: string
  runId?: string
  reportId?: string
  resultRef?: string
  prompt?: string
  message: string
}

export interface MaintainProbeResult extends ProbeResult {
  signal: string
  target?: string
  detail: string[]
}

/** Assessment result of one scan snapshot (health + reachability + derived findings). */
export interface AssessedMaintain {
  health: HealthReport
  reachability: ReachabilityReport
  findings: MaintainFinding[]
  failed: Array<{ name: string; reason: string }>
  noIssues: boolean
  noIssuesReason?: string
}

function cfgNumber(config: DomainHost['config'] | undefined, key: string, fallback: number, min: number): number {
  const raw = config?.get<unknown>(key)
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < min) return fallback
  return raw
}

function cfgBool(config: DomainHost['config'] | undefined, key: string, fallback: boolean): boolean {
  const raw = config?.get<unknown>(key)
  return typeof raw === 'boolean' ? raw : fallback
}

/** Read the live `maintenance.*` settings (old E2/E3 row keys, renamed rows). */
export function readMaintenanceSettings(config: DomainHost['config'] | undefined): MaintenanceSettings {
  return {
    maintainCooldownMs: cfgNumber(config, 'maintenance.maintainCooldownMs', MAINTENANCE_DEFAULTS.maintainCooldownMs, 0),
    maintainTimeoutMs: cfgNumber(config, 'maintenance.maintainTimeoutMs', MAINTENANCE_DEFAULTS.maintainTimeoutMs, 1),
    maintainHandoffOnSettle: cfgBool(config, 'maintenance.maintainHandoffOnSettle', MAINTENANCE_DEFAULTS.maintainHandoffOnSettle),
  }
}

export function maintainArtifactId(runId: string): string {
  return `maintain-${runId}`
}

export function maintainResultRef(runId: string): string {
  return `artifact:${maintainArtifactId(runId)}`
}

function findingsOf(health: HealthReport): MaintainFinding[] {
  const out: MaintainFinding[] = []
  for (const signal of health.library) {
    if (signal.verdict !== 'over') continue
    out.push({
      signal: signal.id,
      verdict: signal.verdict,
      value: signal.value,
      ...(signal.threshold === undefined ? {} : { threshold: signal.threshold }),
      ...(signal.detail === undefined ? {} : { detail: signal.detail }),
    })
  }
  for (const assessment of health.skills) {
    for (const signal of assessment.signals) {
      if (signal.verdict !== 'over') continue
      out.push({
        signal: signal.id,
        verdict: signal.verdict,
        value: signal.value,
        skillId: assessment.name,
        ...(signal.threshold === undefined ? {} : { threshold: signal.threshold }),
      })
    }
  }
  return out
}

/** Explicit audit failures: unreadable skills, unknown support listings, incomplete support scans (CM-08). */
function failuresOf(health: HealthReport): Array<{ name: string; reason: string }> {
  const failed: Array<{ name: string; reason: string }> = []
  for (const name of health.scan.unreadable) failed.push({ name, reason: 'unreadable: SKILL.md could not be read; the skill was not audited' })
  for (const name of health.scan.supportUnknown) failed.push({ name, reason: 'support-unknown: support listing could not be read; the closure was not audited' })
  for (const name of health.scan.supportIncomplete) failed.push({ name, reason: 'support-incomplete: a listed support file could not be read; citation/demand checks are partial' })
  return failed
}

function noIssuesOf(health: HealthReport, findings: readonly MaintainFinding[], failed: readonly { name: string; reason: string }[]): { noIssues: boolean; reason?: string } {
  const reasons: string[] = []
  if (health.scan.unreadable.length > 0) reasons.push(`${health.scan.unreadable.length} skill(s) unreadable`)
  if (health.scan.supportUnknown.length > 0) reasons.push(`${health.scan.supportUnknown.length} skill(s) with unknown support listing`)
  if (health.scan.supportIncomplete.length > 0) reasons.push(`${health.scan.supportIncomplete.length} skill(s) with partial support scan`)
  if (health.scan.truncated) reasons.push('a bounded read hit its limit; the audit is partial')
  if (findings.length > 0) reasons.push(`${findings.length} signal(s) over threshold`)
  if (failed.length > 0 && reasons.length === 0) reasons.push(`${failed.length} skill(s) failed the audit`)
  if (reasons.length === 0) return { noIssues: true }
  return { noIssues: false, reason: reasons.join('; ') }
}

/** Deterministic handoff prompt: report-only, pointers are the run/report/resultRef (no paths, CM-03). */
export function handoffPromptOf(input: { runId: string; reportId: string; resultRef: string; noIssues: boolean; scan: string; findings: number }): string {
  return [
    '[Maintenance handoff]',
    `A maintenance scan finished: run ${input.runId}, report ${input.reportId}, resultRef ${input.resultRef}.`,
    `Scan: ${input.scan}; findings over threshold: ${input.findings}; noIssues: ${input.noIssues ? 'true' : 'false'}.`,
    'Read the report by its resultRef/run id (maintenance report query or `/evolution maintain report`), then act REPORT-ONLY:',
    '- Do not edit skills or memory directly in this turn.',
    '- For every finding, decide whether a real problem exists; propose fixes as skill_manage proposals/TxPlans through the normal review/curator flow (approval rules apply).',
    '- unknown is not pass: a signal or scan marked unknown/partial must be reported as such, never as clean.',
    '- If nothing needs action, say so and stop.',
  ].join('\n')
}

export class MaintenanceService {
  readonly #host: DomainHost
  readonly #health: MaintenanceHealthPort
  readonly #now: () => number
  readonly #owner: { instanceId: string; pid: number } | undefined
  readonly #onHandoff: MaintenanceServiceDeps['onHandoff']
  readonly #active = new Map<string, AbortController>()
  readonly #committing = new Set<string>()

  constructor(host: DomainHost, deps: MaintenanceServiceDeps = {}) {
    this.#host = host
    this.#health = deps.health ?? new HealthService(host)
    this.#now = deps.now ?? host.now
    this.#owner = deps.owner
    this.#onHandoff = deps.onHandoff
  }

  /** Live `maintenance.*` settings. */
  settings(): MaintenanceSettings {
    return readMaintenanceSettings(this.#host.config)
  }

  /** `maintenance_probe` data: one signal's detail from the SAME calculators as the facts block. */
  probe(signal: string, target?: string): MaintainProbeResult {
    const result = this.#health.probe(signal, target)
    return { signal: result.signal, ...(result.target === undefined ? {} : { target: result.target }), detail: [...result.detail] }
  }

  /** The three reachability readings (read-only; CM-06). */
  reachability(): ReachabilityReport {
    const now = this.#now()
    return this.#host.home.read((reader) => reachabilityReport(reader, { now }))
  }

  /** Deterministic 0-token facts (no run, no cooldown, no writes): health snapshot + reachability + findings. */
  facts(): MaintainFacts {
    const now = this.#now()
    const health = this.#health.assessHealth()
    const reachability = this.reachability()
    const findings = findingsOf(health)
    return {
      generatedAt: now,
      rev: health.rev,
      health,
      reachability,
      counts: {
        skills: health.rows.length,
        warned: health.warned.length,
        unreadable: health.scan.unreadable.length,
        supportUnknown: health.scan.supportUnknown.length,
        supportIncomplete: health.scan.supportIncomplete.length,
        findings: findings.length,
      },
    }
  }

  #reportOf(runId: string): MaintainReportEnvelope | null {
    const artifactId = maintainArtifactId(runId)
    const artifact = this.#host.home.read((reader) => reader.getArtifact(artifactId))
    if (artifact === null || artifact.kind !== 'maintain.report') return null
    const content = this.#host.home.read((reader) => reader.getContent(artifact.contentHash))
    if (content === null || content.text === null) return null
    try {
      const report = JSON.parse(content.text) as MaintainReport
      return { runId, artifactId, resultRef: `artifact:${artifactId}`, report }
    } catch {
      return null
    }
  }

  #latestRun(): { runId: string; status: string; active: boolean; result: Record<string, unknown> | null } | null {
    const runs = this.#host.home.read((reader) => reader.listRuns({ kind: 'maintain', limit: 5 }))
    const run = runs[0]
    if (run === undefined) return null
    return { runId: run.runId, status: run.status, active: run.status === 'running', result: run.result }
  }

  /** Maintenance run status (latest by default; read-only). */
  status(runId?: string): MaintainStatus | null {
    const runs = this.#host.home.read((reader) => reader.listRuns({ kind: 'maintain', limit: 5 }))
    const selected = runId === undefined ? runs[0] : this.#host.home.read((reader) => reader.getRun(runId))
    if (selected === undefined || selected === null) return null
    const result = selected.result
    const reportId = result !== null && typeof result.reportId === 'string' ? result.reportId : null
    const resultRef = result !== null && typeof result.resultRef === 'string' ? result.resultRef : (reportId === null ? null : `artifact:${reportId}`)
    return {
      runId: selected.runId,
      status: selected.status,
      active: selected.status === 'running',
      result,
      reportId,
      resultRef,
      runs: runs.map((run) => ({ runId: run.runId, status: run.status, at: run.updatedAt, result: run.result })),
    }
  }

  /** Read one maintenance report by run id, or the newest report (artifact; null when none). */
  report(runId?: string): MaintainReportEnvelope | null {
    if (runId !== undefined) return this.#reportOf(runId)
    const latest = this.#latestRun()
    if (latest !== null) {
      const byRun = this.#reportOf(latest.runId)
      if (byRun !== null) return byRun
    }
    const meta = this.#host.home.read((reader) => reader.getMeta('maintenance.last'))
    if (meta !== null) {
      try {
        const parsed = JSON.parse(meta) as { runId?: unknown }
        if (typeof parsed.runId === 'string') return this.#reportOf(parsed.runId)
      } catch {
        // fall through: no readable pointer
      }
    }
    return null
  }

  /** Newest report envelope (alias used by `maintenance.view`). */
  latestReport(): MaintainReportEnvelope | null {
    return this.report()
  }

  /** Snapshot + drift + reachability + findings + audit failures from one DB snapshot. */
  #assess(): AssessedMaintain {
    const health = this.#health.assessHealth()
    const reachability = this.reachability()
    const findings = findingsOf(health)
    const failed = failuresOf(health)
    const verdict = noIssuesOf(health, findings, failed)
    return { health, reachability, findings, failed, noIssues: verdict.noIssues, ...(verdict.reason === undefined ? {} : { noIssuesReason: verdict.reason }) }
  }

  #buildReport(input: {
    runId: string
    startedAt: number
    finishedAt: number
    assessed: AssessedMaintain
    handoffEnabled: boolean
  }): MaintainReport {
    const { runId, startedAt, finishedAt, assessed, handoffEnabled } = input
    const { health, reachability, findings, failed } = assessed
    const reportId = maintainArtifactId(runId)
    const resultRef = maintainResultRef(runId)
    const facts: MaintainFacts = {
      generatedAt: finishedAt,
      rev: health.rev,
      health,
      reachability,
      counts: {
        skills: health.rows.length,
        warned: health.warned.length,
        unreadable: health.scan.unreadable.length,
        supportUnknown: health.scan.supportUnknown.length,
        supportIncomplete: health.scan.supportIncomplete.length,
        findings: findings.length,
      },
    }
    const prompt = handoffEnabled
      ? handoffPromptOf({ runId, reportId, resultRef, noIssues: assessed.noIssues, scan: health.scan.status, findings: findings.length })
      : undefined
    return {
      schemaVersion: 1,
      runId,
      startedAt,
      finishedAt,
      mode: 'run',
      reportId,
      resultRef,
      rev: health.rev,
      facts,
      findings,
      failed,
      noIssues: assessed.noIssues,
      ...(assessed.noIssuesReason === undefined ? {} : { noIssuesReason: assessed.noIssuesReason }),
      handoff: { enabled: handoffEnabled, ...(prompt === undefined ? {} : { prompt }) },
    }
  }

  /** Report artifact + `maintenance.report` event + `maintenance.last` meta in one B tx (CAS retry). */
  async #persistReport(runId: string, actor: Actor, report: MaintainReport): Promise<void> {
    const health = report.facts.health
    const reportJson = JSON.stringify(report)
    const event = {
      type: 'maintenance.report' as const,
      payload: {
        runId,
        reportId: report.reportId,
        reportArtifactId: report.reportId,
        resultRef: report.resultRef,
        mode: 'run',
        scan: health.scan.status,
        noIssues: report.noIssues,
        findings: report.findings.length,
        failed: report.failed.length,
        at: report.finishedAt,
      },
    }
    const metaValue = JSON.stringify({ runId, reportId: report.reportId, resultRef: report.resultRef, at: report.finishedAt, noIssues: report.noIssues, scan: health.scan.status })
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const prevLast = this.#host.home.read((reader) => reader.getMeta('maintenance.last'))
      try {
        await this.#host.home.state({
          kind: 'report.put',
          actor,
          runId,
          artifacts: [{ id: report.reportId, kind: 'maintain.report', content: { text: reportJson } }],
          events: [event],
          meta: [{ key: 'maintenance.last', value: metaValue, expect: prevLast }],
        })
        return
      } catch (error) {
        if (isEvolutionError(error) && error.code === 'STALE' && attempt < 2) continue
        throw error
      }
    }
    throw new Error('maintenance report persist retry exhausted')
  }

  /**
   * Run one maintenance scan (or return the deterministic facts with `factsOnly`).
   * Single-flight via the run unique constraint; cooldown from the newest non-facts run; the
   * report artifact + `maintenance.report` event + `maintenance.last` meta land in one B tx.
   */
  async run(opts: { factsOnly?: boolean; timeoutMs?: number; actor?: Actor; ignoreCooldown?: boolean; trigger?: 'manual' | 'auto' } = {}): Promise<MaintainRunResult> {
    const settings = this.settings()
    if (opts.factsOnly === true) {
      const facts = this.facts()
      return { ok: true, mode: 'facts', facts, message: `facts ready: ${facts.counts.skills} skill(s), ${facts.counts.findings} signal(s) over, scan ${facts.health.scan.status}。` }
    }
    const actor: Actor = opts.actor ?? { type: 'system' }
    const now = this.#now()
    if (opts.ignoreCooldown !== true) {
      const latest = this.#latestRun()
      if (latest !== null && latest.result !== null && typeof latest.result.at === 'number') {
        const cooldown = settings.maintainCooldownMs
        if (cooldown > 0 && now - latest.result.at < cooldown) {
          return { ok: true, skipped: 'cooldown', message: `距上次维护扫描不足 ${Math.round(cooldown / 1000)}s（冷却中）。` }
        }
      }
    }
    const owner = this.#owner ?? { instanceId: this.#host.home.instanceId, pid: process.pid }
    const timeoutMs = Math.max(1, opts.timeoutMs ?? settings.maintainTimeoutMs)
    const claim = await this.#host.home.run.claim({ kind: 'maintain', key: 'maintain', owner, ttlMs: timeoutMs + 60_000 })
    if (!claim.claimed || claim.runId === undefined) {
      return { ok: true, skipped: 'already-running', busy: true, ...(claim.activeRun === undefined ? {} : { activeRunId: claim.activeRun.runId }), message: '已有维护扫描在进行中（单飞）。' }
    }
    const runId = claim.runId
    const startedAt = this.#now()
    const controller = new AbortController()
    this.#active.set(runId, controller)
    const leaseMs = timeoutMs + 60_000
    const leaseTimer = setInterval(() => { void this.#host.home.run.heartbeat(runId, owner, leaseMs).catch(() => undefined) }, Math.max(1_000, Math.floor(leaseMs / 3)))
    leaseTimer.unref?.()
    try {
      const assessed = this.#assess()
      if (controller.signal.aborted) {
        await this.#host.home.run.finish(runId, owner, 'cancelled', { status: 'cancelled', mode: 'run', at: this.#now() })
        return { ok: false, runId, skipped: 'cancelled', code: 'CANCELLED', message: '维护扫描已取消；未写入报告。' }
      }
      if (this.#now() - startedAt > timeoutMs) {
        await this.#host.home.run.finish(runId, owner, 'failed', { status: 'timeout', mode: 'run', at: this.#now(), error: 'timeout' })
        return { ok: false, runId, code: 'RUN_EXPIRED', message: `维护扫描超过 ${timeoutMs}ms 超时；未写入报告。` }
      }
      const report = this.#buildReport({ runId, startedAt, finishedAt: this.#now(), assessed, handoffEnabled: settings.maintainHandoffOnSettle })
      if (controller.signal.aborted) {
        await this.#host.home.run.finish(runId, owner, 'cancelled', { status: 'cancelled', mode: 'run', at: this.#now() })
        return { ok: false, runId, skipped: 'cancelled', code: 'CANCELLED', message: '维护扫描已取消；未写入报告。' }
      }
      if (this.#now() - startedAt > timeoutMs) {
        await this.#host.home.run.finish(runId, owner, 'failed', { status: 'timeout', mode: 'run', at: this.#now(), error: 'timeout' })
        return { ok: false, runId, code: 'RUN_EXPIRED', message: `维护扫描超过 ${timeoutMs}ms 超时；未写入报告。` }
      }
      const leaseView = this.#host.home.run.get(runId)
      if (leaseView?.status !== 'running' || !(await this.#host.home.run.heartbeat(runId, owner, leaseMs))) throw new Error('RUN_NOT_ACTIVE: maintenance lease lost')
      this.#committing.add(runId)
      await this.#persistReport(runId, actor, report)
      await this.#host.home.run.finish(runId, owner, 'succeeded', {
        reportId: report.reportId,
        resultRef: report.resultRef,
        status: 'succeeded',
        mode: 'run',
        at: report.finishedAt,
        noIssues: report.noIssues,
        findings: report.findings.length,
        failed: report.failed.length,
        handoffOnSettle: report.handoff.enabled,
      })
      if (report.handoff.enabled && report.handoff.prompt !== undefined) {
        try {
          this.#onHandoff?.({ runId, reportId: report.reportId, resultRef: report.resultRef, prompt: report.handoff.prompt })
        } catch {
          // Handoff delivery is advisory; the scan/report is already persisted.
        }
      }
      return {
        ok: true,
        runId,
        mode: 'run',
        reportId: report.reportId,
        resultRef: report.resultRef,
        report,
        handoff: report.handoff,
        message: report.noIssues
          ? `维护扫描完成：${report.facts.counts.skills} 个技能，审计完整，无越阈信号。`
          : `维护扫描完成：${report.facts.counts.skills} 个技能，${report.findings.length} 个越阈信号，${report.failed.length} 项不可读/不完整${report.noIssuesReason === undefined ? '' : `（${report.noIssuesReason}）`}；noIssues=false。`,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      try {
        await this.#host.home.run.finish(runId, owner, 'failed', { status: 'failed', mode: 'run', at: this.#now(), error: message })
      } catch {
        // run finish failure must not hide the original error
      }
      throw error
    } finally {
      clearInterval(leaseTimer)
      this.#active.delete(runId)
      this.#committing.delete(runId)
    }
  }


  /** Cancel the in-process maintain run (own run only); terminal state is the run row. */
  async cancel(runId?: string): Promise<{ ok: boolean; code?: string; runId?: string; message: string }> {
    const owner = this.#owner ?? { instanceId: this.#host.home.instanceId, pid: process.pid }
    let target: string | undefined = runId
    if (target === undefined) {
      const running = this.#host.home.read((reader) => reader.listRuns({ kind: 'maintain', status: 'running', limit: 1 }))[0]
      if (running === undefined) return { ok: false, code: 'RUN_NOT_ACTIVE', message: '当前没有进行中的维护扫描。' }
      if (running.ownerInstance !== owner.instanceId || running.ownerPid !== owner.pid) {
        return { ok: false, code: 'RUN_NOT_OWNER', runId: running.runId, message: `运行中的维护扫描「${running.runId}」由另一个进程持有，不能从本进程取消。` }
      }
      target = running.runId
    }
    const controller = this.#active.get(target)
    if (controller === undefined) {
      const run = this.#host.home.read((reader) => reader.getRun(target as string))
      if (run === null) return { ok: false, code: 'RUN_NOT_FOUND', runId: target, message: `维护运行「${target}」不存在。` }
      if (run.status !== 'running') return { ok: false, code: 'RUN_NOT_ACTIVE', runId: target, message: `维护运行「${target}」已结束（${run.status}），无需取消。` }
      return { ok: false, code: 'RUN_NOT_OWNER', runId: target, message: `维护运行「${target}」不在本进程内执行，不能直接取消。` }
    }
    if (this.#committing.has(target as string)) return { ok: false, code: 'ALREADY_COMMITTING', runId: target, message: `维护运行「${target}」已进入报告持久化阶段，不能取消。` }
    controller.abort()
    return { ok: true, runId: target, message: `已请求取消维护扫描「${target}」。` }
  }

  /**
   * Build the handoff payload for one report (latest by default): run id, report id, `resultRef`
   * and the report-only prompt. Domain never injects into a session — the platform command
   * delivers `prompt` to the live agent and maps a missing agent to its typed error.
   */
  handoff(runId?: string): MaintainHandoff {
    const envelope = this.report(runId)
    if (envelope === null) {
      return { ok: false, code: 'NOT_FOUND', message: runId === undefined ? '还没有可交接的维护报告；先运行 /evolution maintain。' : `维护报告「${runId}」不存在。` }
    }
    const report = envelope.report
    const prompt = handoffPromptOf({
      runId: envelope.runId,
      reportId: envelope.artifactId,
      resultRef: envelope.resultRef,
      noIssues: report.noIssues,
      scan: report.facts.health.scan.status,
      findings: report.findings.length,
    })
    return { ok: true, runId: envelope.runId, reportId: envelope.artifactId, resultRef: envelope.resultRef, prompt, message: `交接数据已生成：run ${envelope.runId}，报告 ${envelope.artifactId}（${envelope.resultRef}）。` }
  }
}
