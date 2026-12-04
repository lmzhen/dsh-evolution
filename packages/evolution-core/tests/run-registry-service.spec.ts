// @tier fast
import { describe, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { nodeEvolutionIo } from '../src/io.ts'
import { emptyRunIndex, runStorePortIfV2 } from '../src/run-registry.ts'
import { STATE_V2_MIGRATION_MARKER } from '../src/state/constants.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

describe('run registry surface adapter', () => {
  it('uses the mounted evolutionStore commands for read and write', async () => {
    const home = await tempRoot('dsh-run-service-')
    await mkdir(join(home, 'state'), { recursive: true })
    await writeFile(join(home, 'state', STATE_V2_MIGRATION_MARKER), '{}\n')
    const calls: string[] = []
    const fake = {
      query: async (commandId: string) => {
        calls.push('query:' + commandId)
        return { snapshot: { domains: { runs: emptyRunIndex() } } }
      },
      transact: async (domain: string, codec: { decode: (value: unknown) => unknown }, change: (current: unknown) => unknown) => {
        calls.push('transact:' + domain)
        await change(codec.decode(undefined))
      },
    }
    const port = runStorePortIfV2({ get: () => fake }, nodeEvolutionIo(), home)
    expect(await port?.read()).toEqual(emptyRunIndex())
    await port?.write(current => ({ ...(current ?? emptyRunIndex()), runs: [] }))
    expect(calls).toEqual(['query:maintain.status', 'transact:runs'])
  })

  it('resolves the service per operation so an HMR replacement is not frozen', async () => {
    const home = await tempRoot('dsh-run-service-hmr-')
    await mkdir(join(home, 'state'), { recursive: true })
    await writeFile(join(home, 'state', STATE_V2_MIGRATION_MARKER), '{}\n')
    const calls: string[] = []
    const fake = (label: string) => ({
      query: async (commandId: string) => {
        calls.push(label + ':query:' + commandId)
        return { snapshot: { domains: { runs: emptyRunIndex() } } }
      },
      transact: async (domain: string, codec: { decode: (value: unknown) => unknown }, change: (current: unknown) => unknown) => {
        calls.push(label + ':transact:' + domain)
        await change(codec.decode(undefined))
      },
    })
    let current = fake('first')
    const port = runStorePortIfV2({ get: () => current }, nodeEvolutionIo(), home)
    await port?.read()
    current = fake('second')
    await port?.read()
    await port?.write(index => index ?? emptyRunIndex())
    expect(calls).toEqual(['first:query:maintain.status', 'second:query:maintain.status', 'second:transact:runs'])
  })

  it('S3b-2: fails loud when v2 is active but the store service is not mounted', async () => {
    const home = await tempRoot('dsh-run-service-absent-')
    await mkdir(join(home, 'state'), { recursive: true })
    await writeFile(join(home, 'state', STATE_V2_MIGRATION_MARKER), '{}\n')
    const port = runStorePortIfV2({ get: () => undefined }, nodeEvolutionIo(), home)
    await expect(port?.read()).rejects.toThrow(/evolutionStore service is required/)
    await expect(port?.write(() => emptyRunIndex())).rejects.toThrow(/evolutionStore service is required/)
  })
})
