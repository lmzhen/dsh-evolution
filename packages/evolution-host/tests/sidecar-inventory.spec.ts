// @tier pre-tag
import { describe, expect, it } from 'vitest'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { dirname } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

// THE sidecar transaction inventory (release decisions v2 §8.3; archived in
// git history):
// every read-modify-write sidecar must reach the backend transaction. P1-3 /
// P1-10 moved the four sidecar writers onto ONE shared layer
// (evolution-core/src/json-sidecar.ts): `transactFenced` is now the single
// `transactIo` call site for the sidecars and memory, and `transactSidecar`
// wraps it with the version/refusal policy. So the inventory judges "reaches
// the backend transaction" — directly (`transactIo`), through the carrier
// (`transactFenced`) or through the shared writer (`transactSidecar`) — and
// keeps a dedicated row for the carrier itself so the raw call cannot quietly
// disappear from the one place that owns it.
// Adding a new RMW sidecar requires a row here — this test is the door.
// Known granularity (v4 K-1 / v5 F-7): the gate checks marker presence per
// FILE, not per write point. Manual-review remainder: within an inventoried
// file, EVERY RMW write site must also reach a transaction — a new path added
// to a file that already carries the marker is not caught here.
//
// v21 (T-1): entries with a NAMED marker now check that FUNCTION's own body.
// The old check was `source.includes('transactIo')` over the whole file plus a
// marker regex whose third branch matched call sites — so the inventoried
// function could be rewritten as a bare read+write while a sibling (or even a
// comment) kept the file-level substring green. Entries with marker
// 'transactIo' are file-level units (the whole module's RMW discipline is the
// contract) and keep the file-wide check.
const INVENTORY: Array<{ file: string; marker: string }> = [
  { file: 'evolution-core/src/json-sidecar.ts', marker: 'transactFenced' },
  { file: 'evolution-core/src/usage.ts', marker: 'mutateUsageOn' },
  { file: 'evolution-core/src/usage.ts', marker: 'updateSuppressedOn' },
  { file: 'evolution-core/src/evolution-events.ts', marker: 'appendEvolutionEvent' },
  { file: 'evolution-core/src/mutations.ts', marker: 'recordMutation' },
  { file: 'evolution-activity/src/index.ts', marker: 'transactIo' },
  { file: 'evolution-activity/src/feedback/index.ts', marker: 'transactIo' },
  // The file medium rides transactFenced; the v2 domain medium rides StoreService.command
  // (the kernel transaction), so the inventory names the file carrier and the R7 mediums
  // are covered by the store-service contract tests.
  { file: 'evolution-core/src/memory-store.ts', marker: 'fileMemoryMedium' },
]

/** The three shapes a write can reach the backend transaction through. */
const TRANSACTION_BACKED = ['transactIo', 'transactFenced', 'transactSidecar']

/** Does this text reach the transaction through one of the three shapes? */
function reachesTransaction(text: string): boolean {
  return TRANSACTION_BACKED.some(token => text.includes(token))
}

/** Extract the body of a top-level (possibly `export`ed/`async`) function
 * declaration: from the `function <marker>` keyword to the first line-start
 * closing brace. The inventoried sources are linted at 2-space indent, so
 * nested closers are indented and the first column-0 `}` closes the function. */
function functionBodyOf(source: string, marker: string): string | null {
  const match = new RegExp(`(async )?function ${marker}\\b`).exec(source)
  if (match === null) return null
  const end = source.indexOf('\n}', match.index)
  return end === -1 ? source.slice(match.index) : source.slice(match.index, end)
}

describe('sidecar transaction inventory (P1-③ decisions.md §8.3)', () => {
  it('every inventory entry implements its RMW through a transaction-backed carrier', async () => {
    const failures: string[] = []
    for (const entry of INVENTORY) {
      const source = await readFile(join(root, entry.file), 'utf8')
      if (entry.marker === 'transactIo') {
        if (!reachesTransaction(source)) {
          failures.push(`${entry.file}: missing transaction-backed RMW (transactIo/transactFenced/transactSidecar)`)
        }
        continue
      }
      const body = functionBodyOf(source, entry.marker)
      if (body === null) {
        failures.push(`${entry.file} (${entry.marker}): function not found — update the inventory`)
      } else if (!reachesTransaction(body)) {
        failures.push(`${entry.file} (${entry.marker}): the inventoried function no longer references a transaction-backed carrier (bare read+write RMW?)`)
      }
    }
    expect(failures).toEqual([])
  })

  it('the shared carrier is the one raw transactIo call site for the sidecars', async () => {
    const source = await readFile(join(root, 'evolution-core/src/json-sidecar.ts'), 'utf8')
    // The carrier's own transaction call is what every inventoried writer now
    // funnels through; pin it by shape, not by a bare substring.
    expect(source).toContain('await transactIo(io, path, task)')
    expect(source).toContain('await withWrite({ fence }, run)')
  })

  it('the inventory stays in lockstep with the documented sidecar list', async () => {
    // The documented list (release decisions v2 §8.3, archived in git history)
    // names the sidecars: usage / suppressed / mutations / activity / feedback
    // (+ memory media) plus the rc.68 event log, and (P1-3/P1-10) the shared
    // carrier that owns their transaction call. The count is an EXACT pin
    // (v21 T-1 — the old `>= 7` could not see an entry being swapped): adding
    // or removing an inventory row is a deliberate contract change and updates
    // this number in the same diff.
    expect(INVENTORY.length).toBe(8)
  })
})
