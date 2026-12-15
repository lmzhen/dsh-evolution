import assert from 'node:assert/strict'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { InMemoryReadLedger } from '../../src/kernel/home.ts'
import { EvolutionError } from '../../src/shared/errors.ts'
import {
  actorClass, derivedInput, inputRef, isForeground, isModelActor, mergeInputs, recordWriteObserved,
  requireEvidence, pathsForResource, memoryResource, memoryPath, skillResource, skillPath, supportResource,
  supportPath, historyResource, txResource,
} from '../../src/domain/policy/read-ledger.ts'
import {
  assertProtection, markerNameFor, protectionDecision, readProtection, type Protection,
} from '../../src/domain/policy/protection.ts'

const H1 = sha256Hex('one')
const H2 = sha256Hex('two')

function codeOf(fn: () => unknown): string {
  try {
    fn()
    return 'NO_ERROR'
  } catch (e) {
    return e instanceof EvolutionError ? e.code : `NON_EVOLUTION:${(e as Error).message}`
  }
}

function fakeReader(markers: Record<string, boolean>, fail = false) {
  return {
    listPaths(q: { prefix?: string; kind?: string }) {
      if (fail) throw new Error('boom')
      return Object.entries(markers).filter(([p]) => !q.prefix || p.startsWith(q.prefix)).map(([p, deleted]) => ({ path: p, deleted: !deleted }))
    },
  }
}

test('read-ledger: resource names, actor classes and foreground classification', () => {
  assert.equal(skillResource('demo'), 'skill:demo')
  assert.equal(supportResource('demo', 'references/a.md'), 'support:demo:references/a.md')
  assert.equal(memoryResource('MEMORY.md'), 'memory:MEMORY.md')
  assert.equal(historyResource('demo'), 'history:demo')
  assert.equal(txResource('tx1'), 'tx:tx1')
  assert.equal(skillPath('demo'), 'skills/demo/SKILL.md')
  assert.equal(supportPath('demo', 'scripts/x.sh'), 'skills/demo/scripts/x.sh')
  assert.equal(memoryPath('USER.md'), 'memory/USER.md')
  assert.equal(actorClass({ type: 'session', id: 's' }), 'model')
  assert.equal(actorClass({ type: 'agent', id: 'a' }), 'model')
  assert.equal(actorClass({ type: 'user', id: 'u' }), 'user')
  assert.equal(actorClass({ type: 'system' }), 'system')
  assert.equal(isModelActor({ type: 'agent', id: 'review:1' }), true)
  assert.equal(isModelActor({ type: 'user' }), false)
  assert.equal(isForeground({ type: 'session', id: 's' }, 'foreground'), true)
  assert.equal(isForeground({ type: 'agent', id: 'a' }, 'background_review'), false)
  assert.equal(isForeground({ type: 'user' }), true)
  assert.equal(isForeground({ type: 'system' }), false)
  assert.equal(isForeground({ type: 'agent', id: 'sub' }), false)
  assert.equal(isForeground({ type: 'session', id: 's' }, 'command'), false)
  assert.equal(isForeground({ type: 'session', id: 's' }), false)
})

test('read-ledger: evidence gate READ_REQUIRED / STALE / PLAN_INVALID and write-observed only for models', () => {
  const ledger = new InMemoryReadLedger()
  const model = { type: 'session' as const, id: 's1' }
  const user = { type: 'user' as const, id: 'u1' }
  assert.equal(codeOf(() => requireEvidence({ resource: 'skill:demo', currentHash: H1, planHash: H1, action: 'update', actor: model, view: ledger })), 'READ_REQUIRED')
  ledger.record(model, 'skill:demo', H1, ['skills/demo/SKILL.md'], 'skill.tool')
  assert.equal(requireEvidence({ resource: 'skill:demo', currentHash: H1, planHash: H1, action: 'update', actor: model, view: ledger }).hash, H1)
  assert.equal(codeOf(() => requireEvidence({ resource: 'skill:demo', currentHash: H2, planHash: H1, action: 'update', actor: model, view: ledger })), 'STALE')
  assert.equal(codeOf(() => requireEvidence({ resource: 'skill:demo', currentHash: H2, planHash: H2, action: 'update', actor: model, view: ledger })), 'STALE')
  // Evidence is H1; current H1; plan baseline H2 -> evidence-plan-mismatch.
  assert.equal(codeOf(() => requireEvidence({ resource: 'skill:demo', currentHash: H1, planHash: H2, action: 'update', actor: model, view: ledger })), 'STALE')
  ledger.record(model, 'skill:demo', H1, ['skills/demo/SKILL.md'], 'skill.tool')
  // Non-model actors are never admitted through evidence gate.
  assert.equal(codeOf(() => requireEvidence({ resource: 'skill:demo', currentHash: H1, planHash: H1, action: 'update', actor: user, view: ledger })), 'PLAN_INVALID')
  // write observed: only model actors get evidence; user/system untouched.
  const fresh = new InMemoryReadLedger()
  const r = { resource: 'skill:demo', hash: H2, paths: ['skills/demo/SKILL.md'] }
  recordWriteObserved(fresh, user, [r])
  assert.equal(fresh.get(user, 'skill:demo'), null)
  recordWriteObserved(fresh, model, [r])
  assert.equal(fresh.get(model, 'skill:demo')?.source, 'write.observed')
  assert.equal(fresh.get(model, 'skill:demo')?.hash, H2)
})

