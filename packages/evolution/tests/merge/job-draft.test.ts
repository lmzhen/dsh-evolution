import assert from 'node:assert/strict'
import test from 'node:test'
import { decisionOf, makeMergeFixture, mergedSkillMd, seedManagedSkill } from './fixture.ts'

test('stageMergeJobDraft stages a pending merge proposal from a Job candidate', async () => {
  const f = await makeMergeFixture()
  try {
    await seedManagedSkill(f, 'job-alpha', '## Overview\n\nAlpha body.\n')
    await seedManagedSkill(f, 'job-beta', '## Overview\n\nBeta body.\n')
    const staged = await f.merge.stageMergeJobDraft({
      candidate: {
        target: 'job-family',
        content: mergedSkillMd('job-family', '## Overview\n\nAlpha body. Beta body.\n'),
        sources: ['job-alpha', 'job-beta'],
      },
    }, { type: 'user' }, 'command')
    const proposal = f.home.read((reader) => reader.getProposal(staged.proposalId))
    assert.ok(proposal)
    assert.equal(proposal.status, 'pending')
    assert.equal(proposal.kind, 'merge')
    assert.ok(proposal.plan?.ops.length)
  } finally {
    await f.close()
  }
})

test('a Job-owned merge author runs without a second legacy run lease', async () => {
  const f = await makeMergeFixture({
    author: {
      ownedRun: true,
      async author() {
        return { ok: true, result: { skillMd: mergedSkillMd('job-family', '## Overview\n\nAlpha body. Beta body.\n') } }
      },
    },
  })
  try {
    await seedManagedSkill(f, 'job-alpha', '## Overview\n\nAlpha body.\n')
    await seedManagedSkill(f, 'job-beta', '## Overview\n\nBeta body.\n')
    const pair = { a: 'job-alpha', b: 'job-beta' }
    const result = await f.merge.runAuthoring({
      actor: { type: 'user' },
      origin: 'command',
      pair,
      decision: decisionOf({ mode: 'create-umbrella', target: 'job-family', pair }),
      childId: 'child-job',
    })
    assert.equal(result.ok, true)
    assert.equal(f.home.read((reader) => reader.listRuns({ kind: 'merge' })).length, 0)
  } finally {
    await f.close()
  }
})
