// @tier pre-tag
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { createChannelScanPorts, pairKey, runScan, stageKeyOf, writeStagedFile, type CommitPort, type ConversationChannelLike, type SkillCard } from '../src/index.ts'
import { legacyUnit } from './support/legacy-unit.ts'

const BODY = (name: string) => ['---', 'name: ' + name, 'description: fixture', '---', '', '# ' + name, ''].join('\n')
const cards: SkillCard[] = [{ name: 'alpha-skill', description: 'a', body: BODY('alpha-skill') }, { name: 'beta-skill', description: 'b', body: BODY('beta-skill') }, { name: 'umbrella', description: 'u', body: BODY('umbrella'), managed: true }]
const decision = { should_merge: true, mode: 'merge-into-existing', target: 'umbrella', sources: ['alpha-skill', 'beta-skill'], rationale: 'same' }

function commitPort(): CommitPort {
  const base: CommitPort = {
    async readSkill(name) { return cards.find(card => card.name === name)?.body ?? null },
    async commitMerge(plan) { return { ok: true, message: 'merged', unitId: 'u-1', archived: plan.sources, mutations: 3 } },
  }
  return { ...base, unit: legacyUnit(base) }
}

it('runs scan through channel authoring and commit', async () => {
  const home = await tempRoot('dsh-merge-scan-ports-')
  const io = nodeEvolutionIo()
  const stageKey = stageKeyOf('run-1', pairKey('alpha-skill', 'beta-skill'))
  let disposed = 0
  let first = true
  const phases: string[] = []
  const channel: ConversationChannelLike = {
    async open() { return { kind: 'ok', childId: 'child-1', turn: { text: 'standby', stopReason: 'completed' } } },
    async continueTurn() {
      if (first) {
        first = false
        return { kind: 'ok', childId: 'child-1', turn: { text: JSON.stringify(decision), stopReason: 'completed' } }
      }
      expect((await writeStagedFile(io, home, stageKey, 'SKILL.md', BODY('umbrella'))).ok).toBe(true)
      return { kind: 'ok', childId: 'child-1', turn: { text: 'written', stopReason: 'completed' } }
    },
    async dispose() { disposed += 1 },
  }
  const ports = createChannelScanPorts({
    io, home, runId: 'run-1', cards,
    screening: async () => [{ a: 'alpha-skill', b: 'beta-skill' }],
    channel, parent: {}, allow: [], timeoutMs: 1000, approval: false, commitPort: commitPort(), now: () => 200,
    onChild: context => { phases.push(context.phase) },
  })
  const draft = await runScan({ io, home, now: () => 200, signal: new AbortController().signal, approval: false, ports })
  expect(draft.totals).toEqual({ merged: 1, kept: 0, pending: 0, failed: 0 })
  const bodyBytes = Buffer.byteLength(BODY('umbrella'), 'utf8')
  expect(draft.pairs[0]?.lengths).toEqual({ bodyBytes, fileBytes: 0, totalBytes: bodyBytes })
  expect(disposed).toBe(1)
  expect(phases).toEqual(['decide', 'author'])
})

it('M2-08: dispose releases a round1 child parked for a round2 that will not run', async () => {
  const home = await tempRoot('dsh-merge-scan-dispose-')
  const io = nodeEvolutionIo()
  let disposed = 0
  const channel: ConversationChannelLike = {
    async open() { return { kind: 'ok', childId: 'child-1', turn: { text: 'standby', stopReason: 'completed' } } },
    async continueTurn() { return { kind: 'ok', childId: 'child-1', turn: { text: JSON.stringify(decision), stopReason: 'completed' } } },
    async dispose() { disposed += 1 },
  }
  const ports = createChannelScanPorts({
    io, home, runId: 'run-1', cards,
    screening: async () => [{ a: 'alpha-skill', b: 'beta-skill' }],
    channel, parent: {}, allow: [], timeoutMs: 1000, approval: false, commitPort: commitPort(), now: () => 200,
  })
  const round1 = await ports.round1({ a: 'alpha-skill', b: 'beta-skill' }, new AbortController().signal)
  expect(round1.kind).toBe('merge')
  await ports.dispose?.()
  expect(disposed).toBe(1)
})
