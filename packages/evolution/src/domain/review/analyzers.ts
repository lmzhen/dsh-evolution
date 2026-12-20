/**
 * Review analyzers — the read-only analysis behind the review report, `review.view()` and the
 * `/evolution` read surfaces (old `evolution-activity` + `evolution-curator` health/quality views;
 * 10 §6.5: threat/feedback/quality six-factor/citations/health; learning-graph and replay are the
 * G1b read models wired as analyzers, activity is the event/tx audit stream that already exists).
 *
 * Every analyzer degrades explicitly: `enabled:false` when its switch is off (existing config keys
 * only; no new config), `status:'unavailable'` + reason when an input cannot be read, and `null`
 * for unmeasured values — a failed/absent read is never reported as a clean pass. Nothing here
 * writes (the quality pair write-back belongs to the curator's `curator.state` tx).
 */
import type { HomeKernel } from '../../kernel/home.ts'
import type { ConfigPort } from '../policy/ports.ts'
import { scanThreats, type ThreatFinding } from '../policy/threat.ts'
import { FeedbackService } from '../skills/feedback-service.ts'
import { HealthService } from '../skills/health/health.ts'
import type { HealthReport } from '../skills/health/health-model.ts'
import type { ReviewFindingData as ReviewFinding } from '../../shared/contract.ts'
export type { ReviewFindingData as ReviewFinding } from '../../shared/contract.ts'
import { GraphService } from '../skills/learning-graph.ts'
import { ReplayService } from '../skills/replay.ts'
import { SkillService } from '../skills/skill-service.ts'
import { emptyRecord } from '../skills/usage-model.ts'
import { UsageService } from '../skills/usage-service.ts'
import { readFeedbackEnabled, readThreatSettings } from '../skills/write-shared.ts'
import { computeQualityScores, referenceCounts, type QualityScore } from './quality.ts'
import { LOW_QUALITY_THRESHOLD } from '../../diagnosis/quality.ts'

export interface AnalyzerSwitches {
  threat: boolean
  feedback: boolean
  quality: boolean
  citations: boolean
  health: boolean
  learningGraph: boolean
  replay: boolean
  activity: boolean
}

export interface AnalyzerReport {
  generatedAt: number
  rev: number | null
  switches: AnalyzerSwitches
  threat: { enabled: boolean; findings: Array<{ skillId: string; label: string; category: string; severity: 'block' | 'report' }>; scanned: number; unreadable: string[]; error?: string }
  feedback: { enabled: boolean; rows: Array<{ skillId: string; score: number | null; warn: boolean; positive: number; negative: number; lastNote?: string }>; warned: string[]; error?: string }
  quality: { enabled: boolean; scores: Array<{ skillId: string; score: number; warn: boolean; factors: QualityScore['factors'] }>; warned: string[]; unreadable: string[]; usageObserved: boolean; error?: string }
  citations: { enabled: boolean; findings: Array<{ skillId: string; detail: string }>; incomplete: string[]; error?: string }
  health: { enabled: boolean; scan: HealthReport['scan'] | null; verdicts: Record<string, string>; unreadable: string[]; warned: string[]; warnUnknown: string[]; library: Array<{ id: string; verdict: string; value: string }>; signals: Array<{ skillId: string; id: string; verdict: string; value: string }>; error?: string }
  learningGraph: { enabled: boolean; nodes: number | null; edges: number | null; unreadable: string[]; error?: string }
  replay: { enabled: boolean; activityEnabled: boolean }
  activity: { enabled: boolean }
}

export interface AnalyzerDeps {
  home: Pick<HomeKernel, 'read'>
  config: ConfigPort | undefined
  skill: SkillService
  health: HealthService
  feedback: FeedbackService
  usage: UsageService
  graph?: GraphService | undefined
  replay?: ReplayService | undefined
  now?: () => number
}

/** Resolve the analyzer switches from the existing frozen config keys (no new config). */
export function analyzerSwitches(config: ConfigPort | undefined): AnalyzerSwitches {
  const bool = (key: string, fallback = true): boolean => {
    if (config === undefined) return fallback
    const value = config.get<unknown>(key)
    return typeof value === 'boolean' ? value : fallback
  }
  return {
    threat: readThreatSettings(config).enabled,
    feedback: readFeedbackEnabled(config),
    quality: true,
    citations: true,
    health: true,
    learningGraph: bool('review.analyzers.learningGraph.enabled', true),
    replay: bool('review.analyzers.replay.enabled', true),
    activity: bool('review.activity.enabled', true),
  }
}

function threatAnalyzer(deps: AnalyzerDeps, enabled: boolean): AnalyzerReport['threat'] {
  if (!enabled) return { enabled: false, findings: [], scanned: 0, unreadable: [] }
  const settings = readThreatSettings(deps.config)
  const findings: AnalyzerReport['threat']['findings'] = []
  const unreadable: string[] = []
  let scanned = 0
  const options = { excludeLabels: settings.exemptLabels }
  try {
    for (const name of deps.skill.list()) {
      const text = deps.skill.read(name)
      if (text === null) {
        unreadable.push(name)
        continue
      }
      scanned += 1
      const hits: ThreatFinding[] = scanThreats(text, 'strict', settings.maxScanChars, options)
      for (const hit of hits) {
        findings.push({ skillId: name, label: hit.label, category: hit.category, severity: hit.severity === 'report' ? 'report' : 'block' })
      }
    }
  } catch (error) {
    return { enabled: true, findings, scanned, unreadable, error: error instanceof Error ? error.message : String(error) }
  }
  return { enabled: true, findings, scanned, unreadable }
}

