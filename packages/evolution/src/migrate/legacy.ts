/** Legacy move plan (C3 §7.3/§7.6, 24 R3): family-owned old data → `legacy-0.69/`; platform-native entries stay where the platform expects them. `isPlatformForeign` is the single dropped/foreign predicate for backup/legacy/report; `isLegalMove` is the single allowlist for ACTIVATE manifests. */
import { basename, dirname, join, resolve } from 'node:path'
import { isWithin } from '../shared/paths.ts'
import { dirNames, exists, posixRel, statKind, withinDshHome } from './fsutil.ts'
import type { MigrateRoots } from './paths.ts'

export interface LegacyMove { kind: string; from: string; to: string; mode: 'move' | 'copy'; reason: string }
const SIDECARS = ['.history', '.archive', '.mutations.json', '.usage.json', '.curator-suppressed.json', '.backups', '.root-migration.json', '.DS_Store', 'Thumbs.db']
const isSidecar = (name: string): boolean => name.startsWith('.unit-') || SIDECARS.includes(name)
/** Platform-native files that migration must never migrate, move, back up or delete (C3 F01). */
export const isPlatformForeign = (name: string): boolean => name === 'session-query.db' || name.startsWith('session-query.db-')
const reservedHomeName = (name: string): boolean => ['migration', 'legacy-0.69', 'stage'].includes(name) || name === 'home.db' || name.startsWith('home.db-') || name === 'home.lock' || name.startsWith('home.lock') || name.includes('.evolution-tmp-') || name.includes('.evolution-trash-') || isPlatformForeign(name)
const normPath = (p: string): string => { const r = resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r }

export function buildLegacyPlan(roots: MigrateRoots): LegacyMove[] {
  const { paths, oldRoots } = roots
  const legacy = paths.legacyRoot, home = paths.homeDir
  const plan: LegacyMove[] = []
  if (exists(paths.skillsRoot)) {
    if (withinDshHome(paths.dshHome, paths.skillsRoot)) plan.push({ kind: 'skillsRoot', from: paths.skillsRoot, to: join(legacy, 'skills'), mode: 'move', reason: 'old skills tree (content + sidecars)' })
    else plan.push({ kind: 'external-skills', from: paths.skillsRoot, to: join(legacy, 'external-roots', `skills-${basename(paths.skillsRoot)}`), mode: 'copy', reason: 'custom skills root outside <DSH_HOME> (copy only)' })
  }
  if (exists(paths.memoryRoot) && paths.memoryRoot !== paths.skillsRoot) {
    if (withinDshHome(paths.dshHome, paths.memoryRoot)) plan.push({ kind: 'memoryRoot', from: paths.memoryRoot, to: join(legacy, 'memories'), mode: 'move', reason: 'old memory tree (incl. .bak/.tmp)' })
    else plan.push({ kind: 'external-memory', from: paths.memoryRoot, to: join(legacy, 'external-roots', `memories-${basename(paths.memoryRoot)}`), mode: 'copy', reason: 'custom memory root outside <DSH_HOME> (copy only)' })
  }
  for (const name of dirNames(home)) {
    if (reservedHomeName(name)) continue
    const from = join(home, name)
    if (from === paths.skillsRoot || from === paths.memoryRoot) continue
    if (isWithin(paths.skillsRoot, from) || isWithin(paths.memoryRoot, from)) continue
    if (isWithin(from, paths.skillsRoot) || isWithin(from, paths.memoryRoot)) continue // ancestor of a custom root: never move it wholesale
    plan.push({ kind: 'home-entry', from, to: join(legacy, 'evolution', name), mode: 'move', reason: `old evolution/${name}` })
  }
  if (oldRoots.dshSkills !== paths.skillsRoot && statKind(oldRoots.dshSkills) === 'dir') {
    for (const name of dirNames(oldRoots.dshSkills)) {
      if (isPlatformForeign(name)) continue
      const full = join(oldRoots.dshSkills, name)
      if ((statKind(full) === 'dir' && statKind(join(full, '.hermes-managed')) === 'file') || isSidecar(name)) {
        plan.push({ kind: 'pre-0.67-skills', from: full, to: join(legacy, 'pre-0.67-skills', name), mode: 'move', reason: 'pre-0.67 family-owned entry (platform-native entries stay)' })
      }
    }
  }
  if (statKind(oldRoots.dshUnits) === 'dir') plan.push({ kind: 'units', from: oldRoots.dshUnits, to: join(legacy, 'units', 'skill'), mode: 'move', reason: 'old units/skill journals + snapshots (<=0.60)' })
  for (const name of ['unit-journals', 'unit-snapshots']) {
    const full = join(oldRoots.dshMerge, name)
    if (statKind(full) === 'dir') plan.push({ kind: 'dsh-merge-units', from: full, to: join(legacy, 'dsh-merge', name), mode: 'move', reason: 'old $DSH_HOME/merge unit layout' })
  }
  if (statKind(oldRoots.storagesEvolution) === 'file') plan.push({ kind: 'storages-evolution', from: oldRoots.storagesEvolution, to: join(legacy, 'storages', 'evolution.json'), mode: 'copy', reason: 'domain state copy (platform storages dir stays)' })
  return plan
}

