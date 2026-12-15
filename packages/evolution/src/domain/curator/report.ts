/**
 * Curator report/state models (old `CuratorRunReport` + persisted `CuratorState` + `parseCuratorNominations`,
 * 10 §6.5/§6.6). The report is stored as an `artifact` (kind `curator.report`, id `curator-<runId>`)
 * and referenced by `curator.state` meta + `curator.action` event + run result (`resultRef` =
 * `artifact:curator-<runId>` — a queryable resource, never a filesystem path).
 *
 * The optional LLM nomination pass is JSON-only (10 §6.6: structured output, no brace regex): the
 * model returns `{prunings:[...], consolidations:[{from,into,mode?}]}`; every name is re-validated
 * against the deterministic candidate pool and the same protection gates before any plan is built.
 */
import { isSkillName } from '../skills/skill-identity.ts'
import { computePrefixClusters } from '../skills/health/health-similarity.ts'
import { FEEDBACK_WARN_THRESHOLD, type FeedbackService } from '../skills/feedback-service.ts'
import type { UsageMap } from '../skills/usage-model.ts'

/**
 * Derive the feedback-owned warn pair for live skills whose usage meta has no recorded flag, from
 * the shared FeedbackService read model (folds `feedback.recorded` + migrated legacy feedback
 * events; 34 G2-4b). Never overwrites a recorded pair; returns the live warned names.
 */
export function reconcileFeedbackWarn(usage: UsageMap, tree: readonly string[], feedback: FeedbackService, threshold: number = FEEDBACK_WARN_THRESHOLD): string[] {
  const aggregate = new Map(feedback.aggregate().map((row) => [row.skillId, row]))
  const warned: string[] = []
  for (const name of tree) {
    const record = usage.get(name)
    if (record === undefined) continue
    if (record.feedback_warn === undefined) {
      const row = aggregate.get(name)
      if (row !== undefined && row.positive + row.negative > 0) {
        const score = (row.positive - row.negative) / (row.positive + row.negative)
        record.feedback_warn = score < threshold
        record.feedback_score = Math.round(score * 1e6) / 1e6
      } else {
        const quality = feedback.quality(name)
        if (quality.score !== null) {
          record.feedback_warn = quality.warn
          record.feedback_score = quality.score
        }
      }
    }
    if (record.feedback_warn === true) warned.push(name)
  }
  return warned.sort()
}

export interface CuratorStateRecord {
  schemaVersion: 1
  lastRunAt: number | null
  runCount: number
  lastSummary: string | null
  paused: boolean
  reportRunId?: string
  reportArtifactId?: string
}

export function emptyCuratorState(): CuratorStateRecord {
  return { schemaVersion: 1, lastRunAt: null, runCount: 0, lastSummary: null, paused: false }
}

export function normalizeCuratorState(raw: unknown): CuratorStateRecord {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return emptyCuratorState()
  const value = raw as Record<string, unknown>
  return {
    schemaVersion: 1,
    lastRunAt: typeof value.lastRunAt === 'number' && Number.isFinite(value.lastRunAt) ? value.lastRunAt : null,
    runCount: typeof value.runCount === 'number' && Number.isFinite(value.runCount) && value.runCount >= 0 ? Math.floor(value.runCount) : 0,
    lastSummary: typeof value.lastSummary === 'string' ? value.lastSummary : null,
    paused: value.paused === true,
    ...(typeof value.reportRunId === 'string' ? { reportRunId: value.reportRunId } : {}),
    ...(typeof value.reportArtifactId === 'string' ? { reportArtifactId: value.reportArtifactId } : {}),
  }
}

export interface CuratorArchivedEntry {
  name: string
  reason: string
  archiveDir?: string
  txId?: string
  proposalId?: string
}

export interface CuratorConsolidatedEntry {
  from: string
  into: string
  mode: 'append' | 'reference'
  txId?: string
  proposalId?: string
}

export interface CuratorFailedEntry {
  name: string
  reason: string
}

