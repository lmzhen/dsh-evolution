import { describe, expect, it } from 'vitest'
import { MemoryKernel, StoreConflictError } from '../src/kernel/index.ts'
import { createEvolutionRuntime } from '../src/runtime/runtime.ts'

const files = [{ path: 'SKILL.md', text: '# Alpha\n' }]

describe('EvolutionRuntime', () => {
  it('bootstraps the store, registers one operation table and dispatches skill operations', async () => {
    const kernel = new MemoryKernel()
    const runtime = await createEvolutionRuntime(kernel, { now: () => 1_000 })
    expect((await kernel.head()).kind).toBe('ok')
    expect(await runtime.dispatch('skills.list', {})).toEqual({ skills: [] })

    await runtime.skills.create({ name: 'alpha', description: 'Alpha', files }, { opId: 'create' })
    expect(await runtime.dispatch('skills.list', {})).toEqual({
      skills: [{ name: 'alpha', description: 'Alpha', revision: 1, updatedAt: new Date(1_000).toISOString() }],
    })
    expect(await runtime.dispatch('skills.get', { name: 'alpha' })).toMatchObject({
      skill: { name: 'alpha', description: 'Alpha', revision: 1 },
    })
    const projection = runtime.operations.project()
    expect(projection.commands.map(command => command.operation)).toEqual(
      expect.arrayContaining(['skills.list', 'skills.get']),
    )
    expect(projection.fallbacks.map(fallback => fallback.operation)).toEqual(
      expect.arrayContaining(['skills.list', 'skills.get']),
    )
    await runtime.dispose()
    expect((await kernel.head()).kind).toBe('unavailable')
  })

  it('dispatches create, update and undo through the operation table', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel(), { now: () => 1_000 })
    const created = await runtime.dispatch('skills.create', {
      name: 'beta',
      description: 'v1',
      files,
      opId: 'op-create',
    }) as { skill: { revision: number } }
    expect(created.skill.revision).toBe(1)
    const updated = await runtime.dispatch('skills.update', {
      name: 'beta',
      description: 'v2',
      files,
      opId: 'op-update',
    }) as { skill: { revision: number } }
    expect(updated.skill.revision).toBe(2)
    const undone = await runtime.dispatch('skills.undo', {
      name: 'beta',
      toRevision: 1,
      opId: 'op-undo',
    }) as { skill: { revision: number; description: string } }
    expect(undone.skill).toMatchObject({ revision: 3, description: 'v1' })
    await runtime.dispose()
  })

  it('dispatches merge start/status/report through the same operation table', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel(), { now: () => 1_000, newId: () => 'run-1' })
    const started = await runtime.dispatch('merge.start', { kind: 'scan', opId: 'start' }) as { run: { id: string; state: string } }
    expect(started.run).toMatchObject({ id: 'run-1', state: 'running' })
    const status = await runtime.dispatch('merge.status', {}) as { latest: { id: string } }
    expect(status.latest.id).toBe('run-1')
    expect(await runtime.dispatch('merge.queue', {})).toEqual({ entries: [] })
    await runtime.merge.finish('run-1', {
      state: 'succeeded',
      totals: { merged: 1, kept: 0, pending: 0, failed: 0 },
      body: { pairs: [] },
    }, { opId: 'finish' })
    const report = await runtime.dispatch('merge.report', { id: 'run-1' }) as { report: { runId: string }; body: unknown }
    expect(report.report.runId).toBe('run-1')
    expect(report.body).toEqual({ pairs: [] })
    const routed = await runtime.dispatchRoute({ method: 'GET', path: '/merge/report', query: { id: 'run-1' } }) as { report: { runId: string } }
    expect(routed.report.runId).toBe('run-1')
    await runtime.dispose()
  })

  it('dispatches curation create/list/decide/apply through the operation table', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel(), { now: () => 1_000, newId: () => 'c1' })
    const created = await runtime.dispatch('curation.create', { kind: 'skill', title: 'Review', opId: 'create' }) as { item: { id: string; state: string } }
    expect(created.item).toMatchObject({ id: 'c1', state: 'pending' })
    expect(await runtime.dispatch('curation.list', {})).toMatchObject({ items: [{ id: 'c1' }] })
    await runtime.dispatch('curation.decide', { id: 'c1', state: 'approved', opId: 'approve' })
    const applied = await runtime.dispatch('curation.apply', { id: 'c1', opId: 'apply' }) as { item: { state: string } }
    expect(applied.item.state).toBe('applied')
    await runtime.dispose()
  })

  it('exposes activity/memory/usage list operations through the same table', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel(), { now: () => 1_000 })
    expect(await runtime.dispatch('activity.list', {})).toEqual({ events: [] })
    expect(await runtime.dispatch('discovery.list', {})).toEqual({ sessions: [] })
    expect(await runtime.dispatch('memory.list', {})).toEqual({ records: [] })
    expect(await runtime.dispatch('usage.list', {})).toEqual({ records: [] })
    await runtime.activity.append({ kind: 'test' }, { opId: 'event' })
    await runtime.dispatch('memory.create', { title: 'n', body: 'b', opId: 'memory' })
    await runtime.dispatch('usage.increment', { key: 'k', delta: 1, opId: 'usage' })
    expect((await runtime.dispatch('activity.list', {})) as { events: unknown[] }).toMatchObject({ events: [{ kind: 'test' }] })
    expect((await runtime.dispatch('memory.list', {})) as { records: unknown[] }).toMatchObject({ records: [{ title: 'n' }] })
    expect((await runtime.dispatch('usage.list', {})) as { records: unknown[] }).toMatchObject({ records: [{ key: 'k', count: 1 }] })
    await runtime.dispose()
  })

  it('routes platform command groups through the operation table', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel(), { now: () => 1_000 })
    await runtime.skills.create({ name: 'alpha', description: 'Alpha', files }, { opId: 'create' })
    expect(await runtime.dispatchCommand('evolution', 'skills list')).toMatchObject({
      skills: [{ name: 'alpha', description: 'Alpha' }],
    })
    expect(await runtime.dispatchCommand('evolution', 'skills show alpha')).toMatchObject({
      skill: { name: 'alpha', description: 'Alpha' },
    })
    await runtime.dispatchCommand('evolution', 'skills create {"name":"gamma","description":"G","files":[{"path":"SKILL.md","text":"# G"}],"opId":"cmd-create"}')
    await runtime.dispatchCommand('evolution', 'skills create {"name":"delta","description":"D","files":[{"path":"SKILL.md","text":"a  b"}],"opId":"cmd-delta"}')
    const delta = await runtime.skills.get('delta')
    const deltaBody = delta!.manifest.files.find(file => file.path === 'SKILL.md')!.blob
    expect(new TextDecoder().decode(await runtime.kernel.readBlob(deltaBody))).toContain('a  b')
    const listed = await runtime.dispatchCommand('evolution', 'skills list') as { skills: { name: string }[] }
    expect(listed.skills.map(skill => skill.name)).toEqual(expect.arrayContaining(['alpha', 'gamma']))
    await expect(runtime.dispatchCommand('evolution', 'skills show')).rejects.toThrow(/usage: evolution skills show/)
    await runtime.dispose()
  })

  it('routes GET/POST paths through the same operation table', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel(), { now: () => 1_000 })
    await runtime.skills.create({ name: 'alpha', description: 'Alpha', files }, { opId: 'create' })
    expect(await runtime.dispatchRoute({ method: 'GET', path: '/skills/get', query: { name: 'alpha' } })).toMatchObject({
      skill: { name: 'alpha', description: 'Alpha' },
    })
    expect(await runtime.dispatchRoute({ method: 'GET', path: '/skills' })).toMatchObject({
      skills: [{ name: 'alpha' }],
    })
    await runtime.dispose()
  })

  it('does not share idempotency across different operations', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel(), { now: () => 1_000 })
    await runtime.dispatch('skills.create', { name: 'alpha', description: 'Alpha', files, opId: 'same-key' })
    await runtime.dispatch('memory.create', { title: 'note', body: 'body', opId: 'same-key' })
    expect((await runtime.dispatch('skills.list', {})) as { skills: unknown[] }).toMatchObject({ skills: [{ name: 'alpha' }] })
    expect((await runtime.dispatch('memory.list', {})) as { records: unknown[] }).toMatchObject({ records: [{ title: 'note' }] })
    await runtime.dispose()
  })

  it('retries one head conflict before surfacing it', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel())
    let attempts = 0
    runtime.operations.register({
      id: 'test.retry',
      titleKey: 'test.retry.title',
      surfaces: { tool: { name: 'test_retry', group: 'core' } },
      async run() {
        attempts += 1
        if (attempts === 1) throw new StoreConflictError('head moved', { actual: 'a', expected: 'b' })
        return 'ok'
      },
    })
    await expect(runtime.dispatch('test.retry', {})).resolves.toBe('ok')
    expect(attempts).toBe(2)
    await runtime.dispose()
  })

  it('does not replay one opId for a different operation input', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel())
    await runtime.dispatch('skills.create', { name: 'one', description: 'One', files, opId: 'shared' })
    await runtime.dispatch('skills.create', { name: 'two', description: 'Two', files, opId: 'shared' })
    expect((await runtime.skills.list()).map(skill => skill.name)).toEqual(['one', 'two'])
    await runtime.dispose()
  })

  it('rejects operation input that violates the tool schema', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel())
    await expect(runtime.dispatch('skills.create', { name: 'alpha', description: 'A', opId: 'bad' }))
      .rejects.toThrow(/input\.files is required/)
    await runtime.dispose()
  })

  it('uses platform-compatible output schemas (no type arrays)', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel())
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) {
        for (const item of node) walk(item)
        return
      }
      if (typeof node !== 'object' || node === null) return
      const record = node as Record<string, unknown>
      if (Array.isArray(record.type)) throw new Error(`type array in ${JSON.stringify(record)}`)
      for (const value of Object.values(record)) walk(value)
    }
    for (const tool of runtime.operations.project().tools) walk(tool.output)
    await runtime.dispose()
  })

  it('rejects unknown operations', async () => {
    const runtime = await createEvolutionRuntime(new MemoryKernel())
    await expect(runtime.dispatch('skills.missing', {})).rejects.toThrow(/unknown operation/)
  })
})
