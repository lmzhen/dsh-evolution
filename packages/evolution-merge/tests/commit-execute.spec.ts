// @tier pre-tag
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { commitStagedRun, createStaging, pairKey, readCommitReceipt, writeStagedFile } from '../src/index.ts'
import { legacyUnit } from './support/legacy-unit.ts'

function commitWithLegacy(io: any, home: string, runId: string, port: any, options: any) {
  const canonicalRun = options.parentRunId ?? runId
  return commitStagedRun(io, home, runId, port.unit === undefined ? { ...port, unit: legacyUnit(port, canonicalRun, { io, home }) } : port, options)
}

const BODY = (name: string) => ['---', 'name: ' + name, 'description: fixture', '---', '', '# ' + name, ''].join('\n')

const input = (runId: string) => ({
  runId,
  target: 'umbrella',
  mode: 'create-umbrella' as const,
  sources: [{ name: 'a', body: BODY('a'), files: [] }, { name: 'b', body: BODY('b'), files: [] }],
  promptVersion: 'p1',
  ttlDays: 7,
  now: () => 1000,
})

it('commits a staged tree and writes a receipt', async () => {
  const home = await tempRoot('dsh-merge-commit-exec-')
  const io = nodeEvolutionIo()
  expect((await createStaging(io, home, input('run-1'))).ok).toBe(true)
  expect((await writeStagedFile(io, home, 'run-1', 'SKILL.md', BODY('umbrella'))).ok).toBe(true)
  const result = await commitWithLegacy(io, home, 'run-1', {
    async readSkill(name: string) { return name === 'a' ? BODY('a') : name === 'b' ? BODY('b') : null },
    async commitMerge(plan: { target: string }) {
      expect(plan.target).toBe('umbrella')
      return { ok: true, message: 'merged', unitId: 'u-1', archived: ['a', 'b'], mutations: 3 }
    },
  }, { origin: 'foreground', summary: 'merge', now: () => 2000 })
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
  if (!result.ok) return
  expect(result.receipt).toMatchObject({ runId: 'run-1', unitId: 'u-1', target: 'umbrella', create: true, sources: ['a', 'b'], archived: ['a', 'b'] })
  // M2-03: the ledger row for create-umbrella is pairKey(a,b); the unit receipt
  // must carry that same natural key, not pairKey(newTarget,a).
  expect(result.receipt?.pairKey).toBe(pairKey('a', 'b'))
  // P1-12/DCR-36: the unit facts are the ONE durable write; the commit receipt is
  // derived from them at read time (no merge/receipts file is produced).
  expect(await readCommitReceipt(io, home, 'run-1')).toMatchObject({ unitId: 'u-1' })
})


it('commits through the UnitTransaction branch without calling commitMerge', async () => {
  const home = await tempRoot('dsh-merge-commit-unit-')
  const io = nodeEvolutionIo()
  expect((await createStaging(io, home, input('run-1'))).ok).toBe(true)
  expect((await writeStagedFile(io, home, 'run-1', 'SKILL.md', BODY('umbrella'))).ok).toBe(true)
  const unit = {
    async prepare(_plan: { unitId?: string }) { return { ok: true as const, prepared: { unitId: 'u-unit', planDigest: 'd1' } } },
    async commit() { return { ok: true as const, degraded: true, evidence: { unitId: 'u-unit', runId: 'run-1', planDigest: 'd1', state: 'complete' as const, target: { before: null, after: BODY('umbrella'), supportDigest: '', created: true }, sources: [{ name: 'a', before: BODY('a'), after: null, archived: true, absorbedInto: 'umbrella' }, { name: 'b', before: BODY('b'), after: null, archived: true, absorbedInto: 'umbrella' }], mutations: 3, at: 1 } } },
    async verify() { return null },
    async rollback() { return { ok: false as const, code: 'unit-committed' as const, message: 'no' } },
    async cancel() { return { ok: false, phase: 'none' as const } },
  }
  const result = await commitWithLegacy(io, home, 'run-1', {
    async readSkill(name: string) { return name === 'a' ? BODY('a') : name === 'b' ? BODY('b') : null },
    async commitMerge() { throw new Error('old path must not run') },
  }, { origin: 'foreground', summary: 'merge', now: () => 2000, unit: unit as never })
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
  if (!result.ok) return
  expect(result.receipt).toMatchObject({ unitId: 'u-unit', archived: ['a', 'b'], degraded: true })
  expect(result.result.degraded).toBe(true)
})

