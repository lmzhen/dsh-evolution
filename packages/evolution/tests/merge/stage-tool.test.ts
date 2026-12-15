import assert from 'node:assert/strict'
import test from 'node:test'
import { MergeStageRegistry, childIdOf, type MergeStageContext } from '../../src/domain/merge/stage.ts'
import { MERGE_STAGE_TOOL_NAME, createMergeStageTool, stageOperation } from '../../src/domain/merge/stage-tool.ts'
import { USER } from './fixture.ts'
import { ALPHA_RUNBOOK, PAIR, mergedDeployMd, seedDeployScenario } from './scenario.ts'

function parseJson(text: string): Record<string, unknown> {
  const value: unknown = JSON.parse(text)
  assert.equal(typeof value, 'object')
  assert.notEqual(value, null)
  return value as Record<string, unknown>
}

test('merge_stage raw tool definition matches the platform ToolDefinition contract shape (name/description/parameters/output/execute)', () => {
  const tool = createMergeStageTool({ registry: new MergeStageRegistry() })
  assert.equal(tool.name, 'merge_stage')
  assert.equal(tool.name, MERGE_STAGE_TOOL_NAME)
  assert.equal(typeof tool.description, 'string')
  assert.ok(tool.description.length > 20)
  assert.equal(tool.parameters.type, 'object')
  assert.deepEqual(tool.parameters.required, ['op'])
  assert.deepEqual(tool.parameters.properties.op?.enum, ['list', 'read', 'write', 'copy'])
  assert.deepEqual(tool.parameters.properties.area?.enum, ['sources', 'merged'])
  for (const key of ['path', 'source', 'content', 'from', 'to']) assert.equal(tool.parameters.properties[key]?.type, 'string', `parameter ${key}`)
  for (const spec of Object.values(tool.parameters.properties)) {
    assert.equal(spec.type, 'string')
    if (spec.enum !== undefined) assert.equal(spec.enum.every((value) => typeof value === 'string'), true)
  }
  assert.equal(tool.parameters.required.every((name) => Object.hasOwn(tool.parameters.properties, name)), true)
  assert.deepEqual(tool.output.schema, { type: 'string' })
  assert.deepEqual(tool.output.render({}, '{"ok":true}'), [{ type: 'text', text: '{"ok":true}' }])
  assert.deepEqual(tool.output.render({}, 42), [{ type: 'text', text: '42' }])
  assert.equal(typeof tool.execute, 'function')
})

