/**
 * Durable background-job debts (S3d).
 *
 * A failed/timed-out job must survive a process restart as debt, not as a log
 * line. This is the book over the store's `jobDebts` domain; it is deliberately
 * separate from Jobs (which only produces the debt) so the execution gate stays
 * storage-agnostic.
 *
 * @module @deepseek-ai/dsh-evolution-core/job-debts
 */

import type { JobDebt } from './jobs.ts'
import type { StoreService } from './store/service.ts'
import type { DomainCodec } from './store/service.ts'

/** One persisted debt with its retry counter. */
export interface JobDebtRecord {
  readonly kind: string
  readonly key: string
  readonly status: 'failed' | 'timeout'
  readonly message: string
  readonly attempts: number
  readonly updatedAt: number
}

type Book = readonly JobDebtRecord[]

const bookCodec: DomainCodec<Book> = {
  decode: value => Array.isArray(value) ? value as Book : [],
  encode: value => value,
}

const same = (record: JobDebtRecord, kind: string, key: string): boolean => record.kind === kind && record.key === key

/**
 * Read/write the durable debt book.
 * A job that succeeds again clears its key; other keys stay until retried.
 */
export class JobDebtBook {
  /**
   * @param service - the one store service; the book never opens its own kernel.
   * @param now - clock seam for deterministic tests.
   */
  constructor(private readonly service: StoreService, private readonly now: () => number = Date.now) {}

  /** Upsert one debt, incrementing attempts when the same job fails again. */
  async record(debt: JobDebt): Promise<void> {
    await this.service.transact('jobDebts', bookCodec, current => {
      const previous = current.find(record => same(record, debt.kind, debt.key))
      const next: JobDebtRecord = {
        kind: debt.kind,
        key: debt.key,
        status: debt.status,
        message: debt.message,
        attempts: (previous?.attempts ?? 0) + 1,
        updatedAt: this.now(),
      }
      return [...current.filter(record => !same(record, debt.kind, debt.key)), next]
    })
  }

  /** A successful retry clears the debt for that job. */
  async clear(kind: string, key: string): Promise<void> {
    await this.service.transact('jobDebts', bookCodec, current => {
      const next = current.filter(record => !same(record, kind, key))
      return next.length === current.length ? null : next
    })
  }

  /** Current debts, oldest update first. */
  async list(): Promise<readonly JobDebtRecord[]> {
    return (await this.service.read('jobDebts', bookCodec)).value
  }
}
