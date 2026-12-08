// @tier pre-tag
/**
 * SYS-G8-BACKUP drills.
 *
 * The v2 / pre-1b / ops epochs back up an old home and restore exact bytes; the
 * ops restore refuses a tampered, escaping or weakly-declared backup before it
 * touches the home; and the TWO operator scripts really run (spawned `node`, not
 * simulated) through the same facade: quiesce refusal, backup, refusal of a
 * tampered copy, restore + `.pre-restore` rollback, cross-home override.
 */
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { backupEpoch, restoreOpsBackup } from '../src/domain/backup.ts'
import { v2BackupPath } from '../src/domain/state-bootstrap.ts'
import { pre1bDir } from '../src/domain/pre-1b-backup.ts'

const SCRIPTS = fileURLToPath(new URL('../scripts/', import.meta.url))
const sha = (text: string): string => createHash('sha256').update(text).digest('hex')

/** One operator-script reading (stdout/stderr/status). */
function runScript(script: string, args: readonly string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [join(SCRIPTS, script), ...args], { encoding: 'utf8' })
}

it('SYS-G8-BACKUP drill: the v2 epoch keeps the exact pre-migration bytes read-only and refuses conflicting bytes', async () => {
  const home = await tempRoot('dsh-backup-drill-v2-')
  const io = nodeEvolutionIo()
  const state = JSON.stringify({ schemaVersion: 2, rows: [{ id: 'r1' }] }) + '\n'
  await mkdir(join(home, 'merge'), { recursive: true })
  await writeFile(join(home, 'merge', 'merge-state.json'), state)
  const first = await backupEpoch({ kind: 'v2', io, home, stateText: state })
  expect(first).toMatchObject({ ok: true, kind: 'v2' })
  expect(await readFile(v2BackupPath(home), 'utf8')).toBe(state)
  // Idempotent re-run with the same bytes is allowed; different bytes are blocked.
  expect(await backupEpoch({ kind: 'v2', io, home, stateText: state })).toMatchObject({ ok: true })
  const conflict = await backupEpoch({ kind: 'v2', io, home, stateText: '{"schemaVersion":2,"rows":[]}\n' })
  expect(conflict).toMatchObject({ ok: false, code: 'merge-state-migration-blocked' })
})

it('SYS-G8-BACKUP drill: the pre-1b epoch snapshots the old v3 home and the restore returns the bytes', async () => {
  const home = await tempRoot('dsh-backup-drill-pre1b-')
  const io = nodeEvolutionIo()
  const state = JSON.stringify({ schemaVersion: 3, rows: [] }) + '\n'
  await mkdir(join(home, 'merge'), { recursive: true })
  await writeFile(join(home, 'merge', 'merge-state.json'), state)
  const backed = await backupEpoch({ kind: 'pre-1b', io, home })
  expect(backed).toMatchObject({ ok: true, kind: 'pre-1b' })
  if (!backed.ok || backed.id === undefined) throw new Error('pre-1b backup missing id')
  const manifest = JSON.parse(await readFile(join(pre1bDir(home, backed.id), 'manifest.json'), 'utf8')) as { state: { copy: string } }
  // Drill restore: copy the readonly snapshot back over a mutated state file.
  await writeFile(join(home, 'merge', 'merge-state.json'), '{"schemaVersion":3,"rows":[{"id":"mutated"}]}\n')
  await writeFile(join(home, 'merge', 'merge-state.json'), await readFile(manifest.state.copy, 'utf8'))
  expect(await readFile(join(home, 'merge', 'merge-state.json'), 'utf8')).toBe(state)
})

