import assert from 'node:assert/strict'
import test from 'node:test'
import { MergeService } from '../../src/domain/merge/service.ts'
import { MERGE_STAGE_TOOL_NAME } from '../../src/domain/merge/stage-tool.ts'
import * as mergeRow from '../../src/rows/merge.ts'
import { USER, makeMergeFixture } from './fixture.ts'
import { PAIR, mergedDeployMd, seedDeployScenario } from './scenario.ts'
import type { MergeFixture } from './fixture.ts'

interface RawTool {
  name: string
  execute(args: unknown, exec: unknown): Promise<string>
}

function rowContext(host: unknown, options: { tools?: boolean } = {}): {
  ctx: Record<string, unknown>
  provided: Record<string, unknown>
  disposers: Array<() => void>
  injectedDeps: string[][]
  registered: RawTool[]
  unregistered: string[]
} {
  const provided: Record<string, unknown> = {}
  const disposers: Array<() => void> = []
  const injectedDeps: string[][] = []
  const registered: RawTool[] = []
  const unregistered: string[] = []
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
      return name === 'tools' ? toolsService : undefined
    },
    effect(execute: () => (() => void) | void) {
      const dispose = execute()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
  }
  const ctx = {
    get(name: string) {
      return name === 'evolution' ? host : undefined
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
  }
  return { ctx, provided, disposers, injectedDeps, registered, unregistered }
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

test('merge row assembly: provides the real MergeService as evolutionMerge and registers merge_stage through ctx.inject([tools]); dispose cleans both', async () => {
  assert.equal(mergeRow.name, 'evolution-merge')
  assert.deepEqual(mergeRow.inject, ['evolution'])
  const f = await seedDeployScenario()
  try {
    const harness = rowContext(runtimeHostOf(f))
    mergeRow.apply(harness.ctx as never)
    assert.deepEqual(harness.injectedDeps, [['tools']])
    assert.equal(harness.provided.evolutionMerge instanceof MergeService, true)
    assert.equal(harness.registered.length, 1)
    assert.equal(harness.registered[0]?.name, MERGE_STAGE_TOOL_NAME)
    const service = harness.provided.evolutionMerge as MergeService
    const tool = harness.registered[0] as RawTool
    // real service behind the row: discovery over the DB, honest authoring status
    const status = service.status()
    assert.equal(status.authoring.available, false)
    assert.equal(status.authoring.code, 'NEEDS_LIVE_SESSION')
    const scan = await service.run('merge scan')
    assert.match(scan, /确定性预筛候选 2 对/)
    assert.equal(scan.includes('NEEDS_LIVE_SESSION'), true)
    const needLive = await service.runAuthoring({ actor: { type: 'agent', id: 'row-author' }, origin: 'foreground', pair: PAIR, decision: { shouldMerge: true, mode: 'merge-into-existing', target: 'deploy-service', sources: ['deploy-alpha', 'deploy-beta'], rationale: 'x' }, childId: 'c1' })
    assert.equal(!needLive.ok ? needLive.code : null, 'NEEDS_LIVE_SESSION')
    // the registered merge_stage tool is bound to this row service's stage registry
    const opened = service.openStage({ actor: USER, origin: 'command', pair: PAIR, target: 'deploy-service', mode: 'merge-into-existing' })
    assert.equal(opened.ok, true)
    if (!opened.ok) return
    service.bindStage('row-child', opened.stage, 'author')
    const wrote = JSON.parse(await tool.execute({ op: 'write', path: 'SKILL.md', content: mergedDeployMd() }, { agent: { session: { id: 'row-child' } } })) as Record<string, unknown>
    assert.deepEqual(wrote, { ok: true, value: { path: 'SKILL.md' } })
    const read = JSON.parse(await tool.execute({ op: 'read', area: 'merged', path: 'SKILL.md' }, { agent: { session: { id: 'row-child' } } })) as Record<string, unknown>
    assert.equal(read.ok, true)
    const unbound = JSON.parse(await tool.execute({ op: 'list', area: 'merged' }, {})) as Record<string, unknown>
    assert.equal(unbound.code, 'not-merge-child')
    // dispose runs both effects: stage registry cleared and tool unregistered
    for (const dispose of harness.disposers) dispose()
    assert.equal(service.openStageCount, 0)
    assert.equal(service.stages.snapshot({}).bound, 0)
    assert.deepEqual(harness.unregistered, ['merge_stage'])
  } finally {
    await f.close()
  }
})

test('merge row tolerates a missing tools service (no register, no throw); missing runtime service throws a clear error', async () => {
  const f = await makeMergeFixture()
  try {
    const harness = rowContext(runtimeHostOf(f), { tools: false })
    mergeRow.apply(harness.ctx as never)
    assert.equal(harness.provided.evolutionMerge instanceof MergeService, true)
    assert.deepEqual(harness.injectedDeps, [['tools']])
    assert.equal(harness.registered.length, 0)
    for (const dispose of harness.disposers) dispose()
    // missing evolution host -> runtimeOf throws the documented error
    assert.throws(() => mergeRow.apply({ get: () => undefined, provide: () => undefined } as never), /evolution runtime service is unavailable/)
  } finally {
    await f.close()
  }
})
