/** Shared pure fold of feedback.recorded / migrated legacy feedback events (S3-02/S4-03). */
import type { EventRecord, HomeReader } from '../../kernel/read.ts'

export interface EventPageResult {
  events: EventRecord[]
  truncated: boolean
}

/** Read one event family oldest-first with untilSeq pages; callers choose throw vs conservative truncation. */
export function readEventPages(
  reader: Pick<HomeReader, 'listEvents'>,
  query: { types: string[]; legacyType?: string },
  options: { onError?: 'throw' | 'truncate'; limit?: number } = {},
): EventPageResult {
  const limit = options.limit ?? 5000
  const pages: EventRecord[][] = []
  let untilSeq: number | undefined
  try {
    for (;;) {
      const page = reader.listEvents({ ...query, limit, ...(untilSeq === undefined ? {} : { untilSeq }) })
      if (page.length === 0) break
      pages.unshift(page)
      if (page.length < limit) break
      untilSeq = page[0]!.seq
    }
  } catch (error) {
    if (options.onError === 'throw') throw error
    return { events: pages.flat(), truncated: true }
  }
  return { events: pages.flat(), truncated: false }
}

export interface FeedbackFoldStats {
  positive: number
  negative: number
  lastNote?: string
  notes?: Array<{ at: number; note: string }>
  lastAt?: number
}

export interface FeedbackFoldOptions {
  /** Strict service rule: feedback.recorded requires skillId/problem(at)/feedbackId. Health keeps the wider legacy tolerance. */
  strict: boolean
  problems?: readonly string[]
  maxNotes?: number
}

export function foldFeedbackEvent(into: Map<string, FeedbackFoldStats>, event: EventRecord, options: FeedbackFoldOptions): void {
  const p = event.payload
  let skillId: string
  let positive: boolean
  let note: string | undefined
  let at: number | undefined
  if (event.type === 'feedback.recorded') {
    if (options.strict) {
      if (typeof p.skillId !== 'string' || typeof p.problem !== 'string' || typeof p.at !== 'number' || typeof p.feedbackId !== 'string') return
      if (options.problems !== undefined && !options.problems.includes(p.problem)) return
      skillId = p.skillId
      positive = false
      note = typeof p.note === 'string' ? p.note : undefined
      at = p.at
    } else {
      const target = typeof p.skillId === 'string' ? p.skillId : typeof p.target === 'string' ? p.target : null
      if (target === null || target.length === 0) return
      const rating = p.rating === 'positive' || p.rating === 'negative'
        ? p.rating
        : typeof p.problem === 'string' && p.problem.length > 0 ? 'negative' : null
      if (rating === null) return
      skillId = target
      positive = rating === 'positive'
      note = typeof p.note === 'string' ? p.note : undefined
    }
  } else if (event.type === 'legacy.record') {
    if (p.legacyType !== 'feedback' || p.kind !== 'skill' || typeof p.target !== 'string' || p.target.length === 0) return
    if (p.rating !== 'positive' && p.rating !== 'negative') return
    skillId = p.target
    positive = p.rating === 'positive'
    note = typeof p.note === 'string' ? p.note : undefined
    at = typeof p.at === 'number' ? p.at : event.at
  } else {
    return
  }
  const rec = into.get(skillId) ?? { positive: 0, negative: 0, notes: [] }
  if (positive) rec.positive += 1
  else rec.negative += 1
  if (typeof note === 'string' && note.length > 0) {
    rec.lastNote = note
    if (Array.isArray(rec.notes)) {
      rec.notes.push({ at: at ?? event.at, note })
      const max = options.maxNotes ?? Number.POSITIVE_INFINITY
      if (rec.notes.length > max) rec.notes.shift()
    }
  }
  if (at !== undefined && (rec.lastAt === undefined || at >= rec.lastAt)) rec.lastAt = at
  into.set(skillId, rec)
}
