// @tier fast
import { describe, expect, it } from 'vitest'
import { emptyRunIndex, createRunStorePort } from '../src/run-registry.ts'

describe('run registry service port', () => {
  it('uses the mounted evolutionStore commands for read and write', async () => {
    const calls: string[] = []
    const fake = {
      read: async (_domain: string) => {
        calls.push('read:runs')
        return { value: emptyRunIndex() }
      },
      transact: async (domain: string, codec: { decode: (value: unknown) => unknown }, change: (current: unknown) => unknown) => {
        calls.push('transact:' + domain)
        await change(codec.decode(undefined))
      },
    }
    const port = createRunStorePort(fake as never)
    expect(await port.read()).toEqual(emptyRunIndex())
    await port.write(current => ({ ...(current ?? emptyRunIndex()), runs: [] }))
    expect(calls).toEqual(['read:runs', 'transact:runs'])
  })
})
