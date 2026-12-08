// @tier fast
import { describe, expect, it } from 'vitest'
import {
  DebtBookStore,
  consumeDue,
  createDebtBook,
  debtDomains,
  foldNoticeEvent,
  hasDebt,
  kindOfDebt,
  markCompletion,
  markDueWarned,
  mergeDue,
  orDebt,
  rollbackCompletion,
  setNotice,
  type DebtBook,
} from '../src/debt-book.ts'

const debt = (memory: boolean, skill: boolean): { memory: boolean; skill: boolean } => ({ memory, skill })

describe('SYS-G11-DEBT: one owed value, one OR rule', () => {
  it('orDebt is the single merge formula: commutative, associative, empty is undefined', () => {
    expect(orDebt()).toBeUndefined()
    expect(orDebt(debt(false, false), null, undefined)).toBeUndefined()
    expect(orDebt(debt(true, false), debt(false, true))).toEqual(debt(true, true))
    expect(orDebt(debt(false, true), debt(true, false))).toEqual(debt(true, true))
    expect(orDebt(orDebt(debt(true, false), debt(false, true)), debt(false, false))).toEqual(debt(true, true))
  })

  it('a book starts empty and mergeDue never removes owed work', () => {
    const start = createDebtBook()
    expect(hasDebt(start.owed)).toBe(false)
    const one = mergeDue(start, debt(true, false))
    const two = mergeDue(one, debt(false, true))
    expect(two.owed).toEqual(debt(true, true))
    expect(two.revision).toBe(2)
    // Idempotent: re-merging an already-owed domain does not churn the revision.
    expect(mergeDue(two, debt(true, false))).toBe(two)
    // `false` never erases an owed domain (only consume does).
    expect(mergeDue(two, debt(false, false)).owed).toEqual(debt(true, true))
  })

  it('consumeDue is monotone: only the delivered domain leaves, the rest stays', () => {
    let book = mergeDue(createDebtBook(), debt(true, true))
    book = consumeDue(book, debt(true, false))
    expect(book.owed).toEqual(debt(false, true))
    book = consumeDue(book, debt(false, false))
    expect(book.owed).toEqual(debt(false, true))
    book = consumeDue(book, debt(false, true))
    expect(book.owed).toEqual(debt(false, false))
    expect(book.revision).toBe(3)
  })

  it('kindOfDebt and debtDomains name the delivery in one place', () => {
    expect(kindOfDebt(debt(true, true))).toBe('combined')
    expect(kindOfDebt(debt(true, false))).toBe('memory')
    expect(kindOfDebt(debt(false, true))).toBe('skill')
    expect(kindOfDebt(undefined)).toBeNull()
    expect(debtDomains(debt(true, true))).toEqual(['memory', 'skill'])
    expect(debtDomains(debt(false, true))).toEqual(['skill'])
    expect(debtDomains(debt(false, false))).toEqual([])
  })

  it('the one-shot and the warning are single fields on the same book', () => {
    let book = createDebtBook()
    expect(book.completionFired).toBe(false)
    book = markCompletion(book)
    expect(book.completionFired).toBe(true)
    book = rollbackCompletion(book)
    expect(book.completionFired).toBe(false)
    book = markDueWarned(book)
    expect(book.dueWarned).toBe(true)
    expect(markDueWarned(book)).toBe(book)
  })
})

describe('SYS-G11-DEBT: the store is the ONE owner and a CAS consume loses no newer merge', () => {
  it('a consume computed on a stale snapshot still keeps a debt merged in between (P2-18 class)', () => {
    const store = new DebtBookStore()
    store.mergeDue('s1', debt(true, false))
    const stale = store.read('s1')
    // A newer completed boundary merges another domain while a delivery is pending.
    store.mergeDue('s1', debt(false, true))
    const after = store.consume('s1', debt(true, false))
    expect(after.owed).toEqual(debt(false, true))
    expect(after.revision).toBeGreaterThan(stale.revision)
    // The consumed domain stays consumed once the newer debt is delivered too.
    expect(store.consume('s1', debt(false, true)).owed).toEqual(debt(false, false))
  })

  it('reads the empty book for an unknown session; size/clear cover the dispose path', () => {
    const store = new DebtBookStore()
    expect(store.read('never')).toEqual(createDebtBook())
    expect(store.size()).toBe(0)
    store.mergeDue('s1', debt(true, false))
    store.mergeDue('s2', debt(false, true))
    expect(store.size()).toBe(2)
    store.clear()
    expect(store.size()).toBe(0)
    expect(store.read('s1').owed).toEqual(debt(false, false))
  })

  it('the notice window lives on the same book: inserted adopts, claimed names the turn, discarded settles', () => {
    const store = new DebtBookStore()
    const message = { id: 'm1', source: { kind: 'evolution-review', form: 'notice', summary: 'auto-review:memory' } }
    const inserted = store.foldNoticeEvent('s1', { kind: 'inserted', message })
    expect(inserted.settled).toBe(false)
    expect(inserted.book.notice).toEqual({ messageId: 'm1', turn: null })
    const claimed = store.foldNoticeEvent('s1', { kind: 'claimed', message, turn: 4 })
    expect(claimed.book.notice).toEqual({ messageId: 'm1', turn: 4 })
    const discarded = store.foldNoticeEvent('s1', { kind: 'discarded', message })
    expect(discarded.settled).toBe(true)
    expect(discarded.book.notice).toBeUndefined()
  })

  it('the RESULT notice is never adopted as an outstanding review window (T3-01/A29)', () => {
    const store = new DebtBookStore()
    const result = { id: 'r1', source: { kind: 'evolution-review', form: 'notice', summary: 'self-improvement review finished (memory): completed.' } }
    const folded = store.foldNoticeEvent('s1', { kind: 'inserted', message: result })
    expect(folded.settled).toBe(false)
    expect(folded.book.notice).toBeUndefined()
  })

  it('a settled window can be cleared explicitly (discard path)', () => {
    let book: DebtBook = setNotice(createDebtBook(), { messageId: 'm1', turn: null })
    book = setNotice(book, undefined)
    expect(book.notice).toBeUndefined()
    expect(foldNoticeEvent(book, { kind: 'discarded', message: { id: 'm1', source: { kind: 'evolution-review', form: 'notice' } } }).settled).toBe(true)
  })
})