it('P1-6: prepares the unit under the canonical parent run id, not the stage key', async () => {
  const home = await tempRoot('dsh-merge-commit-parent-')
  const io = nodeEvolutionIo()
  expect((await createStaging(io, home, input('run-1/pairs/abc'))).ok).toBe(true)
  expect((await writeStagedFile(io, home, 'run-1/pairs/abc', 'SKILL.md', BODY('umbrella'))).ok).toBe(true)
  let preparedRunId = ''
  const unit = {
    async prepare(plan: { runId: string; unitId?: string }) { preparedRunId = plan.runId; return { ok: true as const, prepared: { unitId: 'u-parent', planDigest: 'd1' } } },
    async commit() { return { ok: true as const, evidence: { unitId: 'u-parent', runId: 'run-parent', planDigest: 'd1', state: 'complete' as const, target: { before: null, after: BODY('umbrella'), supportDigest: '', created: true }, sources: [{ name: 'a', before: BODY('a'), after: null, archived: true, absorbedInto: 'umbrella' }, { name: 'b', before: BODY('b'), after: null, archived: true, absorbedInto: 'umbrella' }], mutations: 3, at: 1 } } },
    async verify() { return null },
    async rollback() { return { ok: false as const, code: 'unit-committed' as const, message: 'no' } },
    async cancel() { return { ok: false, phase: 'none' as const } },
  }
  const result = await commitWithLegacy(io, home, 'run-1/pairs/abc', {
    async readSkill(name: string) { return name === 'a' ? BODY('a') : name === 'b' ? BODY('b') : null },
    async commitMerge() { throw new Error('old path must not run') },
  }, { origin: 'foreground', summary: 'merge', now: () => 2000, parentRunId: 'run-parent', unit: unit as never })
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
  expect(preparedRunId).toBe('run-parent')
})

it('passes the abort signal to the unit and keeps a landed commit when finalize fails', async () => {
  const home = await tempRoot('dsh-merge-commit-unit-signal-')
  const io = nodeEvolutionIo()
  expect((await createStaging(io, home, input('run-1'))).ok).toBe(true)
  expect((await writeStagedFile(io, home, 'run-1', 'SKILL.md', BODY('umbrella'))).ok).toBe(true)
  const controller = new AbortController()
  let seen: AbortSignal | undefined
  const unit = {
    async prepare() { return { ok: true as const, prepared: { unitId: 'u-signal', planDigest: 'd1' } } },
    async commit(_prepared: unknown, options?: { signal?: AbortSignal }) { seen = options?.signal; return { ok: true as const, evidence: { unitId: 'u-signal', runId: 'run-1', planDigest: 'd1', state: 'complete' as const, target: { before: null, after: BODY('umbrella'), supportDigest: '', created: true }, sources: [{ name: 'a', before: BODY('a'), after: null, archived: true, absorbedInto: 'umbrella' }, { name: 'b', before: BODY('b'), after: null, archived: true, absorbedInto: 'umbrella' }], mutations: 3, at: 1 } } },
    async verify() { return null },
    async rollback() { return { ok: false as const, code: 'unit-committed' as const, message: 'no' } },
    async cancel() { return { ok: false, phase: 'none' as const } },
    async finalize() { return { ok: false as const, code: 'unit-plan-missing' as const, message: 'finalize unavailable' } },
  }
  const result = await commitWithLegacy(io, home, 'run-1', {
    async readSkill(name: string) { return name === 'a' ? BODY('a') : name === 'b' ? BODY('b') : null },
    async commitMerge() { throw new Error('old path must not run') },
  }, { origin: 'foreground', summary: 'merge', now: () => 2000, unit: unit as never, signal: controller.signal })
  expect(seen).toBe(controller.signal)
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
  if (!result.ok) return
  expect(result.warning).toContain('finalize failed')
  // This fake unit keeps its evidence in memory only, so there is no durable fact
  // to derive from; the commit result still carries the projected receipt.
  expect(result.receipt).toMatchObject({ unitId: 'u-signal' })
  expect(await readCommitReceipt(io, home, 'run-1')).toBeNull()
})

