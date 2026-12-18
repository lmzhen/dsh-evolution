import assert from 'node:assert/strict'
import test from 'node:test'
import { MergeService, type MergeAuthorPort } from '../../src/domain/merge/service.ts'
import { makeMergeFixture, seedManagedSkill } from './fixture.ts'
import {
  ALPHA_BODY, ALPHA_RUNBOOK, BETA_BODY, BETA_RUNBOOK, COMMON_REF, MERGED_RUNBOOKS,
  ROLLBACK_REF, TARGET_BODY, mergedDeployMd,
} from './scenario.ts'

test('merge pair command with an author port creates a pending Proposal', async () => {
  const author: MergeAuthorPort = {
    async author() {
      return { ok: true, result: { skillMd: mergedDeployMd(), supportFiles: [...MERGED_RUNBOOKS] } }
    },
  }
  const f = await makeMergeFixture({ author })
  let merge: MergeService | undefined
  try {
    await seedManagedSkill(f, 'deploy-service', TARGET_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/rollback.md': ROLLBACK_REF })
    await seedManagedSkill(f, 'deploy-alpha', ALPHA_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/alpha-runbook.md': ALPHA_RUNBOOK })
    await seedManagedSkill(f, 'deploy-beta', BETA_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/beta-runbook.md': BETA_RUNBOOK })
    merge = new MergeService(f.host, { author })
    const text = await merge.run('pair deploy-alpha deploy-beta --target deploy-service --mode merge-into-existing', { agent: { session: { id: 'child-1' } } })
    assert.ok(text.includes('待批'), text)
    const pending = f.home.read((reader) => reader.listProposals({ status: 'pending' }))
    assert.equal(pending.length, 1)
    assert.equal(pending[0]?.kind, 'merge')
    const runs = f.home.read((reader) => reader.listRuns({ kind: 'merge' }))
    assert.equal(runs.length, 1)
    assert.equal(runs[0]?.status, 'succeeded')
  } finally {
    await f.close()
  }
})

test('merge pair skips submit when the Job author already staged a Proposal', async () => {
  const f = await makeMergeFixture()
  let merge: MergeService | undefined
  const author: MergeAuthorPort = {
    async author(request) {
      const staged = await merge!.stageMergeJobDraft({
        candidate: { target: 'deploy-service', content: mergedDeployMd(), sources: ['deploy-alpha', 'deploy-beta'], supportFiles: [...MERGED_RUNBOOKS] },
      }, { type: 'user' }, 'command')
      assert.ok(request.runId.length > 0)
      return { ok: true, result: { skillMd: mergedDeployMd(), supportFiles: [...MERGED_RUNBOOKS] }, proposalId: staged.proposalId }
    },
  }
  try {
    await seedManagedSkill(f, 'deploy-service', TARGET_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/rollback.md': ROLLBACK_REF })
    await seedManagedSkill(f, 'deploy-alpha', ALPHA_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/alpha-runbook.md': ALPHA_RUNBOOK })
    await seedManagedSkill(f, 'deploy-beta', BETA_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/beta-runbook.md': BETA_RUNBOOK })
    merge = new MergeService(f.host, { author })
    const text = await merge.run('pair deploy-alpha deploy-beta --target deploy-service --mode merge-into-existing', { agent: { session: { id: 'child-1' } } })
    assert.ok(text.includes('已生成待批合并 Proposal'), text)
    const pending = f.home.read((reader) => reader.listProposals({ status: 'pending' }))
    assert.equal(pending.length, 1)
    assert.equal(pending[0]?.kind, 'merge')
    assert.equal(f.home.read((reader) => reader.listRuns({ kind: 'merge' }))[0]?.status, 'succeeded')
  } finally {
    await f.close()
  }
})

test('merge pair rejects the draft when the AuxModel second pass refuses it', async () => {
  const author: MergeAuthorPort = {
    async author() {
      return { ok: true, result: { skillMd: mergedDeployMd(), supportFiles: [...MERGED_RUNBOOKS] } }
    },
  }
  const f = await makeMergeFixture({ author })
  let merge: MergeService | undefined
  try {
    await seedManagedSkill(f, 'deploy-service', TARGET_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/rollback.md': ROLLBACK_REF })
    await seedManagedSkill(f, 'deploy-alpha', ALPHA_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/alpha-runbook.md': ALPHA_RUNBOOK })
    await seedManagedSkill(f, 'deploy-beta', BETA_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/beta-runbook.md': BETA_RUNBOOK })
    let reviewed = false
    merge = new MergeService(f.host, {
      author,
      auxModel: {
        async review() {
          reviewed = true
          return { ok: false, reason: 'draft omits required content' }
        },
      },
    })
    const text = await merge.run('pair deploy-alpha deploy-beta --target deploy-service --mode merge-into-existing', { agent: { session: { id: 'child-1' } } })
    assert.equal(reviewed, true)
    assert.ok(text.includes('AUX_REJECTED'), text)
    assert.equal(f.home.read((reader) => reader.listProposals({ status: 'pending' })).length, 0)
    const runs = f.home.read((reader) => reader.listRuns({ kind: 'merge' }))
    assert.equal(runs[0]?.status, 'failed')
  } finally {
    await f.close()
  }
})
