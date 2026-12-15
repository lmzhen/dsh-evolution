import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decideMergeTarget,
  isValidTargetName,
  readTargetFacts,
  type TargetFacts,
} from '../../src/domain/merge/target-policy.ts'
import { AGENT, makeMergeFixture, seedManagedSkill, seedWrite, loadOracleCorpus } from './fixture.ts'

const PAIR = { a: 'deploy-alpha', b: 'deploy-beta' }
const FREE: TargetFacts = {
  name: 'deploy-family',
  live: false,
  managed: false,
  protectedBy: null,
  protectionUnknown: false,
  protectedName: false,
  archived: false,
  occupied: false,
}
const EXISTING: TargetFacts = {
  name: 'deploy-service',
  live: true,
  managed: true,
  protectedBy: null,
  protectionUnknown: false,
  protectedName: false,
  archived: false,
  occupied: true,
}

test('target policy table (17 §3.4.4 / DCR-OR-3): one pure decision, no silent -v2 rename, no silent mode normalization', () => {
  // free -> create
  const free = decideMergeTarget({ mode: 'create-umbrella', target: 'deploy-family', pair: PAIR, facts: FREE, foreground: true })
  assert.equal(free.ok, true)
  assert.equal(free.ok ? free.create : null, true)
  assert.equal(free.ok ? free.mode : null, 'create-umbrella')
  assert.equal(free.ok ? free.target : null, 'deploy-family')
  assert.deepEqual(free.ok ? free.sources : [], ['deploy-alpha', 'deploy-beta'])
  // create-umbrella + existing live target -> TARGET_TAKEN (never deploys-service-v2)
  const taken = decideMergeTarget({ mode: 'create-umbrella', target: 'deploy-service', pair: PAIR, facts: EXISTING, foreground: true })
  assert.deepEqual([taken.ok, !taken.ok ? taken.code : null, !taken.ok ? taken.target : null], [false, 'TARGET_TAKEN', 'deploy-service'])
  // create-umbrella + v2/v3 names taken -> still TARGET_TAKEN (no suffix search)
  for (const name of ['deploy-service-v2', 'deploy-service-v3']) {
    const facts: TargetFacts = { ...EXISTING, name, occupied: true }
    const out = decideMergeTarget({ mode: 'create-umbrella', target: name, pair: PAIR, facts, foreground: true })
    assert.equal(out.ok, false)
    assert.equal(!out.ok ? out.code : null, 'TARGET_TAKEN')
    assert.equal(!out.ok ? out.target : null, name, 'the requested name is returned unchanged; no -v2 rewrite')
  }
  // create-umbrella + archived / occupied (marker/case-variant) -> TARGET_TAKEN
  for (const facts of [{ ...FREE, archived: true, occupied: true }, { ...FREE, occupied: true }]) {
    const out = decideMergeTarget({ mode: 'create-umbrella', target: 'deploy-family', pair: PAIR, facts, foreground: true })
    assert.equal(out.ok, false)
    assert.equal(!out.ok ? out.code : null, 'TARGET_TAKEN')
  }
  // merge-into-existing + live managed target -> ok, create=false
  const existing = decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR, facts: EXISTING, foreground: true })
  assert.equal(existing.ok, true)
  assert.equal(existing.ok ? existing.create : null, false)
  assert.equal(existing.ok ? existing.mode : null, 'merge-into-existing')
  // merge-into-existing + missing target -> TARGET_MISSING (old approve-precheck said target-taken; unified now)
  const missing = decideMergeTarget({ mode: 'merge-into-existing', target: 't', pair: PAIR, facts: { ...FREE, name: 't' }, foreground: true })
  assert.deepEqual([missing.ok, !missing.ok ? missing.code : null], [false, 'TARGET_MISSING'])
  // merge-into-existing + archived target is not live -> TARGET_MISSING
  const gone = decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR, facts: { ...EXISTING, live: false, managed: false, archived: true }, foreground: true })
  assert.deepEqual([gone.ok, !gone.ok ? gone.code : null], [false, 'TARGET_MISSING'])
  // not managed -> TARGET_NOT_MANAGED
  const unmanaged = decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR, facts: { ...EXISTING, managed: false }, foreground: true })
  assert.deepEqual([unmanaged.ok, !unmanaged.ok ? unmanaged.code : null], [false, 'TARGET_NOT_MANAGED'])
  // protected (any marker) -> TARGET_PROTECTED with the marker reason
  for (const protectedBy of ['bundled', 'hub-installed', 'pinned'] as const) {
    const out = decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR, facts: { ...EXISTING, protectedBy }, foreground: true })
    assert.equal(out.ok, false)
    assert.equal(!out.ok ? out.code : null, 'TARGET_PROTECTED')
    assert.equal(!out.ok ? out.reason : null, protectedBy)
  }
  // protection unknown -> fail closed for every mode
  for (const mode of ['merge-into-existing', 'create-umbrella'] as const) {
    const out = decideMergeTarget({ mode, target: 'deploy-service', pair: PAIR, facts: { ...EXISTING, protectionUnknown: true }, foreground: true })
    assert.deepEqual([out.ok, !out.ok ? out.code : null], [false, 'TARGET_PROTECTION_UNKNOWN'])
  }
  // configured protected name: blocks non-foreground only
  const cfgBlocked = decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR, facts: { ...EXISTING, protectedName: true }, foreground: false })
  assert.equal(!cfgBlocked.ok ? cfgBlocked.code : null, 'TARGET_PROTECTED')
  assert.equal(!cfgBlocked.ok ? cfgBlocked.reason : null, 'protected-name')
  const cfgForeground = decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR, facts: { ...EXISTING, protectedName: true }, foreground: true })
  assert.equal(cfgForeground.ok, true)
  // keep -> no commit (not an error code from the TARGET_* table)
  const keep = decideMergeTarget({ mode: 'keep', target: 'deploy-service', pair: PAIR, facts: EXISTING, foreground: true })
  assert.deepEqual([keep.ok, !keep.ok ? keep.code : null], [false, 'KEEP'])
  // invalid names -> PLAN_INVALID target-invalid (no TARGET_INVALID extension)
  for (const bad of ['', 'Bad Name', 'bad_name', 'a--b', '-a', 'a-', 'a'.repeat(65)]) {
    assert.equal(isValidTargetName(bad), false, `invalid target ${JSON.stringify(bad)}`)
    const out = decideMergeTarget({ mode: 'create-umbrella', target: bad, pair: PAIR, facts: FREE, foreground: true })
    assert.equal(out.ok, false)
    assert.equal(!out.ok ? out.code : null, 'PLAN_INVALID')
    assert.equal(!out.ok ? out.reason : null, 'target-invalid')
  }
  assert.equal(isValidTargetName('a'.repeat(64)), true)
})

