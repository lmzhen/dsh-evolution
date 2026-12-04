// @tier pre-tag
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { it } from 'vitest'
import { contentHash, nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { acquireTargetClaim } from '../src/target-claim.ts'

it('one approve writer per target at a time', async () => {
  const home = await tempRoot('dsh-merge-target-claim-')
  const io = nodeEvolutionIo()
  const [first, second] = await Promise.all([acquireTargetClaim(io, home, 'alpha', 1), acquireTargetClaim(io, home, 'alpha', 1)])
  assert.equal([first, second].filter(Boolean).length, 1)
  const holder = first ?? second
  assert.equal(await acquireTargetClaim(io, home, 'alpha', 1), null)
  await holder?.release()
  const again = await acquireTargetClaim(io, home, 'alpha', 2)
  assert.notEqual(again, null)
  await again?.release()
})

it('expires a stale target claim after its TTL', async () => {
  const home = await tempRoot('dsh-merge-target-claim-ttl-')
  const io = nodeEvolutionIo()
  const first = await acquireTargetClaim(io, home, 'alpha', 1)
  assert.notEqual(first, null)
  const later = await acquireTargetClaim(io, home, 'alpha', 1 + 31 * 60_000)
  assert.notEqual(later, null)
  await first?.release()
  await later?.release()
})

it('a corrupt claim file does not make the target permanently unclaimable', async () => {
  const home = await tempRoot('dsh-merge-target-claim-corrupt-')
  const io = nodeEvolutionIo()
  const claims = join(home, 'merge', 'claims')
  await mkdir(claims, { recursive: true })
  await writeFile(join(claims, contentHash('alpha') + '.json'), '{truncated', 'utf8')
  const claim = await acquireTargetClaim(io, home, 'alpha', 1)
  assert.notEqual(claim, null)
  await claim?.release()
})

it('an empty guard file does not block the target forever', async () => {
  const home = await tempRoot('dsh-merge-target-claim-guard-')
  const io = nodeEvolutionIo()
  const claims = join(home, 'merge', 'claims')
  await mkdir(claims, { recursive: true })
  await writeFile(join(claims, contentHash('alpha') + '.json.guard'), '', 'utf8')
  const claim = await acquireTargetClaim(io, home, 'alpha', 1)
  assert.notEqual(claim, null)
  await claim?.release()
})
