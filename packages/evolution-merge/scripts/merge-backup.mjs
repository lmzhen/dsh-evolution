#!/usr/bin/env node
/**
 * MERGE OPS BACKUP — thin operator entry for the ops backup epoch (SYS-G8-BACKUP).
 *
 * This file is argument parsing, exit codes and output ONLY. The quiesce gate,
 * the walked copy roots, the byte/hash manifest and every write live in the ONE
 * facade: `backupEpoch({ kind: 'ops' })` in `lib/types/domain/backup.js`, with
 * the IO seam from the sibling core build. The script walks, hashes, copies and
 * writes no backup byte itself, and the boundary guard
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
const facadePath = resolve(scriptDir, '../lib/types/domain/backup.js')
if (!existsSync(facadePath)) {
  console.error('merge-backup: ' + facadePath + ' is missing — run build-lib first (node packages/evolution/scripts/build-lib.mjs)')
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
  console.error('merge-backup: cannot load the evolution core IO seam — run build-lib first (node packages/evolution/scripts/build-lib.mjs)')
  for (const failure of failures) console.error('  ' + failure.split('\n')[0])
  process.exit(1)
}

const [{ nodeEvolutionIo }, { backupEpoch }] = await Promise.all([loadCore(), import('../lib/types/domain/backup.js')])
let result
try {
  result = await backupEpoch({ kind: 'ops', io: nodeEvolutionIo(), home, outDir: out, quiesce })
} catch (error) {
  console.error('backup failed: ' + (error instanceof Error ? error.message : String(error)))
  process.exit(1)
}
if (!result.ok) {
  console.error('backup refused [' + result.code + ']: ' + result.message)
  process.exit(result.code === 'backup-refused-quiesce' ? 3 : 1)
}
console.log('MERGE BACKUP OK files=' + String(result.files ?? 0) + ' out=' + out)
