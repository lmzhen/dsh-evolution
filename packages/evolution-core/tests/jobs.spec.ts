// @tier fast
import { describe, expect, it, vi } from 'vitest'
import { HomeFence } from '../src/home-fence.ts'
import { nodeEvolutionIo } from '../src/io.ts'
import { JobDebtBook } from '../src/job-debts.ts'
import { Jobs } from '../src/jobs.ts'
import { createStoreService } from '../src/store/service.ts'
import { StoreKernel } from '../src/store/store-kernel.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail })
  return { promise, resolve, reject }
}

describe('Jobs (S3c)', () => {
  it('runs one job per kind+key and reports the second as skipped', async () => {
    const jobs = new Jobs()
    const gate = deferred<string>()
    const first = jobs.run('curator', 'home', { run: async () => await gate.promise })
    const second = await jobs.run('curator', 'home', { run: async () => 'second' })
    expect(second).toEqual({ status: 'skipped', reason: 'running' })
    expect(jobs.status()).toHaveLength(1)
    gate.resolve('first')
    expect(await first).toEqual({ status: 'succeeded', value: 'first' })
    expect(jobs.status()).toEqual([])
    const third = await jobs.run('curator', 'home', { run: async () => 'third' })
    expect(third).toEqual({ status: 'succeeded', value: 'third' })
  })

  it('aborts and releases the slot on timeout, so a later run can start', async () => {
    const jobs = new Jobs()
    const timed = await jobs.run('review', 's1', {
      timeoutMs: 20,
      run: async (signal) => await new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      }),
    })
    expect(timed.status).toBe('timeout')
    expect(jobs.status()).toEqual([])
    const after = await jobs.run('review', 's1', { run: async () => 'ok' })
    expect(after).toEqual({ status: 'succeeded', value: 'ok' })
  })

  it('reports a failure and calls the debt sink once; a throwing sink does not change the outcome', async () => {
    const jobs = new Jobs()
    const debts: string[] = []
    const failed = await jobs.run('maintenance', 'home', {
      run: async () => { throw new Error('disk full') },
      onDebt: (debt) => { debts.push(debt.status + ':' + debt.message); throw new Error('sink failed') },
    })
    expect(failed).toMatchObject({ status: 'failed', error: expect.any(Error) })
    expect(debts).toEqual(['failed:disk full'])
    expect(jobs.status()).toEqual([])
  })

  it('keeps the single-flight slot while a timed-out body still runs', async () => {
    const jobs = new Jobs()
    let release!: (value: string) => void
    const body = new Promise<string>((resolve) => { release = resolve })
    const timed = await jobs.run('maintenance', 'home', { timeoutMs: 5, run: () => body })
    expect(timed.status).toBe('timeout')
    // The abort signal was ignored: a second run must NOT start concurrently.
    expect((await jobs.run('maintenance', 'home', { run: async () => 'second' })).status).toBe('skipped')
    release('finally')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect((await jobs.run('maintenance', 'home', { run: async () => 'after' })).status).toBe('succeeded')
  })

  it('owns a cadence, refuses a duplicate, and stops on dispose', async () => {
    vi.useFakeTimers()
    try {
      const jobs = new Jobs()
      let runs = 0
      const stop = jobs.schedule('curator', 'home', {
        intervalMs: 1_000,
        run: async () => { runs += 1 },
      })
      expect(() => jobs.schedule('curator', 'home', { intervalMs: 1_000, run: async () => {} })).toThrow(/duplicate cadence/)
      await vi.advanceTimersByTimeAsync(2_500)
      expect(runs).toBe(2)
      stop()
      await vi.advanceTimersByTimeAsync(2_000)
      expect(runs).toBe(2)
      jobs.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('persists a failed job debt in the store and clears it after success', async () => {
    const home = await tempRoot('dsh-job-debts-')
    const io = nodeEvolutionIo()
    const kernel = new StoreKernel({ io, home, fence: new HomeFence({ home }) })
    await kernel.bootstrap({ jobDebts: [] })
    const book = new JobDebtBook(createStoreService(kernel), () => 123)
    const jobs = new Jobs()
    const outcome = await jobs.run('maintenance', 'home', {
      run: async () => { throw new Error('disk full') },
      onDebt: async (debt) => { await book.record(debt) },
    })
    expect(outcome.status).toBe('failed')
    expect(await book.list()).toEqual([
      { kind: 'maintenance', key: 'home', status: 'failed', message: 'disk full', attempts: 1, updatedAt: 123 },
    ])
    await book.record({ kind: 'maintenance', key: 'home', status: 'failed', message: 'disk full' })
    expect((await book.list())[0]?.attempts).toBe(2)
    await book.clear('maintenance', 'home')
    expect(await book.list()).toEqual([])
  })
})
