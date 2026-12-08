/**
 * SYS-G11-DEBT (review P1-2): ONE account of the review work a session still owes.
 *
 * Before this module the same fact — "a review is owed at the next completed
 * boundary" — lived in five places: the persisted `ReviewState.pendingDebt`
 * mirror, the in-memory `pendingCadenceReviews` latch, the boundary/delivery
 * local latches, the outstanding-notice window and the completion one-shot.
 * Three hand-written merge formulas (`:870`, `:916-918`, `:978-980` in the old
 * orchestration) read OR-combinations of those sources, and one of them
 * compared latch identity to decide whether a clear was safe.
 *
 * A `DebtBook` is now the single per-session record. `owed` is the only debt
 * value; the persisted `pendingDebt` field is its write-through mirror (see the
 * plugin's `persistDebtMirror`); `notice` is the delivery window and
 * `completionFired` the completion one-shot. `revision` is the optimistic CAS
 * token every transition bumps — the store replaces a book only when the base
 * it read is still the installed one, so a concurrent merge can never be lost
 * by a later consume.
 *
 * Pure transitions only: no IO, no clock, no host. The state machine is
 * `review-notice.ts` for the notice field (one outstanding notice per session).
 * @module @deepseek-ai/dsh-evolution-review/debt-book
 */

import type { ReviewDebt, ReviewKind } from '@deepseek-ai/dsh-evolution-core'
import { noticeAfter, type NoticeEventKind, type NoticeMessage, type ReviewNotice } from './review-notice.ts'

/** The two review domains a debt is measured in. */
export type DebtDomain = 'memory' | 'skill'

/** One session's whole review-work account. */
export interface DebtBook {
  /** Work owed at the next completed boundary. The persisted mirror carries this exact value. */
  readonly owed: ReviewDebt
  /** The one delivered review prompt that has not settled yet (queue-backed window). */
  readonly notice: ReviewNotice | undefined
  /** The completion channel's one-shot for this session. */
  readonly completionFired: boolean
  /** The deferred-cadence "runs at the end of the conversation" warning was already logged. */
  readonly dueWarned: boolean
  /** Optimistic CAS token: bumped by every transition that changes the book. */
  readonly revision: number
}

/** A session that owes nothing and has no window or one-shot set. */
export function createDebtBook(): DebtBook {
  return { owed: { memory: false, skill: false }, notice: undefined, completionFired: false, dueWarned: false, revision: 0 }
}

/** Whether a debt value carries any domain at all. */
export function hasDebt(debt: ReviewDebt | null | undefined): debt is ReviewDebt {
  return debt !== null && debt !== undefined && (debt.memory || debt.skill)
}

/**
 * The ONE OR rule (P1-2): every source that can owe work is combined here, and
 * nowhere else. `a` wins ties; empty input is `undefined`.
 * @param debts - the debt sources visible at this point.
 * @returns the union, or undefined when no domain is owed.
 */
export function orDebt(...debts: ReadonlyArray<ReviewDebt | null | undefined>): ReviewDebt | undefined {
  let memory = false
  let skill = false
  for (const debt of debts) {
    if (debt === null || debt === undefined) continue
    memory = memory || debt.memory
    skill = skill || debt.skill
  }
  return memory || skill ? { memory, skill } : undefined
}

/** The domains one debt covers, in stable memory→skill order. */
export function debtDomains(debt: ReviewDebt | null | undefined): readonly DebtDomain[] {
  if (!hasDebt(debt)) return []
  return [...(debt.memory ? ['memory' as const] : []), ...(debt.skill ? ['skill' as const] : [])]
}

/** The one review kind a combined injection delivers. */
export function kindOfDebt(debt: ReviewDebt | null | undefined): ReviewKind | null {
  if (!hasDebt(debt)) return null
  if (debt.memory && debt.skill) return 'combined'
  return debt.memory ? 'memory' : 'skill'
}

/** Return the book with `next`, unchanged (same reference) when nothing moved. */
function transition(book: DebtBook, next: Omit<DebtBook, 'revision'>): DebtBook {
  const owedSame = next.owed.memory === book.owed.memory && next.owed.skill === book.owed.skill
  const noticeSame = next.notice?.messageId === book.notice?.messageId && next.notice?.turn === book.notice?.turn
  if (owedSame && noticeSame && next.completionFired === book.completionFired && next.dueWarned === book.dueWarned) return book
  return { ...next, revision: book.revision + 1 }
}

/** Add due work (idempotent; OR semantics). */
export function mergeDue(book: DebtBook, debt: ReviewDebt | null | undefined): DebtBook {
  const merged = orDebt(book.owed, debt)
  return transition(book, { ...book, owed: merged ?? { memory: false, skill: false } })
}

/** Consume the domains a delivery/review actually took (monotone: never adds). */
export function consumeDue(book: DebtBook, taken: ReviewDebt): DebtBook {
  const owed = {
    memory: book.owed.memory && !taken.memory,
    skill: book.owed.skill && !taken.skill,
  }
  return transition(book, { ...book, owed })
}

