#!/usr/bin/env node
/**
 * Local installer for the dsh-evolution family.
 *
 * Install modes:
 *   all      the full product bundle (default)
 *   host     the infrastructure-only bundle
 *
 * The 0.46/0.47 migration window is closed in 0.66: legacy modes, preset rows
 * and the installer-side composer are gone. Users still on 0.47 must clean up
 * with 0.65 first; see INSTALL.md.
 *
 * This installer targets DSH source/debug layouts: it copies the evolution
 * packages into the profile's node_modules and writes the profile manifest.
 * It is the source/offline path and does NOT support the platform's GUI bundle
 * update; for a production install use `dsh plugin add` against the published
 * bundle, or run `--repair` to convert a copied/mixed profile to pnpm.
 */

import { DIST_SOURCE_ROOT, EVOLUTION_SCOPE, PACKAGES_DIR, STAGING_DIR, familyVersion, packageSourceRoot } from './install/source-tree.mjs'
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { homedir } from 'node:os'

const BUNDLES = {
  host: `${EVOLUTION_SCOPE}/dsh-evolution-host`,
  all: `${EVOLUTION_SCOPE}/dsh-evolution-all`,
}

const MODES = new Set(['all', 'host'])

import { EVOLUTION_BUNDLE_TAILS, EVOLUTION_PREFIXES, RETIRED_PACKAGE_NAMES } from './lib-family-packages.mjs'

export function resolveHome(env = process.env) {
  // v21 (D-5): the installer must land packages in the SAME tree the runtime
  // reads. PLAN S2.2 (2026-09-16, review B-P2): `trim()` is the ADOPTION test
  // only, the VALUE is the raw env text, and the result is ALWAYS resolved with
  // `~` expansion — the line-for-line shape of core's `evolutionRoot`
  // (evolution-core/src/state-store.ts) and the platform's `resolveDshHome`.
  // The earlier "trim the value we RESOLVE" form sent `DSH_HOME=" /x "` to
  // resolve('/x') while the runtime resolved resolve(' /x ') — a tree the
  // plugins never read, the very failure this function exists to prevent — and
  // it left `~` unexpanded where the runtime expands it.
  const fromEnv = env.DSH_HOME
  const selected = fromEnv !== undefined && fromEnv.trim().length > 0 ? fromEnv : join(homedir(), '.dsh')
  const expanded = selected === '~'
    ? homedir()
    : selected.startsWith('~/') || selected.startsWith('~\\')
      ? join(homedir(), selected.slice(2))
      : selected
  return resolve(expanded)
}

export function profileDirectory(home, profile) {
  // `--profile ..` used to join outside profiles/ and let install/uninstall/
  // repair write into the home root (SC2b-02). Every caller resolves through
  // this one function, so the containment check lives here.
  const profilesRoot = resolve(home, 'profiles')
  if (typeof profile !== 'string' || profile.includes('\0')) {
    throw new Error('invalid profile name "' + String(profile) + '": it must be one path segment under ' + profilesRoot)
  }
  const directory = resolve(profilesRoot, profile)
  if (directory === profilesRoot || dirname(directory) !== profilesRoot) {
    throw new Error('invalid profile name "' + String(profile) + '": it must be one path segment under ' + profilesRoot)
  }
  return join(home, 'profiles', profile)
}

export function scopedName(packageName, scope = EVOLUTION_SCOPE) {
  return packageName.startsWith(`${scope}/`)
    ? packageName.slice(scope.length + 1)
    : packageName
}

async function readPackageManifest(packageDir) {
  const raw = await readFile(join(packageDir, 'package.json'), 'utf8')
  return JSON.parse(raw)
}

/** The ONE atomic file write of the installer (SYS-G14-TRANSACTION: the two
 * tmp+rename helpers this used to be are one mechanism).
 *
 * v31 INST-01: the profile manifest and the install journal are the two files
 * whose loss or truncation misleads every later install/uninstall decision (the
 * manifest carries every bundle row; the journal carries the preset-ownership
 * record), and the profile seed files (cordis.patch.yml / pnpm-workspace.yaml)
 * have the same failure shape. All of them go through this ONE tmp+rename
 * discipline, so a crash mid-write cannot leave a truncated file for the next
 * boot to choke on (F-354). */
async function writeFileAtomic(file, contents) {
  // v32 REG-02: the parent directory may not exist yet (an install journals
  // into profiles/<p>/ before any seed file exists) — create it before the tmp
  // write, or the ENOENT aborts the install AFTER packages are already copied.
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, contents)
  await rename(tmp, file)
}

/**
 * The profile state a WRITE decision needs, read ONCE (SYS-G14-MANIFEST).
 *
 * The install path used to read the same package.json twice: the tolerant
 * `detectInstalledBundles` sweep (which also decided the host/all exclusion)
 * and the strict manifest read (which decided mixed-family refusal). Two reads
 * are two snapshots: a concurrent editor could make the decision and the write
 * disagree. This is the one reader; every judgment below is a pure function of
 * its result.
 *
 * @param profileDir - the profile directory.
 * @returns `{ manifest, bundles, dependencies, raw }`, or `null` for the
 *   fresh-home shape (no manifest at all).
 * @throws when the manifest exists but cannot be read or parsed: a corrupt
 *   profile must stop install/uninstall BEFORE any package is moved (P2-34).
 */
