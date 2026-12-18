import assert from 'node:assert/strict'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { FeedbackService } from '../../src/domain/skills/feedback-service.ts'
import { UsageService } from '../../src/domain/skills/usage-service.ts'
import { freshVault } from '../vault/helpers.ts'
import { USER } from '../domain/write-fixture.ts'

test('VaultMemoryHome state writes usage/feedback/meta as B projection events and old services read them', async () => {
  const { vault, root } = await freshVault()
  try {
    const skill = vault.putText('---\nname: demo\ndescription: Demo\n---\n\n# Demo\n', 'skill-doc')
    await vault.commit({
      base: 0, intent: 'skill.create', summary: 'create demo',
      changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob: skill }],
    }, { actor: { kind: 'human', id: 'u1' }, origin: 'ui' })
    const before = vault.headSeq()
    const home = new VaultMemoryHome(vault)
    const config = { get: () => undefined, snapshot: () => ({}) }
    const host = {
      home, config, paths: { homeDir: root, skillsRoot: `${root}/skills`, memoryRoot: `${root}/memory` },
      confirm: { ask: async () => 'confirmed' }, now: () => 1000, diagnostics: { record: () => {} },
    }
    const usage = new UsageService(host as any)
    assert.equal(usage.usageOf('demo').view_count, 0)
    const bumped = await usage.apply([{ kind: 'view', skillId: 'demo', at: 1000 }], { actor: USER, at: 1000 })
    assert.equal(bumped.written, true)
    assert.equal(usage.usageOf('demo').view_count, 1)
    assert.equal(usage.usageOf('demo').last_viewed_at, new Date(1000).toISOString())
    const receipt = await home.state({
      kind: 'meta.set', actor: { type: 'user', id: 'u1' }, meta: [{ key: 'review.last', value: 'ok', expect: null }],
    })
    assert.equal(receipt.class, 'B')
    assert.equal(home.read((reader: any) => reader.getMeta('review.last')), 'ok')
    await assert.rejects(
      () => home.state({ kind: 'meta.set', actor: { type: 'user' }, meta: [{ key: 'review.last', value: 'bad', expect: 'other' }] }),
      (error: { code?: string }) => error.code === 'STALE',
    )
    const feedback = new FeedbackService(home as any, { config, now: () => 1000 })
    const recorded = await feedback.record({ skillId: 'demo', problem: 'wrong', note: 'bad', actor: USER })
    assert.equal(recorded.ok, true)
    const aggregate = feedback.aggregate('demo')[0]
    assert.equal(aggregate?.negative, 1)
    assert.equal(aggregate?.positive, 0)
    assert.equal(aggregate?.notes[0]?.note, 'bad')
    assert.equal(usage.usageOf('demo').view_count, 1)
    assert.equal(vault.headSeq(), before)
    assert.ok(vault.listEvents({ kinds: ['usage.recorded'] }).length >= 2)
    assert.equal(vault.listEvents({ kinds: ['feedback'] }).length, 1)
  } finally {
    vault.close()
  }
})
