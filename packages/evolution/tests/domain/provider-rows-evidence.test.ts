import assert from 'node:assert/strict'
import test from 'node:test'
import { ProviderRowsReader } from '../../src/domain/skills/provider-rows.ts'
import { makeFixture, rawWrite, skillMd } from './write-fixture.ts'

test('provider evidence read is one snapshot and bypasses the publish filter (S1-01)', async () => {
  const f = await makeFixture()
  try {
    await rawWrite(f, 'skills/demo/SKILL.md', skillMd('demo', 'A clean body.\n'))
    f.config['skills.excludeSkillNames'] = ['demo']
    const reader = new ProviderRowsReader({ home: f.home, paths: f.paths, config: f.host.config })
    assert.equal(reader.readSkill('demo'), null)
    const evidence = reader.readSkillForEvidence('demo')
    assert.ok(evidence !== null)
    assert.equal(typeof evidence.hash, 'string')
    assert.equal(evidence.hash.length > 0, true)
    assert.match(evidence.body, /A clean body\./)
  } finally {
    await f.close()
  }
})
