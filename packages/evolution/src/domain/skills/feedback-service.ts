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

export const FEEDBACK_PROBLEMS = ['wrong', 'outdated', 'incomplete', 'unsafe'] as const
export type FeedbackProblem = (typeof FEEDBACK_PROBLEMS)[number]
export const MAX_FEEDBACK_NOTES = 10
export const MAX_FEEDBACK_NOTE_GRAPHEMES = 20
export const FEEDBACK_WARN_THRESHOLD = -0.25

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

function payloadOf(ev: EventRecord): FeedbackPayload | null {
  const p = ev.payload
  if (typeof p.skillId !== 'string' || typeof p.problem !== 'string' || typeof p.at !== 'number' || typeof p.feedbackId !== 'string') return null
  if (!(FEEDBACK_PROBLEMS as readonly string[]).includes(p.problem)) return null
  return p as unknown as FeedbackPayload
}

function foldEvents(events: readonly EventRecord[]): Map<string, FeedbackRecordView> {
  const bySkill = new Map<string, FeedbackRecordView>()
  for (const ev of events) {
    let skillId: string
    let positive: boolean
    let note: string | undefined
    let at: number
    const p = payloadOf(ev)
    if (p) {
      skillId = p.skillId
      positive = false
      note = p.note
      at = p.at
    } else {
      // G2 legacy `feedback` events (migrated as `legacy.record`): old payload `{target, kind, rating, note?}`.
      const lp = ev.payload
      if (ev.type !== 'legacy.record' || lp.legacyType !== 'feedback' || lp.kind !== 'skill' || typeof lp.target !== 'string') continue
      if (lp.rating !== 'positive' && lp.rating !== 'negative') continue
      skillId = lp.target
      positive = lp.rating === 'positive'
      note = typeof lp.note === 'string' ? lp.note : undefined
      at = typeof lp.at === 'number' ? lp.at : ev.at
    }
    const rec = bySkill.get(skillId) ?? { skillId, positive: 0, negative: 0, notes: [] }
    if (positive) rec.positive++
    else rec.negative++
    if (typeof note === 'string' && note.length > 0) {
      rec.lastNote = note
      rec.notes.push({ at, note })
      if (rec.notes.length > MAX_FEEDBACK_NOTES) rec.notes.shift()
    }
    if (rec.lastAt === undefined || at >= rec.lastAt) rec.lastAt = at
    bySkill.set(skillId, rec)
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
    this.#threshold = typeof opts.warnThreshold === 'number' && Number.isFinite(opts.warnThreshold) ? opts.warnThreshold : FEEDBACK_WARN_THRESHOLD
  }

  #enabled(): boolean {
    return this.#config?.get<unknown>('review.analyzers.feedback.enabled') !== false
  }

  #events(): EventRecord[] {
    return this.#home.read((rd) => rd.listEvents({ types: ['feedback.recorded', 'legacy.record'], limit: 5000 }))
  }

  #usageRecord(skillId: string): { rev: number | null; meta: Record<string, unknown> } | null {
    return this.#home.read((rd) => {
      const row = rd.getUsage({ prefix: 'skill:' }).find((entry) => entry.key === `skill:${skillId}` && entry.window === 'all')
      if (row === undefined) return null
      const meta = typeof row.meta === 'object' && row.meta !== null && !Array.isArray(row.meta) ? row.meta as Record<string, unknown> : {}
      return { rev: row.updatedRev ?? null, meta }
    })
  }

  /** All recorded feedback in the event retention window, oldest first. */
  list(skillId?: string): FeedbackPayload[] {
    const out: FeedbackPayload[] = []
    for (const ev of this.#events()) {
      const p = payloadOf(ev)
      if (!p) continue
      if (skillId !== undefined && p.skillId !== skillId) continue
      out.push(p)
    }
    return out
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
