/** `migrate` CLI: `home [--dry-run|--commit|--resume]`, `verify`, `rollback --backup <dir>`, `purge-legacy` (DCR-C3-09). */
import { writeTextAtomic } from './fsutil.ts'
import { migrateHome } from './home.ts'
import { purgeLegacy, rollbackPreActive, verifyMigratedHome } from './activate.ts'
import { rollbackFromBackup } from './backup.ts'
import { resolveMigrateRoots } from './paths.ts'
import type { MigrateOptions } from './model.ts'

const USAGE = 'dsh-evolution migrate: home [--dsh-home <dir>] [--evolution-home <dir>] [--skills-root <dir>] [--memory-root <dir>] [--profile-dir <dir>] [--dry-run|--commit|--resume] [--backup-dir <dir>] [--report <file>] [--json] | verify | rollback --backup <dir> | purge-legacy'
const VALUE_FLAGS = new Set(['dsh-home', 'evolution-home', 'skills-root', 'memory-root', 'profile-dir', 'backup-dir', 'backup', 'report'])
export interface CliIO { stdout: (text: string) => void; stderr: (text: string) => void }

function parseArgs(argv: string[]): { command: string; values: Record<string, string>; flags: Set<string> } {
  const p = { command: 'home', values: {} as Record<string, string>, flags: new Set<string>() }
  let i = 0
  if (argv.length > 0 && !argv[0]!.startsWith('-')) { p.command = argv[0]!; i = 1 }
  for (; i < argv.length; i += 1) {
    const a = argv[i]!
    if (!a.startsWith('--')) continue
    const eq = a.indexOf('='), name = eq >= 0 ? a.slice(2, eq) : a.slice(2)
    if (eq >= 0) p.values[name] = a.slice(eq + 1)
    else if (VALUE_FLAGS.has(name) && i + 1 < argv.length) p.values[name] = argv[++i]!
    else p.flags.add(name)
  }
  return p
}

function optionsFrom(p: { values: Record<string, string> }): MigrateOptions {
  const v = p.values
  return { ...(v['dsh-home'] === undefined ? {} : { dshHome: v['dsh-home'] }), ...(v['evolution-home'] === undefined ? {} : { evolutionHome: v['evolution-home'] }), ...(v['skills-root'] === undefined ? {} : { skillsRoot: v['skills-root'] }), ...(v['memory-root'] === undefined ? {} : { memoryRoot: v['memory-root'] }), ...(v['profile-dir'] === undefined ? {} : { profileDir: v['profile-dir'] }), ...(v['backup-dir'] === undefined ? {} : { backupDir: v['backup-dir'] }), ...(v.report === undefined ? {} : { reportPath: v.report }) }
}

function summarize(report: Record<string, any>, reportPath: string | null): string {
  const c = report.counts as Record<string, unknown>
  return [`migration: ${String(report.status)} (dryRun=${String(report.dryRun)}, resume=${String(report.resume)})`, `source: generation=${String(report.source?.generation)} skills=${String(report.source?.skillsRoot)} memory=${String(report.source?.memoryRoot)}`, `counts: skills=${String(c.skills)} archived=${String(c.archivedSkills)} paths=${String(c.pathRows)} events=${String(c.events)} artifacts=${String(c.artifacts)} proposals=${String(c.proposals)} runs=${String(c.runs)}`, `notes=${(report.migrationNotes as unknown[] | undefined)?.length ?? 0} conflicts=${(report.conflicts as unknown[] | undefined)?.length ?? 0} unresolved=${(report.unresolved as unknown[] | undefined)?.length ?? 0} unmapped=${(report.unmapped as unknown[] | undefined)?.length ?? 0}`, `report: ${reportPath ?? '(not written)'}`].join('\n')
}

/** Run the CLI in-process; returns the exit code (0 ok, 1 failed, 2 usage). */
export async function runMigrateCli(argv: string[], io: CliIO = { stdout: (t) => console.log(t), stderr: (t) => console.error(t) }): Promise<number> {
  const p = parseArgs(argv)
  if (p.flags.has('help') || p.flags.has('h')) { io.stdout(USAGE); return 0 }
  const json = p.flags.has('json')
  try {
    if (p.command === 'home') {
      const mode = p.flags.has('resume') ? 'resume' : p.flags.has('commit') ? 'commit' : 'dry-run'
      const res = await migrateHome({ ...optionsFrom(p), mode })
      io.stdout(json ? JSON.stringify(res.report, null, 2) : summarize(res.report, res.reportPath))
      if (res.report.error !== undefined) io.stderr(`error: ${String(res.report.error.code)}: ${String(res.report.error.message)}`)
      return res.exitCode
    }
    const roots = resolveMigrateRoots(optionsFrom(p))
    if (p.command === 'verify') {
      const v = verifyMigratedHome(roots.paths), report = { schemaVersion: 1, tool: 'dsh-evolution-migrate', status: v.ok ? 'success' : 'failed', verification: v, counts: v.counts, state: v.state, fingerprint: v.fingerprint, residue: v.residue, legacyExists: v.legacyExists }
      if (p.values.report !== undefined) writeTextAtomic(p.values.report, `${JSON.stringify(report, null, 2)}\n`)
      if (json) io.stdout(JSON.stringify(report, null, 2))
      else { for (const c of v.checks) io.stdout(`${c.ok ? 'PASS' : 'FAIL'} ${c.name}${c.detail === undefined ? '' : ` — ${c.detail}`}`); io.stdout(v.ok ? 'verify: OK' : 'verify: FAILED') }
      return v.ok ? 0 : 1
    }
    if (p.command === 'rollback') {
      if (p.values.backup === undefined || p.values.backup.trim() === '') { io.stderr('rollback requires --backup <dir>'); return 2 }
      const r = rollbackFromBackup(roots, p.values.backup, Date.now())
      io.stdout(json ? JSON.stringify(r, null, 2) : r.ok ? `rollback: OK (restored ${r.restored.length} target(s))` : `rollback: FAILED — ${r.error ?? 'unknown'}`)
      return r.ok ? 0 : 1
    }
    if (p.command === 'purge-legacy') { const r = purgeLegacy(roots.paths); io.stdout(json ? JSON.stringify(r, null, 2) : `purge-legacy: ${r.removed ? 'removed' : 'absent'} ${r.path}`); return 0 }
    if (p.command === 'rollback-preactive') { const r = rollbackPreActive(roots.paths); io.stdout(json ? JSON.stringify(r, null, 2) : `rollback-preactive: ${r.ok ? 'ok' : `failed (${r.reason ?? ''})`}`); return r.ok ? 0 : 1 }
    io.stderr(`unknown command "${p.command}"\n${USAGE}`)
    return 2
  } catch (e) { io.stderr(`migrate: ${e instanceof Error ? e.message : String(e)}`); return 1 }
}
