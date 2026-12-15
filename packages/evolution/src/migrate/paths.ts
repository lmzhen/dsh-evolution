/** Resolve old 0.69.1 data roots (env + old profile config hints) and the 1.0 target HomePaths. */
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { resolveHomePaths, type HomePaths } from '../shared/paths.ts'
import { expandHome } from './fsutil.ts'
import { readOldProfile, resolveProfileDir, type OldProfile } from './profile.ts'

export interface MigrateRoots {
  dshHome: string
  evolutionHome: string
  skillsRoot: string
  memoryRoot: string
  profileDir: string | null
  paths: HomePaths
  profile: OldProfile
  origin: { skillsRoot: string; memoryRoot: string }
  env: Record<string, unknown>
  oldRoots: { dshSkills: string; dshUnits: string; dshMerge: string; storagesEvolution: string; eventsHome: string; feedbackPath: string; domainMapPath: string; projectionJournalPath: string; viewSnapshotsPath: string }
}
export interface StagingPaths { stagingDb: string; activate: string; stagingReport: string; reportFile: string }

function envPath(value: string | undefined, cwd: string): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null
  const v = expandHome(value)
  return resolve(isAbsolute(v) ? v : join(cwd, v))
}

export function resolveMigrateRoots(opts: { dshHome?: string; evolutionHome?: string; skillsRoot?: string; memoryRoot?: string; profileDir?: string; env?: NodeJS.ProcessEnv; cwd?: string } = {}): MigrateRoots {
  const env = opts.env ?? process.env
  const cwd = opts.cwd ?? process.cwd()
  const dshHome = envPath(opts.dshHome, cwd) ?? envPath(env.DSH_HOME, cwd) ?? join(homedir(), '.dsh')
  const evolutionHome = envPath(opts.evolutionHome, cwd) ?? envPath(env.DSH_EVOLUTION_HOME, cwd) ?? join(dshHome, 'evolution')
  const profileDir = resolveProfileDir(dshHome, opts.profileDir, env)
  const profile = readOldProfile(profileDir, cwd)
  const pick = (explicit: string | undefined, hint: string | null, fallback: string): [string, string] => {
    if (explicit !== undefined && explicit.trim() !== '') return [resolve(cwd, expandHome(explicit)), 'option']
    if (hint !== null) return [hint, 'profile']
    return [fallback, 'default']
  }
  const [skillsRoot, skillsOrigin] = pick(opts.skillsRoot, profile.roots.skillsRoot, join(evolutionHome, 'skills'))
  const [memoryRoot, memoryOrigin] = pick(opts.memoryRoot, profile.roots.memoryRoot, join(dshHome, 'memories'))
  const paths = resolveHomePaths({ dshHome, homeDir: evolutionHome, skillsRoot, memoryRoot })
  const eventsHome = profile.roots.eventsHome ?? paths.homeDir
  return {
    dshHome: paths.dshHome, evolutionHome: paths.homeDir, skillsRoot: paths.skillsRoot, memoryRoot: paths.memoryRoot,
    profileDir, paths, profile, origin: { skillsRoot: skillsOrigin, memoryRoot: memoryOrigin },
    env: { DSH_EVOLUTION_HOME: envPath(env.DSH_EVOLUTION_HOME, cwd) === null ? 'unset' : 'set', DSH_EVOLUTION_ALLOW_ROW_COLLISIONS: env.DSH_EVOLUTION_ALLOW_ROW_COLLISIONS === '1', EVOLUTION_SCOPE: (env.EVOLUTION_SCOPE ?? '').trim() !== '' },
    oldRoots: {
      dshSkills: join(paths.dshHome, 'skills'), dshUnits: join(paths.dshHome, 'units', 'skill'), dshMerge: join(paths.dshHome, 'merge'),
      storagesEvolution: join(paths.dshHome, 'storages', 'evolution.json'), eventsHome,
      feedbackPath: profile.roots.feedbackPath ?? join(paths.homeDir, 'feedback.json'),
      domainMapPath: profile.roots.domainMapPath ?? join(paths.homeDir, 'domain-map.json'),
      projectionJournalPath: profile.roots.projectionJournalPath ?? join(paths.homeDir, 'projection-journal.json'),
      viewSnapshotsPath: profile.roots.viewSnapshotsPath ?? join(paths.homeDir, 'view-snapshots.json'),
    },
  }
}

export function stagingPaths(paths: HomePaths): StagingPaths {
  return {
    stagingDb: join(paths.migrationRoot, 'home.db'),
    activate: join(paths.migrationRoot, 'ACTIVATE'),
    stagingReport: join(paths.migrationRoot, 'migration-report.json'),
    reportFile: join(paths.homeDir, 'migration-report.json'),
  }
}
