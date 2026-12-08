/**
 * The one merge-state ledger: <home>/merge/merge-state.json.
 *
 * Reads are pure projections (no write, no reconciliation side effect). Every write goes
 * through pairLedger and a single transactIo, so there is no second file and no
 * incremental writer. A row's queue is always derived from its state on read; a hand-edited
 * mismatch is repaired by the next write, never by a GET.
 *
 * SYS-G8-ROWMODEL S1: the internal/persisted model is schema4 `V4Row`.
 * `loadMergeStateV4` is the one loader of that model; `loadMergeState` remains
 * the compatibility view the command/approval/recovery paths consume in S1
 * (legacy `MergeRow`, projected at the load edge through `legacyViewOf`).
 * Sunset 0.67: delete the compatibility view with the legacy surface.
 */
import { join } from 'node:path'
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import {
  MERGE_STATE_VERSION,
  type MergeQueue,
  type MergeRow,
  type MergeState,
} from './contracts.ts'
import { parseLedger } from './domain/ledger.ts'
import { queueOf } from './contracts.ts'
import { parseV4State } from './domain/schema4.ts'
import { legacyViewOf, type V4Row } from './domain/row-v4.ts'

export function mergeStatePath(home: string): string {
  return join(home, 'merge', 'merge-state.json')
}

interface ParsedState {
  readonly ok: boolean
  readonly rows: MergeRow[]
  readonly note?: string
}

function parseState(raw: string | null): ParsedState {
  const parsed = parseLedger(raw)
  if (!parsed.ok) return { ok: false, rows: [], ...(parsed.note === undefined ? {} : { note: parsed.note }) }
  return {
    ok: true,
    rows: parsed.ledger.rows as MergeRow[],
    ...(parsed.note === undefined ? {} : { note: parsed.note }),
  }
}

/** The internal (schema4) read result. `kind: 'legacy'` means the file is pre-v4. */
export interface LoadMergeStateV4Result {
  readonly kind: 'v4' | 'legacy'
  readonly ok: boolean
  readonly state: { readonly schemaVersion: 4; readonly rows: readonly V4Row[] }
  readonly note?: string
}

const emptyV4 = { schemaVersion: 4 as const, rows: [] as readonly V4Row[] }

/**
 * Read the persisted row model as schema4 `V4Row`s. A file that is absent or
 * carries a pre-v4 schema answers `kind: 'legacy'` without judging it; the
 * compatibility bridge below reads those once, read-only.
 * @param io - the evolution IO seam.
 * @param home - evolution home root.
 * @returns the V4 rows, or the legacy marker when the file is pre-v4.
 */
export async function loadMergeStateV4(io: EvolutionIoLike, home: string): Promise<LoadMergeStateV4Result> {
  let raw: string | null = null
  try {
    raw = await io.readText(mergeStatePath(home))
  } catch {
    return { kind: 'legacy', ok: false, state: emptyV4 }
  }
  if (raw === null) return { kind: 'legacy', ok: false, state: emptyV4 }
  let header: { schemaVersion?: unknown }
  try {
    header = JSON.parse(raw) as { schemaVersion?: unknown }
  } catch {
    return { kind: 'legacy', ok: false, state: emptyV4 }
  }
  if (header.schemaVersion === 4) {
    const v4 = parseV4State(raw)
    if (v4 === null) return { kind: 'v4', ok: false, state: emptyV4, note: 'merge-state-needs-repair' }
    return { kind: 'v4', ok: true, state: { schemaVersion: 4, rows: v4.rows } }
  }
  if (typeof header.schemaVersion === 'number' && header.schemaVersion > 4) {
    return { kind: 'v4', ok: false, state: emptyV4, note: 'merge-state-forward-only' }
  }
  return { kind: 'legacy', ok: false, state: emptyV4 }
}

/** Pre-v4 read-only bridge (sunset 0.67). Byte-identical to the pre-S1 read. */
async function loadMergeLegacyState(io: EvolutionIoLike, home: string): Promise<LoadMergeStateResult> {
  let raw: string | null = null
  try {
    raw = await io.readText(mergeStatePath(home))
  } catch {
    return { ok: false, state: { schemaVersion: MERGE_STATE_VERSION, rows: [] } }
  }
  const parsed = parseState(raw)
  return {
    ok: parsed.ok,
    state: { schemaVersion: MERGE_STATE_VERSION, rows: parsed.rows },
    ...(parsed.note === undefined ? {} : { note: parsed.note }),
  }
}

export interface LoadMergeStateResult {
  readonly ok: boolean
  readonly state: MergeState
  readonly note?: string
}

/**
 * Compatibility view for the S1 command/approval/recovery paths: loads the V4
 * model and projects one legacy view at this edge. Pre-v4 files keep the
 * read-only bridge. Sunset 0.67.
 * @param io - the evolution IO seam.
 * @param home - evolution home root.
 * @returns the legacy `MergeState` view plus the same notes as before.
 */
export async function loadMergeState(io: EvolutionIoLike, home: string): Promise<LoadMergeStateResult> {
  const internal = await loadMergeStateV4(io, home)
  if (internal.kind === 'v4') {
    return {
      ok: internal.ok,
      state: { schemaVersion: MERGE_STATE_VERSION, rows: internal.state.rows.map(legacyViewOf) },
      ...(internal.note === undefined ? {} : { note: internal.note }),
    }
  }
  return await loadMergeLegacyState(io, home)
}

/**
 * S2a: the read-only internal surface. Rows are the V4 model (the pre-v4
 * read-only bridge is unreachable for commands after the startup migration and
 * answers no rows here), so a read-only path never materialises a legacy row.
 * @param io - the evolution IO seam.
 * @param home - evolution home root.
 * @param queue - optional queue filter derived from the V4 state.
 * @returns the V4 rows.
 */
export async function rowsOfV4(io: EvolutionIoLike, home: string, queue?: MergeQueue): Promise<readonly V4Row[]> {
  const internal = await loadMergeStateV4(io, home)
  const rows = internal.ok ? internal.state.rows : []
  return queue === undefined ? rows : rows.filter(row => queueOf(row.state) === queue)
}
export async function rowsOf(io: EvolutionIoLike, home: string, queue?: MergeQueue): Promise<readonly MergeRow[]> {
  const loaded = await loadMergeState(io, home)
  return queue === undefined ? loaded.state.rows : loaded.state.rows.filter(row => row.queue === queue)
}
