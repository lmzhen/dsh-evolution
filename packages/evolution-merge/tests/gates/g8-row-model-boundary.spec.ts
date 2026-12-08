// @tier pre-tag
/**
 * SYS-G8-ROWMODEL closure guard (boundary + sunset, not a 300-file migration).
 *
 * Four row models exist while the staged migration retires the legacy one:
 *   V4Row      — internal/persisted model (state.ts loadMergeStateV4; all
 *                transactions/recovery read and write V4Row; S2a moved the
 *                read-only runtime paths to it).
 *   MergeRow   — legacy CLI/wire view, materialised ONLY by legacyViewOf at an edge.
 *   V3Row      — pre-v4 file format, read-only migration bridge (sunset 0.67).
 *   MergeRowV2 — pre-v3 ledger format, read-only bridge (sunset 0.67).
 *
 * This guard pins where a legacy row view may be MATERIALISED and where the S1
 * compatibility loader may still be read. Internal read/transaction boundaries
 * must use V4Row. The 0.67 deletion plan lives in
 * D:/dsh/_lab/audit3/sys-g8-rowmodel-closure.md.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const SRC = new URL('../../src/', import.meta.url)

interface AllowEntry { readonly file: string; readonly purpose: string; readonly sunset: string }

/** The WRITTEN-DOWN legacy boundary: every allowed location carries a purpose + sunset. */
const LEGACY_EDGE_ALLOWLIST: readonly AllowEntry[] = [
  { file: 'domain/row-v4.ts', purpose: 'the ONE legacy edge projection (legacyViewOf)', sunset: '0.67 deletes it with the legacy CLI wire' },
  { file: 'state.ts', purpose: 'S1 compatibility adapter + pre-v4 read-only bridge', sunset: '0.67: adapter deleted; bridge until the migration floor moves' },
  { file: 'failure-outcome.ts', purpose: 'transaction result -> legacy result DTO (S2b edge)', sunset: '0.67 after S2b+S2c' },
  { file: 'pending-actions.ts', purpose: 'transaction result -> legacy result DTO (S2b edge)', sunset: '0.67 after S2b+S2c' },
  { file: 'round2-execute.ts', purpose: 'transaction result -> legacy result DTO (S2b edge)', sunset: '0.67 after S2b+S2c' },
  { file: 'scan-run.ts', purpose: 'legacy scan seed/ports + result DTO (S2b/S2c edge)', sunset: '0.67 after S2b+S2c' },
  { file: 'runtime.ts', purpose: 'pair/resume/approve write-path prechecks still read the S1 view (3 sites)', sunset: '0.67 after S2b+S2c' },
  { file: 'approve-command.ts', purpose: 'approve body S1 stateRows input (legacy view)', sunset: '0.67 after S2b+S2c' },
  { file: 'resume-command.ts', purpose: 'resume body S1 state rows input (legacy view)', sunset: '0.67 after S2b+S2c' },
  { file: 'index.ts', purpose: 'plugin scaffold S1 state read for supersede/reconcile notes', sunset: '0.67 after S2b+S2c' },
]

const allowFiles = new Set(LEGACY_EDGE_ALLOWLIST.map(entry => entry.file))

/** Files that MATERIALISE a legacy row view or read the S1 compatibility loader. */
function legacyEdgeUsers(files: ReadonlyMap<string, string>): string[] {
  return [...files.entries()]
    .filter(([, text]) => /\blegacyViewOf\s*\(|\bloadMergeState\s*\(/.test(text))
    .map(([file]) => file)
    .sort()
}

/** Legacy conversion points that must NOT be re-added (renamed in S1). */
function staleProjectionUsers(files: ReadonlyMap<string, string>): string[] {
  return [...files.entries()].filter(([, text]) => /\bv4ToLegacy\b/.test(text)).map(([file]) => file).sort()
}

async function sourceFiles(): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const root = SRC.pathname.replace(/^\/([A-Za-z]:)/, '$1')
  const walk = async (dir: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : prefix + '/' + entry.name
      if (entry.isDirectory()) await walk(join(dir, entry.name), rel)
      else if (entry.name.endsWith('.ts')) out.set(rel, await readFile(join(dir, entry.name), 'utf8'))
    }
  }
  await walk(root, '')
  return out
}

it('SYS-G8-ROWMODEL: legacy row views are materialised ONLY inside the written-down allowlist', async () => {
  const files = await sourceFiles()
  const users = legacyEdgeUsers(files)
  const outside = users.filter(file => !allowFiles.has(file))
  expect(outside, 'legacy row view outside the allowlist: ' + outside.join(', ')).toEqual([])
  // The allowlist stays explicit: every entry carries a purpose and a sunset.
  for (const entry of LEGACY_EDGE_ALLOWLIST) {
    expect(entry.purpose.length, entry.file).toBeGreaterThan(0)
    expect(entry.sunset.length, entry.file).toBeGreaterThan(0)
  }
  // The renamed projection never returns under its old name.
  expect(staleProjectionUsers(files)).toEqual([])
})

it('SYS-G8-ROWMODEL: the guard rejects a legacy projection injected into an internal file (red test)', () => {
  // Same predicate the tree scan uses, over an injected file map: a legacy view
  // in an internal module (domain/reconcile.ts) must be reported.
  const injected = new Map<string, string>([
    ['domain/reconcile.ts', "const legacy = legacyViewOf(v4Row)"],
    ['domain/row-v4.ts', 'export function legacyViewOf() {}'],
    ['state.ts', "import { loadMergeState } from './state.ts'"],
  ])
  expect(legacyEdgeUsers(injected).filter(file => !allowFiles.has(file))).toEqual(['domain/reconcile.ts'])
  // Control: removing the injected reference passes.
  injected.set('domain/reconcile.ts', 'export const reconcile = 1')
  expect(legacyEdgeUsers(injected).filter(file => !allowFiles.has(file))).toEqual([])
})

it('SYS-G8-ROWMODEL: appending the old projection name to an internal file trips the stale-name guard', () => {
  const injected = new Map<string, string>([['domain/reconcile.ts', 'const x = v4ToLegacy(row)']])
  expect(staleProjectionUsers(injected)).toEqual(['domain/reconcile.ts'])
})

it('SYS-G8-ROWMODEL: the internal read-only runtime paths consume V4 rows (S2a)', async () => {
  const runtime = await readFile(new URL('runtime.ts', SRC), 'utf8')
  expect(runtime).toContain('rowsOfV4(')
  // Only the documented S2b/S2c write/approval prechecks may read the S1 view.
  expect(runtime.match(/loadMergeState\(/g)?.length ?? 0).toBeLessThanOrEqual(3)
})

it('SYS-G8-ROWMODEL: the four row models are declared exactly as documented', async () => {
  const declared = async (file: string, pattern: RegExp): Promise<void> => {
    expect(await readFile(new URL(file, SRC), 'utf8'), file).toMatch(pattern)
  }
  await declared('domain/row-v4.ts', /export type V4Row =/)
  await declared('contracts.ts', /export interface MergeRow\b/)
  await declared('domain/row-v3.ts', /export type V3Row =/)
  await declared('domain/row.ts', /export interface MergeRowV2\b/)
})
