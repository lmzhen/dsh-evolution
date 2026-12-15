/** `@deepseek-ai/dsh-evolution/migrate` entry (G2, 10 §5.5/§6.11, 15, 22 §9, 24 R3): independent one-shot migrator; never imported by rows/runtime; sunset 1.2.0. CLI: `node src/migrate.ts home --dsh-home <dir> --dry-run|--commit|--resume`. */
import { pathToFileURL } from 'node:url'
import { runMigrateCli } from './migrate/cli.ts'

export { migrateHome } from './migrate/home.ts'
export { verifyMigratedHome, rollbackPreActive, purgeLegacy, cleanupMigrationResidue, MigrationCrashError } from './migrate/activate.ts'
export { rollbackFromBackup, verifyBackup } from './migrate/backup.ts'
export { resolveMigrateRoots } from './migrate/paths.ts'
export { runMigrateCli } from './migrate/cli.ts'
export type { MigrationResult, MigrationReport, MigrationStatus, MigrationMode, MigrateOptions, MigrateCrashPoint, CheckEntry } from './migrate/model.ts'

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runMigrateCli(process.argv.slice(2)).then((code) => { process.exitCode = code }).catch((e: unknown) => { console.error(e); process.exitCode = 1 })
}
