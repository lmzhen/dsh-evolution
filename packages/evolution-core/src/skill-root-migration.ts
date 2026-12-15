/**
 * Skill-root migration: move family-owned skills from the old platform
 * filesystem root (`<DSH_HOME>/skills`) into the family-owned root
 * (`<DSH_HOME>/evolution/skills`).
 *
 * The migration is deliberately manifest-driven and conservative:
 * - ownership is proven by family state (tree/history/archive/usage), never by
 *   guessing from a filename;
 * - entries that cannot be proven are left untouched for the platform provider;
 * - a target collision fails the whole plan instead of overwriting;
 * - only `rename` is used (no copy fallback), so a partially moved tree is
 *   always explainable and rollbackable by the manifest.
 *
 * @module @deepseek-ai/dsh-evolution-core/skill-root-migration
 */
import { join } from 'node:path'
import type { EvolutionIo } from './io.ts'
import { isRecord } from './guards.ts'
// Kept local to keep this pure plan/executor importable without the platform
// runtime graph. The value is the same root-level directory skill-history owns.
const HISTORY_DIR = '.history'

/** Family sidecars that move with the tree. Unknown dot entries are not touched. */
export const SKILL_ROOT_MIGRATION_SIDECARS = Object.freeze([
  HISTORY_DIR,
  '.archive',
  '.mutations.json',
  '.usage.json',
  '.curator-suppressed.json',
  '.backups',
] as const)

export const SKILL_ROOT_MIGRATION_MANIFEST = '.root-migration.json'

export type SkillRootMigrationAction = 'move' | 'leave' | 'collision'

export interface SkillRootMigrationEntry {
  /** Top-level name under the old root, or the sidecar name. */
  readonly name: string
  readonly kind: 'skill' | 'sidecar'
  readonly action: SkillRootMigrationAction
  readonly source: string
  readonly target: string
}

export interface SkillRootMigrationPlan {
  readonly oldRoot: string
  readonly newRoot: string
  readonly entries: readonly SkillRootMigrationEntry[]
  readonly collisions: readonly SkillRootMigrationEntry[]
  readonly alreadyMigrated: boolean
  /** A pending manifest exists: finish the remaining moves instead of refusing. */
  readonly resuming: boolean
  readonly manifestPath: string
}

export interface SkillRootMigrationOptions {
  /** Additional names the caller can prove are family-owned (e.g. unit-store tree). */
  readonly knownNames?: Iterable<string>
  /** Dry-run only plans; it never writes. */
  readonly dryRun?: boolean
}

export interface SkillRootMigrationResult {
  readonly moved: readonly SkillRootMigrationEntry[]
  readonly left: readonly SkillRootMigrationEntry[]
  readonly manifestPath: string
}

export interface SkillRootMigrationRollbackResult {
  readonly restored: readonly SkillRootMigrationEntry[]
  readonly manifestPath: string
}

interface MigrationManifest {
  readonly version: 1
  readonly status: 'pending' | 'done'
  readonly oldRoot: string
  readonly newRoot: string
  readonly startedAt: string
  readonly entries: readonly SkillRootMigrationEntry[]
}

async function listSafe(io: EvolutionIo, path: string): Promise<string[]> {
  return await io.list(path)
}

async function existsSafe(io: EvolutionIo, path: string): Promise<boolean> {
  return await io.exists(path)
}

async function readTextSafe(io: EvolutionIo, path: string): Promise<string | null> {
  return await existsSafe(io, path) ? await io.readText(path) : null
}

/**
 * Collect names the family can prove it owns. A malformed/missing sidecar
 * contributes no names (it must not block a later repair), but an explicitly
 * supplied `knownNames` still does.
 */
export async function discoverFamilySkillNames(io: EvolutionIo, root: string, knownNames: Iterable<string> = []): Promise<ReadonlySet<string>> {
  const names = new Set<string>(knownNames)
  const historySkills = join(root, HISTORY_DIR, 'skills')
  for (const name of await listSafe(io, historySkills)) {
    if (!name.startsWith('.')) names.add(name)
  }
  const archive = join(root, '.archive')
  for (const entry of await listSafe(io, archive)) {
    if (entry.startsWith('.')) continue
    const original = await readTextSafe(io, join(archive, entry, '.archive-name'))
    names.add((original ?? entry).trim())
  }
  // A skill carrying the family marker is family-owned even before any
  // history/usage sidecar exists (first write may not have recorded history).
  for (const name of await listSafe(io, root)) {
    if (name === '' || name.startsWith('.')) continue
    if (await existsSafe(io, join(root, name, '.hermes-managed'))) names.add(name)
  }
  const usageText = await readTextSafe(io, join(root, '.usage.json'))
  if (usageText !== null) {
    try {
      const parsed = JSON.parse(usageText) as unknown
      if (isRecord(parsed)) {
        for (const name of Object.keys(parsed)) if (!name.startsWith('.')) names.add(name)
      }
    } catch {
      // A corrupt usage sidecar proves nothing; the tree still lists the skill.
    }
  }
  return names
}