function feedbackAnalyzer(deps: AnalyzerDeps, enabled: boolean): AnalyzerReport['feedback'] {
  if (!enabled) return { enabled: false, rows: [], warned: [] }
  try {
    const rows = deps.feedback.qualityRows().map((quality) => {
      return {
        skillId: quality.skillId,
        score: quality.score,
        warn: quality.warn,
        positive: quality.positive,
        negative: quality.negative,
        ...(quality.lastNote === undefined ? {} : { lastNote: quality.lastNote }),
      }
    })
    return { enabled: true, rows, warned: rows.filter((row) => row.warn).map((row) => row.skillId) }
  } catch (error) {
    return { enabled: true, rows: [], warned: [], error: error instanceof Error ? error.message : String(error) }
  }
}

/** Read-only six-factor quality scores over the current library (never writes). */
export function qualityScoresOf(deps: Pick<AnalyzerDeps, 'skill' | 'usage' | 'now'>): { scores: Map<string, QualityScore>; unreadable: string[]; tree: string[] } {
  const nowMs = deps.now?.() ?? Date.now()
  const tree = deps.skill.list()
  const contents = new Map<string, string>()
  const unreadable: string[] = []
  for (const name of tree) {
    const text = deps.skill.read(name)
    if (text === null) unreadable.push(name)
    else contents.set(name, text)
  }
  const usage = new Map(deps.usage.allUsage())
  const live = new Set(tree)
  for (const name of [...usage.keys()]) if (!live.has(name)) usage.delete(name)
  // A live skill without a usage row is still a scored skill (created_at=now baseline, like the
  // curator's seeded map); otherwise an unobserved library would report zero scores.
  for (const name of tree) if (!usage.has(name)) usage.set(name, emptyRecord(nowMs))
  const supportDirs = new Map<string, number>()
  for (const name of tree) {
    const dirs = deps.skill.countSupportDirs(name)
    supportDirs.set(name, dirs ?? 0)
  }
  const scores = computeQualityScores({ usage, referenceCounts: referenceCounts(contents), supportDirs, nowMs })
  return { scores, unreadable, tree }
}

function qualityAnalyzer(deps: AnalyzerDeps): AnalyzerReport['quality'] {
  try {
    const { scores, unreadable } = qualityScoresOf(deps)
    const list = [...scores.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([skillId, score]) => ({ skillId, score: score.score, warn: score.warn, factors: score.factors }))
    return {
      enabled: true,
      scores: list,
      warned: list.filter((row) => row.warn).map((row) => row.skillId),
      unreadable,
      usageObserved: deps.usage.usageObserved(),
    }
  } catch (error) {
    return { enabled: true, scores: [], warned: [], unreadable: [], usageObserved: false, error: error instanceof Error ? error.message : String(error) }
  }
}

function healthOf(deps: AnalyzerDeps, enabled: boolean): { report: HealthReport | null; error?: string } {
  if (!enabled) return { report: null }
  try {
    return { report: deps.health.assessHealth() }
  } catch (error) {
    return { report: null, error: error instanceof Error ? error.message : String(error) }
  }
}

