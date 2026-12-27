import assert from 'node:assert/strict'
import test from 'node:test'
import { MergeService } from '../../src/domain/merge/service.ts'

import * as mergeRow from '../../src/rows/merge.ts'
import { USER, makeMergeFixture } from './fixture.ts'
import { MERGED_RUNBOOKS, PAIR, mergedDeployMd, seedDeployScenario } from './scenario.ts'
import type { MergeFixture } from './fixture.ts'
import { createEventBus, createFakeSubmitPlatform } from '../_support/task-fixtures.ts'

interface RawTool {
  name: string
  execute(args: unknown, exec: unknown): Promise<string>
}

function rowContext(host: unknown, options: { tools?: boolean; services?: Record<string, unknown>; bus?: ReturnType<typeof createEventBus> } = {}): {
  ctx: Record<string, unknown>
  provided: Record<string, unknown>
  disposers: Array<() => void>
  injectedDeps: string[][]
  registered: RawTool[]
  unregistered: string[]
  emit(name: string, payload: unknown): void
} {
  const provided: Record<string, unknown> = {}
  const disposers: Array<() => void> = []
  const injectedDeps: string[][] = []
  const registered: RawTool[] = []
  const unregistered: string[] = []
  const bus = options.bus ?? createEventBus()
  const toolsService = options.tools === false ? undefined : {
    register(tool: unknown) {
      const raw = tool as RawTool
      assert.equal(typeof raw.name, 'string')
      registered.push(raw)
      return () => {
        unregistered.push(raw.name)
      }
    },
  }
  const scope = {
    get(name: string) {
      return name === 'tools' ? toolsService : options.services?.[name]
    },
    effect(execute: () => (() => void) | void) {
      const dispose = execute()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
  }
  const ctx = {
    get(name: string) {
      return name === 'evolution' ? host : options.services?.[name]
    },
    provide(name: string, value: unknown) {
      provided[name] = value
      return value
    },
    effect(execute: () => (() => void) | void) {
      const dispose = execute()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    inject(deps: string[], callback: (scope: unknown) => void) {
      injectedDeps.push(deps)
      callback(scope)
      return undefined
    },
    on(name: string, listener: (payload: unknown) => void, options?: { readonly global?: boolean }) {
      return bus.subscribe(name, listener, options)
    },
  }
  return { ctx, provided, disposers, injectedDeps, registered, unregistered, emit: (name, payload) => bus.emit(name, payload) }
}

function runtimeHostOf(f: MergeFixture): Record<string, unknown> {
  return {
    home: f.home,
    paths: f.paths,
    config: f.host.config,
    diagnostics: f.host.diagnostics,
    confirm: f.host.confirm,
    now: f.host.now,
    history: f.history,
  }
}

test('merge row assembly: provides MergeService and registers no model tool (DCR-12)', async () => {
  assert.equal(mergeRow.name, 'evolution-merge')
  assert.deepEqual(mergeRow.inject, ['evolution'])
  const f = await seedDeployScenario()
  try {
    const harness = rowContext(runtimeHostOf(f))
    mergeRow.apply(harness.ctx as never)
    assert.deepEqual(harness.injectedDeps, [])
    assert.equal(harness.provided.evolutionMerge instanceof MergeService, true)
    assert.equal(harness.registered.length, 0)
    const service = harness.provided.evolutionMerge as MergeService
    const status = service.status()
    assert.equal(status.authoring.available, false)
    assert.equal(status.authoring.code, 'NEEDS_LIVE_SESSION')
    const scan = await service.run('merge scan')
    assert.match(scan, /确定性预筛候选 2 对/)
    const needLive = await service.runAuthoring({ actor: { type: 'agent', id: 'row-author' }, origin: 'foreground', pair: PAIR, decision: { shouldMerge: true, mode: 'merge-into-existing', target: 'deploy-service', sources: ['deploy-alpha', 'deploy-beta'], rationale: 'x' }, childId: 'c1' })
    assert.equal(!needLive.ok ? needLive.code : null, 'NEEDS_LIVE_SESSION')
    const opened = service.openStage({ actor: USER, origin: 'command', pair: PAIR, target: 'deploy-service', mode: 'merge-into-existing' })
    assert.equal(opened.ok, true)
    for (const dispose of harness.disposers) dispose()
    assert.deepEqual(harness.unregistered, [])
  } finally {
    await f.close()
  }
})
test('merge row runs merge.author through platform subagent and stages one Proposal', async () => {
  const f = await seedDeployScenario()
  try {
    const bus = createEventBus()
    const platform = createFakeSubmitPlatform({
      parentId: 'child-1', emit: bus.emit,
      autoSubmit: () => ({ target: 'deploy-service', content: mergedDeployMd(), sources: ['deploy-alpha', 'deploy-beta'], supportFiles: [...MERGED_RUNBOOKS] }),
    })
    const services: Record<string, unknown> = { agents: platform.agents, subagents: platform.subagents }
    const harness = rowContext(runtimeHostOf(f), { services, bus })
    mergeRow.apply(harness.ctx as never)
    const service = harness.provided.evolutionMerge as MergeService
    const text = await service.run('pair deploy-alpha deploy-beta --target deploy-service --mode merge-into-existing', { agent: { session: { id: 'child-1' } } })
    assert.ok(text.includes('已生成待批合并 Proposal'), text)
    assert.equal(platform.activations.length, 1)
    assert.equal(platform.activations[0]!.spec.provider, 'spawn')
    assert.equal(platform.activations[0]!.spec.delivery, 'caller')
    const pending = f.home.read((reader) => reader.listProposals({ status: 'pending' }))
    assert.equal(pending.length, 1)
    assert.equal(pending[0]?.kind, 'merge')
    for (const dispose of harness.disposers) dispose()
  } finally {
    await f.close()
  }
})

test('merge row registers no tools and missing runtime service throws a clear error (DCR-12)', async () => {
  const f = await makeMergeFixture()
  try {
    const harness = rowContext(runtimeHostOf(f), { tools: false })
    mergeRow.apply(harness.ctx as never)
    assert.equal(harness.provided.evolutionMerge instanceof MergeService, true)
    assert.deepEqual(harness.injectedDeps, [])
    assert.equal(harness.registered.length, 0)
    for (const dispose of harness.disposers) dispose()
    // missing evolution host -> runtimeOf throws the documented error
    assert.throws(() => mergeRow.apply({ get: () => undefined, provide: () => undefined } as never), /evolution runtime service is unavailable/)
  } finally {
    await f.close()
  }
})

test('WP8 merge row aux rejection happens before any Proposal is staged', async () => {
  const f = await seedDeployScenario()
  try {
    const bus = createEventBus()
    const platform = createFakeSubmitPlatform({
      parentId: 'child-1', emit: bus.emit,
      autoSubmit: () => ({ target: 'deploy-service', content: mergedDeployMd(), sources: ['deploy-alpha', 'deploy-beta'], supportFiles: [...MERGED_RUNBOOKS] }),
    })
    const services: Record<string, unknown> = {
      agents: platform.agents,
      subagents: platform.subagents,
      llm: { async *stream() { yield { type: 'text-delta', index: 0, text: '{"ok":false,"reason":"draft misses required target content"}' }; yield { type: 'finish', reason: { kind: 'stop' } } } },
    }
    const host = runtimeHostOf(f) as { config: { get<T>(key: string): T } } & Record<string, unknown>
    const original = host.config
    host.config = { get<T>(key: string): T { if (key === 'curator.curatorProvider') return 'mock' as T; if (key === 'curator.curatorModel') return 'mock' as T; return original.get<T>(key) } }
    const harness = rowContext(host, { services, bus })
    mergeRow.apply(harness.ctx as never)
    const service = harness.provided.evolutionMerge as MergeService
    const text = await service.run('pair deploy-alpha deploy-beta --target deploy-service --mode merge-into-existing', { agent: { session: { id: 'child-1' } } })
    assert.ok(text.includes('AUX_REJECTED'), text)
    assert.equal(f.home.read((reader) => reader.listProposals({ status: 'pending' })).length, 0)
    assert.equal(f.home.read((reader) => reader.listProposals()).length, 0)
    for (const dispose of harness.disposers) dispose()
  } finally { await f.close() }
})

test('WP6 merge row reports aux availability from late-provided llm without re-applying the row', async () => {
  const f = await seedDeployScenario()
  try {
    const services: Record<string, unknown> = {}
    const harness = rowContext(runtimeHostOf(f), { services })
    mergeRow.apply(harness.ctx as never)
    const service = harness.provided.evolutionMerge as MergeService
    assert.equal(service.status().screening.auxModel.available, false)
    services.llm = { async *stream() { yield { type: 'text-delta', index: 0, text: '{"ok":true,"reason":""}' }; yield { type: 'finish', reason: { kind: 'stop' } } } }
    assert.equal(service.status().screening.auxModel.available, true, 'late llm provide is visible on the next status read')
    for (const dispose of harness.disposers) dispose()
  } finally { await f.close() }
})
