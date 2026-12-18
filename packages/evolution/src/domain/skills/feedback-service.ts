/**
 * FeedbackService: skill_manage `feedback` action (28 §6.4 / §6.6). Negative feedback is recorded
 * as one `feedback.recorded` event + the feedback-owned `feedback_warn`/`feedback_count` pair on
 * the skill's usage row, inside one B `feedback.record` state transaction. Skill bytes are never
 * written; `reviewText`/health/curator read the pair via usage.
 */
import { randomUUID } from 'node:crypto'
import { EvolutionError, type ErrorCode } from '../../shared/errors.ts'
import type { Actor } from '../../kernel/plan.ts'
import type { HomeKernel } from '../../kernel/home.ts'
import type { EventRecord } from '../../kernel/read.ts'
import { graphemeCount } from '../text-metrics.ts'
import type { ConfigPort } from '../policy/ports.ts'
import { isSkillName } from './skill-identity.ts'
import { feedbackWarnThresholdOf } from './health/health-model.ts'
import { foldFeedbackEvent, readEventPages } from './feedback-fold.ts'

export const FEEDBACK_PROBLEMS = ['wrong', 'outdated', 'incomplete', 'unsafe'] as const
export type FeedbackProblem = (typeof FEEDBACK_PROBLEMS)[number]
export const MAX_FEEDBACK_NOTES = 10
export const MAX_FEEDBACK_NOTE_GRAPHEMES = 20

export interface FeedbackPayload {
  skillId: string
  problem: FeedbackProblem
  note?: string
  source: string
  at: number
  feedbackId: string
}

export interface FeedbackRecordView {
  skillId: string
  positive: number
  negative: number
  lastNote?: string
  lastAt?: number
  notes: Array<{ at: number; note: string }>
}

export interface FeedbackQuality {
  skillId: string
  score: number | null
  warn: boolean
  positive: number
  negative: number
  lastNote?: string
}

export interface FeedbackRecordInput {
  skillId: string
  problem: unknown
  note?: unknown
  source?: unknown
  actor: Actor
  /** Explicitly rejected (old rating argument); never accepted. */
  rating?: unknown
}

export interface FeedbackRecordResult {
  ok: true
  feedbackId: string
  at: number
  txId: string
  rev: number
  quality: FeedbackQuality
}

export interface FeedbackServiceOptions {
  config?: ConfigPort | undefined
  now?: (() => number) | undefined
  warnThreshold?: number | undefined
}

function feedbackError(code: string, params: Record<string, unknown>): EvolutionError {
  return new EvolutionError(code as ErrorCode, params)
}

function normalizeProblem(raw: unknown): FeedbackProblem {
  if (typeof raw !== 'string' || !(FEEDBACK_PROBLEMS as readonly string[]).includes(raw)) {
    throw feedbackError('PLAN_INVALID', { reason: 'args-problem', problem: typeof raw === 'string' ? raw : null })
  }
  return raw as FeedbackProblem
}

function normalizeSource(raw: unknown): string {
  if (raw === undefined || raw === null) return 'skill'
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 64) throw feedbackError('PLAN_INVALID', { reason: 'args-source' })
  return raw
}

function normalizeNote(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'string') throw feedbackError('PLAN_INVALID', { reason: 'args-note' })
  const note = raw.trim()
  if (note === '') return undefined
  const count = graphemeCount(note)
  if (count > MAX_FEEDBACK_NOTE_GRAPHEMES) throw feedbackError('MEMORY_NOTE_TOO_LONG', { limit: MAX_FEEDBACK_NOTE_GRAPHEMES, value: count, unit: 'graphemes' })
  return note
}

function foldEvents(events: readonly EventRecord[]): Map<string, FeedbackRecordView> {
  const bySkill = new Map<string, FeedbackRecordView>()
  const folded = new Map<string, { positive: number; negative: number; lastNote?: string; notes?: Array<{ at: number; note: string }>; lastAt?: number }>()
  for (const event of events) foldFeedbackEvent(folded, event, { strict: true, problems: FEEDBACK_PROBLEMS, maxNotes: MAX_FEEDBACK_NOTES })
  for (const [skillId, record] of folded) {
    bySkill.set(skillId, { skillId, positive: record.positive, negative: record.negative, notes: record.notes ?? [], ...(record.lastNote === undefined ? {} : { lastNote: record.lastNote }), ...(record.lastAt === undefined ? {} : { lastAt: record.lastAt }) })
  }
  return bySkill
}

export class FeedbackService {
  readonly #home: Pick<HomeKernel, 'read' | 'state'>
  readonly #config: ConfigPort | undefined
  readonly #now: () => number
  readonly #threshold: number

  constructor(home: Pick<HomeKernel, 'read' | 'state'>, opts: FeedbackServiceOptions = {}) {
    this.#home = home
    this.#config = opts.config
    this.#now = opts.now ?? (() => Date.now())
    this.#threshold = feedbackWarnThresholdOf(opts.warnThreshold ?? opts.config?.get<unknown>('review.analyzers.feedback.qualityWarnThreshold'))
  }

  get threshold(): number { return this.#threshold }

  #enabled(): boolean {
    return this.#config?.get<unknown>('review.analyzers.feedback.enabled') !== false
  }

