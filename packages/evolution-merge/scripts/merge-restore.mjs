#!/usr/bin/env node
/**
 * MERGE OPS RESTORE — thin operator entry for the ops restore (SYS-G8-BACKUP).
 *
 * This file is argument parsing, exit codes and output ONLY. Manifest validation
 * (every entry path/bytes/sha256), the backup-file size/sha verification, the
 * home-relation check, path containment, the `.pre-restore` rollback and the
 * per-file copy live in the ONE facade: `restoreOpsBackup` in
 * `lib/types/domain/backup.js`, with the IO seam from the sibling core build.
 * The script hashes, path-guards, renames and copies nothing itself, and the
 * boundary guard (`tests/gates/backup-boundary.spec.ts`) fails if that changes.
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
const facadePath = resolve(scriptDir, '../lib/types/domain/backup.js')
if (!existsSync(facadePath)) {
  console.error('merge-restore: ' + facadePath + ' is missing — run build-lib first (node packages/evolution/scripts/build-lib.mjs)')
  process.exit(1)
}

/** The core IO seam: the sibling build in the release tree, the package dependency when installed. */
const CORE_CANDIDATES = [
  () => import('../../evolution-core/lib/index.js'),
  () => import('@lmzhen/dsh-evolution-core'),
  () => import('@deepseek-ai/dsh-evolution-core'),
]

async function loadCore() {
  const failures = []
  for (const candidate of CORE_CANDIDATES) {
    try { return await candidate() } catch (error) { failures.push(error instanceof Error ? error.message : String(error)) }
  }
  console.error('merge-restore: cannot load the evolution core IO seam — run build-lib first (node packages/evolution/scripts/build-lib.mjs)')
  for (const failure of failures) console.error('  ' + failure.split('\n')[0])
  process.exit(1)
}

const [{ nodeEvolutionIo }, { restoreOpsBackup }] = await Promise.all([loadCore(), import('../lib/types/domain/backup.js')])
const io = nodeEvolutionIo()
let result
try {
  result = await restoreOpsBackup(io, manifestPath, home)
  // `--home` is the operator's explicit restore destination: when it differs
  // from the manifest's recorded home the facade asks for a conscious override,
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
