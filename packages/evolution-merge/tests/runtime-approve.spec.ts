import { seedRow } from './support/seed-row.ts'
// @tier pre-tag
import { expect, it, vi } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import type { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { mergeStatePath } from '../src/state.ts'

it('SYS-G8-PRECHECK: approve validates against ONE ledger snapshot — the precheck does not re-read it', async () => {
  // DCR-26 / P1-11: the runtime precheck loaded the full ledger twice (once for
  // the candidate, once for the busy-target/revision table) and the approve body
  // loaded it a third time. The table is now pure over ONE snapshot passed down;
  // the CAS inside approvePending still re-reads under its own transaction.
  // The read count is the observable: a protected target fails the precheck
  // before any run starts, so exactly one state read may happen.
  const home = await tempRoot('dsh-merge-approve-precheck-')
  const io = nodeEvolutionIo()
  const key = pairKey('alpha-skill', 'beta-skill')
  const row: MergeRow = { id: rowIdOf(key), pairKey: key, a: 'alpha-skill', b: 'beta-skill', state: 'pending', queue: 'pending', decision, runId: 'parent-run', createdAt: 'x', updatedAt: 'x' }
  await seedRow(io, home, row)
  let stateReads = 0
  const counted = {
    ...io,
    async readText(path: string) {
      if (path === mergeStatePath(home)) stateReads += 1
      return await io.readText(path)
    },
  }
  const protectedCards = cards.map(card => card.name === 'umbrella' ? { ...card, protectedBy: 'curator' } : card)
  const registry: MergeRuntimeDeps['registry'] = { async begin() { throw new Error('no run may start for a precheck refusal') }, async stage() {}, async settle() {} } as never
  const deps: MergeRuntimeDeps = {
    io: counted as never, home, registry, skills: {} as never, now: () => 200,
    params: { mergeModelsRoot: '', mergeApproval: true, mergeSkippedTtlDays: 0, mergeRunTimeoutMinutes: 0, mergePairTimeoutMinutes: 15 },
    platformWrite: false,
    channel: { open: async () => ({ kind: 'unavailable' as const, code: 'x', reason: 'x' }), continueTurn: async () => ({ kind: 'unavailable' as const, code: 'x', reason: 'x' }), dispose: async () => {} },
    parent: {}, allow: [], timeoutMinutes: 0, cards: async () => protectedCards, screeningForRun: async () => [],
  }
  const result = await createMergeRuntime(deps).execute({ verb: 'approve', id: row.id })
  expect(result.ok).toBe(false)
  expect(result.code).toBe('target-protected')
  expect(result.text).toContain('受保护')
  expect(stateReads, 'the approve precheck must consume one snapshot, not re-read the ledger').toBe(1)
})

import { createMergeRuntime, loadMergeState, pairKey, rowIdOf, stageKeyOf, writeStagedFile, type MergeRuntimeDeps, type MergeRow, type SkillCard } from '../src/index.ts'

const BODY = (name: string) => ['---', 'name: ' + name, 'description: fixture', '---', '', '# ' + name, ''].join('\n')
const cards: SkillCard[] = [{ name: 'alpha-skill', description: 'a', body: BODY('alpha-skill'), managed: true }, { name: 'beta-skill', description: 'b', body: BODY('beta-skill'), managed: true }, { name: 'umbrella', description: 'u', body: BODY('umbrella'), managed: true }]
const decision = { shouldMerge: true, mode: 'merge-into-existing' as const, target: 'umbrella', sources: ['alpha-skill', 'beta-skill'], rationale: 'same' }

it('approves a pending row through a new child and drops it after commit', { timeout: 90_000 }, async () => {
  const home = await tempRoot('dsh-merge-runtime-approve-')
  const io = nodeEvolutionIo()
  const key = pairKey('alpha-skill', 'beta-skill')
  const row: MergeRow = { id: rowIdOf(key), pairKey: key, a: 'alpha-skill', b: 'beta-skill', state: 'pending', queue: 'pending', decision, runId: 'parent-run', createdAt: 'x', updatedAt: 'x' }
  await seedRow(io, home, row)
  const registry: MergeRuntimeDeps['registry'] = {
    async begin() { return { id: 'run-1', signal: new AbortController().signal, startedAt: 1 } },
    async stage() {},
    async settle() {},
  }
  const skills = {
    async list() { return cards },
    async read(name: string) { return cards.find(card => card.name === name)?.body ?? null },
    async commitMerge(plan: { sources: string[] }) { return { ok: true, message: 'merged', unitId: 'u-1', archived: plan.sources, mutations: 3 } },
  } as unknown as SkillLibrary
  const stageKey = stageKeyOf(row.id, key)
  const channel = {
    async open() { return { kind: 'ok' as const, childId: 'child-2', turn: { text: 'standby', stopReason: 'completed' } } },
    async continueTurn() { await writeStagedFile(io, home, stageKey, 'SKILL.md', BODY('umbrella')); return { kind: 'ok' as const, childId: 'child-2', turn: { text: 'written', stopReason: 'completed' } } },
    async dispose() {},
  }
  const deps: MergeRuntimeDeps = {
    io, home, registry, skills, now: () => 200,
    params: { mergeModelsRoot: '', mergeApproval: true, mergeSkippedTtlDays: 0, mergeRunTimeoutMinutes: 0, mergePairTimeoutMinutes: 15 },
    platformWrite: false, channel, parent: {}, allow: [], timeoutMinutes: 0,
    unit: {
      async prepare() { return { ok: true as const, prepared: { unitId: 'u-1', planDigest: 'd' } } },
      async commit() { return { ok: true as const, evidence: { unitId: 'u-1', runId: 'run-1', planDigest: 'd', state: 'complete' as const, target: { before: null, after: BODY('umbrella'), supportDigest: '', created: false }, sources: [{ name: 'alpha-skill', before: BODY('alpha-skill'), after: null, archived: true, absorbedInto: 'umbrella' }, { name: 'beta-skill', before: BODY('beta-skill'), after: null, archived: true, absorbedInto: 'umbrella' }], mutations: 3, at: 1 } } },
      async verify() { return null },
      async rollback() { return { ok: false as const, code: 'unit-committed' as const, message: 'no' } },
      async cancel() { return { ok: false, phase: 'none' as const } },
    } as never,
    cards: async () => cards, screeningForRun: async () => [],
  }
  const result = await createMergeRuntime(deps).execute({ verb: 'approve', id: row.id })
  expect(result.ok, result.text).toBe(true)
  expect(result.text).toContain('已启动')
  expect(result.text).toContain('作用域：单条 pending 行')
  await vi.waitFor(async () => expect((await loadMergeState(io, home)).state.rows).toEqual([]), { timeout: 60_000, interval: 20 })
})
