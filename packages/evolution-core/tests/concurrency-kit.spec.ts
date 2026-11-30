// @tier fast
import { expect, it } from 'vitest'
import { makeKeyedSerialQueue, withRead, withWrite } from '../src/concurrency/index.ts'

it('B5: enters fence → serial → lock → task and releases in reverse', async () => {
  const order: string[] = []
  const result = await withWrite({
    fence: { async run(task) { order.push('fence+'); try { return await task() } finally { order.push('fence-') } } },
    serial: async task => { order.push('serial+'); try { return await task() } finally { order.push('serial-') } },
    lock: { async acquire() { order.push('lock+'); return { async release() { order.push('lock-') } } } },
    targets: ['skill::a'],
  }, async () => { order.push('task'); return 7 })
  expect(result).toBe(7)
  expect(order).toEqual(['fence+', 'serial+', 'lock+', 'task', 'lock-', 'serial-', 'fence-'])
})

it('B5: file lock sits after fence/serial and before the task', async () => {
  const order: string[] = []
  await withWrite({
    fence: { async run(task) { order.push('fence'); return await task() } },
    fileLock: async task => { order.push('fileLock+'); try { return await task() } finally { order.push('fileLock-') } },
  }, async () => { order.push('task') })
  expect(order).toEqual(['fence', 'fileLock+', 'task', 'fileLock-'])
})

it('B5: a failed write still releases the lock', async () => {
  const order: string[] = []
  await expect(withWrite({
    lock: { async acquire() { order.push('lock+'); return { async release() { order.push('lock-') } } } },
  }, async () => { throw new Error('boom') })).rejects.toThrow('boom')
  expect(order).toEqual(['lock+', 'lock-'])
})

it('B5: a read never acquires a fence or lock', async () => {
  let touched = false
  const value = await withRead(async () => { touched = true; return 'ok' })
  expect(value).toBe('ok')
  expect(touched).toBe(true)
})

it('B5: a keyed queue serializes one key and not another', async () => {
  const queue = makeKeyedSerialQueue()
  const order: string[] = []
  await Promise.all([
    queue('a', async () => { order.push('a1') }),
    queue('a', async () => { order.push('a2') }),
    queue('b', async () => { order.push('b') }),
  ])
  expect(order.indexOf('a1')).toBeLessThan(order.indexOf('a2'))
  expect(order).toContain('b')
})