export function readProfileState(profileDir) {
  const manifestPath = join(profileDir, 'package.json')
  if (!existsSync(manifestPath)) return null
  let raw
  try {
    raw = readFileSync(manifestPath, 'utf8')
  } catch (error) {
    throw new Error(`install-layered: cannot read the profile manifest ${manifestPath} (${error instanceof Error ? error.message : String(error)}); refusing to modify the profile`)
  }
  let manifest
  try {
    manifest = JSON.parse(raw)
  } catch (error) {
    throw new Error(`install-layered: the profile manifest ${manifestPath} is corrupt (${error instanceof Error ? error.message : String(error)}); refusing to modify the profile. Repair or remove the file first.`)
  }
  const bundles = Array.isArray(manifest?.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : []
  const dependencies = manifest?.dependencies !== null && typeof manifest?.dependencies === 'object' && !Array.isArray(manifest?.dependencies)
    ? manifest.dependencies
    : {}
  return { manifest, bundles, dependencies, raw }
}

/**
 * Remove or recover swap residue left by an interrupted copy.
 *
 * P2-37: a crash between "old tree moved aside" and "staged tree renamed in"
 * leaves NO destination and a `.previous-*` tree. The next run restores it before
 * copying again. Staging dirs from other pids are deleted once the destination
 * exists (an old pid can never own a live tree again).
 * @param destination - the package directory about to be replaced.
 */
async function recoverCopySwap(destination) {
  const parent = dirname(destination)
  const base = destination.slice(parent.length + 1)
  let entries
  try { entries = await readdir(parent) } catch { return }
  for (const entry of entries) {
    if (!entry.startsWith(base + '.previous-') && !entry.startsWith(base + '.staging-')) continue
    const path = join(parent, entry)
    if (entry.startsWith(base + '.previous-') && !existsSync(destination)) {
      await rename(path, destination)
      continue
    }
    await rm(path, { recursive: true, force: true })
  }
}

export async function copyPackage(source, destination, options = {}) {
  const retainPrevious = options.retainPrevious === true
  await mkdir(dirname(destination), { recursive: true })
  // P2-22a/P2-37: stage the copy into a sibling `.staging-<pid>` FIRST, then
  // swap via `.previous-<pid>`. A crash before the swap leaves the previous
  // tree intact; a crash inside the two renames is recoverable on the next run.
  const staging = `${destination}.staging-${process.pid}`
  const previous = `${destination}.previous-${process.pid}`
  await recoverCopySwap(destination)
  await rm(staging, { recursive: true, force: true })
  await cp(source, staging, {
    recursive: true,
    force: true,
    filter(sourcePath) {
      const base = sourcePath.slice(source.length + 1)
      // Known boundary (R-08, recorded not changed): the `tests` prefix filter
      // is intentionally wider than `tests/` — a path whose first segment
      // merely STARTS WITH `tests` (e.g. `tests-support/`) would be excluded
      // too. No package in the family carries such a segment today; tighten
      // to an exact `tests` segment match only if one ever appears.
      // v31 INST-02: release STAGING also carries each package's own `npm
      // pack` tarball — copying it into the user profile doubled the family's
      // on-disk size per package.
      return base !== 'node_modules'
        && !base.startsWith('tests')
        && !base.endsWith('.tsbuildinfo')
        && !base.endsWith('.tgz')
    },
  })
  // Swap: move the live tree aside atomically, then rename the staged tree in.
  // On failure restore the old tree so the package is never missing.
  let movedAside = false
  try {
    if (existsSync(destination)) {
      await rm(previous, { recursive: true, force: true })
      await rename(destination, previous)
      movedAside = true
    }
    await rename(staging, destination)
  } catch (error) {
    if (!existsSync(destination) && existsSync(previous)) {
      try { await rename(previous, destination) } catch { /* the next run's recoverCopySwap retries */ }
    }
    throw error
  } finally {
    if (movedAside && !retainPrevious) await rm(previous, { recursive: true, force: true })
  }
}

/** D-4 (v18): upstream `initProfile` seeds a named profile with its template
 * bundles. The hand-rolled copy seeded an EMPTY list, so a profile the
 * installer created itself lacked the platform base/web-app rows. Platform
 * packages are always `@deepseek-ai`-scoped (only the family packages are
 * scope-rewritten at publish).
 *
 * FROZEN COPY of the platform's `PROFILE_TEMPLATES` + `DEFAULT_PROFILE_BUNDLES`
 * (`packages/boot/app-boot/src/profile.ts`). The installer runs BEFORE any dsh
 * profile exists, so it cannot ask the platform — this table is a snapshot by
 * design, and `scripts/verify-platform-contract.mjs --upstream <platform-tree>`
 * compares it name by name and bundle by bundle with the platform's table. */
const PROFILE_SEED_TEMPLATES = {
  acp: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-acp-app'] },
  web: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] },
  headless: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless'] },
  sdk: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app'] },
  'sdk-preset': { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app', '@deepseek-ai/dsh-sdk-preset'] },
  // The platform's `sdk-minimal` template carries the sdk package alone.
  'sdk-minimal': { bundles: ['@deepseek-ai/dsh-sdk-minimal'] },
  'cua-mcp': { bundles: ['@deepseek-ai/dsh-cua-mcp'] },
}
/** Upstream `DEFAULT_PROFILE_BUNDLES`: a profile name with no shipped template
 * gets the base row. */
const DEFAULT_SEED_TEMPLATE = { bundles: ['@deepseek-ai/dsh-base'] }

/** The platform template a profile name resolves to.
 * @param profile - the profile name.
 * @returns the template's bundles. */
function profileSeed(profile) {
  return Object.prototype.hasOwnProperty.call(PROFILE_SEED_TEMPLATES, profile)
    ? PROFILE_SEED_TEMPLATES[profile]
    : DEFAULT_SEED_TEMPLATE
}

/** The fresh-home manifest: the platform template's bundle list plus the keys
 * upstream `initProfile` writes. A literal on purpose — verify-platform-contract
 * compares this object key by key with the platform's `initProfile` seed. */
function seedProfileManifest(profile) {
  const seed = profileSeed(profile)
  return {
    name: `dsh-profile-${profile}`,
    private: true,
    dependencies: {},
    dsh: {
      profile: {
        bundles: [...seed.bundles],
      },
    },
  }
}

async function ensureProfile(home, profile) {
  const dir = profileDirectory(home, profile)
  await mkdir(dir, { recursive: true })
  const manifestPath = join(dir, 'package.json')
  if (!existsSync(manifestPath)) {
    // v31 INST-01: the seed write is atomic like every other profile write.
    await writeFileAtomic(manifestPath, JSON.stringify(seedProfileManifest(profile), null, 2) + '\n')
  }
  const patchPath = join(dir, 'cordis.patch.yml')
  if (!existsSync(patchPath)) await writeFileAtomic(patchPath, '[]\n')
  const workspacePath = join(dir, 'pnpm-workspace.yaml')
  if (!existsSync(workspacePath)) {
    await writeFileAtomic(workspacePath, 'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n')
  }
  return dir
}

/**
 * The install decision as a pure function of the one profile state.
 *
 * Replaces the tolerant `detectInstalledBundles` sweep plus the strict manifest
 * read (two snapshots of the same file). It refuses the same mixed forms with
 * the same messages the two reads produced.
 * @param state - `readProfileState(profileDir)`'s result (or null).
 * @param options.mode - the requested install mode.
 * @param options.profile - the profile name (for the message).
 * @returns The state it judged (null stays the fresh-home shape).
 */