it('SYS-G8-BACKUP drill: the ops epoch requires quiesce and restores the exact tree with a .pre-restore rollback', async () => {
  const home = await tempRoot('dsh-backup-drill-ops-')
  const out = await tempRoot('dsh-backup-out-ops-')
  const io = nodeEvolutionIo()
  const state = JSON.stringify({ schemaVersion: 4, rows: [] }) + '\n'
  await mkdir(join(home, 'merge'), { recursive: true })
  await writeFile(join(home, 'merge', 'merge-state.json'), state)
  await writeFile(join(home, 'runs.json'), '{"schemaVersion":2,"runs":[]}\n')
  const quiesce = join(home, 'quiesce.json')
  await writeFile(quiesce, '{"stopped":true}\n')
  // Without a quiesce marker the epoch refuses.
  expect(await backupEpoch({ kind: 'ops', io, home, outDir: out, quiesce: join(home, 'missing.json') }))
    .toMatchObject({ ok: false, code: 'backup-refused-quiesce' })
  const backed = await backupEpoch({ kind: 'ops', io, home, outDir: out, quiesce })
  expect(backed).toMatchObject({ ok: true, kind: 'ops', files: 2 })
  const manifestPath = join(out, 'backup-manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { home: string; files: { path: string; bytes: number; sha256: string }[] }
  expect(manifest.home).toBe(home)
  for (const entry of manifest.files) {
    expect(entry.path.length).toBeGreaterThan(0)
    expect(Number.isInteger(entry.bytes)).toBe(true)
    expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/)
    const text = await readFile(join(out, entry.path), 'utf8')
    expect(entry.bytes).toBe(Buffer.byteLength(text, 'utf8'))
    expect(entry.sha256).toBe(sha(text))
  }
  // Drill restore: mutate the home, then restore from the manifest; the old bytes stay as .pre-restore.
  const mutated = '{"schemaVersion":4,"rows":[{"id":"mutated"}]}\n'
  await writeFile(join(home, 'merge', 'merge-state.json'), mutated)
  const restored = await restoreOpsBackup(io, manifestPath, home)
  expect(restored).toMatchObject({ ok: true, restored: 2 })
  expect(await readFile(join(home, 'merge', 'merge-state.json'), 'utf8')).toBe(state)
  expect(await readFile(join(home, 'merge', 'merge-state.json.pre-restore'), 'utf8')).toBe(mutated)
  // The backup copies are not affected by later home mutations.
  expect(await readFile(join(out, 'merge', 'merge-state.json'), 'utf8')).toBe(state)
})

