/**
 * P1-4: the ONE three-cause discrimination for an empty snapshot set. The full
 * scan and the `maintain --facts` preview both call this; they keep their own
 * wording/localization, but can no longer disagree about WHICH cause it is.
 */
import type { DriftSkillSnapshot } from '@deepseek-ai/dsh-evolution-core'
import { snapshotFromLibrary, type SkillLibraryReader } from './drift-scan.ts'

export type SnapshotReadResult =
  | { readonly ok: true; readonly snapshots: readonly DriftSkillSnapshot[] }
  | { readonly ok: false; readonly cause: 'read-failures'; readonly readFailures: readonly string[] }
  | { readonly ok: false; readonly cause: 'root-missing'; readonly root?: string | undefined }

export interface SnapshotReadOptions {
  /** Options forwarded to snapshotFromLibrary (enrichment mapping). */
  readonly snapshotOptions?: Parameters<typeof snapshotFromLibrary>[1]
  /** Sink for the per-skill unreadable warn; the caller owns its logger. */
  readonly onReadError?: (name: string, error: unknown) => void
  /** Root-existence probe; absent means the caller cannot tell, treat as existing. */
  readonly rootExists?: (() => Promise<boolean>) | undefined
  readonly skillRoot?: string | undefined
}

export async function readSnapshotsOrExplain(library: SkillLibraryReader, options: SnapshotReadOptions = {}): Promise<SnapshotReadResult> {
  const readFailures: string[] = []
  const snapshots = await snapshotFromLibrary(library, {
    ...(options.snapshotOptions ?? {}),
    onReadError: (name, error) => {
      readFailures.push(name)
      options.onReadError?.(name, error)
    },
  })
  if (snapshots.length > 0) return { ok: true, snapshots }
  if (readFailures.length > 0) return { ok: false, cause: 'read-failures', readFailures }
  if (options.rootExists !== undefined && !(await options.rootExists())) return { ok: false, cause: 'root-missing', ...(options.skillRoot === undefined ? {} : { root: options.skillRoot }) }
  return { ok: true, snapshots }
}