/** Record the one warning that the deferred review waits for the conversation end. */
export function markDueWarned(book: DebtBook): DebtBook {
  return transition(book, { ...book, dueWarned: true })
}

/** Set (or clear) the outstanding notice window. */
export function setNotice(book: DebtBook, notice: ReviewNotice | undefined): DebtBook {
  return transition(book, { ...book, notice })
}

/**
 * Fold one inbox notification into the window (the notice state machine stays
 * in `review-notice.ts`).
 * @returns the book afterwards and whether this event settled the tracked notice.
 */
export function foldNoticeEvent(
  book: DebtBook,
  event: { readonly kind: NoticeEventKind; readonly message: NoticeMessage; readonly turn?: number | undefined },
): { readonly book: DebtBook; readonly settled: boolean } {
  const outcome = noticeAfter(book.notice, event)
  return { book: setNotice(book, outcome.notice), settled: outcome.settled }
}

/** Mark the completion channel consumed. */
export function markCompletion(book: DebtBook): DebtBook {
  return transition(book, { ...book, completionFired: true })
}

/** Roll the completion one-shot back after a refused delivery (never yanks a newer one). */
export function rollbackCompletion(book: DebtBook): DebtBook {
  return transition(book, { ...book, completionFired: false })
}

/**
 * The per-session store: the ONE owner of every review-work account.
 *
 * Every mutation is a compare-and-set on the book reference the caller reads:
 * when another transition replaced the book in between, the loop re-reads and
 * re-applies, so a consume can never clobber a newer merge. Transitions are
 * monotone (merge ORs, consume subtracts), which is what makes the retry safe.
 */
export class DebtBookStore {
  private readonly books = new Map<string, DebtBook>()

  /** The current account; a session that never owed anything reads the empty book. */
  read(sessionId: string): DebtBook {
    return this.books.get(sessionId) ?? createDebtBook()
  }

  /** Install a transition result only when the base it was computed from is still installed. */
  update(sessionId: string, applyTransition: (current: DebtBook) => DebtBook): DebtBook {
    for (;;) {
      const installed = this.books.get(sessionId)
      const current = installed ?? createDebtBook()
      const next = applyTransition(current)
      if (next === current) return current
      // CAS: only install when nobody replaced this session's book since the read.
      if (this.books.get(sessionId) === installed) {
        this.books.set(sessionId, next)
        return next
      }
    }
  }

  /** Add owed work (CAS retry; a concurrent consume keeps the newest value). */
  mergeDue(sessionId: string, debt: ReviewDebt | null | undefined): DebtBook {
    if (!hasDebt(debt)) return this.read(sessionId)
    return this.update(sessionId, current => mergeDue(current, debt))
  }

  /** Consume what a delivery took (CAS retry; a concurrent merge survives). */
  consume(sessionId: string, taken: ReviewDebt): DebtBook {
    if (!hasDebt(taken)) return this.read(sessionId)
    return this.update(sessionId, current => consumeDue(current, taken))
  }

  /** Mark the deferred-cadence warning once for this session. */
  markDueWarned(sessionId: string): DebtBook {
    return this.update(sessionId, markDueWarned)
  }

  /** Drop the outstanding window (settled/discarded). */
  settleNotice(sessionId: string): DebtBook {
    return this.update(sessionId, current => setNotice(current, undefined))
  }

  /** Fold one inbox event into the window. */
  foldNoticeEvent(
    sessionId: string,
    event: { readonly kind: NoticeEventKind; readonly message: NoticeMessage; readonly turn?: number | undefined },
  ): { readonly book: DebtBook; readonly settled: boolean } {
    let settled = false
    const book = this.update(sessionId, current => {
      const result = foldNoticeEvent(current, event)
      settled = result.settled
      return result.book
    })
    return { book, settled }
  }

  /** Adopt a window rebuilt from the durable queue (no revision churn when equal). */
  adoptNotice(sessionId: string, notice: ReviewNotice | undefined): DebtBook {
    return this.update(sessionId, current => setNotice(current, notice))
  }

  /** Consume the completion one-shot. */
  markCompletion(sessionId: string): DebtBook {
    return this.update(sessionId, markCompletion)
  }

  /** Roll the completion one-shot back after a refused delivery. */
  rollbackCompletion(sessionId: string): DebtBook {
    return this.update(sessionId, rollbackCompletion)
  }

  /** Drop every book whose session is gone (the counter-sweep path). */
  sweepDeadSessions(isAlive: (sessionId: string) => boolean): number {
    let removed = 0
    for (const sessionId of [...this.books.keys()]) {
      if (!isAlive(sessionId)) {
        this.books.delete(sessionId)
        removed += 1
      }
    }
    return removed
  }

  /** Sessions holding a non-empty account (diagnostics/tests). */
  size(): number {
    return this.books.size
  }

  /** Drop every account (dispose path). */
  clear(): void {
    this.books.clear()
  }
}