/** Build the combined analyzer report in one DB snapshot per underlying service (read-only). */
export function analyzeReview(deps: AnalyzerDeps): AnalyzerReport {
  const switches = analyzerSwitches(deps.config)
  const nowMs = deps.now?.() ?? Date.now()
  const threat = threatAnalyzer(deps, switches.threat)
  const feedback = feedbackAnalyzer(deps, switches.feedback)
  const quality = qualityAnalyzer(deps)
  const health = healthOf(deps, switches.health)
  const report = health.report
  const citations: AnalyzerReport['citations'] = { enabled: switches.citations, findings: [], incomplete: [] }
  if (switches.citations) {
    if (health.error !== undefined) citations.error = health.error
    else if (!switches.health) citations.error = 'health analyzer is disabled'
  }
  if (report !== null) {
    const incomplete: string[] = []
    for (const assessment of report.skills) {
      for (const signal of assessment.signals) {
        if (signal.id === 'citation_resolution' && signal.verdict === 'over') {
          citations.findings.push({ skillId: assessment.name, detail: signal.detail ?? signal.value })
        }
      }
    }
    incomplete.push(...report.scan.supportIncomplete)
    citations.incomplete = incomplete
  }
  const healthOut: AnalyzerReport['health'] = {
    enabled: switches.health,
    scan: report?.scan ?? null,
    verdicts: {},
    unreadable: report?.scan.unreadable ? [...report.scan.unreadable] : [],
    warned: report?.warned ? [...report.warned] : [],
    warnUnknown: report?.warnUnknown ? [...report.warnUnknown] : [],
    library: report?.library ? report.library.map((signal) => ({ id: signal.id, verdict: signal.verdict, value: signal.value })) : [],
    signals: report?.skills ? report.skills.flatMap((assessment) => assessment.signals.map((signal) => ({ skillId: assessment.name, id: signal.id, verdict: signal.verdict, value: signal.value }))) : [],
    ...(health.error === undefined ? {} : { error: health.error }),
  }
  if (report !== null) {
    for (const row of report.rows) healthOut.verdicts[row.name] = row.verdict
  }
  const learningGraph: AnalyzerReport['learningGraph'] = { enabled: switches.learningGraph, nodes: null, edges: null, unreadable: [] }
  if (deps.graph !== undefined) {
    try {
      const read = deps.graph.readGraph()
      learningGraph.nodes = read.graph.nodes.length
      learningGraph.edges = read.graph.edges.length
      learningGraph.unreadable = read.unreadable
    } catch (error) {
      learningGraph.error = error instanceof Error ? error.message : String(error)
    }
  } else if (switches.learningGraph) {
    learningGraph.error = 'learning-graph service is not wired in this runtime'
  }
  const replayOut: AnalyzerReport['replay'] = {
    enabled: switches.replay,
    activityEnabled: deps.replay?.activityEnabled ?? switches.activity,
  }
  let rev: number | null = null
  try {
    rev = deps.home.read((reader) => reader.revision())
  } catch {
    rev = null
  }
  return {
    generatedAt: nowMs,
    rev,
    switches,
    threat,
    feedback,
    quality,
    citations,
    health: healthOut,
    learningGraph,
    replay: replayOut,
    activity: { enabled: switches.activity },
  }
}

/** Flatten an analyzer report into the wire finding list `review.view()` exposes. */
export function findingsOf(report: AnalyzerReport): ReviewFinding[] {
  const out: ReviewFinding[] = []
  for (const hit of report.threat.findings) {
    out.push({ area: 'threat', level: hit.severity === 'block' ? 'error' : 'warn', code: `threat.${hit.label}`, skillId: hit.skillId, detail: hit.category })
  }
  for (const name of report.threat.unreadable) out.push({ area: 'threat', level: 'info', code: 'threat.unreadable', skillId: name, detail: 'SKILL.md unreadable; not scanned' })
  if (report.threat.error !== undefined) out.push({ area: 'threat', level: 'warn', code: 'threat.error', detail: report.threat.error })
  for (const name of report.feedback.warned) out.push({ area: 'feedback', level: 'warn', code: 'feedback.warn', skillId: name, detail: 'negative feedback below threshold' })
  if (report.feedback.error !== undefined) out.push({ area: 'feedback', level: 'warn', code: 'feedback.error', detail: report.feedback.error })
  for (const row of report.quality.scores) {
    if (row.warn) out.push({ area: 'quality', level: 'warn', code: 'quality.low', skillId: row.skillId, detail: `quality ${row.score.toFixed(2)} < ${LOW_QUALITY_THRESHOLD}` })
  }
  for (const name of report.quality.unreadable) out.push({ area: 'quality', level: 'info', code: 'quality.unreadable', skillId: name, detail: 'SKILL.md unreadable; excluded from scoring' })
  if (report.quality.error !== undefined) out.push({ area: 'quality', level: 'warn', code: 'quality.error', detail: report.quality.error })
  for (const hit of report.citations.findings) out.push({ area: 'citations', level: 'warn', code: 'citations.dangling', skillId: hit.skillId, detail: hit.detail })
  for (const name of report.health.unreadable) out.push({ area: 'health', level: 'error', code: 'health.unreadable', skillId: name, detail: 'SKILL.md unreadable — audit incomplete' })
  for (const [name, verdict] of Object.entries(report.health.verdicts)) {
    if (verdict === 'needs-restructure') out.push({ area: 'health', level: 'error', code: 'health.needs-restructure', skillId: name })
    else if (verdict === 'warn') out.push({ area: 'health', level: 'warn', code: 'health.warn', skillId: name })
    else if (verdict === 'error') out.push({ area: 'health', level: 'error', code: 'health.error', skillId: name })
  }
  for (const signal of report.health.library) {
    if (signal.verdict === 'over' && signal.id !== 'usage_observed') out.push({ area: 'health', level: 'warn', code: `health.library.${signal.id}`, detail: signal.value })
  }
  for (const signal of report.health.signals) {
    if (signal.verdict === 'over' && signal.id !== 'citation_resolution') out.push({ area: 'health', level: 'warn', code: `health.signal.${signal.id}`, skillId: signal.skillId, detail: signal.value })
  }
  if (report.health.error !== undefined) out.push({ area: 'health', level: 'warn', code: 'health.error', detail: report.health.error })
  if (report.learningGraph.error !== undefined) out.push({ area: 'graph', level: 'info', code: 'graph.error', detail: report.learningGraph.error })
  for (const name of report.learningGraph.unreadable) out.push({ area: 'graph', level: 'info', code: 'graph.unreadable', skillId: name, detail: 'SKILL.md unreadable; no related edges' })
  return out
}
