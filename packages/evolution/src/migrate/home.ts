/** `migrate home` orchestration: dry-run / commit / resume + already-migrated/empty + report assembly + failure rollback. */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { openHomeDb } from '../kernel/db.ts'
import { HomeLock } from '../kernel/lock.ts'
import { HomeReader } from '../kernel/read.ts'
import { createPlatformLockPort } from '../platform/lock.ts'
import { TOOL_VERSION, buildMigrationPlan } from './build.ts'
import { createBackup } from './backup.ts'
import { MigrationCrashError, activateStaged, cleanupMigrationResidue, inspectMigration, resumeActivation, rollbackPreActive, verifyMigratedHome } from './activate.ts'
import { buildLegacyPlan } from './legacy.ts'
import { dirNames, readJsonOrNull, statKind, writeTextAtomic } from './fsutil.ts'
import { emptyCounts, type MigrationMode, type MigrationReport, type MigrationResult, type MigrateOptions, type MigrationStatus } from './model.ts'
import { resolveMigrateRoots, stagingPaths, type MigrateRoots } from './paths.ts'
import { writeStaging } from './stage.ts'

type RootPaths = MigrateRoots['paths']

function baseReport(status: MigrationStatus, dryRun: boolean, resume: boolean, startedAt: string): MigrationReport {
  return { schemaVersion: 1, tool: 'dsh-evolution-migrate', toolVersion: TOOL_VERSION, startedAt, finishedAt: startedAt, status, dryRun, resume, source: {}, backup: null, counts: emptyCounts(), checks: [], hashes: {}, mappings: { rows: [], settings: [], data: [] }, divergences: [], unresolved: [], conflicts: [], unmapped: [], migrationNotes: [], legacy: {}, rollback: {}, warnings: [] }
}

function jsonObj(text: string | null): Record<string, any> | null {
  if (text === null) return null
  try { const v = JSON.parse(text) as unknown; return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, any> : null } catch { return null }
}

function readMeta(paths: RootPaths, key: string): string | null {
  let home: ReturnType<typeof openHomeDb> | null = null
  try { home = openHomeDb(paths.dbFile); return new HomeReader(home.db).getMeta(key) } catch { return null } finally { try { home?.close() } catch { /* ignore */ } }
}

function dbCounts(paths: RootPaths): Record<string, any> {
  const home = openHomeDb(paths.dbFile)
  try {
    const n = (sql: string): number => Number((home.db.prepare(sql).get() as { n?: number } | undefined)?.n ?? 0)
    const info = jsonObj(new HomeReader(home.db).getMeta('migration.info'))
    return { ...(info?.counts ?? {}), paths: n('SELECT COUNT(*) AS n FROM path WHERE deleted=0'), content: n('SELECT COUNT(*) AS n FROM content'), events: n('SELECT COUNT(*) AS n FROM event'), artifacts: n('SELECT COUNT(*) AS n FROM artifact'), proposals: n('SELECT COUNT(*) AS n FROM proposal'), runs: n('SELECT COUNT(*) AS n FROM run'), usage: n('SELECT COUNT(*) AS n FROM usage'), meta: n('SELECT COUNT(*) AS n FROM meta') }
  } finally { home.close() }
}

function hasLegacyData(roots: MigrateRoots): boolean {
  const { paths, oldRoots } = roots
  const entries = dirNames(paths.homeDir).filter((n) => !['migration', 'legacy-0.69', 'stage'].includes(n) && !n.startsWith('home.db') && !n.startsWith('home.lock') && !n.includes('.evolution-tmp-'))
  return entries.length > 0 || statKind(paths.skillsRoot) === 'dir' || statKind(paths.memoryRoot) === 'dir' || statKind(oldRoots.dshSkills) === 'dir' || statKind(oldRoots.dshUnits) === 'dir' || statKind(oldRoots.dshMerge) === 'dir' || statKind(oldRoots.storagesEvolution) !== 'absent'
}