/** ACTIVATE manifest allowlist: the exact source→legacy pairs this home may ever move/copy (no root-outside, no `..`, no foreign files). */
export function isLegalMove(roots: MigrateRoots, m: { from?: unknown; to?: unknown; mode?: unknown }): boolean {
  const { paths, oldRoots } = roots
  if (typeof m.from !== 'string' || typeof m.to !== 'string' || (m.mode !== 'move' && m.mode !== 'copy')) return false
  if (!isWithin(paths.dshHome, m.from) && !isWithin(paths.skillsRoot, m.from) && !isWithin(paths.memoryRoot, m.from)) return false
  if (m.from !== resolve(m.from) || m.to !== resolve(m.to)) return false // reject `..`/non-normalized/relative spellings
  if (!isWithin(paths.legacyRoot, m.to) || normPath(m.to) === normPath(paths.legacyRoot) || isWithin(paths.legacyRoot, m.from)) return false
  const from = resolve(m.from), to = resolve(m.to), rel = posixRel(paths.legacyRoot, to), eq = (a: string, b: string): boolean => normPath(a) === normPath(b)
  const single = (base: string, name: string): boolean => eq(dirname(from), base) && basename(from) === name
  if (eq(from, paths.skillsRoot)) return withinDshHome(paths.dshHome, paths.skillsRoot) ? m.mode === 'move' && rel === 'skills' : m.mode === 'copy' && rel === `external-roots/skills-${basename(paths.skillsRoot)}`
  if (eq(from, paths.memoryRoot)) return withinDshHome(paths.dshHome, paths.memoryRoot) ? m.mode === 'move' && eq(to, join(paths.legacyRoot, 'memories')) : m.mode === 'copy' && rel === `external-roots/memories-${basename(paths.memoryRoot)}`
  const name = basename(from)
  if (single(paths.homeDir, name) && !reservedHomeName(name) && !isWithin(from, paths.skillsRoot) && !isWithin(from, paths.memoryRoot)) return m.mode === 'move' && rel === `evolution/${name}`
  if (oldRoots.dshSkills !== paths.skillsRoot && single(oldRoots.dshSkills, name) && !isPlatformForeign(name)) return m.mode === 'move' && rel === `pre-0.67-skills/${name}`
  if (eq(from, oldRoots.dshUnits)) return m.mode === 'move' && rel === 'units/skill'
  if (single(oldRoots.dshMerge, name) && ['unit-journals', 'unit-snapshots'].includes(name)) return m.mode === 'move' && rel === `dsh-merge/${name}`
  if (eq(from, oldRoots.storagesEvolution)) return m.mode === 'copy' && rel === 'storages/evolution.json'
  return false
}
