/** Build the full migration plan from the old home (read-only): fingerprint, liveness precheck, profile, every C3 importer. */
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { newMigrationId } from '../kernel/ids.ts'
import { sha256Hex } from '../shared/content.ts'
import { buildLegacyPlan, isPlatformForeign, type LegacyMove } from './legacy.ts'
import { labelFor, type ImportContext } from './model.ts'
import { dirNames, fileNames, isProcessAlive, readJsonOrNull, statKind, walkFiles } from './fsutil.ts'
import { importAudit } from './import-audit.ts'
import { importMemory } from './import-memory.ts'
import { importMerge } from './import-merge.ts'
import { importSidecars, importUnits } from './import-sidecars.ts'
import { importSkills } from './import-skills.ts'
import { importState } from './import-state.ts'
import { importUsageAndSuppressed } from './import-usage.ts'
import { emptyCounts, PlanBuilder, type MigrationPlan } from './model.ts'
import { mapProfile } from './profile.ts'
import type { MigrateRoots } from './paths.ts'
import { detectGeneration, readStoreV2, type OldGeneration, type StoreV2Read } from './store-v2.ts'

export const TOOL_VERSION = '0.70.0'
export interface LivenessReport { active: string[] }
export interface BuiltPlan { plan: MigrationPlan; fingerprint: string; liveness: LivenessReport; legacyPlan: LegacyMove[]; store: StoreV2Read; generation: OldGeneration; startedAt: string }
const readJson = (path: string): Record<string, unknown> | null => { const p = readJsonOrNull(path); return p !== null && p.ok && typeof p.value === 'object' && p.value !== null ? p.value as Record<string, unknown> : null }
const readPid = (path: string): number | null => { try { const pid = Number(readFileSync(path, 'utf8').trim().split(/\s+/)[0] ?? ''); return Number.isInteger(pid) && pid > 0 ? pid : null } catch { return null } }

/** Refuse a write migration while the old runtime may still be alive (C3 §4 precondition). */
export function checkOldRuntime(roots: MigrateRoots, now: number): LivenessReport {
  const out: LivenessReport = { active: [] }, home = roots.evolutionHome
  for (const name of fileNames(join(home, 'merge', 'run-owners'))) {
    if (!name.endsWith('.json')) continue
    const hb = readJson(join(home, 'merge', 'run-owners', name))?.heartbeatAt
    if (typeof hb === 'number' && now - hb <= 90_000) out.active.push(`run-owner:${name}`)
  }
  for (const name of fileNames(join(home, 'leases'))) {
    if (!name.endsWith('.json')) continue
    const v = readJson(join(home, 'leases', name))
    if (v !== null && v.state === 'active' && typeof v.expiresAt === 'number' && v.expiresAt > now && (v.pid === process.pid || (typeof v.pid === 'number' && isProcessAlive(v.pid)))) out.active.push(`lease:${name}`)
  }
  for (const rel of ['state.lock', '.authority/home.lock', '.tree-lock']) {
    try { if (!statSync(join(home, rel)).isFile()) continue } catch { continue }
    if (rel === '.tree-lock') continue // retired <=0.44 lock: reported only, never blocks
    const pid = readPid(join(home, rel))
    if (pid !== null && pid !== process.pid && isProcessAlive(pid)) out.active.push(`lock:${rel}(pid=${pid})`)
  }
  return out
}