test('stage tool: only the bound merge child resolves; unbound calls return not-merge-child (+ diagnostic names only); writes are author-phase only', async () => {
  const f = await seedDeployScenario()
  try {
    const opened = f.merge.openStage({ actor: USER, origin: 'command', pair: PAIR, target: 'deploy-service', mode: 'merge-into-existing' })
    assert.equal(opened.ok, true)
    if (!opened.ok) return
    f.merge.bindStage('child-1', opened.stage, 'author')
    f.merge.bindStage('child-decide', opened.stage, 'decide')
    const tool = createMergeStageTool({ registry: f.merge.stages, diagnose: (exec) => f.merge.stages.snapshot(exec) })
    const exec = (child: string): unknown => ({ agent: { session: { id: child } } })
    // unbound caller: refused with a diagnostic that names only ids/counts
    const stranger = parseJson(await tool.execute({ op: 'list', area: 'merged' }, exec('stranger')))
    assert.equal(stranger.ok, false)
    assert.equal(stranger.code, 'not-merge-child')
    assert.equal(String(stranger.message).includes('active merge child'), true)
    assert.deepEqual(stranger.diagnostic, { childId: 'stranger', bound: 2, authors: 1 })
    const noAgent = parseJson(await tool.execute({ op: 'list', area: 'merged' }, {}))
    assert.equal(noAgent.code, 'not-merge-child')
    assert.deepEqual(noAgent.diagnostic, { bound: 2, authors: 1 })
    // missing agent helper: no diagnostic key when no diagnose hook is supplied
    const bareTool = createMergeStageTool({ registry: f.merge.stages })
    const bare = parseJson(await bareTool.execute({ op: 'read', area: 'sources', source: 'deploy-alpha', path: 'SKILL.md' }, {}))
    assert.equal(bare.code, 'not-merge-child')
    assert.equal(Object.hasOwn(bare, 'diagnostic'), false)
    // bound author child: list/read sources, write/copy merged
    const listed = parseJson(await tool.execute({ op: 'list', area: 'sources', source: 'deploy-service' }, exec('child-1')))
    assert.deepEqual(listed, { ok: true, value: ['SKILL.md', 'references'] })
    const read = parseJson(await tool.execute({ op: 'read', area: 'sources', source: 'deploy-alpha', path: 'references/alpha-runbook.md' }, exec('child-1')))
    assert.deepEqual(read, { ok: true, value: ALPHA_RUNBOOK })
    const write = parseJson(await tool.execute({ op: 'write', path: 'SKILL.md', content: mergedDeployMd() }, exec('child-1')))
    assert.deepEqual(write, { ok: true, value: { path: 'SKILL.md' } })
    const copy = parseJson(await tool.execute({ op: 'copy', source: 'deploy-alpha', from: 'references/alpha-runbook.md', to: 'references/alpha-runbook.md' }, exec('child-1')))
    assert.deepEqual(copy, { ok: true, value: { path: 'references/alpha-runbook.md' } })
    const merged = parseJson(await tool.execute({ op: 'list', area: 'merged' }, exec('child-1')))
    assert.deepEqual(merged, { ok: true, value: ['SKILL.md', 'references'] })
    // second child id shape (agent.sessionId) resolves the same binding
    const viaSessionId = parseJson(await tool.execute({ op: 'read', area: 'merged', path: 'SKILL.md' }, { agent: { sessionId: 'child-1' } }))
    assert.equal(viaSessionId.ok, true)
    // decide-phase binding: list/read allowed, write/copy refused with code 'phase'
    const decideRead = parseJson(await tool.execute({ op: 'read', area: 'sources', source: 'deploy-alpha', path: 'SKILL.md' }, exec('child-decide')))
    assert.equal(decideRead.ok, true)
    const decideWrite = parseJson(await tool.execute({ op: 'write', path: 'SKILL.md', content: 'x' }, exec('child-decide')))
    assert.equal(decideWrite.code, 'phase')
    const decideCopy = parseJson(await tool.execute({ op: 'copy', source: 'deploy-alpha', from: 'SKILL.md', to: 'SKILL.md' }, exec('child-decide')))
    assert.equal(decideCopy.code, 'phase')
    // operations errors surface through the tool JSON (io / not-found / bad-path)
    const missing = parseJson(await tool.execute({ op: 'read', area: 'merged', path: 'nope.md' }, exec('child-1')))
    assert.deepEqual(missing, { ok: false, code: 'not-found', message: 'read: not found' })
    const badSource = parseJson(await tool.execute({ op: 'read', area: 'sources', source: 'nope', path: 'SKILL.md' }, exec('child-1')))
    assert.deepEqual(badSource, { ok: false, code: 'io', message: 'read: source is not in the staging manifest: nope' })
    const escape = parseJson(await tool.execute({ op: 'write', path: '../escape.md', content: 'x' }, exec('child-1')))
    assert.deepEqual(escape, { ok: false, code: 'io', message: 'unsafe staged path: ../escape.md' })
    const badShape = parseJson(await tool.execute({ op: 'delete', path: 'x' }, exec('child-1')))
    assert.deepEqual(badShape, { ok: false, code: 'bad-path', message: 'op must be list/read/write/copy' })
  } finally {
    await f.close()
  }
})