function writeReportFiles(roots: MigrateRoots, report: MigrationReport, reportPath: string | undefined, backupDir: string | null, homeReport: boolean): string | null {
  const text = `${JSON.stringify(report, null, 2)}\n`, sp = stagingPaths(roots.paths)
  let written: string | null = null
  const main = homeReport ? sp.reportFile : (statKind(roots.paths.migrationRoot) === 'dir' ? sp.stagingReport : null)
  if (main !== null) { writeTextAtomic(main, text); written = main }
  if (backupDir !== null && statKind(backupDir) === 'dir') writeTextAtomic(join(backupDir, 'migration-report.json'), text)
  if (reportPath !== undefined && reportPath.trim() !== '') { writeTextAtomic(reportPath, text); written = reportPath }
  return written
}

function failReport(roots: MigrateRoots, startedAt: string, err: unknown, dryRun: boolean, resume: boolean, reportPath: string | undefined, backupDir: string | null, extra: Record<string, unknown> = {}): MigrationResult {
  const report = baseReport('failed', dryRun, resume, startedAt)
  const e = err instanceof Error ? err as Error & { code?: string; params?: Record<string, unknown> } : null
  report.error = { code: e?.code ?? 'HOME_SCHEMA_MIGRATION_FAILED', message: e?.message ?? String(err), ...(e?.params === undefined ? {} : { params: e.params }) }
  report.source = { dshHome: roots.dshHome, evolutionHome: roots.evolutionHome, skillsRoot: roots.skillsRoot, memoryRoot: roots.memoryRoot, profileDir: roots.profileDir }
  report.finishedAt = new Date().toISOString()
  Object.assign(report, extra)
  return { status: 'failed', exitCode: 1, report, reportPath: writeReportFiles(roots, report, reportPath, backupDir, false) }
}

/** Report for an activated home (already-migrated, resumed, or freshly committed). */
function dbResult(roots: MigrateRoots, startedAt: string, opts: { dryRun: boolean; resume: boolean; status: 'success' | 'already-migrated'; reportPath?: string; backupDir?: string | null }): MigrationResult {
  const paths = roots.paths, v = verifyMigratedHome(paths), info = jsonObj(readMeta(paths, 'migration.info')) ?? {}
  const backupDir = opts.backupDir ?? info.backup?.dir ?? null
  const report = baseReport(opts.status === 'already-migrated' && !v.ok ? 'partial' : opts.status, opts.dryRun, opts.resume, startedAt)
  report.source = info.source ?? { dshHome: roots.dshHome, evolutionHome: roots.evolutionHome, skillsRoot: roots.skillsRoot, memoryRoot: roots.memoryRoot, profileDir: roots.profileDir, sourceFingerprint: v.fingerprint }
  report.counts = { ...(info.counts ?? {}), ...dbCounts(paths) }
  report.checks = v.checks
  report.verification = { ok: v.ok, checks: v.checks }
  report.legacy = { dir: paths.legacyRoot, exists: existsSync(paths.legacyRoot) }
  report.backup = backupDir === null ? null : { dir: backupDir, complete: true }
  report.rollback = { backupDir, command: backupDir === null ? null : 'migrate rollback --backup <dir>', verified: false }
  report.warnings = v.ok ? [] : ['activated home failed verification; run `migrate verify`']
  report.finishedAt = new Date().toISOString()
  if (!v.ok) report.error = { code: 'HOME_SCHEMA_MIGRATION_FAILED', message: 'activated home failed verification' }
  const rp = opts.reportPath !== undefined && opts.reportPath.trim() !== '' ? (writeTextAtomic(opts.reportPath, `${JSON.stringify(report, null, 2)}\n`), opts.reportPath) : (!opts.dryRun ? writeReportFiles(roots, report, undefined, backupDir, true) : null)
  return { status: report.status, exitCode: v.ok ? 0 : 1, report, reportPath: rp }
}

