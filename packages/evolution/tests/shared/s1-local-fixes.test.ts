import assert from 'node:assert/strict'
import test from 'node:test'
import { applyChanges, manifestFromEntries } from '../../src/shared/codec.ts'
import { EvolutionError } from '../../src/shared/error.ts'
import { emptyRecord } from '../../src/domain/skills/usage-model.ts'
import { qualityScoresOf } from '../../src/domain/review/analyzers.ts'
import { RevisionWatcher } from '../../src/domain/skills/revision-watcher.ts'

test('S1 codec: unknown change op and malformed setAttrs are rejected explicitly', () => {
  const manifest = manifestFromEntries([{ path: 'memory/MEMORY.md', kind: 'memory', blob: 'a'.repeat(64), mode: 0o644 } as never])
  const expectInvalid = (change: unknown, reason: string): void => {
    assert.throws(
      () => applyChanges(manifest, [change as never]),
      (error: unknown) => error instanceof EvolutionError && error.code === 'PLAN_INVALID' && (error.params as { reason?: string }).reason === reason,
    )
  }
  expectInvalid({ op: 'typo', path: 'memory/MEMORY.md', attrs: { pinned: true } }, 'change-op')
  expectInvalid({ op: 'setAttrs', path: 'memory/MEMORY.md' }, 'change-attrs')
  expectInvalid({ op: 'setAttrs', path: 'memory/MEMORY.md', attrs: null }, 'change-attrs')
  const valid = applyChanges(manifest, [{ op: 'setAttrs', path: 'memory/MEMORY.md', attrs: { pinned: true } }])
  assert.equal(valid.entries[0]?.attrs?.pinned, true)
})

test('S1 review quality: archived/deleted usage rows are not scored or warned', () => {
  const now = 1_800_000_000_000
  const usage = new Map<string, ReturnType<typeof emptyRecord>>([
    ['live', emptyRecord(now)],
    ['ghost', { ...emptyRecord(now - 200 * 86_400_000), state: 'archived' }],
  ])
  const deps = {
    skill: { list: () => ['live'], read: () => '# live', countSupportDirs: () => 0 },
    usage: { allUsage: () => usage, usageObserved: () => true },
    now: () => now,
  }
  const result = qualityScoresOf(deps as never)
  assert.deepEqual([...result.scores.keys()], ['live'])
  assert.equal(result.scores.has('ghost'), false)
  assert.equal(usage.has('ghost'), true, 'filtering must work on a copy, not mutate the service map')
})

test('S1 watcher: start establishes the revision baseline before any provider list/first tick', () => {
  let rev = 10
  let invalidations = 0
  let now = 0
  const watcher = new RevisionWatcher({
    contentRevision: () => rev,
    invalidate: () => { invalidations += 1 },
    now: () => now,
    setInterval: () => ({}),
    clearInterval: () => {},
  }, { intervalMs: 500 })
  watcher.start()
  assert.equal(watcher.status().lastRev, 10)
  assert.equal(watcher.status().invalidations, 0)
  // Provider.list() can observe R0=10 here; another process changes to R1 before the first timer tick.
  rev = 11
  now = 500
  watcher.tick()
  assert.equal(watcher.status().invalidations, 1)
  assert.equal(watcher.status().lastRev, 11)
  watcher.dispose()
})