/**
 * Build a deterministic plan. Unknown top-level entries are `leave`; known
 * entries whose target exists are `collision` and are never moved.
 */
function parseMigrationManifest(raw: string, path: string): { status: 'pending' | 'done'; entries: SkillRootMigrationEntry[] } {
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { throw new Error('skill-root migration: invalid manifest at ' + path) }
  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.entries) || (parsed.status !== 'pending' && parsed.status !== 'done')) {
    throw new Error('skill-root migration: invalid manifest at ' + path)
  }
  const entries = parsed.entries.filter((entry): entry is SkillRootMigrationEntry => isRecord(entry)
    && typeof entry.name === 'string'
    && typeof entry.source === 'string'
    && typeof entry.target === 'string'
    && (entry.kind === 'skill' || entry.kind === 'sidecar')
    && (entry.action === 'move' || entry.action === 'leave' || entry.action === 'collision'))
  if (entries.length !== parsed.entries.length) throw new Error('skill-root migration: invalid manifest at ' + path)
  return { status: parsed.status, entries }
}

export async function planSkillRootMigration(
  io: EvolutionIo,
  oldRoot: string,
  newRoot: string,
  options: SkillRootMigrationOptions = {},
): Promise<SkillRootMigrationPlan> {
  const manifestPath = join(newRoot, SKILL_ROOT_MIGRATION_MANIFEST)
  const manifestText = await readTextSafe(io, manifestPath)
  let baseEntries: SkillRootMigrationEntry[] = []
  let resuming = false
  let done = false
  if (manifestText !== null) {
    const manifest = parseMigrationManifest(manifestText, manifestPath)
    if (manifest.status === 'done') done = true
    else {
      baseEntries = manifest.entries
      resuming = true
    }
  }
  const familyNames = await discoverFamilySkillNames(io, oldRoot, options.knownNames)
  const oldEntries = await listSafe(io, oldRoot)
  const known = new Set(baseEntries.map(entry => entry.name))
  const scanned: SkillRootMigrationEntry[] = []
  for (const name of oldEntries) {
    if (name === '' || name === '.' || name === '..' || name.startsWith('.') || known.has(name)) continue
    const source = join(oldRoot, name)
    const target = join(newRoot, name)
    const action = !familyNames.has(name)
      ? 'leave'
      : await existsSafe(io, target) ? 'collision' : 'move'
    scanned.push({ name, kind: 'skill', action, source, target })
  }
  for (const name of SKILL_ROOT_MIGRATION_SIDECARS) {
    if (known.has(name)) continue
    const source = join(oldRoot, name)
    if (!await existsSafe(io, source)) continue
    const target = join(newRoot, name)
    const action = await existsSafe(io, target) ? 'collision' : 'move'
    scanned.push({ name, kind: 'sidecar', action, source, target })
  }
  if (done) {
    const newFamily = scanned.filter(entry => entry.kind === 'skill' && entry.action !== 'leave')
    const newSidecars = scanned.filter(entry => entry.kind === 'sidecar')
    if (newFamily.length > 0 || newSidecars.length > 0) {
      throw new Error('skill-root migration: done manifest exists but the old root has new family entries (' + [...newFamily, ...newSidecars].map(entry => entry.name).join(', ') + '); remove ' + manifestPath + ' to migrate them explicitly')
    }
    return { oldRoot, newRoot, entries: [], collisions: [], alreadyMigrated: true, resuming: false, manifestPath }
  }
  const entries = [...baseEntries, ...scanned]
  const collisions = entries.filter(entry => entry.action === 'collision')
  return { oldRoot, newRoot, entries, collisions, alreadyMigrated: false, resuming, manifestPath }
}

function manifestOf(plan: SkillRootMigrationPlan, status: MigrationManifest['status']): MigrationManifest {
  return { version: 1, status, oldRoot: plan.oldRoot, newRoot: plan.newRoot, startedAt: new Date().toISOString(), entries: plan.entries }
}

/**
 * Run plan+apply under a caller-supplied exclusive section. This is the pure
 * orchestration shared by the bootstrap row and tests; the row supplies the
 * HomeAuthority lock, the test supplies an identity lock.
 */
