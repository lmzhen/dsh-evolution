/**
 * `@deepseek-ai/dsh-evolution/migrate` entry (G2, 10 §5.5/§6.11, 15, 22 §9, 24 R3).
 * Independent one-shot migrator: read old 0.69.1 home → backup → staging `migration/home.db` →
 * ACTIVATE handshake → rebuild → report. Never imported by rows/runtime (`verify-structure` R01);
 * sunset 1.2.0. CLI: `node src/migrate.ts home --dsh-home <dir> --dry-run|--commit|--resume`.
 */
import { pathToFileURL } from 'node:url'
import { runMigrateCli } from './migrate/cli.ts'

export { migrateHome } from './migrate/home.ts'
export { verifyMigratedHome, rollbackPreActive, purgeLegacy, cleanupMigrationResidue, MigrationCrashError } from './migrate/activate.ts'
export { rollbackFromBackup, verifyBackup, createBackup } from './migrate/backup.ts'
export { resolveMigrateRoots, stagingPaths } from './migrate/paths.ts'
export { buildMigrationPlan, checkOldRuntime, TOOL_VERSION } from './migrate/build.ts'
export { writeStaging } from './migrate/stage.ts'
export { runMigrateCli } from './migrate/cli.ts'
export type { MigrationResult, MigrationReport, MigrationStatus, MigrationMode, MigrateOptions, MigrateCrashPoint, CheckEntry, PlanProposal } from './migrate/model.ts'

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) {
  runMigrateCli(process.argv.slice(2)).then((code) => { process.exitCode = code }).catch((e: unknown) => { console.error(e); process.exitCode = 1 })
}
