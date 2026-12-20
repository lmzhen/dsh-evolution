/** Projection after an accepted DB commit: materialization failure is observable pending work, never a failed commit. */
import type { CommitResult } from './store.ts'
import type { VaultDb } from './store.ts'
import type { CommitRecord } from '../shared/model.ts'

export async function projectAfterCommit(
  db: VaultDb,
  materialize: () => Promise<CommitRecord | null>,
  base: Pick<CommitResult, 'commit' | 'headSeq' | 'materializedSeq' | 'replayed'>,
): Promise<CommitResult> {
  try {
    const externalCommit = await materialize()
    return { ...base, externalCommit, projection: 'done' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    db.setMeta('projection_error', message)
    return { ...base, externalCommit: null, projection: 'pending', projectionError: message }
  }
}