function planReport(plan: ReturnType<typeof buildMigrationPlan>['plan'], status: MigrationStatus, dryRun: boolean, resume: boolean, startedAt: string, extra: Record<string, unknown> = {}): MigrationReport {
  const report = baseReport(status, dryRun, resume, startedAt)
  report.source = plan.source
  report.counts = { ...plan.counts, contentRows: plan.contents.length, pathRows: plan.paths.length, eventsStored: plan.events.length, artifacts: plan.artifacts.length, proposals: plan.proposals.length, usageRows: plan.usages.length, metaRows: plan.metas.length }
  report.checks = plan.checks
  report.hashes = { source: plan.hashes }
  report.mappings = { rows: plan.rows, settings: plan.settings, data: plan.data }
  report.divergences = plan.divergences
  report.unresolved = plan.unresolved
  report.conflicts = plan.conflicts
  report.unmapped = plan.unmapped
  report.migrationNotes = plan.notes
  report.profile = plan.profile
  return Object.assign(report, extra)
}

async function locked<T>(roots: MigrateRoots, opts: MigrateOptions, fn: () => Promise<T>): Promise<T> {
  return new HomeLock(opts.lock ?? createPlatformLockPort(), roots.paths.lockAnchor).run(fn)
}

/** Entry point: read-only dry-run, one-shot commit (backup→staging→ACTIVATE→report), or resume a half-done run. */
export async function migrateHome(opts: MigrateOptions = {}): Promise<MigrationResult> {
  const now = opts.now ?? (() => Date.now()), startedAt = new Date(now()).toISOString()
  const mode: MigrationMode = opts.mode ?? 'dry-run', dryRun = mode === 'dry-run', resume = mode === 'resume'
  const roots = resolveMigrateRoots(opts), paths = roots.paths, state = inspectMigration(paths)
  try {
    if (state.homeDbExists) {
      if (state.homeDbError !== null) return failReport(roots, startedAt, Object.assign(new Error(state.homeDbError.message), { code: state.homeDbError.code ?? 'HOME_DB_CORRUPT' }), dryRun, resume, opts.reportPath, null)
      if (state.homeDbState === 'active') {
        let cleaned: string[] = []
        if (resume) { try { cleaned = await locked(roots, opts, async () => cleanupMigrationResidue(paths)) } catch { /* residue stays; verify reports it */ } }
        const res = dbResult(roots, startedAt, { dryRun, resume, status: 'already-migrated', ...(opts.reportPath === undefined ? {} : { reportPath: opts.reportPath }) })
        if (cleaned.length > 0) res.report.cleaned = cleaned
        return res
      }
      if (state.homeDbState === 'ready') {
        if (!resume) return failReport(roots, startedAt, Object.assign(new Error('migration activation is unfinished; run `migrate home --resume`'), { code: 'MIGRATION_REQUIRED', params: { state: 'ready' } }), dryRun, resume, opts.reportPath, null)
        return await locked(roots, opts, async () => {
          const r = resumeActivation(roots, null, { ...(opts.crashAt === undefined ? {} : { crashAt: opts.crashAt }), ...(opts.onStep === undefined ? {} : { onStep: opts.onStep }) })
          if (r.result === undefined) return failReport(roots, startedAt, Object.assign(new Error('nothing to resume'), { code: 'MIGRATION_STAGING_INVALID' }), dryRun, resume, opts.reportPath, null)
          return dbResult(roots, startedAt, { dryRun: false, resume: true, status: 'success', ...(opts.reportPath === undefined ? {} : { reportPath: opts.reportPath }) })
        })
      }
      return failReport(roots, startedAt, Object.assign(new Error(`illegal migration state ${String(state.homeDbState)}`), { code: 'MIGRATION_STAGING_INVALID' }), dryRun, resume, opts.reportPath, null)
    }
    const built = buildMigrationPlan(roots, now)
    if (dryRun) {
      const warnings = [...(built.liveness.active.length > 0 ? [`old runtime may still be alive: ${built.liveness.active.join(', ')}`] : []), ...(state.stagingExists || state.activateExists ? ['migration staging residue present; run `migrate home --resume`'] : [])]
      const report = planReport(built.plan, 'dry-run', true, false, startedAt, { legacy: { dir: paths.legacyRoot, plan: built.legacyPlan.map((m) => ({ kind: m.kind, mode: m.mode, from: m.from, to: m.to })) }, warnings })
      report.finishedAt = new Date().toISOString()
      const rp = opts.reportPath !== undefined && opts.reportPath.trim() !== '' ? (writeTextAtomic(opts.reportPath, `${JSON.stringify(report, null, 2)}\n`), opts.reportPath) : null
      return { status: 'dry-run', exitCode: 0, report, reportPath: rp }
    }
    if (!hasLegacyData(roots) && !state.stagingExists && !state.activateExists) {
      const report = planReport(built.plan, 'empty', false, resume, startedAt)
      report.finishedAt = new Date().toISOString()
      return { status: 'empty', exitCode: 0, report, reportPath: null }
    }
    if (mode === 'commit' && (state.stagingExists || state.activateExists)) return failReport(roots, startedAt, Object.assign(new Error('migration staging residue present; run `migrate home --resume`'), { code: 'MIGRATION_STAGING_INVALID' }), false, false, opts.reportPath, null)
    return await locked(roots, opts, async () => runMigration(roots, opts, built, { startedAt, resume, now }))
  } catch (e) {
    if (e instanceof MigrationCrashError) throw e
    return failReport(roots, startedAt, e, dryRun, resume, opts.reportPath, null)
  }
}

