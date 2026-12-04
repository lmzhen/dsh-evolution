// @tier pre-tag
import { expect, it } from 'vitest'
import { contentHash } from '../src/index.ts'
import { executeUnitUndo, type UnitUndoSink, type UnitUndoPlan, type UnitUndoWrite } from '../src/write.ts'

interface State {
  skills: Map<string, string>
  supports: Map<string, string>
  blobs: Map<string, string>
  archived: Set<string>
  calls: string[]
}

function readPath(state: State, skill: string, path: string) {
  if (path === '') {
    const body = state.skills.get(skill)
    return body === undefined ? { kind: 'absent' as const } : { kind: 'present' as const, bytes: body }
  }
  const support = state.supports.get(skill + '/' + path)
  return support === undefined ? { kind: 'absent' as const } : { kind: 'present' as const, bytes: support }
}

function matchesExpect(state: State, write: UnitUndoWrite): boolean {
  const current = readPath(state, write.skill, write.path)
  if (write.expect.kind === 'absent') return current.kind === 'absent'
  return current.kind === 'present' && contentHash(current.bytes) === write.expect.version
}

function applyWrite(state: State, write: UnitUndoWrite): void {
  if (write.bytes === null) {
    if (write.path === '') state.skills.delete(write.skill)
    else state.supports.delete(write.skill + '/' + write.path)
  } else if (write.path === '') state.skills.set(write.skill, write.bytes)
  else state.supports.set(write.skill + '/' + write.path, write.bytes)
}

function sinkOf(state: State): UnitUndoSink {
  return {
    async readObservation(skill, path) { return readPath(state, skill, path) },
    async readBlob(hash) { return state.blobs.get(hash) ?? null },
    async hasArchived(skill) { return state.archived.has(skill) },
    async restoreFromArchive(skill) {
      state.calls.push('restore:' + skill)
      if (!state.archived.delete(skill)) return { ok: false, message: 'not archived' }
      state.skills.set(skill, 'restored')
      return { ok: true, message: 'restored' }
    },
    async archive(skill, reason) {
      state.calls.push('archive:' + skill + ':' + reason)
      state.skills.delete(skill)
      return { ok: true, message: 'archived' }
    },
    async applyWrites(writes) {
      state.calls.push('batch:' + writes.map(write => write.skill + '/' + (write.path === '' ? 'SKILL.md' : write.path)).join(','))
      // Atomic: pre-check every write before touching the state.
      for (const write of writes) {
        if (!matchesExpect(state, write)) return { ok: false, message: 'anchor mismatch' }
      }
      for (const write of writes) applyWrite(state, write)
      return { ok: true, message: 'written' }
    },
  }
}

const emptyState = (): State => ({ skills: new Map(), supports: new Map(), blobs: new Map(), archived: new Set(), calls: [] })

it('restores sources and applies all path writes as one batch', async () => {
  const state = emptyState()
  const body0 = 'body-0'
  const body1 = 'body-1'
  const support0 = 'support-0'
  const support1 = 'support-1'
  state.skills.set('target', body1)
  state.supports.set('target/references/a.md', support1)
  state.blobs.set(contentHash(body0), body0)
  state.blobs.set(contentHash(support0), support0)
  state.archived.add('source')
  const plan: UnitUndoPlan = {
    restores: [{ skill: 'source', archivedPath: 'source-archive' }],
    archiveTargets: [],
    refusals: [],
    ops: [
      { skill: 'target', path: 'references/a.md', before: { kind: 'present', hash: contentHash(support0) }, after: { kind: 'present', hash: contentHash(support1) } },
      { skill: 'target', path: '', before: { kind: 'present', hash: contentHash(body0) }, after: { kind: 'present', hash: contentHash(body1) } },
    ],
  }
  const result = await executeUnitUndo(plan, sinkOf(state))
  expect(result.ok, result.message).toBe(true)
  expect(state.calls).toEqual(['restore:source', 'batch:target/references/a.md,target/SKILL.md'])
  expect(state.skills.get('target')).toBe(body0)
  expect(state.supports.get('target/references/a.md')).toBe(support0)
  expect(state.archived.has('source')).toBe(false)
})

