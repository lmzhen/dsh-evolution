// @tier pre-tag
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import type { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { createMergeRuntime, pairKey, stageKeyOf, writeStagedFile, type MergeRuntimeDeps, type SkillCard } from '../src/index.ts'
import { readRunMeta } from '../src/domain/run-coordinator.ts'

const BODY = (name: string) => ['---', 'name: ' + name, 'description: fixture', '---', '', '# ' + name, ''].join('\n')
const cards: SkillCard[] = [{ name: 'alpha-skill', description: 'a', body: BODY('alpha-skill'), managed: true }, { name: 'beta-skill', description: 'b', body: BODY('beta-skill'), managed: true }, { name: 'umbrella', description: 'u', body: BODY('umbrella'), managed: true }]
const decision = { should_merge: true, mode: 'merge-into-existing', target: 'umbrella', sources: ['alpha-skill', 'beta-skill'], rationale: 'same' }

it('runs a scan through the runtime registry/channel/commit path', async () => {
  const home = await tempRoot('dsh-merge-runtime-scan-')
  const io = nodeEvolutionIo()
  const registry: MergeRuntimeDeps['registry'] = {
    async begin() { return { id: 'run-1', signal: new AbortController().signal, startedAt: 1 } },
    async stage() {},
    async settle() {},
  }
  const skills = {
    async list() { return cards.map(card => ({ name: card.name, description: card.description, content: card.body })) },
    async read(name: string) { return cards.find(card => card.name === name)?.body ?? null },
    async commitMerge(plan: { sources: string[] }) { return { ok: true, message: 'merged', unitId: 'u-1', archived: plan.sources, mutations: 3 } },
  } as unknown as SkillLibrary
  const stageKey = stageKeyOf('run-1', pairKey('alpha-skill', 'beta-skill'))
  let first = true
  const channel = {
    async open() { return { kind: 'ok' as const, childId: 'child-1', turn: { text: 'standby', stopReason: 'completed' } } },
    async continueTurn() {
      if (first) { first = false; return { kind: 'ok' as const, childId: 'child-1', turn: { text: JSON.stringify(decision), stopReason: 'completed' } } }
      await writeStagedFile(io, home, stageKey, 'SKILL.md', BODY('umbrella'))
      return { kind: 'ok' as const, childId: 'child-1', turn: { text: 'written', stopReason: 'completed' } }
    },
    async dispose() {},
  }
  const deps: MergeRuntimeDeps = {
    io, home, registry, skills, now: () => 200,
    params: { mergeModelsRoot: '', mergeApproval: false, mergeSkippedTtlDays: 0, mergeRunTimeoutMinutes: 0, mergePairTimeoutMinutes: 15 },
    platformWrite: false, channel, parent: {}, allow: [], timeoutMinutes: 0, detached: false,
    unit: {
      async prepare() { return { ok: true as const, prepared: { unitId: 'u-runtime', planDigest: 'd' } } },
      async commit() { return { ok: true as const, evidence: { unitId: 'u-runtime', runId: 'run-1', planDigest: 'd', state: 'complete' as const, target: { before: null, after: BODY('umbrella'), supportDigest: '', created: true }, sources: [{ name: 'alpha-skill', before: BODY('alpha-skill'), after: null, archived: true, absorbedInto: 'umbrella' }, { name: 'beta-skill', before: BODY('beta-skill'), after: null, archived: true, absorbedInto: 'umbrella' }], mutations: 2, at: 1 } } },
      async verify() { return null },
      async rollback() { return { ok: false as const, code: 'unit-committed' as const, message: 'no' } },
      async cancel() { return { ok: false, phase: 'none' as const } },
    } as never,
    cards: async () => cards,
    screeningForRun: async () => [{ a: 'alpha-skill', b: 'beta-skill' }],
  }
  const result = await createMergeRuntime(deps).execute({ verb: 'scan' })
  expect(result.ok, result.text).toBe(true)
  expect(result.text).toContain('merged 1')
})

it('returns an accepted run id when detached is enabled', async () => {
  const home = await tempRoot('dsh-merge-runtime-detached-')
  const io = nodeEvolutionIo()
  const deps: MergeRuntimeDeps = {
    io, home, now: () => 1,
    registry: { async begin() { return { id: 'run-det', signal: new AbortController().signal, startedAt: 1 } }, async stage() {}, async settle() {} },
    skills: {} as SkillLibrary,
    params: { mergeModelsRoot: '', mergeApproval: false, mergeSkippedTtlDays: 0, mergeRunTimeoutMinutes: 0, mergePairTimeoutMinutes: 15 },
    platformWrite: false, parent: {}, allow: [], timeoutMinutes: 0, detached: true,
    channel: { open: async () => ({ kind: 'unavailable', code: 'x', reason: 'x' }), continueTurn: async () => ({ kind: 'unavailable', code: 'x', reason: 'x' }), dispose: async () => {} },
    cards: async () => [], screeningForRun: async () => [],
  }
  const result = await createMergeRuntime(deps).execute({ verb: 'scan' })
  // The detached run finishes after execute() returns; let it write its meta
  // before test teardown removes the temp home, or it would log a false ENOENT.
  let meta = await readRunMeta(io, home, 'run-det')
  for (let attempt = 0; attempt < 100 && (meta === null || meta.phase === 'running'); attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 20))
    meta = await readRunMeta(io, home, 'run-det')
  }
  expect(meta).not.toBeNull()
  expect(meta?.phase).not.toBe('running')
  expect(result.ok).toBe(true)
  expect(result.text).toContain('已启动：run-det')
  expect(result.text).toContain('作用域：family-managed')
  expect(result.text).toContain('无 per-run 上限')
})