test('target in pair vs third-party target: sources are pair members minus target', () => {
  const inPair = decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-alpha', pair: { a: 'deploy-alpha', b: 'deploy-beta' }, facts: { ...EXISTING, name: 'deploy-alpha' }, foreground: true })
  assert.equal(inPair.ok, true)
  assert.deepEqual(inPair.ok ? inPair.sources : [], ['deploy-beta'])
  const thirdParty = decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR, facts: EXISTING, foreground: true })
  assert.deepEqual(thirdParty.ok ? thirdParty.sources : [], ['deploy-alpha', 'deploy-beta'])
})

test('corpus-meta target projection: deploy-service ok existing, deploy-alpha pinned protected, deploy-family free, existing names TARGET_TAKEN on create', () => {
  const corpus = loadOracleCorpus()
  const factsOf = (name: string): TargetFacts => {
    const meta = corpus.meta[name]
    if (meta === undefined) return { ...FREE, name }
    const protectedRaw = meta.protected
    const protectedBy = protectedRaw === 'bundled' || protectedRaw === 'hub-installed' || protectedRaw === 'pinned' ? protectedRaw : null
    return {
      name,
      live: meta.archived !== true,
      managed: meta.managed === true,
      protectedBy,
      protectionUnknown: false,
      protectedName: false,
      archived: meta.archived === true,
      occupied: meta.archived !== true,
    }
  }
  const pair = { a: 'deploy-alpha', b: 'deploy-beta' }
  const okExisting = decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-service', pair, facts: factsOf('deploy-service'), foreground: true })
  assert.equal(okExisting.ok, true)
  const pinned = decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-alpha', pair, facts: factsOf('deploy-alpha'), foreground: true })
  assert.equal(pinned.ok, false)
  assert.equal(!pinned.ok ? pinned.code : null, 'TARGET_PROTECTED')
  assert.equal(!pinned.ok ? pinned.reason : null, 'pinned')
  const free = decideMergeTarget({ mode: 'create-umbrella', target: 'deploy-family', pair, facts: factsOf('deploy-family'), foreground: true })
  assert.equal(free.ok, true)
  const taken = decideMergeTarget({ mode: 'create-umbrella', target: 'deploy-service', pair, facts: factsOf('deploy-service'), foreground: true })
  assert.equal(!taken.ok ? taken.code : null, 'TARGET_TAKEN')
})

