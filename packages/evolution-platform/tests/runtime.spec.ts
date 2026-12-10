// @tier ci-only
import { describe, expect, it, vi } from 'vitest'
import { onEvent, emitEvent } from '../src/events.ts'
import { advisoryFailures, spawnAdvisory } from '../src/advisory.ts'
import type { Context } from '@deepseek-ai/cordis'

function fakeCtx() {
  const listeners = new Map<string, (...args: unknown[]) => unknown>()
  const warn = vi.fn()
  const ctx = {
    logger: { warn },
    on: (name: string, listener: (...args: unknown[]) => unknown) => {
      listeners.set(name, listener)
      return () => listeners.delete(name)
    },
    emit: (name: string, ...args: unknown[]) => { listeners.get(name)?.(...args) },
  }
  return { ctx: ctx as unknown as Context, listeners, warn }
}

describe('C2 event runtime boundaries', () => {
  it('onEvent catches a synchronous handler throw under advisory', () => {
    const { ctx, listeners, warn } = fakeCtx()
    onEvent(ctx, 'demo/sync', 'emit', () => { throw new Error('sync boom') }, 'advisory')
    expect(() => listeners.get('demo/sync')?.()).not.toThrow()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('sync boom'))
  })

  it('onEvent catches a rejected handler promise instead of leaking it', async () => {
    const { ctx, listeners, warn } = fakeCtx()
    onEvent(ctx, 'demo/async', 'emit', async () => { throw new Error('async boom') }, 'advisory')
    const result = listeners.get('demo/async')?.()
    await expect(result as Promise<unknown>).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('async boom'))
  })

  it('emitEvent isolates a synchronous listener throw from the producer', () => {
    const { ctx, listeners, warn } = fakeCtx()
    listeners.set('demo/producer', () => { throw new Error('listener boom') })
    expect(() => emitEvent(ctx, 'demo/producer')).not.toThrow()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('listener boom'))
  })

  it('waterfall required policy rethrows the handler failure', () => {
    const { ctx, listeners } = fakeCtx()
    onEvent(ctx, 'demo/waterfall', 'waterfall', () => { throw new Error('waterfall boom') }, 'required')
    expect(() => listeners.get('demo/waterfall')?.()).toThrow('waterfall boom')
  })

  it('waterfall default policy is required and rethrows', () => {
    const { ctx, listeners } = fakeCtx()
    onEvent(ctx, 'demo/waterfall-default', 'waterfall', () => { throw new Error('default boom') })
    expect(() => listeners.get('demo/waterfall-default')?.()).toThrow('default boom')
  })

  it('spawnAdvisory counts failures for diagnostics', async () => {
    const { ctx } = fakeCtx()
    spawnAdvisory(ctx, 'demo/count', async () => { throw new Error('count boom') })
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(advisoryFailures(ctx, 'demo/count')).toBe(1)
  })

  it('spawnAdvisory never leaks an unhandled rejection and logs it', async () => {
    const { ctx, warn } = fakeCtx()
    spawnAdvisory(ctx, 'demo/advisory', async () => { throw new Error('advisory boom') })
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('advisory boom'))
  })
})