test('read-ledger: input refs validation and dedupe conflict', () => {
  const a = inputRef('skill:demo', H1, ['skills/demo/SKILL.md'])
  assert.equal(a.hash, H1)
  assert.equal(codeOf(() => inputRef('skill:demo', null, ['skills/demo/SKILL.md'])), 'PLAN_INVALID')
  assert.equal(codeOf(() => inputRef('skill:demo', H1, [])), 'PLAN_INVALID')
  assert.equal(codeOf(() => inputRef('skill:demo', 'not-a-hash', ['x'])), 'PLAN_INVALID')
  assert.equal(derivedInput(txResource('t1'), ['skills/demo/SKILL.md'], null).hash, null)
  assert.equal(codeOf(() => derivedInput('skill:demo', ['x'], null)), 'PLAN_INVALID')
  assert.deepEqual(mergeInputs([a, inputRef('memory:MEMORY.md', H2, ['memory/MEMORY.md'])]).length, 2)
  assert.equal(mergeInputs([a, inputRef('skill:demo', H1, ['skills/demo/SKILL.md'])]).length, 1)
  assert.equal(codeOf(() => mergeInputs([a, inputRef('skill:demo', H2, ['skills/demo/SKILL.md'])])), 'PLAN_INVALID')
  assert.deepEqual(pathsForResource('skill:demo'), ['skills/demo/SKILL.md'])
  assert.deepEqual(pathsForResource('support:demo:scripts/run.sh'), ['skills/demo/scripts/run.sh'])
  assert.deepEqual(pathsForResource('memory:USER.md'), ['memory/USER.md'])
  assert.equal(codeOf(() => pathsForResource('support:demo')), 'PLAN_INVALID')
})

test('protection: marker projection and fail-closed unknown', () => {
  const p = readProtection(fakeReader({ 'markers/demo/.pinned': true, 'markers/demo/.hermes-managed': true, 'markers/demo/.bundled': false }), 'demo')
  assert.deepEqual(p, { known: true, bundled: false, hubInstalled: false, pinned: true, managed: true })
  const u = readProtection(fakeReader({}, true), 'demo')
  assert.deepEqual(u, { known: false, reason: 'marker-read-failed' })
  assert.equal(protectionDecision(u, 'write', { foreground: true, backgroundReview: false, actorType: 'user' }, 'demo'), 'unknown')
  assert.equal(markerNameFor('pinned'), '.pinned')
  assert.equal(markerNameFor('managed'), '.hermes-managed')
})

test('protection: write/archive/pin/unpin/extract matrix', () => {
  const state = (over: Partial<Protection> = {}): Protection => ({ known: true, bundled: false, hubInstalled: false, pinned: false, managed: true, ...over })
  const fg = { foreground: true, backgroundReview: false, actorType: 'session' }
  const bg = { foreground: false, backgroundReview: true, actorType: 'agent' }
  // bundled/hub-installed reject all writes
  assert.equal(protectionDecision(state({ bundled: true }), 'write', fg, 'demo'), 'bundled')
  assert.equal(protectionDecision(state({ hubInstalled: true }), 'write', fg, 'demo'), 'hub-installed')
  // pinned blocks background review only
  assert.equal(protectionDecision(state({ pinned: true }), 'write', bg, 'demo'), 'pinned')
  assert.equal(protectionDecision(state({ pinned: true }), 'write', fg, 'demo'), null)
  // protected names block non-foreground only
  const pctx = { ...bg, protectedSkillNames: ['demo'] }
  assert.equal(protectionDecision(state(), 'write', pctx, 'demo'), 'protected-name')
  assert.equal(protectionDecision(state(), 'write', { ...fg, protectedSkillNames: ['demo'] }, 'demo'), null)
  // archive: pinned always; bundled only allowBundled+system; hub never
  assert.equal(protectionDecision(state({ pinned: true }), 'archive', fg, 'demo'), 'pinned')
  assert.equal(protectionDecision(state({ bundled: true }), 'archive', fg, 'demo'), 'bundled')
  assert.equal(protectionDecision(state({ bundled: true }), 'archive', { ...fg, allowBundled: true, actorType: 'user' }, 'demo'), 'bundled')
  assert.equal(protectionDecision(state({ bundled: true }), 'archive', { ...fg, allowBundled: true, actorType: 'system' }, 'demo'), null)
  assert.equal(protectionDecision(state({ hubInstalled: true }), 'archive', { ...fg, allowBundled: true, actorType: 'system' }, 'demo'), 'hub-installed')
  // pin/unpin: background review + unknown blocked; protected-name/pinned/bundled allowed for operator
  assert.equal(protectionDecision(state({ pinned: true, bundled: true }), 'unpin', bg, 'demo'), 'background-review')
  assert.equal(protectionDecision(state({ pinned: true, bundled: true }), 'unpin', fg, 'demo'), null)
  assert.equal(protectionDecision(state(), 'pin', { ...fg, protectedSkillNames: ['demo'] }, 'demo'), null)
  // extract target: write rules + managed
  assert.equal(protectionDecision(state({ managed: false }), 'extractTarget', fg, 'demo'), 'not-managed')
  assert.equal(protectionDecision(state({ bundled: true }), 'extractTarget', fg, 'demo'), 'bundled')
  assert.equal(protectionDecision(state({ managed: true }), 'extractTarget', fg, 'demo'), null)
  assert.throws(() => assertProtection(state({ pinned: true }), 'archive', fg, 'demo'), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'PROTECTED' && e.params?.reason === 'pinned')
})
