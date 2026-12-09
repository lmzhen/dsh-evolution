// @tier pre-tag
/**
 * SYS-G8-BACKUP closure guard: every backup epoch goes through the
 * `domain/backup.ts` facade (or the pre-1b format implementation it delegates
 * to), and the operator scripts stay THIN CALLERS of that facade — a backup
 * write/restore outside the allowlist is a violation, and so is a wrapper that
 * grows its own copy/hash/path logic. Red tests: injecting a facade-bypassing
 * copy into an internal module, and injecting copy/restore primitives into a
 * wrapper script, both trip the scan.
 */
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const PKG = new URL('../../', import.meta.url)

/** Files that may own a backup epoch's write/restore (facade + thin entries + script callers). */
const BACKUP_ALLOWLIST: readonly { file: string; purpose: string }[] = [
  { file: 'src/domain/backup.ts', purpose: 'the ONE epoch facade (v2/pre-1b branches; delegates ops to the engine)' },
  { file: 'src/domain/ops-backup.ts', purpose: 'the cordis-free ops backup/restore engine (the single implementation the scripts load)' },
  { file: 'src/domain/state-bootstrap.ts', purpose: 'v2 epoch entry (facade call inside the v2->v3 gate)' },
  { file: 'src/domain/pre-1b-backup.ts', purpose: 'pre-1b format implementation delegated by the facade' },
  { file: 'src/domain/pair-ledger.ts', purpose: 'pre-1b epoch entry (facade call inside the v3->v4 gate)' },
  { file: 'src/domain/schema4.ts', purpose: 'readiness backupMissing fact (read-only)' },
  { file: 'src/domain/merge-snapshot.ts', purpose: 'backup-missing note derived from readiness (read-only)' },
  { file: 'scripts/merge-backup.mjs', purpose: 'ops epoch CALLER: args/exit/output only, delegates to backupOpsEpoch' },
  { file: 'scripts/node-io.mjs', purpose: 'the scripts\' only node IO adapter; carries no backup logic' },
  { file: 'scripts/merge-migrate.mjs', purpose: 'migration caller: spawns the restore script under its lock' },
  { file: 'scripts/merge-restore.mjs', purpose: 'ops restore CALLER: args/exit/output only, delegates to restoreOpsBackup' },
  { file: 'src/doctor.ts', purpose: 'read-only backup presence/sha doctor fact' },
]

const ALLOW = new Set(BACKUP_ALLOWLIST.map(entry => entry.file))

/**
 * The wrapper scripts may call the facade but never carry its primitives: a
 * wrapper that hashes, walks, copies, renames or writes a manifest is the
 * second implementation this guard exists to forbid (P1-1 of the 0.66 review).
 */
const WRAPPER_FORBIDDEN: readonly { readonly file: string; readonly tokens: readonly string[]; readonly reason: string }[] = [
  {
    file: 'scripts/merge-backup.mjs',
    tokens: ['copyFileSync', 'writeFileSync', 'readdirSync', 'readFileSync', 'createHash', 'statSync', 'mkdirSync', 'function walk'],
    reason: 'own walk/copy/hash/manifest logic — call backupOpsEpoch instead',
  },
  {
    file: 'scripts/merge-restore.mjs',
    tokens: ['copyFileSync', 'renameSync', 'createHash', 'readFileSync', 'mkdirSync', 'rmSync', 'mkdtempSync', 'function safe'],
    reason: 'own sha/containment/rename/copy logic — call restoreOpsBackup instead',
  },
]

/** Files that own a backup epoch's durable paths or restore calls. */
function backupOwners(files: ReadonlyMap<string, string>): string[] {
  return [...files.entries()]
    .filter(([, text]) => /\bv2BackupPath\b|\bpre1bRoot\b|\bpre1bDir\b|backup-manifest\.json|\bcreatePre1bBackup\b|\brestoreOpsBackup\b|\bbookupEpoch\b|\bbookupOpsEpoch\b|\bbackupEpoch\s*\(/.test(text))
    .map(([file]) => file)
    .sort()
}

/** Every wrapper that re-implements a facade primitive. */
function wrapperViolations(files: ReadonlyMap<string, string>): string[] {
  const out: string[] = []
  for (const wrapper of WRAPPER_FORBIDDEN) {
    const text = files.get(wrapper.file)
    if (text === undefined) { out.push(wrapper.file + ': wrapper is missing'); continue }
    for (const token of wrapper.tokens) {
      if (text.includes(token)) out.push(wrapper.file + ': "' + token + '" — ' + wrapper.reason)
    }
  }
  return out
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

it('SYS-G8-BACKUP: the guard rejects a facade-bypassing copy injected into an internal module (red test)', () => {
  const injected = new Map<string, string>([
    ['src/domain/reconcile.ts', 'await io.copy(v2BackupPath(home), join(out, "backup-manifest.json"))'],
    ['src/domain/backup.ts', 'export async function backupEpoch() {}'],
    ['scripts/merge-restore.mjs', 'const restored = await restoreOpsBackup(io, manifestPath, home)'],
  ])
  // The script is a legit CALLER (allowlisted); the domain module is not.
  expect(backupOwners(injected).filter(file => !ALLOW.has(file))).toEqual(['src/domain/reconcile.ts'])
})

it('SYS-G8-BACKUP: the operator scripts are thin callers, not a second implementation', async () => {
  const files = await packageFiles()
  expect(wrapperViolations(files), 'the wrappers re-implement the facade').toEqual([])
})

it('SYS-G8-BACKUP: the guard rejects copy/restore primitives injected into a wrapper (red test)', () => {
  const injected = new Map<string, string>([
    ['scripts/merge-backup.mjs', 'copyFileSync(join(home, file.path), target)'],
    ['scripts/merge-restore.mjs', 'const sha = file => createHash("sha256").update(readFileSync(file)).digest("hex")'],
  ])
  expect(wrapperViolations(injected)).toEqual([
    'scripts/merge-backup.mjs: "copyFileSync" — own walk/copy/hash/manifest logic — call backupOpsEpoch instead',
    'scripts/merge-restore.mjs: "createHash" — own sha/containment/rename/copy logic — call restoreOpsBackup instead',
    'scripts/merge-restore.mjs: "readFileSync" — own sha/containment/rename/copy logic — call restoreOpsBackup instead',
  ])
})

it('SYS-G8-BACKUP: every entry point calls the facade, and the ops scripts keep their CLI contract', async () => {
  const files = await packageFiles()
  const backup = files.get('scripts/merge-backup.mjs') ?? ''
  const restore = files.get('scripts/merge-restore.mjs') ?? ''
  expect(files.get('src/domain/state-bootstrap.ts')).toContain('backupEpoch(')
  expect(files.get('src/domain/pair-ledger.ts')).toContain('backupEpoch(')
  expect(backup).toContain('backupOpsEpoch')
  expect(backup).toContain('--quiesce')
  expect(restore).toContain('restoreOpsBackup')
  expect(restore).toContain('--backup')
  // A missing build is a named refusal, not a module-resolution stack trace.
  expect(backup).toContain('build-lib')
  expect(restore).toContain('build-lib')
  // No entry re-implements the v2 copy outside the facade.
  expect(files.get('src/domain/state-bootstrap.ts')).not.toMatch(/transactIo\(io, backup/)
})
