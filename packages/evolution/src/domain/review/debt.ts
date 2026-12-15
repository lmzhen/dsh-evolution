/**
 * Per-session debt book store (old `DebtBookStore`): the ONE in-process owner of every session's
 * review-work account (owed debt, outstanding notice window, completion one-shot, due warning).
 * Every mutation is a compare-and-set on the installed book reference, so a concurrent merge can
 * never be lost by a later consume. The durable mirror of `owed` is `ReviewState.pendingDebt`
 * (`meta('review.state:<sid>')`), written through by the service inside the same state
 * transaction that consumes the counters; the book is never read as a second source of that
 * mirror except for the in-memory notice/completion one-shots (old behaviour).
 */
import {
  createDebtBook,
  hasDebt,
  noticeAfter,
  markCompletion as markCompletionBook,
  markDueWarned as markDueWarnedBook,
  mergeDue as mergeDueBook,
  consumeDue,
  rollbackCompletion as rollbackCompletionBook,
  setNotice,
  type DebtBook,
  type NoticeEventKind,
  type NoticeMessage,
  type ReviewDebt,
} from './model.ts'

export class DebtBookStore {
  readonly #books = new Map<string, DebtBook>()

  /** The current account; a session that never owed anything reads the empty book. */
  read(sessionId: string): DebtBook {
    return this.#books.get(sessionId) ?? createDebtBook()
  }

  /** Install a transition result only when the base it was computed from is still installed. */
  update(sessionId: string, applyTransition: (current: DebtBook) => DebtBook): DebtBook {
    for (;;) {
      const installed = this.#books.get(sessionId)
      const current = installed ?? createDebtBook()
      const next = applyTransition(current)
      if (next === current) return current
      if (this.#books.get(sessionId) === installed) {
        this.#books.set(sessionId, next)
        return next
      }
    }
  }

  mergeDue(sessionId: string, debt: ReviewDebt | null | undefined): DebtBook {
    if (!hasDebt(debt)) return this.read(sessionId)
    return this.update(sessionId, (current) => mergeDueBook(current, debt))
  }

  consume(sessionId: string, taken: ReviewDebt): DebtBook {
    if (!hasDebt(taken)) return this.read(sessionId)
    return this.update(sessionId, (current) => consumeDue(current, taken))
  }

  markDueWarned(sessionId: string): DebtBook {
    return this.update(sessionId, markDueWarnedBook)
  }

  settleNotice(sessionId: string): DebtBook {
    return this.update(sessionId, (current) => setNotice(current, undefined))
  }

  /** Fold one inbox notification into the window; `settled` means the tracked notice left the queue. */
  foldNoticeEvent(
    sessionId: string,
    event: { kind: NoticeEventKind; message: NoticeMessage; turn?: number | undefined },
  ): { book: DebtBook; settled: boolean } {
    let settled = false
    const book = this.update(sessionId, (current) => {
      const result = noticeAfter(current.notice, event)
      settled = result.settled
      return setNotice(current, result.notice)
    })
    return { book, settled }
  }

  adoptNotice(sessionId: string, notice: DebtBook['notice']): DebtBook {
    return this.update(sessionId, (current) => setNotice(current, notice))
  }

  markCompletion(sessionId: string): DebtBook {
    return this.update(sessionId, markCompletionBook)
  }

  rollbackCompletion(sessionId: string): DebtBook {
    return this.update(sessionId, rollbackCompletionBook)
  }

  /** Drop every book whose session is gone (bounded-memory sweep). */
  sweepDeadSessions(isAlive: (sessionId: string) => boolean): number {
    let removed = 0
    for (const sessionId of [...this.#books.keys()]) {
      if (!isAlive(sessionId)) {
        this.#books.delete(sessionId)
        removed += 1
      }
    }
    return removed
  }

  size(): number {
    return this.#books.size
  }

  clear(): void {
    this.#books.clear()
  }
}