function fingerprint(roots: MigrateRoots, store: StoreV2Read, generation: OldGeneration): string {
  const lines = [`generation=${generation}`, `storeHead=${store.head?.commitId ?? ''}`, `storeUpdatedAt=${store.head?.updatedAt ?? ''}`]
  const add = (abs: string, meta: boolean): void => {
    try { const st = statSync(abs); lines.push(meta ? `${abs}|${st.size}|${Math.trunc(st.mtimeMs)}` : `${abs}|${st.size}|${sha256Hex(readFileSync(abs))}`) } catch { /* absent */ }
  }
  for (const root of [roots.skillsRoot, roots.memoryRoot, roots.oldRoots.dshSkills]) for (const abs of walkFiles(root, new Set(['.git']))) add(abs, false)
  const home = roots.evolutionHome
  for (const abs of walkFiles(home, new Set(['.git']))) {
    const rel = abs.slice(home.length + 1).replace(/\\/g, '/'), base = rel.split('/').pop() ?? ''
    if (rel.startsWith('migration/') || rel.startsWith('legacy-0.69/') || rel.startsWith('stage/') || base === 'session-query.db' || base.startsWith('session-query.db-')) continue
    add(abs, false)
  }
  for (const abs of walkFiles(roots.oldRoots.dshUnits)) add(abs, true)
  for (const abs of walkFiles(roots.oldRoots.dshMerge)) add(abs, true)
  add(roots.oldRoots.storagesEvolution, false)
  if (roots.profileDir !== null) for (const name of ['cordis.patch.yml', 'settings.yaml', 'settings.yaml.imported', 'package.json', '.evolution-install.json']) add(join(roots.profileDir, name), false)
  return sha256Hex(lines.sort().join('\n'))
}

function applyProfile(ctx: ImportContext, roots: MigrateRoots, fp: string): void {
  const b = ctx.b, pm = mapProfile(roots.profile, fp)
  b.p.rows = pm.rows
  b.p.settings = pm.settings
  for (const u of pm.unmapped) b.unmapped(u.legacyPath, u.reason, u.detail)
  for (const n of pm.notes) b.note(n.code, n.subject, n.detail, `profile:${roots.profileDir ?? ''}`)
  const artifactId = b.artifact('migration.profile', JSON.stringify(pm.artifact, null, 2), ctx.now, { sourceFingerprint: fp, rows: pm.rows.length, settings: pm.settings.length })
  b.record('profile.mapping', { artifactId, rows: pm.rows.length, settings: pm.settings.length, bundle: roots.profile.bundle ?? null, bundleVersion: roots.profile.bundleVersion ?? null, installRange: roots.profile.installRange ?? null, patched: false }, ctx.now)
  b.p.profile = { dir: roots.profileDir, artifactId, rows: pm.rows, settings: pm.settings, bundle: roots.profile.bundle ?? null, bundleVersion: roots.profile.bundleVersion ?? null, installRange: roots.profile.installRange ?? null, patched: false, note: 'mapping recorded + raw profile backed up; cordis.patch.yml not rewritten in G2 (C2 config/G4 rows pending)' }
}

function importAll(ctx: ImportContext, roots: MigrateRoots): void {
  const b = ctx.b
  importSkills(ctx)
  const rootLabel = labelFor(ctx, roots.skillsRoot)
  importSidecars(ctx, roots.skillsRoot, rootLabel, false)
  if (roots.oldRoots.dshSkills !== roots.skillsRoot && statDir(roots.oldRoots.dshSkills)) importSidecars(ctx, roots.oldRoots.dshSkills, labelFor(ctx, roots.oldRoots.dshSkills), true)
  importUnits(ctx)
  importUsageAndSuppressed(ctx, rootLabel)
  importMemory(ctx)
  importState(ctx)
  importMerge(ctx)
  importAudit(ctx)
  for (const [p, why] of [[roots.oldRoots.domainMapPath, 'domain-map'], [roots.oldRoots.projectionJournalPath, 'projection-journal'], [roots.oldRoots.viewSnapshotsPath, 'view-snapshots'], [join(roots.evolutionHome, '.root-migration.json'), 'root-migration'], [join(roots.skillsRoot, '.root-migration.json'), 'root-migration']] as const) if (statKind(p) === 'file') { b.p.hashes[labelFor(ctx, p)] = sha256Hex(readFileSync(p)); ctx.data.push({ legacyPath: labelFor(ctx, p), target: 'legacy-0.69(archived; not imported)', action: 'archived', count: 1 }); b.note('legacy-file-archived', why, 'derived cache/marker archived in legacy-0.69 only; not imported into 1.0 state (DCR-MIG-10)', labelFor(ctx, p)) }
  for (const name of dirNames(roots.evolutionHome)) if (isPlatformForeign(name)) {
    const p = join(roots.evolutionHome, name)
    b.p.counts.platformForeignKept = Number(b.p.counts.platformForeignKept ?? 0) + 1
    ctx.data.push({ legacyPath: labelFor(ctx, p), target: 'kept(platform-native)', action: 'kept', count: 1 })
    b.note('platform-foreign-skipped', name, 'platform-native file stays in place: not migrated, not moved to legacy-0.69, not backed up (C3 F01)', labelFor(ctx, p))
  }
  for (const name of dirNames(join(roots.dshHome, 'storages'))) if (name !== 'evolution.json') ctx.data.push({ legacyPath: `storages/${name}`, target: 'dropped(foreign:platform)', action: 'dropped', count: 1 })
}