export interface CuratorReport {
  schemaVersion: 1
  runId: string
  startedAt: number
  finishedAt: number
  dryRun: boolean
  skipped?: string
  staleCandidates: string[]
  markStale: string[]
  archiveCandidates: string[]
  llmNominations: string[]
  archived: CuratorArchivedEntry[]
  pending: CuratorArchivedEntry[]
  failed: CuratorFailedEntry[]
  consolidated: CuratorConsolidatedEntry[]
  wouldReactivate: string[]
  suppressed: string[]
  llmReviewEnabled: boolean
  llm?: { enabled: boolean; status: 'off' | 'ran' | 'unavailable'; code?: string; warnings?: string[] }
  scanWarnings?: string[]
  reportArtifactId: string
  resultRef: string
}

export interface CuratorReportEnvelope {
  runId: string
  artifactId: string
  resultRef: string
  report: CuratorReport
}

/** Deterministic artifact id for one curator run (kernel artifact-id grammar). */
export function curatorArtifactId(runId: string): string {
  return `curator-${runId}`
}

export function curatorResultRef(runId: string): string {
  return `artifact:${curatorArtifactId(runId)}`
}

/** Compact human-readable digest (old `renderCuratorReportMarkdown`; report + `/evolution curator report`). */
export function renderCuratorReportMarkdown(report: CuratorReport): string {
  const lines = [
    `# Curator run ${report.runId}`,
    '',
    `- Started: ${new Date(report.startedAt).toISOString()}`,
    `- Finished: ${new Date(report.finishedAt).toISOString()}`,
    ...(report.dryRun ? ['- Mode: dry-run (no writes)'] : []),
    ...(report.skipped === undefined ? [] : [`- Skipped: ${report.skipped}`]),
    `- Stale candidates: ${report.staleCandidates.length}`,
    `- Marked stale: ${report.markStale.length}`,
    `- Archive candidates: ${report.archiveCandidates.length}`,
    `- Archived: ${report.archived.length}`,
    `- Pending approval: ${report.pending.length}`,
    `- Consolidated: ${report.consolidated.length}`,
    `- Failed: ${report.failed.length}`,
    `- Suppressed names: ${report.suppressed.length}`,
    `- LLM review: ${report.llm === undefined ? String(report.llmReviewEnabled) : `${report.llm.status}${report.llm.code === undefined ? '' : ` (${report.llm.code})`}`}`,
  ]
  const section = (title: string, items: string[]): string[] => items.length === 0 ? [] : ['', `## ${title}`, '', ...items.map((item) => `- ${item}`)]
  return [
    ...lines,
    ...section('Archived', report.archived.map((item) => `${item.name} (${item.reason})`)),
    ...section('Pending approval', report.pending.map((item) => `${item.name} (${item.reason})${item.proposalId === undefined ? '' : ` -> ${item.proposalId}`}`)),
    ...section('Consolidated', report.consolidated.map((item) => `${item.from} -> ${item.into} (${item.mode})`)),
    ...section('Failed', report.failed.map((item) => `${item.name}: ${item.reason}`)),
    ...section('Stale candidates', report.staleCandidates),
    ...section('LLM nominations', report.llmNominations),
    ...section('Warnings', [...(report.scanWarnings ?? []), ...(report.llm?.warnings ?? [])]),
    '',
  ].join('\n')
}

export interface CuratorNomination {
  from: string
  into: string
  mode?: 'append' | 'reference' | undefined
}

export interface CuratorNominations {
  prunings: string[]
  consolidations: CuratorNomination[]
  warnings: string[]
}

function stripCodeFence(text: string): string {
  const trimmed = text.trim()
  if (!trimmed.startsWith('```')) return trimmed
  const firstNl = trimmed.indexOf('\n')
  if (firstNl === -1) return trimmed
  const end = trimmed.lastIndexOf('```')
  if (end <= firstNl) return trimmed
  return trimmed.slice(firstNl + 1, end).trim()
}

/**
 * Parse the optional curator nomination output as JSON only (`{prunings, consolidations}`; old
 * YAML line parser replaced by structured output, MG-08). Names outside the skill charset are
 * dropped with a warning; the caller re-gates every name against the deterministic pool.
 */