  #events(): EventRecord[] {
    // S4-03: feedback.recorded and migrated feedback are paged to the oldest event; filtering
    // legacy.record by legacyType prevents unrelated activity/hard-cap events from squeezing it.
    return this.#home.read((rd) => {
      const readAll = (query: { types: string[]; legacyType?: string }): EventRecord[] => readEventPages(rd, query, { onError: 'throw' }).events
      return [...readAll({ types: ['feedback.recorded'] }), ...readAll({ types: ['legacy.record'], legacyType: 'feedback' })].sort((a, b) => a.seq - b.seq)
    })
  }

  #usageRecord(skillId: string): { rev: number | null; meta: Record<string, unknown> } | null {
    return this.#home.read((rd) => {
      const row = rd.getUsage({ prefix: 'skill:' }).find((entry) => entry.key === `skill:${skillId}` && entry.window === 'all')
      if (row === undefined) return null
      const meta = typeof row.meta === 'object' && row.meta !== null && !Array.isArray(row.meta) ? row.meta as Record<string, unknown> : {}
      return { rev: row.updatedRev ?? null, meta }
    })
  }

  /** Bounded per-skill aggregate: negative count + the newest ≤10 notes. */
  aggregate(skillId?: string): FeedbackRecordView[] {
    const folded = foldEvents(this.#events())
    const rows = skillId === undefined ? [...folded.values()] : [folded.get(skillId) ?? { skillId, positive: 0, negative: 0, notes: [] }]
    return rows.sort((a, b) => a.skillId.localeCompare(b.skillId))
  }

  /** Feedback-owned `feedback_score`/`feedback_warn` pair (old threshold/default −0.25). */
  quality(skillId: string): FeedbackQuality {
    const rec = this.aggregate(skillId)[0]!
    const total = rec.positive + rec.negative
    if (total === 0) {
      const u = this.#usageRecord(skillId)
      if (u !== null && typeof u.meta.feedback_warn === 'boolean') {
        return {
          skillId,
          score: typeof u.meta.feedback_score === 'number' ? u.meta.feedback_score : null,
          warn: u.meta.feedback_warn,
          positive: 0,
          negative: typeof u.meta.feedback_count === 'number' ? u.meta.feedback_count : 0,
          ...(typeof u.meta.feedback_last_note === 'string' ? { lastNote: u.meta.feedback_last_note } : {}),
        }
      }
    }
    const score = total === 0 ? null : (rec.positive - rec.negative) / total
    return {
      skillId,
      score,
      warn: score !== null && score < this.#threshold,
      positive: rec.positive,
      negative: rec.negative,
      ...(rec.lastNote === undefined ? {} : { lastNote: rec.lastNote }),
    }
  }

  /** Bulk quality view over one event read (avoids re-scanning events per skill). */
  qualityRows(): FeedbackQuality[] {
    return this.aggregate().map((record) => {
      const total = record.positive + record.negative
      if (total === 0) return this.quality(record.skillId)
      const score = (record.positive - record.negative) / total
      return {
        skillId: record.skillId, score, warn: score < this.#threshold, positive: record.positive, negative: record.negative,
        ...(record.lastNote === undefined ? {} : { lastNote: record.lastNote }),
      }
    })
  }

  /** Record one negative feedback event (B tx via home.state); never writes skill bytes. */
  async record(input: FeedbackRecordInput): Promise<FeedbackRecordResult> {
    if (input.rating !== undefined) throw feedbackError('PLAN_INVALID', { reason: 'args-rating-removed' })
    const problem = normalizeProblem(input.problem)
    if (!isSkillName(input.skillId)) throw feedbackError('PLAN_INVALID', { reason: 'args-name' })
    const note = normalizeNote(input.note)
    const source = normalizeSource(input.source)
    if (!this.#enabled()) throw feedbackError('FEEDBACK_UNAVAILABLE', {})
    const now = this.#now()
    const feedbackId = `fb-${randomUUID()}`
    const existing = this.#usageRecord(input.skillId)
    const prior = existing?.meta ?? {}
    const total = this.aggregate(input.skillId)[0]!
    const nextCount = Math.max(typeof prior.feedback_count === 'number' && Number.isFinite(prior.feedback_count) ? prior.feedback_count : 0, total.negative) + 1
    const score = (total.positive - nextCount) / (total.positive + nextCount)
    const payload: FeedbackPayload = { skillId: input.skillId, problem, ...(note === undefined ? {} : { note }), source, at: now, feedbackId }
    const meta = {
      ...prior,
      feedback_warn: score < this.#threshold,
      feedback_score: score,
      feedback_count: nextCount,
      feedback_last_at: now,
      feedback_last_problem: problem,
      ...(note === undefined ? {} : { feedback_last_note: note }),
    }
    const receipt = await this.#home.state({
      kind: 'feedback.record',
      actor: input.actor,
      events: [{ type: 'feedback.recorded', payload: payload as unknown as Record<string, unknown> }],
      usage: [{ key: `skill:${input.skillId}`, window: 'all', ...(existing === null ? { expectRev: null } : { expectRev: existing.rev }), meta }],
    })
    return { ok: true, feedbackId, at: now, txId: receipt.txId, rev: receipt.rev, quality: this.quality(input.skillId) }
  }
}
