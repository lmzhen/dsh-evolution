/** Logical paths touched by a ChangeSet; used to limit pre-commit reconcile to affected files. */
import type { Change } from '../shared/model.ts'

export function changedPaths(changes: readonly Change[]): ReadonlySet<string> {
  const paths = new Set<string>()
  for (const change of changes) {
    if (change.op === 'move') { paths.add(change.from); paths.add(change.to) }
    else paths.add(change.path)
  }
  return paths
}
