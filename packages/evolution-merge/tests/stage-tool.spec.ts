// @tier pre-tag
import { expect, it } from 'vitest'
import { join } from 'node:path'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { applyStageTool, createStaging, type StageToolContext } from '../src/index.ts'
import { StageToolRegistry } from '../src/stage-tool-registry.ts'

const input = (runId: string) => ({
  runId,
  target: 'umbrella',
  sources: [{ name: 'a', body: 'body-a', files: [{ path: 'references/x.md', content: 'x' }] }],
  promptVersion: 'p1',
  ttlDays: 7,
  now: () => 1000,
})

const author = (childId = 'child-1'): StageToolContext => ({ runId: 'run-1', childId, phase: 'author' })
const decide = (): StageToolContext => ({ runId: 'run-1', childId: 'child-1', phase: 'decide' })

it('binds the child and phase, then reads/writes/copies the staged tree', async () => {
  const home = await tempRoot('dsh-merge-stage-tool-')
  const io = nodeEvolutionIo()
  expect((await createStaging(io, home, input('run-1'))).ok).toBe(true)
  expect(await applyStageTool(io, home, decide(), { op: 'write', path: 'SKILL.md', content: 'x' })).toMatchObject({ ok: false, code: 'phase' })
  expect(await applyStageTool(io, home, author(), { op: 'write', path: 'SKILL.md', content: 'target' })).toMatchObject({ ok: true })
  expect(await applyStageTool(io, home, author(), { op: 'read', area: 'merged', path: 'SKILL.md' })).toMatchObject({ ok: true, value: 'target' })
  expect(await applyStageTool(io, home, author(), { op: 'list', area: 'sources', source: 'a', path: 'references' })).toMatchObject({ ok: true, value: ['x.md'] })
  expect(await applyStageTool(io, home, author(), { op: 'copy', source: 'a', from: 'references/x.md', to: 'references/x.md' })).toMatchObject({ ok: true })
  expect(await applyStageTool(io, home, author(), { op: 'read', area: 'merged', path: 'references/x.md' })).toMatchObject({ ok: true, value: 'x' })
})

it('rejects a traversal target before creating staging (M1-07)', async () => {
  const home = await tempRoot('dsh-merge-stage-target-')
  const io = nodeEvolutionIo()
  const result = await createStaging(io, home, { ...input('run-target'), target: '..\\..\\..\\..\\skills\\pwn' })
  expect(result.ok).toBe(false)
  expect(await io.exists(join(home, 'skills', 'pwn'))).toBe(false)
})

it('rejects a source that is not in the staging manifest (M2-01)', async () => {
  const home = await tempRoot('dsh-merge-stage-source-')
  const io = nodeEvolutionIo()
  expect((await createStaging(io, home, input('run-source'))).ok).toBe(true)
  expect(await applyStageTool(io, home, { ...author(), runId: 'run-source' }, { op: 'read', area: 'sources', source: 'other', path: 'references/x.md' })).toMatchObject({ ok: false, code: 'io' })
  expect(await applyStageTool(io, home, { ...author(), runId: 'run-source' }, { op: 'read', area: 'sources', source: '../a', path: 'references/x.md' })).toMatchObject({ ok: false, code: 'io' })
})

it('does not fall back to a unique author when the exec session is not the bound child', () => {
  const registry = new StageToolRegistry()
  registry.bind('channel-child', author())
  expect(registry.resolve({ agent: { session: { id: 'session-child' } } })).toBeUndefined()
  expect(registry.resolve({ agent: { session: { id: 'channel-child' } } })?.runId).toBe('run-1')
})

it('M1-05: the diagnostic snapshot does not enumerate other bound child ids', () => {
  const registry = new StageToolRegistry()
  registry.bind('child-1', author('child-1'))
  registry.bind('child-2', author('child-2'))
  const snapshot = registry.snapshot({ agent: { session: { id: 'child-1' } } })
  expect(snapshot).not.toHaveProperty('keys')
  expect(JSON.stringify(snapshot)).not.toContain('child-2')
})

it('reports not-found for a missing staged file', async () => {
  const home = await tempRoot('dsh-merge-stage-tool-missing-')
  const io = nodeEvolutionIo()
  expect((await createStaging(io, home, input('run-1'))).ok).toBe(true)
  expect(await applyStageTool(io, home, author(), { op: 'read', area: 'merged', path: 'missing.md' })).toMatchObject({ ok: false, code: 'not-found' })
})
