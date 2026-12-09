#!/usr/bin/env node
/**
 * MERGE OPS BACKUP — thin operator entry for the ops backup epoch (SYS-G8-BACKUP).
 *
 * This file is argument parsing, exit codes and output ONLY. The quiesce gate,
 * the walked copy roots, the byte/hash manifest and every write live in the ONE
 * cordis-free engine: `backupOpsEpoch` in `lib/types/domain/ops-backup.js`; the
 * script supplies the node IO adapter (`scripts/node-io.mjs`). The script walks,
 * hashes, copies and writes no backup byte itself, and the boundary guard
 * (`tests/gates/backup-boundary.spec.ts`) fails if that ever changes.
 *
 * Usage: node scripts/merge-backup.mjs --home <home> --out <dir> --quiesce <json>
 * Exit:  0 ok · 2 usage · 3 quiesce refusal · 1 backup failure
 */
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = new Map()
for (let i = 2; i < process.argv.length; i += 2) args.set(process.argv[i], process.argv[i + 1])
const homeArg = args.get('--home')
const outArg = args.get('--out')
const quiesceArg = args.get('--quiesce')
if (!homeArg || !outArg || !quiesceArg) {
  console.error('usage: node scripts/merge-backup.mjs --home <home> --out <dir> --quiesce <json>')
  process.exit(2)
}
const home = resolve(homeArg)
const out = resolve(outArg)
const quiesce = resolve(quiesceArg)

const scriptDir = dirname(fileURLToPath(import.meta.url))
const enginePath = resolve(scriptDir, '../lib/types/domain/ops-backup.js')
if (!existsSync(enginePath)) {
  console.error('merge-backup: ' + enginePath + ' is missing — run build-lib first (node packages/evolution/scripts/build-lib.mjs)')
  process.exit(1)
}

const [{ backupOpsEpoch }, { nodeOpsIo }] = await Promise.all([
  import('../lib/types/domain/ops-backup.js'),
  import('./node-io.mjs'),
])
let result
try {
  result = await backupOpsEpoch({ io: nodeOpsIo(), home, outDir: out, quiesce })
} catch (error) {
  console.error('backup failed: ' + (error instanceof Error ? error.message : String(error)))
  process.exit(1)
}
if (!result.ok) {
  console.error('backup refused [' + result.code + ']: ' + result.message)
  process.exit(result.code === 'backup-refused-quiesce' ? 3 : 1)
}
console.log('MERGE BACKUP OK files=' + String(result.files ?? 0) + ' out=' + out)