async function runMigration(roots: MigrateRoots, opts: MigrateOptions, built: ReturnType<typeof buildMigrationPlan>, ctx: { startedAt: string; resume: boolean; now: () => number }): Promise<MigrationResult> {
  const { startedAt, resume, now } = ctx, paths = roots.paths
  if (built.liveness.active.length > 0) return failReport(roots, startedAt, Object.assign(new Error(`old runtime may still be alive (${built.liveness.active.join(', ')}); stop the old host first`), { code: 'HOME_BUSY', params: { reasons: built.liveness.active } }), false, resume, opts.reportPath, null)
  if (resume) {
    const st = inspectMigration(paths)
    if (st.stagingExists || st.activateExists) {
      try {
        const r = resumeActivation(roots, buildLegacyPlan(roots), { ...(opts.crashAt === undefined ? {} : { crashAt: opts.crashAt }), ...(opts.onStep === undefined ? {} : { onStep: opts.onStep }) })
        if (r.result !== undefined) return dbResult(roots, startedAt, { dryRun: false, resume: true, status: 'success', ...(opts.reportPath === undefined ? {} : { reportPath: opts.reportPath }) })
        cleanupMigrationResidue(paths)
      } catch (e) {
        if (e instanceof MigrationCrashError) throw e
        if ((e as { params?: { failClosed?: boolean } }).params?.failClosed === true) throw e // tampered ACTIVATE: refuse, zero moves
        if (inspectMigration(paths).homeDbExists) throw e
        cleanupMigrationResidue(paths)
      }
    }
  }
  const reusable = resume && opts.backupDir === undefined ? findReusableBackup(roots, built.fingerprint) : undefined
  const backupDir = reusable ?? opts.backupDir
  const backup = createBackup(roots, built.fingerprint, { ...(backupDir === undefined ? {} : { backupDir }), migrationId: String(built.plan.source.migrationId ?? ''), now: now() })
  if (!backup.complete) return failReport(roots, startedAt, Object.assign(new Error(`backup failed: ${backup.error ?? 'unknown'}`), { code: 'HOME_SCHEMA_MIGRATION_FAILED', params: { backupDir: backup.dir } }), false, resume, opts.reportPath, null)
  return await runWithBackup(roots, opts, built, ctx, backup.dir)
}

function findReusableBackup(roots: MigrateRoots, fp: string): string | undefined {
  for (const name of dirNames(roots.paths.backupRoot)) {
    const dir = join(roots.paths.backupRoot, name), p = readJsonOrNull(join(dir, 'BACKUP_COMPLETE'))
    if (p !== null && p.ok && typeof p.value === 'object' && p.value !== null && (p.value as { sourceFingerprint?: string }).sourceFingerprint === fp) return dir
  }
  return undefined
}