test('DB projection readTargetFacts: live/managed/pinned/archived/occupied/case-variant and protected-name config', async () => {
  const f = await makeMergeFixture()
  try {
    await seedManagedSkill(f, 'deploy-service', '## Shared\n\numbrella body')
    await seedManagedSkill(f, 'deploy-alpha', '## Steps\n\nalpha body')
    await seedManagedSkill(f, 'old-target', '## Old\n\nold target body')
    // Configure the protected-name list after seeding (subagent seeding is non-foreground and would be blocked).
    f.config['curator.protectedSkillNames'] = ['deploy-service']
    const read = (name: string): TargetFacts => f.home.read((reader) => readTargetFacts(reader, name, { protectedSkillNames: ['deploy-service'] }))
    const live = read('deploy-service')
    assert.deepEqual(
      { live: live.live, managed: live.managed, protectedBy: live.protectedBy, protectionUnknown: live.protectionUnknown, protectedName: live.protectedName, archived: live.archived, occupied: live.occupied },
      { live: true, managed: true, protectedBy: null, protectionUnknown: false, protectedName: true, archived: false, occupied: true },
    )
    // pinned marker
    await seedWrite(f, 'markers/deploy-alpha/.pinned', '')
    const pinned = read('deploy-alpha')
    assert.equal(pinned.protectedBy, 'pinned')
    assert.equal(pinned.managed, true)
    // absent name
    const absent = read('deploy-family')
    assert.deepEqual([absent.live, absent.managed, absent.occupied, absent.archived], [false, false, false, false])
    // archived target: live gone, archive rows exist, still occupied
    await f.writer.execute({ actor: AGENT, origin: 'subagent', args: { action: 'delete', name: 'old-target', summary: 'archive for policy test' } })
    const archived = read('old-target')
    assert.deepEqual([archived.live, archived.archived, archived.occupied], [false, true, true])
    // marker-only occupancy (no live skill): occupied but not live
    // (case-variant DB rows cannot be seeded through the materialized tree on a case-insensitive filesystem;
    // the `caseVariant` branch is the same `occupied` projection covered here and by the archived target.)
    await seedWrite(f, 'markers/ghost/.hermes-managed', '')
    const ghost = read('ghost')
    assert.deepEqual([ghost.live, ghost.managed, ghost.occupied], [false, true, true])
    // policy outcomes over the DB projection
    assert.equal(decideMergeTarget({ mode: 'create-umbrella', target: 'deploy-service', pair: PAIR, facts: live, foreground: true }).ok, false)
    assert.equal(decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR, facts: live, foreground: false }).ok, false, 'protected configure name blocks non-foreground')
    assert.equal(decideMergeTarget({ mode: 'merge-into-existing', target: 'deploy-service', pair: PAIR, facts: live, foreground: true }).ok, true)
  } finally {
    await f.close()
  }
})