export async function migrateSkillRoot(
  io: EvolutionIo,
  oldRoot: string,
  newRoot: string,
  runExclusive: <T>(body: () => Promise<T>) => Promise<T>,
  options: SkillRootMigrationOptions = {},
): Promise<{ readonly plan: SkillRootMigrationPlan; readonly result: SkillRootMigrationResult }> {
  let plan: SkillRootMigrationPlan | undefined
  const result = await runExclusive(async () => {
    // Plan and apply share one held home-tree lock: another process writing
    // the old root between a lock-free plan and apply would be silently left
    // behind, and a second planner could overwrite the manifest.
    plan = await planSkillRootMigration(io, oldRoot, newRoot, options)
    if (options.dryRun === true) {
      return { moved: [], left: plan.entries.filter(entry => entry.action === 'leave'), manifestPath: plan.manifestPath }
    }
    return await applySkillRootMigration(io, plan)
  })
  if (plan === undefined) throw new Error('skill-root migration: plan never ran')
  return { plan, result }
}

/**
 * Apply a collision-free plan. The pending manifest is written before the first
 * rename; a crash leaves it in place so `rollback` can reconcile what moved.
 */
export async function applySkillRootMigration(io: EvolutionIo, plan: SkillRootMigrationPlan): Promise<SkillRootMigrationResult> {
  if (plan.alreadyMigrated) return { moved: [], left: plan.entries.filter(entry => entry.action === 'leave'), manifestPath: plan.manifestPath }
  if (plan.collisions.length > 0) {
    throw new Error('skill-root migration refused: target collisions: ' + plan.collisions.map(entry => entry.name).join(', '))
  }
  const plannedMoves = plan.entries.filter(entry => entry.action === 'move')
  if (plannedMoves.length === 0) {
    // Nothing to move (fresh home or only native skills): do not write a done
    // manifest. A later downgrade may add family skills to the old root and
    // must still be migrated instead of being blocked by an empty marker.
    return { moved: [], left: plan.entries.filter(entry => entry.action === 'leave'), manifestPath: plan.manifestPath }
  }
  await io.writeText(plan.manifestPath, JSON.stringify(manifestOf(plan, 'pending'), null, 2) + '\n')
  const moved: SkillRootMigrationEntry[] = []
  for (const entry of plan.entries) {
    if (entry.action !== 'move') continue
    const source = await existsSafe(io, entry.source)
    const target = await existsSafe(io, entry.target)
    if (source && target) throw new Error('skill-root migration refused: both paths exist: ' + entry.name)
    if (!source && !target) throw new Error('skill-root migration refused: entry is missing on both sides: ' + entry.name)
    if (!source && target) { moved.push(entry); continue }
    await io.rename(entry.source, entry.target)
    moved.push(entry)
  }
  await io.writeText(plan.manifestPath, JSON.stringify({ ...manifestOf(plan, 'done'), moved: moved.map(entry => entry.name) }, null, 2) + '\n')
  return { moved, left: plan.entries.filter(entry => entry.action === 'leave'), manifestPath: plan.manifestPath }
}

/** Undo a migration from its manifest; refuses if a target already exists back at the old root. */
export async function rollbackSkillRootMigration(io: EvolutionIo, newRoot: string): Promise<SkillRootMigrationRollbackResult> {
  const manifestPath = join(newRoot, SKILL_ROOT_MIGRATION_MANIFEST)
  const raw = await readTextSafe(io, manifestPath)
  if (raw === null) throw new Error('skill-root migration rollback: no manifest at ' + manifestPath)
  const manifest = parseMigrationManifest(raw, manifestPath)
  const moved = manifest.entries.filter(entry => entry.action === 'move')
  // A post-migration write must not be silently split between roots by rollback:
  // refuse when the new root carries entries the manifest did not move.
  const declared = new Set(manifest.entries.map(entry => entry.name))
  const live = await listSafe(io, newRoot)
  const unknown = live.filter(name => name !== SKILL_ROOT_MIGRATION_MANIFEST && !declared.has(name))
  if (unknown.length > 0) throw new Error('skill-root migration rollback refused: new root has entries outside the manifest: ' + unknown.join(', '))
  // A crash can leave some entries moved and some not. Only entries whose
  // source is gone and target is present are ours to move back; both present
  // is a collision, neither present is a lost entry that must fail loud.
  const completed: SkillRootMigrationEntry[] = []
  for (const entry of moved) {
    const source = await existsSafe(io, entry.source)
    const target = await existsSafe(io, entry.target)
    if (source && target) throw new Error('skill-root migration rollback refused: both paths exist: ' + entry.name)
    if (!source && !target) throw new Error('skill-root migration rollback refused: entry is missing on both sides: ' + entry.name)
    if (!source && target) completed.push(entry)
  }
  const restored: SkillRootMigrationEntry[] = []
  for (const entry of [...completed].reverse()) {
    await io.rename(entry.target, entry.source)
    restored.push(entry)
  }
  await io.remove(manifestPath)
  return { restored, manifestPath }
}