function backupCounts(dir: string): { files: number; bytes: number; manifestSha256: string | null } {
  const p = readJsonOrNull(join(dir, 'BACKUP_COMPLETE'))
  if (p === null || !p.ok || typeof p.value !== 'object' || p.value === null) return { files: 0, bytes: 0, manifestSha256: null }
  const v = p.value as { files?: unknown; bytes?: unknown; manifestSha256?: unknown }
  return { files: typeof v.files === 'number' ? v.files : 0, bytes: typeof v.bytes === 'number' ? v.bytes : 0, manifestSha256: typeof v.manifestSha256 === 'string' ? v.manifestSha256 : null }
}

async function runWithBackup(roots: MigrateRoots, opts: MigrateOptions, built: ReturnType<typeof buildMigrationPlan>, ctx: { startedAt: string; resume: boolean; now: () => number }, backupDir: string): Promise<MigrationResult> {
  const { startedAt, resume, now } = ctx, paths = roots.paths, sp = stagingPaths(paths), info = { dir: backupDir, complete: true }
  try {
    if (opts.crashAt === 'after-backup') throw new MigrationCrashError('after-backup')
    const staging = writeStaging(sp.stagingDb, built.plan, { backupDir, reportFile: sp.reportFile, legacyRoot: paths.legacyRoot, startedAt }, now)
    const stagingChecks = [{ name: 'staging.quick_check', ok: staging.quickCheck }, { name: 'staging.foreign_key_check', ok: staging.foreignKey.length === 0 }, { name: 'staging.dirty-empty', ok: staging.counts.dirty === 0 }, { name: 'staging.state.ready', ok: staging.state === 'ready' }]
    if (stagingChecks.some((c) => !c.ok)) throw Object.assign(new Error('staging verification failed before ACTIVATE'), { code: 'MIGRATION_STAGING_INVALID', params: { checks: stagingChecks } })
    let activation: Awaited<ReturnType<typeof activateStaged>>
    try {
      activation = activateStaged(paths, built.legacyPlan, { ...(opts.crashAt === undefined ? {} : { crashAt: opts.crashAt }), ...(opts.onStep === undefined ? {} : { onStep: opts.onStep }) })
    } catch (e) {
      if (e instanceof MigrationCrashError) throw e
      const rb = rollbackPreActive(paths, { manifest: built.legacyPlan })
      return failReport(roots, startedAt, e, false, resume, opts.reportPath, backupDir, { rollback: { backupDir, command: 'migrate rollback --backup <dir>', preActive: rb, verified: false }, backup: info })
    }
    const verify = verifyMigratedHome(paths)
    const report = planReport(built.plan, verify.ok ? 'success' : 'partial', false, resume, startedAt, {
      backup: { ...info, ...backupCounts(backupDir) },
      legacy: { dir: paths.legacyRoot, retention: '>=1 minor or --purge-legacy', moved: activation.legacy.moved, copied: activation.legacy.copied, skipped: activation.legacy.skipped, conflicts: activation.legacy.conflicts },
      rollback: { backupDir, command: 'migrate rollback --backup <dir>', verified: false },
      verification: { ok: verify.ok, checks: verify.checks },
    })
    report.counts = { ...report.counts, ...dbCounts(paths), rebuiltFiles: activation.rebuild.written, rebuildUnknown: activation.rebuild.unknown.length }
    report.checks = [...built.plan.checks, ...verify.checks.map((c) => ({ ...c, name: `verify.${c.name}` }))]
    report.hashes = { ...report.hashes, content: { pathsDigest: jsonObj(readMeta(paths, 'migration.info'))?.pathsDigest ?? null, rows: report.counts.pathRows }, materialized: { files: verify.counts.materialized ?? 0 } }
    report.finishedAt = new Date().toISOString()
    if (!verify.ok) report.error = { code: 'HOME_SCHEMA_MIGRATION_FAILED', message: 'post-activation verification failed; backup + legacy are preserved (do not treat as success)' }
    return { status: report.status, exitCode: verify.ok ? 0 : 1, report, reportPath: writeReportFiles(roots, report, opts.reportPath, backupDir, true) }
  } catch (e) {
    if (e instanceof MigrationCrashError) throw e
    return failReport(roots, startedAt, e, false, resume, opts.reportPath, backupDir, { backup: info })
  }
}
