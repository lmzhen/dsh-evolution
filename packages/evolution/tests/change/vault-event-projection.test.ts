import assert from 'node:assert/strict'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { FeedbackService } from '../../src/domain/skills/feedback-service.ts'
import { freshVault, human } from '../vault/helpers.ts'

test('Vault events project to legacy feedback and event taxonomy for old read services', async () => {
  const { vault } = await freshVault()
  try {
    await vault.appendEvents([
      { kind: 'feedback', actor: human, payload: { skillId: 'alpha', rating: 1, note: 'good' } },
      { kind: 'feedback', actor: human, payload: { skillId: 'alpha', rating: -1, note: 'bad' } },
      { kind: 'proposal.staged', actor: human, payload: { proposalId: 'p1', intent: 'memory.write' } },
      { kind: 'run.finished', actor: human, payload: { runId: 'r1', status: 'completed' } },
      { kind: 'skill.read', actor: human, payload: { skillId: 'alpha' } },
    ])
    const home = new VaultMemoryHome(vault)
    const legacy = home.read((reader: any) => ({
      all: reader.listEvents(),
      feedback: reader.listEvents({ types: ['legacy.record'], legacyType: 'feedback' }),
      proposal: reader.listEvents({ types: ['proposal.created'] }),
      finished: reader.listEvents({ types: ['run.finished'] }),
    }))
    assert.deepEqual(legacy.all.map((event: { type: string }) => event.type), ['legacy.record', 'legacy.record', 'proposal.created', 'run.finished'])
    assert.equal(legacy.feedback.length, 2)
    assert.equal(legacy.feedback[0].payload.target, 'alpha')
    assert.equal(legacy.feedback[0].payload.rating, 'positive')
    assert.equal(legacy.proposal[0].payload.proposalId, 'p1')
    assert.equal(legacy.finished[0].payload.status, 'succeeded')
    const feedback = new FeedbackService(home as any)
    const aggregate = feedback.aggregate('alpha')[0]
    assert.equal(aggregate?.positive, 1)
    assert.equal(aggregate?.negative, 1)
    assert.equal(aggregate?.notes.map((note) => note.note).join(','), 'good,bad')
    assert.equal(feedback.quality('alpha').score, 0)
  } finally {
    vault.close()
  }
})