export function assertInstallable(state, { mode, profile }) {
  if (state === null) return null
  const directSiblings = directFamilyDependencies(state.manifest)
  if (directSiblings.length > 0) {
    throw new Error(`install-layered: profile "${profile}" already pins family implementation packages directly (${directSiblings.join(', ')}). Installing another form would create a mixed family. Run --repair first.`)
  }
  if (mode !== 'all' && familyAllBundleRows(state.bundles).length > 0) {
    throw new Error(`install-layered: profile "${profile}" already carries an evolution-all bundle (${familyAllBundleRows(state.bundles).join(', ')}). evolution-all is the DEFAULT full-functionality install; host would double-mount its infra rows. Uninstall all first.`)
  }
  if (mode === 'all' && hasBundleRow(state.bundles, 'dsh-evolution-host')) {
    throw new Error(`install-layered: profile "${profile}" already carries the host bundle; evolution-all and host cannot co-exist. Uninstall host first.`)
  }
  return state
}

/**
 * Apply one bundle install to an in-memory manifest (SYS-G14-MANIFEST: the
 * final write is ONE atomic write of this result, not a second read-modify-write
 * of the file the decision was made on).
 * @param manifest - the profile manifest to extend (mutated on a shallow copy).
 * @param bundleName - the bundle row to mount.
 * @returns the next manifest plus what the journal must record.
 */
export function withBundleRow(manifest, bundleName) {
  const next = { ...manifest }
  next.dsh = { ...(next.dsh ?? {}) }
  next.dsh.profile = { ...(next.dsh.profile ?? {}) }
  const bundles = Array.isArray(next.dsh.profile.bundles) ? [...next.dsh.profile.bundles] : []
  if (!bundles.includes(bundleName)) bundles.push(bundleName)
  next.dsh.profile.bundles = bundles
  // D-3 (v18): a mounted bundle row MUST also be pinned in `dependencies`
  // (the repo's own verify-profile-bundles guard treats a row without a
  // dependency as a phantom row, and a later pnpm install would prune the
  // hand-copied packages). Pin exactly: the platform updates this one bundle,
  // so a range here could resolve a different family later.
  const version = familyVersion()
  next.dependencies = { ...(next.dependencies ?? {}) }
  const addedDependency = !Object.prototype.hasOwnProperty.call(next.dependencies, bundleName)
  next.dependencies[bundleName] = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version) ? version : '*'
  return { manifest: next, addedDependency, dependencyRange: next.dependencies[bundleName] }
}

/** The package tail the family rules key on (`@scope/dsh-evolution-ui` -> dsh-evolution-ui). */
function packageTail(name) {
  return name.slice(name.lastIndexOf('/') + 1)
}

/** Whether a dependency name is one of the family's implementation packages. */
function isFamilyPackage(name) {
  const tail = packageTail(name)
  return EVOLUTION_PREFIXES.some(prefix => tail.startsWith(prefix))
}

function isAllPackage(name) {
  return packageTail(name) === 'dsh-evolution-all'
}

/** The all/host/preset bundle rows are install units, not implementation packages. */
function isFamilyBundle(name) {
  return EVOLUTION_BUNDLE_TAILS.some(bundle => packageTail(name) === bundle)
}

/** P1-2: the ONE bundle-row matcher (exact-segment tail, scope-agnostic). */
function bundleTailOf(name) {
  const trimmed = String(name).trim()
  return trimmed.slice(trimmed.lastIndexOf('/') + 1)
}

function hasBundleRow(bundles, tail) {
  return bundles.some(entry => typeof entry === 'string' && bundleTailOf(entry) === tail)
}

/** Every evolution bundle row a profile state carries (pure; replaces the
 * second manifest read `detectInstalledBundles` used to do). */
function familyBundleRows(bundles) {
  return bundles.filter((entry) => {
    if (typeof entry !== 'string') return false
    return EVOLUTION_BUNDLE_TAILS.some(tail => bundleTailOf(entry) === tail)
  })
}

/** The evolution-all rows (pure). */
function familyAllBundleRows(bundles) {
  return familyBundleRows(bundles).filter(name => bundleTailOf(name) === 'dsh-evolution-all')
}

/** The family implementation packages pinned directly on a manifest (pure):
 * a mixed form the install refuses before touching the tree. */
function directFamilyDependencies(manifest) {
  return [...new Set([
    ...Object.keys(manifest?.dependencies ?? {}),
    ...Object.keys(manifest?.optionalDependencies ?? {}),
  ])].filter(name => isFamilyPackage(name) && !isFamilyBundle(name))
}

/**
 * The installed family implementations reachable from the `all` bundle.
 * A mixed profile can hide a stale package one hop down (client-kit through
 * evolution-ui, merge-engine through merge); validating only the bundle's
 * direct dependencies would pass while the old client still loads.
 * @param profileDir - the profile whose node_modules holds the install.
 * @param allName - the installed bundle package name.
 * @returns Every reachable family implementation name, or undefined when the bundle manifest is unreadable.
 */
function installedFamilyClosure(profileDir, allName) {
  const read = (name) => {
    try {
      return JSON.parse(readFileSync(join(profileDir, 'node_modules', name, 'package.json'), 'utf8'))
    } catch {
      return undefined
    }
  }
  const all = read(allName)
  if (all === undefined) return undefined
  const visited = new Set()
  const names = []
  const queue = Object.keys(all.dependencies ?? {}).filter(name => isFamilyPackage(name) && name !== allName)
  while (queue.length > 0) {
    const name = queue.shift()
    if (name === undefined || visited.has(name)) continue
    visited.add(name)
    names.push(name)
    const manifest = read(name)
    if (manifest === undefined) continue
    for (const child of [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.optionalDependencies ?? {}),
    ]) {
      if (isFamilyPackage(child) && child !== allName && !visited.has(child)) queue.push(child)
    }
  }
  return names
}

/** Read one package's installed version from a profile, or undefined when absent/unreadable. */
function installedPackageVersion(profileDir, name) {
  try {
    const manifest = JSON.parse(readFileSync(join(profileDir, 'node_modules', name, 'package.json'), 'utf8'))
    return typeof manifest.version === 'string' ? manifest.version : undefined
  } catch {
    return undefined
  }
}

/**
 * The pnpm invocation for a profile. A `.js/.mjs/.cjs` path runs through the
 * current Node binary; a command name or `.cmd` runs through the shell on
 * Windows, where spawning a batch file directly is rejected.
 * @param command - pnpm executable, command name, or a JS entry point.
 * @returns The file and argument prefix to execute.
 */
