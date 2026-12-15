/** Legacy move plan (C3 §7.3/§7.6, 24 R3): family-owned old data → `legacy-0.69/`; platform-native entries stay. */
import { basename, join } from 'node:path'
import { isWithin } from '../shared/paths.ts'
import { dirNames, exists, statKind, withinDshHome } from './fsutil.ts'
import type { MigrateRoots } from './paths.ts'

export interface LegacyMove { kind: string; from: string; to: string; mode: 'move' | 'copy'; reason: string }
const SIDECARS = ['.history', '.archive', '.mutations.json', '.usage.json', '.curator-suppressed.json', '.backups', '.root-migration.json', '.DS_Store', 'Thumbs.db']
const isSidecar = (name: string): boolean => name.startsWith('.unit-') || SIDECARS.includes(name)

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
    if (['migration', 'legacy-0.69', 'stage'].includes(name)) continue
    if (name === 'home.db' || name.startsWith('home.db-') || name === 'home.lock' || name.startsWith('home.lock')) continue
    if (name.includes('.evolution-tmp-') || name.includes('.evolution-trash-')) continue
    const from = join(home, name)
    if (from === paths.skillsRoot || from === paths.memoryRoot) continue
    if (isWithin(paths.skillsRoot, from) || isWithin(paths.memoryRoot, from)) continue
    plan.push({ kind: 'home-entry', from, to: join(legacy, 'evolution', name), mode: 'move', reason: `old evolution/${name}` })
  }
  if (oldRoots.dshSkills !== paths.skillsRoot && statKind(oldRoots.dshSkills) === 'dir') {
    for (const name of dirNames(oldRoots.dshSkills)) {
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
