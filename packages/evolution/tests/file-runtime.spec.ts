import { describe, expect, it } from 'vitest'
import { MemoryFs, type FencePort } from '../src/kernel/index.ts'
import { createFileEvolutionRuntime } from '../src/runtime/runtime.ts'

const noFence: FencePort = { run: async body => await body() }

describe('file-backed runtime', () => {
  it('composes FileKernel + domains and survives reopen', async () => {
    const fs = new MemoryFs()
    const first = await createFileEvolutionRuntime(fs, '/home/evolution', noFence, { now: () => 1_000 })
    await first.skills.create({ name: 'alpha', description: 'Alpha', files: [{ path: 'SKILL.md', text: '# Alpha\n' }] }, { opId: 'create' })
    expect(await first.dispatch('skills.list', {})).toMatchObject({ skills: [{ name: 'alpha' }] })
    await first.dispose()

    const second = await createFileEvolutionRuntime(fs, '/home/evolution', noFence, { now: () => 2_000 })
    expect(await second.dispatch('skills.list', {})).toMatchObject({ skills: [{ name: 'alpha' }] })
    await second.dispose()
  })

  it('keeps live skill blobs through reopen + GC after codec registration', async () => {
    const fs = new MemoryFs()
    const first = await createFileEvolutionRuntime(fs, '/home/evolution', noFence, { now: () => 1_000 })
    await first.skills.create({ name: 'alpha', description: 'Alpha', files: [{ path: 'SKILL.md', text: 'skill body' }] }, { opId: 'create' })
    const blob = (await first.skills.get('alpha'))!.manifest.files[0]!.blob
    expect(new TextDecoder().decode(await first.kernel.readBlob(blob))).toContain('skill body')
    await first.dispose()

    const second = await createFileEvolutionRuntime(fs, '/home/evolution', noFence, { now: () => 2_000 })
    const gc = await second.kernel.collectGarbage(1)
    expect(gc.removedCommits).toBeGreaterThan(0)
    expect(new TextDecoder().decode(await second.kernel.readBlob(blob))).toContain('skill body')
    expect(blob.bytes).toBeGreaterThan(0)
    await second.dispose()
  })

  it('marks a running merge run interrupted on reopen', async () => {
    const fs = new MemoryFs()
    const first = await createFileEvolutionRuntime(fs, '/home/evolution', noFence, { now: () => 1_000 })
    await first.merge.startRun({ kind: 'scan' }, { opId: 'start' })
    await first.dispose()
    const second = await createFileEvolutionRuntime(fs, '/home/evolution', noFence, { now: () => 2_000 })
    expect(await second.merge.latest()).toMatchObject({ state: 'failed', stopReason: 'interrupted during converge' })
    await second.merge.startRun({ kind: 'scan' }, { opId: 'start-2' })
    await second.dispose()
    const third = await createFileEvolutionRuntime(fs, '/home/evolution', noFence, { now: () => 3_000 })
    expect(await third.merge.latest()).toMatchObject({ state: 'failed', stopReason: 'interrupted during converge' })
    await third.dispose()
  })

  it('keeps durable idempotency after GC prunes the original commit', async () => {
    const fs = new MemoryFs()
    const first = await createFileEvolutionRuntime(fs, '/home/evolution', noFence, { now: () => 1_000 })
    await first.memory.create({ title: 'one', body: 'body' }, { opId: 'm1' })
    await first.activity.append({ kind: 'after' }, { opId: 'a1' })
    await first.kernel.collectGarbage(1)
    await first.dispose()
    const second = await createFileEvolutionRuntime(fs, '/home/evolution', noFence, { now: () => 2_000 })
    await second.memory.create({ title: 'one', body: 'body' }, { opId: 'm1' })
    expect(await second.memory.list()).toHaveLength(1)
    await second.dispose()
  })
})
