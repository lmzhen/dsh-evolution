#!/usr/bin/env node
/**
 * MERGE OPS RESTORE — thin operator entry for the ops restore (SYS-G8-BACKUP).
 *
 * This file is argument parsing, exit codes and output ONLY. Manifest validation
 * (every entry path/bytes/sha256), the backup-file size/sha verification, the
 * home-relation check, path containment, the `.pre-restore` rollback and the
 * per-file copy live in the ONE cordis-free engine: `restoreOpsBackup` in
 * `lib/types/domain/ops-backup.js`; the script supplies the node IO adapter
 * (`scripts/node-io.mjs`). The script hashes, path-guards, renames and copies
 * nothing itself, and the boundary guard
 * (`tests/gates/backup-boundary.spec.ts`) fails if that changes.
 *
 * Usage: node scripts/merge-restore.mjs --home <home> --backup <dir>
 * Exit:  0 ok · 2 usage · 1 restore refusal/failure
 */
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = new Map()
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1])
const homeArg = args.get('--home')
const backupArg = args.get('--backup')
if (!homeArg || !backupArg) {
  console.error('usage: node scripts/merge-restore.mjs --home <home> --backup <dir>')
  process.exit(2)
}
const home = resolve(homeArg)
const backup = resolve(backupArg)
const manifestPath = join(backup, 'backup-manifest.json')

const scriptDir = dirname(fileURLToPath(import.meta.url))
const enginePath = resolve(scriptDir, '../lib/types/domain/ops-backup.js')
if (!existsSync(enginePath)) {
  console.error('merge-restore: ' + enginePath + ' is missing — run build-lib first (node packages/evolution/scripts/build-lib.mjs)')
  process.exit(1)
}

const [{ restoreOpsBackup }, { nodeOpsIo }] = await Promise.all([
  import('../lib/types/domain/ops-backup.js'),
  import('./node-io.mjs'),
])
const io = nodeOpsIo()
let result
try {
  result = await restoreOpsBackup(io, manifestPath, home)
  // `--home` is the operator's explicit restore destination: when it differs
  // from the manifest's recorded home the engine asks for a conscious override,
  // which the CLI supplies here (the old script had no home check at all).
  if (!result.ok && result.code === 'backup-home-override-required') {
    console.error('merge-restore: ' + result.message)
    result = await restoreOpsBackup(io, manifestPath, home, { allowHomeOverride: true })
  }
} catch (error) {
  console.error('restore failed: ' + (error instanceof Error ? error.message : String(error)))
  process.exit(1)
}
if (!result.ok) {
  console.error('restore failed [' + result.code + ']: ' + result.message)
  process.exit(1)
}
console.log('MERGE RESTORE OK files=' + String(result.restored))