it('commit survives a failing journal write', async () => {
  const home = await tempRoot('dsh-merge-commit-journal-fail-')
  const io = nodeEvolutionIo()
  expect((await createStaging(io, home, input('run-1'))).ok).toBe(true)
  expect((await writeStagedFile(io, home, 'run-1', 'SKILL.md', BODY('umbrella'))).ok).toBe(true)
  const flaky = {
    ...io,
    async writeText(path: string, content: string) {
      if (path.includes('journals')) throw new Error('journal disk full')
      await io.writeText(path, content)
    },
  }
  const result = await commitWithLegacy(flaky, home, 'run-1', {
    async readSkill(name: string) { return name === 'a' ? BODY('a') : name === 'b' ? BODY('b') : null },
    async commitMerge() { return { ok: true, message: 'merged', unitId: 'u-1', archived: ['a', 'b'], mutations: 3 } },
  }, { origin: 'foreground', summary: 'merge', now: () => 2000 })
  expect(result.ok, result.ok ? '' : result.message).toBe(true)
  expect(await readCommitReceipt(io, home, 'run-1')).toMatchObject({ unitId: 'u-1' })
})

it('does not write a receipt when commit fails', async () => {
  const home = await tempRoot('dsh-merge-commit-exec-fail-')
  const io = nodeEvolutionIo()
  expect((await createStaging(io, home, input('run-1'))).ok).toBe(true)
  expect((await writeStagedFile(io, home, 'run-1', 'SKILL.md', BODY('umbrella'))).ok).toBe(true)
  const result = await commitWithLegacy(io, home, 'run-1', {
    async readSkill(name: string) { return name === 'a' ? BODY('a') : name === 'b' ? BODY('b') : null },
    async commitMerge() { return { ok: false, message: 'commit refused' } },
  }, { origin: 'foreground', summary: 'merge', now: () => 2000 })
  expect(result.ok).toBe(false)
  expect(await readCommitReceipt(io, home, 'run-1')).toBeNull()
})

it('does not write a receipt when commitMerge throws', async () => {
  const home = await tempRoot('dsh-merge-commit-throw-')
  const io = nodeEvolutionIo()
  expect((await createStaging(io, home, input('run-1'))).ok).toBe(true)
  expect((await writeStagedFile(io, home, 'run-1', 'SKILL.md', BODY('umbrella'))).ok).toBe(true)
  await expect(commitWithLegacy(io, home, 'run-1', {
    async readSkill(name: string) { return name === 'a' ? BODY('a') : name === 'b' ? BODY('b') : null },
    async commitMerge() { throw new Error('commit unknown') },
  }, { origin: 'foreground', summary: 'merge', now: () => 2000 })).rejects.toThrow('commit unknown')
  expect(await readCommitReceipt(io, home, 'run-1')).toBeNull()
})

it('M2-06: a transient unit failure keeps its code instead of becoming commit-failed', async () => {
  const home = await tempRoot('dsh-merge-commit-code-')
  const io = nodeEvolutionIo()
  expect((await createStaging(io, home, input('run-1'))).ok).toBe(true)
  expect((await writeStagedFile(io, home, 'run-1', 'SKILL.md', BODY('umbrella'))).ok).toBe(true)
  const unit = {
    async prepare() { return { ok: true as const, prepared: { unitId: 'u-unit', planDigest: 'd1' } } },
    async commit() { return { ok: false as const, code: 'unit-claim-failed' as const, message: 'target busy' } },
    async verify() { return null }, async rollback() { return { ok: false as const, code: 'unit-committed' as const, message: 'no' } },
    async cancel() { return { ok: false, phase: 'none' as const } },
  }
  const result = await commitWithLegacy(io, home, 'run-1', {
    async readSkill(name: string) { return name === 'a' ? BODY('a') : name === 'b' ? BODY('b') : null },
    async commitMerge() { throw new Error('old path must not run') },
    unit: unit as never,
  }, { origin: 'foreground', summary: 'merge', now: () => 2000, unit: unit as never })
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(result.code).toBe('unit-claim-failed')
})