it('a second run sees the BEFORE snapshot and is an idempotent no-op', async () => {
  const state = emptyState()
  const body0 = 'body-0'
  const body1 = 'body-1'
  state.skills.set('target', body1)
  state.blobs.set(contentHash(body0), body0)
  const plan: UnitUndoPlan = {
    restores: [], archiveTargets: [], refusals: [],
    ops: [{ skill: 'target', path: '', before: { kind: 'present', hash: contentHash(body0) }, after: { kind: 'present', hash: contentHash(body1) } }],
  }
  expect((await executeUnitUndo(plan, sinkOf(state))).ok).toBe(true)
  state.calls.length = 0
  const again = await executeUnitUndo(plan, sinkOf(state))
  expect(again.ok, again.message).toBe(true)
  expect(state.calls).toEqual([])
  expect(state.skills.get('target')).toBe(body0)
})

it('refuses a mixed snapshot without writing anything (R2-03)', async () => {
  const state = emptyState()
  state.skills.set('target', 'body-1')
  state.blobs.set(contentHash('body-0'), 'body-0')
  const plan: UnitUndoPlan = {
    restores: [], archiveTargets: [], refusals: [],
    ops: [
      { skill: 'target', path: 'references/new.md', before: { kind: 'absent' }, after: { kind: 'present', hash: contentHash('file-new') } },
      { skill: 'target', path: '', before: { kind: 'present', hash: contentHash('body-0') }, after: { kind: 'present', hash: contentHash('body-1') } },
    ],
  }
  const result = await executeUnitUndo(plan, sinkOf(state))
  expect(result.ok).toBe(false)
  expect(result.message).toContain('预检未通过')
  expect(result.message).toContain('references/new.md')
  expect(state.calls).toEqual([])
  expect(state.skills.get('target')).toBe('body-1')
})

it('recreates a path the unit deleted from its BEFORE bytes (R2-04 inverse)', async () => {
  const state = emptyState()
  state.skills.set('target', 'body-0')
  state.blobs.set(contentHash('removed-bytes'), 'removed-bytes')
  const plan: UnitUndoPlan = {
    restores: [], archiveTargets: [], refusals: [],
    ops: [
      { skill: 'target', path: 'references/gone.md', before: { kind: 'present', hash: contentHash('removed-bytes') }, after: { kind: 'absent' } },
      { skill: 'target', path: '', before: { kind: 'present', hash: contentHash('body-0') }, after: { kind: 'present', hash: contentHash('body-0') } },
    ],
  }
  const result = await executeUnitUndo(plan, sinkOf(state))
  expect(result.ok, result.message).toBe(true)
  expect(state.supports.get('target/references/gone.md')).toBe('removed-bytes')
})

it('writes nothing when a blob is missing', async () => {
  const state = emptyState()
  state.skills.set('target', 'expected')
  const plan: UnitUndoPlan = {
    restores: [], archiveTargets: [], refusals: [],
    ops: [{ skill: 'target', path: '', before: { kind: 'present', hash: contentHash('old') }, after: { kind: 'present', hash: contentHash('expected') } }],
  }
  const result = await executeUnitUndo(plan, sinkOf(state))
  expect(result.ok).toBe(false)
  expect(result.message).toContain('预检未通过')
  expect(state.calls).toEqual([])
})

it('archives a target the unit created', async () => {
  const state = emptyState()
  state.skills.set('umbrella', 'new')
  const plan: UnitUndoPlan = { restores: [], ops: [], archiveTargets: ['umbrella'], refusals: [] }
  const result = await executeUnitUndo(plan, sinkOf(state))
  expect(result.ok).toBe(true)
  expect(state.calls).toEqual(['archive:umbrella:merge undone'])
  expect(state.skills.has('umbrella')).toBe(false)
})