it('SYS-G8-BACKUP drill: the ops restore refuses tampered, escaping, weakly-declared or cross-home backups before writing', async () => {
  const home = await tempRoot('dsh-backup-refuse-')
  const out = await tempRoot('dsh-backup-refuse-out-')
  const io = nodeEvolutionIo()
  const state = '{"schemaVersion":4,"rows":[]}\n'
  await mkdir(join(home, 'merge'), { recursive: true })
  await writeFile(join(home, 'merge', 'merge-state.json'), state)
  const quiesce = join(home, 'quiesce.json')
  await writeFile(quiesce, '{"stopped":true}\n')
  expect(await backupEpoch({ kind: 'ops', io, home, outDir: out, quiesce })).toMatchObject({ ok: true, files: 1 })
  const manifestPath = join(out, 'backup-manifest.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { home: string; files: { path: string; bytes: number; sha256: string }[] }
  const entry = manifest.files[0] as { path: string; bytes: number; sha256: string }

  // (a) A home other than the recorded one needs the explicit override.
  const clean = await tempRoot('dsh-backup-refuse-clean-')
  expect(await restoreOpsBackup(io, manifestPath, clean)).toMatchObject({ ok: false, code: 'backup-home-override-required' })
  expect(await restoreOpsBackup(io, manifestPath, clean, { allowHomeOverride: true }))
    .toMatchObject({ ok: true, restored: 1 })
  expect(await readFile(join(clean, entry.path), 'utf8')).toBe(state)

  // (b) A missing backup file is refused.
  const backupState = join(out, entry.path)
  const kept = await readFile(backupState, 'utf8')
  await rm(backupState)
  expect(await restoreOpsBackup(io, manifestPath, home)).toMatchObject({ ok: false, code: 'backup-file-missing' })
  await writeFile(backupState, kept)

  // (c) Same-size tampering is caught by the sha, and nothing is written first.
  await writeFile(backupState, kept.replace('rows', 'ROWS'))
  const live = '{"schemaVersion":4,"rows":[{"id":"live"}]}\n'
  await writeFile(join(home, 'merge', 'merge-state.json'), live)
  expect(await restoreOpsBackup(io, manifestPath, home)).toMatchObject({ ok: false, code: 'backup-file-mismatch' })
  expect(await readFile(join(home, entry.path), 'utf8')).toBe(live)

  // (d) An entry without bytes/sha256 is not a backup entry.
  const weakPath = join(out, 'backup-manifest.weak.json')
  await writeFile(weakPath, JSON.stringify({ ...manifest, files: [{ path: entry.path }] }))
  expect(await restoreOpsBackup(io, weakPath, home)).toMatchObject({ ok: false, code: 'backup-manifest-invalid' })

  // (e) A relative path that escapes the backup/home roots is refused.
  const escapePath = join(out, 'backup-manifest.escape.json')
  await writeFile(escapePath, JSON.stringify({ ...manifest, files: [{ path: '../escape.json', bytes: 2, sha256: sha('{}') }] }))
  expect(await restoreOpsBackup(io, escapePath, home)).toMatchObject({ ok: false, code: 'backup-path-escape' })
})

it('SYS-G8-BACKUP drill: the operator scripts run quiesce -> backup -> refuse tampered -> restore through the facade', async () => {
  const home = await tempRoot('dsh-backup-script-')
  const out = await tempRoot('dsh-backup-script-out-')
  const state = '{"schemaVersion":4,"rows":[]}\n'
  await mkdir(join(home, 'merge'), { recursive: true })
  await writeFile(join(home, 'merge', 'merge-state.json'), state)
  await writeFile(join(home, 'runs.json'), '{"schemaVersion":2,"runs":[]}\n')
  const quiesce = join(home, 'quiesce.json')
  await writeFile(quiesce, '{"stopped":true}\n')

  // No --quiesce argument: usage refusal (exit 2), the facade is never reached.
  const missingQuiesce = runScript('merge-backup.mjs', ['--home', home, '--out', out])
  expect(missingQuiesce.status, String(missingQuiesce.stderr)).toBe(2)
  expect(String(missingQuiesce.stderr)).toContain('--quiesce')

  // A marker that says the writer is still running is refused (exit 3).
  const notStopped = join(home, 'not-stopped.json')
  await writeFile(notStopped, '{"stopped":false}\n')
  const refused = runScript('merge-backup.mjs', ['--home', home, '--out', out, '--quiesce', notStopped])
  expect(refused.status, String(refused.stderr)).toBe(3)
  expect(String(refused.stderr)).toContain('refused')

  // Quiesced backup through the facade.
  const backed = runScript('merge-backup.mjs', ['--home', home, '--out', out, '--quiesce', quiesce])
  expect(backed.status, String(backed.stderr)).toBe(0)
  expect(String(backed.stdout)).toContain('MERGE BACKUP OK')
  const manifestPath = join(out, 'backup-manifest.json')
  expect(existsSync(manifestPath)).toBe(true)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { files: { path: string; bytes: number; sha256: string }[] }
  expect(manifest.files.length).toBe(2)
  for (const entry of manifest.files) {
    expect(entry.path.length).toBeGreaterThan(0)
    expect(Number.isInteger(entry.bytes)).toBe(true)
    expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/)
  }

  // Tamper the backup copy (same byte length) — the restore script must refuse through the facade.
  const backupState = join(out, 'merge', 'merge-state.json')
  const backupText = await readFile(backupState, 'utf8')
  await writeFile(backupState, backupText.replace('rows', 'ROWS'))
  const live = '{"schemaVersion":4,"rows":[{"id":"live"}]}\n'
  await writeFile(join(home, 'merge', 'merge-state.json'), live)
  const tampered = runScript('merge-restore.mjs', ['--home', home, '--backup', out])
  expect(tampered.status, String(tampered.stderr)).toBe(1)
  expect(String(tampered.stderr)).toContain('backup-file-mismatch')
  expect(await readFile(join(home, 'merge', 'merge-state.json'), 'utf8')).toBe(live)

  // A clean re-backup heals the copy; the restore succeeds and keeps the replaced bytes as .pre-restore.
  const cleaned = runScript('merge-backup.mjs', ['--home', home, '--out', out, '--quiesce', quiesce])
  expect(cleaned.status, String(cleaned.stderr)).toBe(0)
  const live2 = '{"schemaVersion":4,"rows":[{"id":"live2"}]}\n'
  await writeFile(join(home, 'merge', 'merge-state.json'), live2)
  const restored = runScript('merge-restore.mjs', ['--home', home, '--backup', out])
  expect(restored.status, String(restored.stderr)).toBe(0)
  expect(String(restored.stdout)).toContain('MERGE RESTORE OK')
  expect(await readFile(join(home, 'merge', 'merge-state.json'), 'utf8')).toBe(live)
  expect(await readFile(join(home, 'merge', 'merge-state.json.pre-restore'), 'utf8')).toBe(live2)

  // A different --home is the explicit operator override; it restores there and says so.
  const second = await tempRoot('dsh-backup-script-second-')
  const overridden = runScript('merge-restore.mjs', ['--home', second, '--backup', out])
  expect(overridden.status, String(overridden.stderr)).toBe(0)
  expect(String(overridden.stderr)).toContain('allowHomeOverride')
  expect(await readFile(join(second, 'merge', 'merge-state.json'), 'utf8')).toBe(live)
}, 120_000)
