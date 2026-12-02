// @tier fast
import { describe, expect, it, vi } from 'vitest'
import { Jobs } from '../src/jobs.ts'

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
})