export function parseCuratorNominations(text: string): CuratorNominations {
  const warnings: string[] = []
  let parsed: unknown
  try {
    parsed = JSON.parse(stripCodeFence(text))
  } catch {
    return { prunings: [], consolidations: [], warnings: ['nomination output is not valid JSON; no nomination was applied'] }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { prunings: [], consolidations: [], warnings: ['nomination output is not a JSON object; no nomination was applied'] }
  }
  const value = parsed as Record<string, unknown>
  const prunings: string[] = []
  const consolidations: CuratorNomination[] = []
  if (Array.isArray(value.prunings)) {
    for (const raw of value.prunings) {
      const name = typeof raw === 'string'
        ? raw.trim()
        : (typeof raw === 'object' && raw !== null && !Array.isArray(raw) && typeof (raw as { name?: unknown }).name === 'string'
            ? ((raw as { name: string }).name).trim()
            : '')
      if (name !== '' && isSkillName(name)) prunings.push(name)
      else warnings.push('a pruning entry was not a valid skill name and was dropped')
    }
  }
  if (Array.isArray(value.consolidations)) {
    for (const raw of value.consolidations) {
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        warnings.push('a consolidation entry was not an object and was dropped')
        continue
      }
      const item = raw as Record<string, unknown>
      const from = typeof item.from === 'string' ? item.from.trim() : ''
      const into = typeof item.into === 'string' ? item.into.trim() : ''
      if (!isSkillName(from) || !isSkillName(into) || from === into) {
        warnings.push('a consolidation entry with invalid/self from/into was dropped')
        continue
      }
      const modeRaw = item.mode
      if (modeRaw !== undefined && modeRaw !== 'append' && modeRaw !== 'reference') {
        warnings.push(`consolidation ${from}->${into}: unknown mode was ignored (append used)`)
      }
      consolidations.push({ from, into, ...(modeRaw === 'reference' ? { mode: 'reference' as const } : {}) })
    }
  }
  return { prunings: [...new Set(prunings)], consolidations, warnings }
}

/** The nomination prompt: deterministic candidate pool + prefix clusters + the hard rules. */
export function buildCuratorPrompt(input: {
  candidates: readonly string[]
  protectedNames: readonly string[]
  boundaries: readonly string[]
}): string {
  const clusters = computePrefixClusters(input.candidates)
  return [
    'You are the skill curator. This is an UMBRELLA-BUILDING consolidation pass, and you are a NOMINATOR, not an executor: you propose names from the candidate pool; the deterministic engine builds and applies the plans.',
    '',
    'Hard rules:',
    '1. Never hard-delete: archiving (recoverable) is the maximum action.',
    '2. Never touch protected skills (bundled, hub-installed, pinned, config-protected, referenced): they are excluded from the pool.',
    '3. Do not archive recently-created or never-used skills without strong evidence; judge overlap on CONTENT, not usage counters.',
    '4. Prefer merging siblings into an existing umbrella; if a source body links its own support files, use mode:"append" or keep it standalone (reference mode cannot re-home links safely unless the rewrite policy allows it).',
    '5. Only nominate names that appear in the candidate pool. A pruning must be a stale candidate. A consolidation source and target must both be in the pool.',
    '',
    `Candidate pool (${input.candidates.length}): ${input.candidates.join(', ') || '(none)'}`,
    `Protected/excluded (never nominate): ${input.protectedNames.join(', ') || '(none)'}`,
    `Prefix clusters: ${clusters.length === 0 ? '(none)' : clusters.map((cluster) => `${cluster.key}: ${cluster.members.join(', ')}`).join(' | ')}`,
    ...(input.boundaries.length === 0 ? [] : ['', ...input.boundaries]),
    '',
    'Return ONLY JSON, no prose, exactly this shape:',
    '{"summary":"<one sentence>","prunings":[{"name":"<stale skill>","reason":"<why>"}],"consolidations":[{"from":"<source>","into":"<umbrella>","mode":"append|reference","reason":"<why merged>"}]}',
    'Use empty arrays when nothing qualifies.',
  ].join('\n')
}