function finalize(ctx: ImportContext, fp: string, legacyPlan: LegacyMove[]): void {
  const b = ctx.b, p = b.p
  p.data = ctx.data
  p.counts.legacyPlanItems = legacyPlan.length
  const legacyMap = {
    schemaVersion: 1, sourceFingerprint: fp, legacyPaths: ctx.data, historyBlobs: p.legacyMap.historyBlobs ?? {},
    proposals: p.proposals.map((x) => ({ proposalId: x.proposalId, kind: x.kind, status: x.status })), runs: p.runs.map((x) => ({ runId: x.runId, kind: x.kind, status: x.status })),
    artifacts: p.artifacts.map((a) => ({ id: a.id, kind: a.kind, legacyPath: a.meta.legacyPath ?? null })),
  }
  const mapText = JSON.stringify(legacyMap), mapArtifactId = b.artifact('migration.legacy_map', mapText, ctx.now, { sourceFingerprint: fp })
  const summary = { schemaVersion: 1, artifactId: mapArtifactId, sha256: sha256Hex(mapText), counts: { legacyPaths: ctx.data.length, historyBlobs: Object.keys((p.legacyMap.historyBlobs as Record<string, string> | undefined) ?? {}).length, proposals: p.proposals.length, runs: p.runs.length, artifacts: p.artifacts.length } }
  const summaryText = JSON.stringify(summary)
  b.meta('migration.legacy_map', summaryText)
  b.check('legacy_map.summary-bytes', summaryText.length <= 4096, `len=${summaryText.length}`, '<=4096', summaryText.length)
  p.counts.contentRows = p.contents.length; p.counts.pathRows = p.paths.length; p.counts.eventsStored = p.events.length
  p.counts.artifacts = p.artifacts.length; p.counts.proposals = p.proposals.length; p.counts.usageRows = p.usages.length; p.counts.metaRows = p.metas.length
  b.check('paths.unique', new Set(p.paths.map((x) => x.path)).size === p.paths.length, undefined, p.paths.length, new Set(p.paths.map((x) => x.path)).size)
}

export function buildMigrationPlan(roots: MigrateRoots, now: () => number): BuiltPlan {
  const startedAt = new Date(now()).toISOString(), migrationId = newMigrationId(now())
  const b = new PlanBuilder(migrationId, now)
  b.p.counts = emptyCounts()
  const store = readStoreV2(roots.evolutionHome)
  const detected = detectGeneration(roots.evolutionHome, roots.dshHome, store)
  const fp = fingerprint(roots, store, detected.generation)
  const ctx: ImportContext = { roots, store, generation: detected.generation, b, now: now(), data: [] }
  b.p.source = {
    migrationId, dshHome: roots.dshHome, evolutionHome: roots.evolutionHome, skillsRoot: roots.skillsRoot, memoryRoot: roots.memoryRoot,
    profileDir: roots.profileDir, generation: detected.generation, generationReasons: detected.reasons, storeV2Head: store.head?.commitId ?? null,
    oldVersion: roots.profile.bundleVersion ?? roots.profile.installRange ?? null, bundle: roots.profile.bundle ?? null, env: roots.env,
    rootsOrigin: roots.origin, oldRoots: roots.oldRoots, sourceFingerprint: fp, startedAt,
  }
  applyProfile(ctx, roots, fp)
  importAll(ctx, roots)
  const legacyPlan = buildLegacyPlan(roots)
  finalize(ctx, fp, legacyPlan)
  const plan = b.finish()
  const liveness = checkOldRuntime(roots, now())
  return { plan, fingerprint: fp, liveness, legacyPlan, store, generation: detected.generation, startedAt }
}

function statDir(path: string): boolean { try { return statSync(path).isDirectory() } catch { return false } }
