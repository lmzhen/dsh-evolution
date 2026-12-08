// @tier fast
/**
 * SYS-G4-R7: merge's own store port. Merge was the last consumer of core's
 * generic scoped-IO bridge; the port now speaks StoreService.query/command
 * directly for merge-state (domain merge), merge/run-meta (mergeMeta) and
 * reports (reports), and keeps the activation guard on a legacy home.
 */
import { describe, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HomeFence, StoreKernel, createStoreService, isStoreV2Active, nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { mergeStoreIoIfV2 } from '../src/store-port.ts'
import { loadMergeState, mergeStatePath } from '../src/state.ts'

async function v2Home(): Promise<{ home: string; io: ReturnType<typeof nodeEvolutionIo>; kernel: StoreKernel; fence: HomeFence }> {
  const home = await tempRoot('dsh-merge-store-port-')
  const io = nodeEvolutionIo()
  await mkdir(join(home, 'state'), { recursive: true })
  await writeFile(join(home, 'state', '.migrated-to-store-v2.json'), '{}\n')
  const fence = new HomeFence({ home })
  const kernel = new StoreKernel({ io, home, fence })
  await kernel.bootstrap({ merge: { text: '' }, mergeMeta: {}, reports: {} })
  return { home, io, kernel, fence }
}

describe('merge store port (SYS-G4-R7)', () => {
  it('reads the ledger through the store surface, not merge-state.json', async () => {
    const { home, io, kernel, fence } = await v2Home()
    await kernel.mutate({ domains: ['merge'], source: 'command', change: () => ({ merge: { text: JSON.stringify({ schemaVersion: 3, rows: [] }) + '\n' } }) })
    const port = mergeStoreIoIfV2(undefined, io, home, fence)
    expect(port).toBeDefined()
    const loaded = await loadMergeState(port!, home)
    expect(loaded.ok).toBe(true)
    expect(loaded.state.rows).toEqual([])
    expect(await io.exists(mergeStatePath(home))).toBe(false)
  })

  it('routes state/run-meta/reports writes through the unified store surface', async () => {
    const { home, io, kernel, fence } = await v2Home()
    const service = createStoreService(kernel)
    const commands: string[] = []
    const recording = {
      query: (commandId: string, domains?: readonly string[]) => {
        commands.push('query:' + commandId)
        return service.query(commandId, domains as never)
      },
      command: (request: Parameters<typeof service.command>[0]) => {
        commands.push('command:' + request.commandId + ':' + request.domains.join(','))
        return service.command(request)
      },
    }
    const port = mergeStoreIoIfV2(undefined, io, home, fence, recording as never)
    expect(port).toBeDefined()
    await port!.writeText(mergeStatePath(home), '{"schemaVersion":3,"rows":[]}\n')
    await port!.writeText(join(home, 'merge', 'run-meta', 'run-1.json'), '{"id":"run-1"}\n')
    await port!.writeText(join(home, 'reports', 'merge-run-1.json'), '{"runId":"run-1"}\n')
    expect(commands).toContain('command:merge.rw:merge')
    expect(commands).toContain('command:merge.rw:mergeMeta')
    expect(commands).toContain('command:reports.rw:reports')
    expect(await port!.readText(join(home, 'reports', 'merge-run-1.json'))).toContain('runId')
    expect(await io.exists(join(home, 'reports', 'merge-run-1.json'))).toBe(false)
  })

  it('keeps a legacy home on the activation guard instead of the store surface', async () => {
    const legacy = await tempRoot('dsh-merge-store-legacy-')
    expect(isStoreV2Active(legacy)).toBe(false)
    expect(mergeStoreIoIfV2(undefined, nodeEvolutionIo(), legacy)).toBeDefined()
  })
})