test('stage operation shape validation returns bad-path errors mirroring the old tool messages', () => {
  const shape = (args: unknown): { code?: string; message?: string } => {
    const result = stageOperation(args)
    assert.equal('ok' in result, true)
    return result as { code?: string; message?: string }
  }
  assert.equal(shape({}).message, 'op must be list/read/write/copy')
  assert.equal(shape({ op: 'nope' }).message, 'op must be list/read/write/copy')
  assert.equal(shape({ op: 'list', area: 'other' }).message, 'list.area must be sources or merged')
  assert.equal(shape({ op: 'read', area: 'other', path: 'x' }).message, 'read.area must be sources or merged')
  assert.equal(shape({ op: 'read', area: 'merged' }).message, 'read.path is required')
  assert.equal(shape({ op: 'write', path: '' }).message, 'write.path is required')
  assert.equal(shape({ op: 'write', path: 'x' }).message, 'write.content must be a string')
  assert.equal(shape({ op: 'copy', source: 'a', from: 'b' }).message, 'copy requires source/from/to')
  assert.equal(shape(null).code, 'bad-path')
  assert.deepEqual(stageOperation({ op: 'list', area: 'sources', source: 'a', path: 'references' }), { op: 'list', area: 'sources', path: 'references', source: 'a' })
  assert.deepEqual(stageOperation({ op: 'read', area: 'merged', path: 'SKILL.md' }), { op: 'read', area: 'merged', path: 'SKILL.md' })
  assert.deepEqual(stageOperation({ op: 'write', path: 'SKILL.md', content: 'x' }), { op: 'write', path: 'SKILL.md', content: 'x' })
  assert.deepEqual(stageOperation({ op: 'copy', source: 'a', from: 'b', to: 'c' }), { op: 'copy', source: 'a', from: 'b', to: 'c' })
})

test('childIdOf / MergeStageRegistry: rc.2 exec shape, bindings per child, diagnostic snapshot, clear', () => {
  assert.equal(childIdOf({ agent: { session: { id: 'c1' } } }), 'c1')
  assert.equal(childIdOf({ agent: { sessionId: 'c2' } }), 'c2')
  assert.equal(childIdOf({ agent: { session: { id: 7 }, sessionId: 'c3' } }), 'c3')
  assert.equal(childIdOf({ agent: {} }), undefined)
  assert.equal(childIdOf({}), undefined)
  assert.equal(childIdOf(null), undefined)
  assert.equal(childIdOf('c4'), undefined)
  const registry = new MergeStageRegistry()
  const ctx = (runId: string, phase: MergeStageContext['phase']): Omit<MergeStageContext, 'childId'> => ({ runId, phase })
  const fakeStage = (runId: string): Parameters<MergeStageRegistry['bind']>[2] => ({ runId, pairKey: 'a\u0000b', rowId: 'mr_0000000', pair: { a: 'a', b: 'b' }, target: 't', mode: 'create-umbrella', targetExisted: false, sourceNames: ['a', 'b'], readOnly: new Map(), merged: new Map() })
  registry.bind('c1', ctx('run_1', 'author'), fakeStage('run_1'))
  registry.bind('c2', ctx('run_2', 'decide'), fakeStage('run_2'))
  assert.equal(registry.resolve({ agent: { session: { id: 'c1' } } })?.ctx.phase, 'author')
  assert.equal(registry.resolve({ agent: { session: { id: 'c2' } } })?.stage.runId, 'run_2')
  assert.equal(registry.resolve({ agent: { session: { id: 'c3' } } }), undefined)
  assert.deepEqual(registry.snapshot({ agent: { session: { id: 'c1' } } }), { childId: 'c1', bound: 2, authors: 1 })
  assert.deepEqual(registry.snapshot({}), { bound: 2, authors: 1 })
  registry.unbind('c1')
  assert.equal(registry.resolve({ agent: { session: { id: 'c1' } } }), undefined)
  assert.equal(registry.snapshot({}).bound, 1)
  registry.clear()
  assert.equal(registry.snapshot({}).bound, 0)
  assert.throws(() => registry.bind('', ctx('run_3', 'author'), fakeStage('run_3')))
})