function pnpmInvocation(command) {
  if (/\.(?:cjs|mjs|js)$/i.test(command)) return { file: process.execPath, args: [command, 'install'], shell: false }
  return { file: command, args: ['install'], shell: process.platform === 'win32' }
}

/**
 * Repair a profile that predates the single-bundle install contract.
 *
 * The profile is the product's only mutable install surface. A legacy copy
 * install pinned every family package directly and copied packages into
 * `node_modules`; a platform bundle update then leaves those siblings stale.
 * This repair keeps the `all` row, removes only family direct dependencies,
 * backs up the old `node_modules` by rename, reinstalls through pnpm, verifies
 * every family package at the target version, and restores the backup when any
 * step fails.
 *
 * @param options - profile/home, optional target version and pnpm executable.
 * @returns A summary of what changed; no writes in dry-run.
 */
async function repairProfileUnlocked(options = {}) {
  const home = options.home ?? resolveHome(options.env)
  const profile = options.profile ?? 'web'
  const dryRun = options.dryRun === true
  const profileDir = profileDirectory(home, profile)
  const manifestPath = join(profileDir, 'package.json')
  if (!existsSync(manifestPath)) throw new Error(`install-layered: profile "${profile}" has no package.json at ${manifestPath}`)
  const originalManifest = await readFile(manifestPath, 'utf8')
  const manifest = JSON.parse(originalManifest)
  const bundles = Array.isArray(manifest?.dsh?.profile?.bundles) ? manifest.dsh.profile.bundles : []
  const allBundle = bundles.find(name => typeof name === 'string' && isAllPackage(name))
  if (allBundle === undefined) {
    throw new Error(`install-layered: profile "${profile}" does not mount an evolution-all bundle; repair only converts an all install`)
  }
  const competing = bundles.filter(name => typeof name === 'string' && isFamilyPackage(name) && !isAllPackage(name))
  if (competing.length > 0 && options.force !== true) {
    throw new Error(`install-layered: profile "${profile}" also mounts ${competing.join(', ')}; remove the competing family bundle first or pass --force`)
  }
  const dependencies = manifest.dependencies
  if (dependencies === null || typeof dependencies !== 'object' || Array.isArray(dependencies)) {
    throw new Error(`install-layered: profile "${profile}" has no dependency map to repair`)
  }
  const familyDirect = [...new Set([
    ...Object.keys(dependencies),
    ...Object.keys(manifest?.optionalDependencies ?? {}),
  ])].filter(name => isFamilyPackage(name) && !isAllPackage(name))
  const installedAll = installedPackageVersion(profileDir, allBundle)
  const targetVersion = options.version ?? installedAll ?? familyVersion()
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(targetVersion)) {
    throw new Error(`install-layered: cannot repair to "${targetVersion}"; pass --version with a published family version`)
  }
  const plan = {
    profile, profileDir, allBundle, targetVersion, familyDirect,
    competing, hadNodeModules: existsSync(join(profileDir, 'node_modules')),
  }
  if (dryRun) return { ...plan, changed: false }
  const pnpm = (options.pnpm?.trim()) || process.env.DSH_PNPM?.trim() || process.env.DSH_DESKTOP_PNPM?.trim() || 'pnpm'
  const invocation = pnpmInvocation(pnpm)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupDir = join(profileDir, `.evolution-repair-backup-${stamp}`)
  await mkdir(backupDir, { recursive: true })
  await writeFile(join(backupDir, 'package.json'), originalManifest)
  const lockPath = join(profileDir, 'pnpm-lock.yaml')
  const journalPath = join(profileDir, INSTALL_JOURNAL)
  const hadLock = existsSync(lockPath)
  const hadJournal = existsSync(journalPath)
  if (hadLock) await writeFile(join(backupDir, 'pnpm-lock.yaml'), await readFile(lockPath, 'utf8'))
  if (hadJournal) await writeFile(join(backupDir, INSTALL_JOURNAL), await readFile(journalPath, 'utf8'))
  const nodeModulesPath = join(profileDir, 'node_modules')
  let movedNodeModules = false
  let installed = false
  let pnpmStarted = false
  try {
    if (plan.hadNodeModules) {
      await rename(nodeModulesPath, join(backupDir, 'node_modules'))
      movedNodeModules = true
    }
    for (const name of familyDirect) {
      delete dependencies[name]
      if (manifest.optionalDependencies !== null && typeof manifest.optionalDependencies === 'object') {
        delete manifest.optionalDependencies[name]
      }
    }
    dependencies[allBundle] = targetVersion
    manifest.dsh ??= {}
    manifest.dsh.profile ??= { bundles: [] }
    manifest.dsh.profile.bundles = [
      ...bundles.filter(name => typeof name === 'string' && !isFamilyPackage(name)),
      allBundle,
    ]
    await writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
    await writeInstallJournal(profileDir, {
      version: 2,
      mode: 'pnpm-bundle',
      scope: EVOLUTION_SCOPE,
      bundle: allBundle,
      dependencyAdded: true,
      dependencyRange: targetVersion,
      copied: [],
      at: new Date().toISOString(),
    })
    pnpmStarted = true
    execFileSync(invocation.file, invocation.args, {
      cwd: profileDir,
      stdio: 'inherit',
      shell: invocation.shell,
      timeout: 30 * 60_000,
      killSignal: 'SIGTERM',
      env: { ...process.env, DSH_EVOLUTION_REPAIR: '1' },
    })
    installed = true
    const closure = installedFamilyClosure(profileDir, allBundle)
    if (closure === undefined) throw new Error(`install-layered: repaired profile has no readable ${allBundle} manifest`)
    const required = [allBundle, ...closure]
    const mismatched = []
    for (const name of required) {
      const version = installedPackageVersion(profileDir, name)
      if (version !== targetVersion) mismatched.push(`${name}=${version ?? 'missing'}`)
    }
    if (mismatched.length > 0) {
      throw new Error(`install-layered: repair installed a mixed family: ${mismatched.join(', ')} (expected ${targetVersion})`)
    }
  } catch (error) {
    // A failed pnpm run can leave a partial node_modules; remove it before
    // restoring the exact pre-repair tree. Only a tree this repair OWNS is
    // removed: if the initial rename failed, the original tree is still at the
    // live path and must not be deleted. The manifest/lock are restored from
    // the byte-for-byte backups written before any rename. A profile that had
    // no journal must not be left with the repair's journal after a rollback.
    try {
      if (movedNodeModules) {
        if (existsSync(nodeModulesPath)) await rm(nodeModulesPath, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
        if (existsSync(join(backupDir, 'node_modules'))) await rename(join(backupDir, 'node_modules'), nodeModulesPath)
      } else if (!plan.hadNodeModules && pnpmStarted) {
        // No original tree existed, so anything here was created by pnpm.
        if (existsSync(nodeModulesPath)) await rm(nodeModulesPath, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
      }
      await writeFile(manifestPath, originalManifest)
      if (hadLock) {
        await writeFile(lockPath, await readFile(join(backupDir, 'pnpm-lock.yaml'), 'utf8'))
      } else {
        await rm(lockPath, { force: true })
      }
      if (hadJournal) {
        await writeFile(journalPath, await readFile(join(backupDir, INSTALL_JOURNAL), 'utf8'))
      } else {
        await rm(journalPath, { force: true })
      }
      await rm(backupDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    } catch (restoreError) {
      throw new Error(`install-layered: repair failed (${error instanceof Error ? error.message : String(error)}) and restore also failed (${restoreError instanceof Error ? restoreError.message : String(restoreError)}); backup is ${backupDir}`)
    }
    throw error
  }
  // The install is verified. Backup cleanup is not part of the transaction:
  // a Windows file-lock failure here must not delete the new tree and attempt
  // to restore a partially deleted old one.
  let cleanupError
  try {
    await rm(backupDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  } catch (error) {
    cleanupError = error instanceof Error ? error.message : String(error)
  }
  return {
    ...plan, changed: true, installed, removedDependencies: familyDirect,
    ...(cleanupError === undefined ? {} : { backupDir, cleanupError }),
  }
}

/** P1-3 (v19): the install journal. Every profile-level write the installer
 * makes (bundle row, dependency row, copied packages, agent preset) is
 * recorded here so uninstall can replay it in reverse instead of guessing.
 * Absent for installs made by 0.3.64 and earlier — uninstall falls back to the
 * name-based rules for those. */
const INSTALL_JOURNAL = '.evolution-install.json'

async function writeInstallJournal(profileDir, journal) {
  // v31 INST-01: the journal drives INST-03/04 uninstall decisions — atomic
  // like the manifest, so a crash cannot leave a truncated journal that
  // misreports what the installer owns.
  await writeFileAtomic(join(profileDir, INSTALL_JOURNAL), JSON.stringify(journal, null, 2) + '\n')
}

async function readInstallJournal(profileDir) {
  try {
    return JSON.parse(await readFile(join(profileDir, INSTALL_JOURNAL), 'utf8'))
  } catch {
    return null
  }
}

/** Undo a family copy batch: restore every retained previous tree, remove new packages. */
async function restoreCopiedPackages(backups, completed) {
  const restoreFailures = []
  for (const copy of [...backups].reverse()) {
    try {
      if (existsSync(copy.backup)) {
        await rm(copy.destination, { recursive: true, force: true })
        await rename(copy.backup, copy.destination)
      } else if (completed.includes(copy) && existsSync(copy.destination)) {
        // New package (no previous tree): remove the copy this run made.
        await rm(copy.destination, { recursive: true, force: true })
      }
    } catch (restoreError) {
      restoreFailures.push(copy.packageName + ': ' + (restoreError instanceof Error ? restoreError.message : String(restoreError)))
    }
  }
  return restoreFailures
}

async function discardCopiedBackups(backups) {
  for (const copy of backups) await rm(copy.backup, { recursive: true, force: true })
}

export async function assertCapabilityClosure(copies, sourceRoot) {
  // Only a source-tree install carries the sibling scripts/capability-graph.json; a
  // dist/fixture source root has no C3 graph and is judged by its own pack gates.
  if (!existsSync(join(sourceRoot, 'scripts', 'capability-graph.json'))) return
  const graphPath = join(sourceRoot, 'scripts', 'capability-graph.json')
  if (!existsSync(graphPath)) return
  const graph = JSON.parse(readFileSync(graphPath, 'utf8'))
  const installed = new Set(copies.map(copy => packageTail(copy.packageName).replace(/^dsh-/, '')))
  const missing = graph.packages.map(pkg => pkg.dir).filter(dir => !installed.has(dir))
  if (missing.length > 0) throw new Error('install-layered: the C1 capability graph names packages this install omits: ' + missing.join(', '))
  const mapPath = join(sourceRoot, 'scripts', 'capability-bundle-map.generated.json')
  if (!existsSync(mapPath)) return
  const bundleMap = JSON.parse(readFileSync(mapPath, 'utf8'))
  const badRows = bundleMap.rows.filter(row => row.package !== null && !installed.has(row.package)).map(row => row.name)
  if (badRows.length > 0) throw new Error('install-layered: bundle rows point at packages this install omits: ' + badRows.join(', '))
}

async function copyAllEvolutionPackages(profileDir, dryRun, options = {}) {
  const retainBackups = options.retainBackups === true
  const copies = []
  const sourceRoot = packageSourceRoot()
  for (const entry of await readdir(sourceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const source = join(sourceRoot, entry.name)
    if (!existsSync(join(source, 'package.json'))) continue
    const manifest = await readPackageManifest(source)
    // 23-04: a PRIVATE workspace package (the shared test fixtures) is workspace-only — it is never
    // installed into a profile even though its name carries the family prefix.
    if (manifest.private === true) continue
    const packageName = manifest.name
    // D-18 (v18): install and uninstall must use the SAME package set. The
    // uninstall side filters the SCOPED package directory name; install used
    // to copy any directory carrying a package.json. (Compare the scope-less
    // name: source manifests are `@deepseek-ai/dsh-evolution-*`, destination
    // directories are `dsh-evolution-*`.)
    const bareName = packageName.startsWith('@') ? (packageName.split('/')[1] ?? '') : packageName
    if (RETIRED_PACKAGE_NAMES.has(bareName)) continue
    if (!EVOLUTION_PREFIXES.some(prefix => bareName.startsWith(prefix))) continue
    // The shared client kit is a community-scope library even in a @deepseek-ai tree; keep its
    // declared scope so the browser bundle's import resolves to the copy this installer writes.
    const destinationScope = packageName.startsWith('@lmzhen/') ? '@lmzhen' : EVOLUTION_SCOPE
    const destination = join(profileDir, 'node_modules', destinationScope, scopedName(packageName, destinationScope))
    copies.push({ packageName, source, destination })
  }
  await assertCapabilityClosure(copies, sourceRoot)
  let backups = []
  if (!dryRun) {
    const previous = copies.map((copy) => ({ ...copy, backup: copy.destination + '.previous-' + process.pid }))
    backups = retainBackups ? previous : []
    const completed = []
    try {
      // Each package swap is atomic; retaining `.previous-<pid>` until ALL
      // copies succeed makes the FAMILY install transactional: a failure in
      // package N restores packages 0..N-1 instead of leaving mixed versions
      // (SC2b-03).
      for (const copy of previous) {
        await copyPackage(copy.source, copy.destination, { retainPrevious: true })
        completed.push(copy)
      }
    } catch (error) {
      const restoreFailures = await restoreCopiedPackages(previous, completed)
      const cause = error instanceof Error ? error.message : String(error)
      throw new Error('install-layered: copying the family failed (' + cause + ')' + (restoreFailures.length === 0 ? '; every package was restored to its previous tree' : '; RESTORE ALSO FAILED for ' + restoreFailures.join(' | ')))
    }
    if (!retainBackups) await discardCopiedBackups(previous)
  }
  return { copies, backups }
}

/** A source-tree install is only directly runnable when lib/index.js exists. */
function missingEntrypoints(copies) {
  return copies.filter(({ packageName, source, destination }) => {
    const manifestPath = existsSync(join(destination, 'package.json'))
      ? join(destination, 'package.json')
      : join(source, 'package.json')
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      const main = typeof manifest.main === 'string' ? manifest.main : ''
      if (!main.endsWith('.js')) return false
      return !existsSync(join(destination, main)) && !existsSync(join(source, main))
    } catch {
      return false
    }
  }).map(({ packageName }) => packageName)
}

async function removeBundleFromProfile(profileDir, bundleName, options = {}) {
  const manifestPath = join(profileDir, 'package.json')
  // P1-1: the caller already read the strict manifest; re-reading it here was
  // one of the repeated reads between the claim and the write.
  // The caller already read the strict state; this fallback keeps the helper
  // usable on its own (a single read either way).
  const manifest = options.manifest !== undefined ? options.manifest : readProfileState(profileDir)?.manifest ?? null
  if (manifest === null) return false
  const bundles = manifest.dsh?.profile?.bundles
  if (!Array.isArray(bundles)) return false
  const tail = bundleTailOf(bundleName)
  const matched = bundles.filter(name => typeof name === 'string' && bundleTailOf(name) === tail)
  if (matched.length === 0) return false
  manifest.dsh.profile.bundles = bundles.filter(name => !matched.includes(name))
  // P1-3 (v19): the D-3 dependency row must go with the bundle row. Leaving it
  // behind pointed the profile at a package that is deleted right after, so
  // the next `dsh plugin add` / `pnpm install` in that profile failed E404.
  // v21 (S-1): when the install journal proves the installer did NOT add this
  // dependency (the user had pinned it before), keep the user's row — the
  // journal-less fallback (≤0.3.64) keeps the unconditional removal.
  const keepDependency = options.keepDependency === true
  if (!keepDependency) {
    const dependencies = manifest.dependencies
    if (dependencies !== null && typeof dependencies === 'object' && !Array.isArray(dependencies)) {
      for (const key of Object.keys(dependencies)) {
        if (key === bundleName || key.endsWith(`/${tail}`)) delete dependencies[key]
      }
    }
  }
  await writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  return true
}

async function removeCopiedEvolutionPackages(profileDir, dryRun = false) {
  const scopeDir = join(profileDir, 'node_modules', EVOLUTION_SCOPE)
  if (!existsSync(scopeDir)) return 0
  let removed = 0
  for (const entry of await readdir(scopeDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    if (!EVOLUTION_PREFIXES.some(prefix => entry.name.startsWith(prefix))) continue
    if (!dryRun) await rm(join(scopeDir, entry.name), { recursive: true, force: true })
    removed += 1
  }
  // Only the legacy nested copy belongs to the installer. The canonical
  // @deepseek-ai/dsh-evolution-client-kit may be a pnpm-installed dependency of the
  // profile; the journal path removes exactly what this run copied.
  const legacyNestedKit = join(profileDir, 'node_modules', '@lmzhen', '@lmzhen', 'dsh-evolution-client-kit')
  if (existsSync(legacyNestedKit)) {
    if (!dryRun) await rm(legacyNestedKit, { recursive: true, force: true })
    removed += 1
  }
  return removed
}

async function uninstallUnlocked(options = {}) {
  const mode = options.mode ?? 'all'
  if (!MODES.has(mode)) throw new Error(`unknown mode ${mode}; expected one of ${[...MODES].join(', ')}`)
  const home = options.home ?? resolveHome(options.env)
  const profile = options.profile ?? 'web'
  const dryRun = options.dryRun === true
  const profileDir = profileDirectory(home, profile)
  const result = { mode, home, profile, profileDir, removedBundle: null, removedPackages: 0, packagesKeptFor: [] }
  const journal = await readInstallJournal(profileDir)
  // SYS-G14-MANIFEST: ONE state read for the membership decision and the write
  // (the old second `detectInstalledBundles` read was a second snapshot).
  const state = readProfileState(profileDir)
  const bundles = state?.bundles ?? []

  const bundleName = mode === 'all' ? BUNDLES.all : BUNDLES.host
  // D-17 (v18): report the real outcome in dry-run too.
  result.removedBundle = hasBundleRow(bundles, bundleTailOf(bundleName)) ? bundleName : null
  if (!dryRun && result.removedBundle !== null) {
    await removeBundleFromProfile(profileDir, bundleName, { keepDependency: journal?.dependencyAdded === false, manifest: state?.manifest })
  }
  // D-2 (v18): delete the package set only when NO evolution bundle row remains.
  const tailOf = (name) => String(name).slice(String(name).lastIndexOf('/') + 1)
  const removedTails = new Set([tailOf(bundleName)])
  const installedRows = familyBundleRows(bundles)
  // SYS-G14-MANIFEST: the membership snapshot is the PRE-uninstall manifest, so
  // the just-removed bundle must be filtered out in BOTH modes; keeping it made
  // `remaining` non-empty forever and skipped package/journal cleanup.
  const remaining = installedRows.filter(name => !removedTails.has(tailOf(name)))
  if (remaining.length > 0) {
    result.packagesKeptFor = remaining
  } else if (journal !== null && Array.isArray(journal.copied)) {
    // Journal-guided removal: delete exactly the packages THIS installer copied.
    const journalScope = typeof journal.scope === 'string' && journal.scope.length > 0 ? journal.scope : EVOLUTION_SCOPE
    if (journalScope !== EVOLUTION_SCOPE) {
      console.warn(`install-layered: journal was written under scope "${journalScope}" but EVOLUTION_SCOPE is "${EVOLUTION_SCOPE}" — removing from "${journalScope}" (set EVOLUTION_SCOPE=${journalScope} to silence this warning)`)
    }
    const recorded = journal.copied.filter(name => typeof name === 'string' && name.length > 0)
    if (!dryRun) {
      for (const fullName of recorded) {
        const packageScope = fullName.startsWith('@') ? fullName.slice(0, fullName.indexOf('/')) : journalScope
        await rm(join(profileDir, 'node_modules', packageScope, fullName.slice(fullName.lastIndexOf('/') + 1)), { recursive: true, force: true })
      }
    }
    result.removedPackages = recorded.length
    if (!dryRun) await rm(join(profileDir, INSTALL_JOURNAL), { force: true })
  } else {
    result.removedPackages = await removeCopiedEvolutionPackages(profileDir, dryRun)
    if (!dryRun && journal !== null) await rm(join(profileDir, INSTALL_JOURNAL), { force: true })
  }
  return result
}

/**
 * Serialize install/uninstall/repair for one profile. The lock is a directory
 * next to the profile, so a crashed run can be detected and removed manually;
 * a concurrent run refuses instead of interleaving package/manifest writes
 * (P2-35).
 */
async function withProfileLock(home, profile, task) {
  const profileDir = profileDirectory(home, profile)
  await mkdir(dirname(profileDir), { recursive: true })
  const lock = profileDir + '.install-lock'
  try {
    await mkdir(lock)
  } catch (error) {
    if (error instanceof Error && error.code === 'EEXIST') {
      throw new Error(`install-layered: profile "${profile}" is locked by another install/uninstall/repair (${lock}); wait for it to finish or remove a stale lock`)
    }
    throw error
  }
  try {
    return await task()
  } finally {
    await rm(lock, { recursive: true, force: true })
  }
}

export async function repairProfile(options = {}) {
  const home = options.home ?? resolveHome(options.env)
  const profile = options.profile ?? 'web'
  return await withProfileLock(home, profile, () => repairProfileUnlocked(options))
}

export async function install(options = {}) {
  const home = options.home ?? resolveHome(options.env)
  const profile = options.profile ?? 'web'
  return await withProfileLock(home, profile, () => installUnlocked(options))
}

export async function uninstall(options = {}) {
  const home = options.home ?? resolveHome(options.env)
  const profile = options.profile ?? 'web'
  return await withProfileLock(home, profile, () => uninstallUnlocked(options))
}

async function installUnlocked(options = {}) {
  const mode = options.mode ?? 'all'
  if (!MODES.has(mode)) throw new Error(`unknown mode ${mode}; expected one of ${[...MODES].join(', ')}`)
  const home = options.home ?? resolveHome(options.env)
  const profile = options.profile ?? 'web'
  const dryRun = options.dryRun === true
  const profileDir = profileDirectory(home, profile)
  const profileReady = !dryRun
  const priorJournal = await readInstallJournal(profileDir)
  const result = {
    mode,
    home,
    profile,
    profileDir,
    copied: [],
    missingEntrypoints: [],
    bundle: null,
  }

  const bundleName = mode === 'all' ? BUNDLES.all : BUNDLES.host
  // SYS-G14-MANIFEST: ONE manifest read for every install judgment. The
  // decision itself is the pure `assertInstallable`; the write at the end is
  // one `writeFileAtomic` of the in-memory result (no read-modify-write).
  const state = readProfileState(profileDir)
  assertInstallable(state, { mode, profile })
  const manifestPath = join(profileDir, 'package.json')

  result.bundle = bundleName
  if (profileReady) await ensureProfile(home, profile)
  // The pre-install manifest bytes for the rollback: the state's own bytes, or
  // the seed `ensureProfile` just wrote byte-identically for a fresh profile.
  const originalManifest = !dryRun
    ? (state === null ? JSON.stringify(seedProfileManifest(profile), null, 2) + '\n' : state.raw)
    : undefined
  const copied = await copyAllEvolutionPackages(profileDir, dryRun, { retainBackups: !dryRun })
  result.copied = copied.copies
  if (!dryRun) {
    const committed = withBundleRow(state?.manifest ?? seedProfileManifest(profile), bundleName)
    try {
      // THE commit: one atomic manifest write (the decision's snapshot, extended
      // in memory) followed by the journal.
      await writeFileAtomic(manifestPath, JSON.stringify(committed.manifest, null, 2) + '\n')
      await writeInstallJournal(profileDir, {
        version: 1,
        mode: 'source-copy',
        scope: EVOLUTION_SCOPE,
        bundle: result.bundle,
        dependencyAdded: committed.addedDependency === true || priorJournal?.dependencyAdded === true,
        dependencyRange: committed.dependencyRange,
        copied: [...new Set([...(Array.isArray(priorJournal?.copied) ? priorJournal.copied : []), ...result.copied.map(entry => entry.packageName)])],
        at: new Date().toISOString(),
      })
    } catch (error) {
      // The family install is one transaction: a failure after the copies
      // restores both the previous package trees and the previous manifest
      // bytes, so a half-upgraded profile never loads mixed versions (SC2b-03).
      const restoreFailures = await restoreCopiedPackages(copied.backups, copied.backups)
      if (originalManifest !== undefined) {
        try {
          await writeFileAtomic(manifestPath, originalManifest)
        } catch (manifestError) {
          restoreFailures.push('manifest: ' + (manifestError instanceof Error ? manifestError.message : String(manifestError)))
        }
      }
      const cause = error instanceof Error ? error.message : String(error)
      throw new Error('install-layered: the family install failed (' + cause + ')' + (restoreFailures.length === 0 ? '; package trees and manifest were restored' : '; ROLLBACK ALSO FAILED for ' + restoreFailures.join(' | ')))
    }
    await discardCopiedBackups(copied.backups)
  }
  result.missingEntrypoints = missingEntrypoints(result.copied)
  return result
}

/** Flag table for `--help` and for the INSTALL.md parity fixture (G2/S2.3).
 * Every flag the parser accepts appears here exactly once, with its value kind. */
export const INSTALL_FLAGS = [
  { flag: '--mode', value: '<all|host>', summary: 'install plane (default all)' },
  { flag: '--profile', value: '<name>', summary: 'profile directory under $DSH_HOME/profiles (default web)' },
  { flag: '--home', value: '<dir>', summary: 'harness home to write into (default $DSH_HOME)' },
  { flag: '--from-dist', value: '<dir>', summary: 'install the packed tarballs from a prepare-release dist directory (packed-install guard; no build step needed)' },
  { flag: '--dry-run', value: '', summary: 'report what would change and write nothing' },
  { flag: '--force', value: '', summary: 'proceed past a conflicting install form' },
  { flag: '--repair', value: '', summary: 'convert a mixed family profile to a single pnpm-managed all bundle' },
  { flag: '--version', value: '<x.y.z>', summary: 'repair-only: target family version (default: the installed all version)' },
  { flag: '--pnpm', value: '<path>', summary: 'repair-only: pnpm executable or JS entry point (default: DSH_PNPM or pnpm on PATH)' },
  { flag: '--uninstall', value: '', summary: 'remove the installed family bundle and copied packages' },
  { flag: '--help', value: '', summary: 'print this table and exit' },
]

/** @returns {string} the usage block `--help` prints. */
export function usageText() {
  const width = Math.max(...INSTALL_FLAGS.map(entry => entry.flag.length + entry.value.length + 1))
  const rows = INSTALL_FLAGS.map(entry => {
    const left = (entry.flag + ' ' + entry.value).trim().padEnd(width)
    return '  ' + left + '  ' + entry.summary
  })
  return [
    'usage: node install-layered.mjs [flags]',
    '',
    ...rows,
  ].join('\n')
}

function parseArgs(argv) {
  // W11 C: the documented default (INSTALL_FLAGS/INSTALL.md) is all. The old `layered` default was
  // a second product decision that the library default (`options.mode ?? 'all'`) never observed.
  const options = { mode: 'all', profile: 'web' }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    // D-15 (v18): a missing value used to fall through silently (`--mode`
    // kept the default, `--home` threw a bare TypeError from resolve()).
    const next = () => {
      const candidate = argv[i + 1]
      if (candidate === undefined || candidate.startsWith('--')) throw new Error(`${arg} requires a value`)
      i += 1
      return candidate
    }
    if (arg === '--mode') options.mode = next()
    else if (arg === '--profile') options.profile = next()
    // The same normalization `$DSH_HOME` gets: PowerShell/cmd do NOT expand a literal `~` for a
  // native command, so `resolve('~/.dsh')` used to install into `<cwd>/~/.dsh` — a tree no runtime
  // reads (G6 review, P2).
  else if (arg === '--home') options.home = resolveHome({ ...process.env, DSH_HOME: next() })
    // `--from-dist` is parsed once at module load (it decides which composer the process imports);
    // the parser only consumes its value so it is not read as an unknown argument. There is no
    // second, dead `options.fromDist` that library callers could believe in (audit 06 P0-2).
    else if (arg === '--from-dist') next()
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--force') options.force = true
    else if (arg === '--repair') options.repair = true
    else if (arg === '--version') options.version = next()
    else if (arg === '--pnpm') options.pnpm = next()
    else if (arg === '--uninstall') options.uninstall = true
    else if (arg === '--help') options.help = true
    else throw new Error(`unknown argument ${arg}`)
  }
  return options
}

// v22 (R-3, supersedes v21 S-8): compare REAL paths with case-insensitive
// fallback on Windows. The two prior attempts both failed in practice:
// raw string equality broke on lowercase drive letters and symlinked
// invocations, and pathToFileURL alone preserves the argv[1] drive case
// (`file:///d:/...` vs `import.meta.url`'s `file:///D:/...`) — either way
// the CLI exited 0 SILENTLY without doing anything, the most dangerous
// failure shape for an installer. realpathSync resolves symlinks on both
// sides; the win32 lowercase compare absorbs drive-letter case.
const isMain = process.argv[1] !== undefined && (() => {
  try {
    const invoked = pathToFileURL(realpathSync(process.argv[1])).href
    const self = pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href
    return invoked === self || (process.platform === 'win32' && invoked.toLowerCase() === self.toLowerCase())
  } catch {
    return false
  }
})()
if (isMain) {
  try {
    const options = parseArgs(process.argv.slice(2))
    // G2/S2.3: a real help surface. Before this, `--help` was an unknown argument
    // and threw, so the flag table had no single home to diff against INSTALL.md.
    if (options.help) {
      console.log(usageText())
    } else if (options.repair) {
      const result = await repairProfile(options)
      console.log(`repair profile: ${result.profile} (${result.profileDir})`)
      console.log(`bundle:         ${result.allBundle}`)
      console.log(`target:         ${result.targetVersion}`)
      console.log(`direct family:  ${result.familyDirect.length} removed`)
      if (result.familyDirect.length > 0) console.log(`removed:        ${result.familyDirect.join(', ')}`)
      if (options.dryRun) console.log('dry-run:  no files were written')
      else {
        console.log('repair:   family is now a single pnpm-managed all bundle')
        if (typeof result.cleanupError === 'string') {
          console.warn(`repair:   installed, but the old backup could not be removed: ${result.cleanupError}`)
          if (typeof result.backupDir === 'string') console.warn(`repair:   backup left at ${result.backupDir}`)
        }
      }
    } else if (options.uninstall) {
      const result = await uninstall(options)
      console.log(`uninstall mode:     ${result.mode}`)
      console.log(`profile:  ${result.profile} (${result.profileDir})`)
      if (result.removedBundle) console.log(`bundle:   ${result.removedBundle}`)
      console.log(`packages: ${result.removedPackages}`)
      if (result.packagesKeptFor.length > 0) {
        console.log(`kept:     packages retained for still-mounted bundle(s): ${result.packagesKeptFor.join(', ')}`)
      }
      if (options.dryRun) console.log('dry-run:  no files were written')
    } else {
      const result = await install(options)
      // R-08 (V10): this block was left at column 4 by a merge (the uninstall
      // branch above indents correctly) — realign with the surrounding try.
      console.log(`scope:    ${EVOLUTION_SCOPE}`)
      console.log(`mode:     ${result.mode}`)
      console.log(`profile:  ${result.profile} (${result.profileDir})`)
      if (result.bundle) console.log(`bundle:   ${result.bundle}`)
      console.log(`copied:   ${result.copied.length} evolution packages`)
      console.log('note:     source/offline copy — GUI bundle updates are not supported; use dsh plugin add for an updatable install')
      if (result.missingEntrypoints.length > 0) {
        console.log(`unbuilt:  ${result.missingEntrypoints.length} packages lack lib/index.js — build them first, or boot the profile with a TS loader`)
      }
      if (options.dryRun) console.log('dry-run:  no files were written')
    }
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
}
