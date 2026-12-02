// @tier pre-tag
import { chmod, rm } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { makeV4Home } from '../support/schema4-home.ts'
import { pre1bManifestPath } from '../../src/domain/pre-1b-backup.ts'
import { readV4Readiness, transactMergeState } from '../../src/domain/schema4.ts'

it('a missing pre-1b backup manifest does not lock v4 reads or writes (M3-01)', async () => {
  const v4 = await makeV4Home([])
  const manifest = pre1bManifestPath(v4.home, v4.backupId)
  await chmod(manifest, 0o644)
  await rm(manifest, { force: true })
  const ready = await readV4Readiness(v4.io, v4.home)
  expect(ready.ok).toBe(true)
  if (ready.ok) expect(ready.state.backupMissing).toBe(true)
  const written = await transactMergeState(v4.io, v4.home, () => true)
  expect(written).toBe(true)
})
