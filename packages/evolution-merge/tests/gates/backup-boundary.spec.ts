// @tier pre-tag
/**
 * SYS-G8-BACKUP closure guard: every backup epoch goes through the
 * `domain/backup.ts` facade (or the pre-1b format implementation it delegates
 * to). Operator scripts stay thin wrappers; a backup write/restore outside the
 * allowlist is a violation. Red test: injecting a backup-path write into an
 * internal module trips the scan.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const PKG = new URL('../../', import.meta.url)

/** Files that may own a backup epoch's write/restore (facade + thin entries + script wrappers). */
const BACKUP_ALLOWLIST: readonly { file: string; purpose: string }[] = [
  { file: 'src/domain/backup.ts', purpose: 'the ONE facade (all three epoch branches)' },
  { file: 'src/domain/state-bootstrap.ts', purpose: 'v2 epoch entry (facade call inside the v2->v3 gate)' },
  { file: 'src/domain/pre-1b-backup.ts', purpose: 'pre-1b format implementation delegated by the facade' },
  { file: 'src/domain/pair-ledger.ts', purpose: 'pre-1b epoch entry (facade call inside the v3->v4 gate)' },
  { file: 'src/domain/schema4.ts', purpose: 'readiness backupMissing fact (read-only)' },
  { file: 'src/domain/merge-snapshot.ts', purpose: 'backup-missing note derived from readiness (read-only)' },
  { file: 'scripts/merge-backup.mjs', purpose: 'ops epoch thin wrapper (scripts cannot import TS)' },
  { file: 'scripts/merge-migrate.mjs', purpose: 'ops restore/dry-run thin wrapper' },
  { file: 'scripts/merge-restore.mjs', purpose: 'ops restore thin wrapper (same manifest contract)' },
  { file: 'src/doctor.ts', purpose: 'read-only backup presence/sha doctor fact' },
]

const ALLOW = new Set(BACKUP_ALLOWLIST.map(entry => entry.file))

/** Files that own a backup epoch's durable paths or restore calls. */
function backupOwners(files: ReadonlyMap<string, string>): string[] {
  return [...files.entries()]
    .filter(([, text]) => /\bv2BackupPath\b|\bpre1bRoot\b|\bpre1bDir\b|backup-manifest\.json|\bcreatePre1bBackup\b|\brestoreOpsBackup\b|\bbookupEpoch\b|\bbackupEpoch\s*\(/.test(text))
    .map(([file]) => file)
    .sort()
}

async function packageFiles(): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const root = PKG.pathname.replace(/^\/([A-Za-z]:)/, '$1')
  const walk = async (dir: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const rel = prefix === '' ? entry.name : prefix + '/' + entry.name
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'lib' || entry.name === 'dist') continue
        await walk(join(dir, entry.name), rel)
      } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.mjs')) {
        out.set(rel, await readFile(join(dir, entry.name), 'utf8'))
      }
    }
  }
  await walk(root + 'src', 'src')
  await walk(root + 'scripts', 'scripts')
  return out
}

it('SYS-G8-BACKUP: backup epochs are written/restored only inside the facade allowlist', async () => {
  const files = await packageFiles()
  const outside = backupOwners(files).filter(file => !ALLOW.has(file))
  expect(outside, 'backup write/restore outside the facade allowlist: ' + outside.join(', ')).toEqual([])
  for (const entry of BACKUP_ALLOWLIST) expect(entry.purpose.length, entry.file).toBeGreaterThan(0)
})

it('SYS-G8-BACKUP: the guard rejects a backup write injected into an internal module (red test)', () => {
  const injected = new Map<string, string>([
    ['src/domain/reconcile.ts', 'await io.writeText(v2BackupPath(home), stateText)'],
    ['src/domain/backup.ts', 'export async function backupEpoch() {}'],
    ['scripts/merge-backup.mjs', 'writeFileSync(join(out, "backup-manifest.json"))'],
  ])
  expect(backupOwners(injected).filter(file => !ALLOW.has(file))).toEqual(['src/domain/reconcile.ts'])
})

it('SYS-G8-BACKUP: every entry point calls the facade, and the ops script keeps its quiesce gate', async () => {
  const files = await packageFiles()
  expect(files.get('src/domain/state-bootstrap.ts')).toContain('backupEpoch(')
  expect(files.get('src/domain/pair-ledger.ts')).toContain('backupEpoch(')
  expect(files.get('scripts/merge-backup.mjs')).toContain('--quiesce')
  // No entry re-implements the v2 copy outside the facade.
  expect(files.get('src/domain/state-bootstrap.ts')).not.toMatch(/transactIo\(io, backup/)
})
