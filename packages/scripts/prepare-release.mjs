#!/usr/bin/env node
/**
 * Publish preparation for the evolution package family.
 *
 * Packs every package from a pristine copy with publish-ready manifests:
 *   - workspace:^ is converted to real semver ranges; family production
 *     dependencies are pinned exactly so one `all` update carries the whole family
 *   - --scope renames our packages, YAML rows, repository metadata and
 *     removes unpublished ./src/* export shims
 *   - --version pins the release version. The platform line (version/floor/peers/engines/
 *     upstreamRef) is NOT a flag: it comes from the repository-root platform-line.json
 *     (one home shared by print/gen/gates; see lib-platform-line.mjs).
 *   - tarballs are validated before manifest/smoke artifacts are written
 *
 * Version single-source (M4 §5.3): the release workflow's environment is the
 * only place that pins `RELEASE_VERSION` / `PLATFORM_VERSION`; this script
 * requires them rather than carrying its own defaults, so a version can never
 * silently drift between the workflow and the pack step.
 *
 * Usage:
 *   node packages/scripts/build-lib.mjs
 *   node packages/scripts/prepare-release.mjs \
 *     --scope @lmzhen --version 0.1.0-rc.NN
 *
 * `--dev-build` marks a NON-RELEASE pack: a main-branch CI push packs with the
 * dev placeholder `RELEASE_VERSION` (see release.yml) so the pack step and the
 * publish dry-run still run there, and this flag says so explicitly — version
 * reconciliation is skipped, the staging is unpublishable, and the release path
 * (tags) never passes it.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, relative, resolve } from 'node:path'
import { publishableDirs } from './lib-family-packages.mjs'
import { fileURLToPath } from 'node:url'
import { loadSemver, readPlatformLine, resolvePlatformLineRoot } from './lib-platform-line.mjs'
import { releaseEvidenceSkeleton } from './lib-release-evidence.mjs'
import { vendoredRangeFor } from './lib-vendored-ranges.mjs'

/** Every .yml/.yaml under one staged package copy, tests/node_modules already
 * filtered out by the cpSync that produced it. */
function stagedYamlFiles(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...stagedYamlFiles(full))
    else if (/\.ya?ml$/.test(entry.name)) out.push(full)
  }
  return out
}

const evolutionRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const repoRoot = resolve(evolutionRoot, '../..')
const distRoot = join(evolutionRoot, 'dist')
const argv = process.argv.slice(2)

function arg(name, fallback = '') {
  const index = argv.indexOf(name)
  // v31 INST-05: a following FLAG is not this flag's value (`--scope
  // --version` used to bind '--version' as the scope and fail later, far
  // from the cause).
  const value = index >= 0 ? argv[index + 1] : undefined
  if (value === undefined || value.startsWith('--')) return fallback
  return value
}

function requireArg(name) {
  const value = arg(name)
  if (!value) throw new Error(`prepare-release: missing required ${name}; the release workflow pins it (single source)`)
  return value
}

const scope = requireArg('--scope')
const releaseVersion = requireArg('--version')
// G1-S5: the platform line is NOT a CLI input anymore. version/floor/peers/engines/upstreamRef
// all derive from the repository-root platform-line.json (one home; print/gen/gates read the same).
const platformLineRoot = resolvePlatformLineRoot(import.meta.url)
const platformLine = readPlatformLine(platformLineRoot)
const platformVersion = platformLine.version
const platformFloor = platformLine.floor
// Explicit non-release pack (main-branch CI): never inferred from the version
// string, so a real release that passes a wrong --version still fails below.
const devBuild = argv.includes('--dev-build')
// The published family lives under the @lmzhen scope. A release with another scope would publish
// under the wrong npm namespace; dev builds may use a throwaway scope for staging drills.
if (!devBuild && scope !== '@lmzhen') {
  console.error('prepare-release: release scope must be @lmzhen (got ' + scope + '); pass --dev-build for a non-release pack')
  process.exit(2)
}

// v21 (S-4): reconcile the release version with the PACKAGE MANIFESTS before
// anything is staged. The install side (install-layered familyVersion)
// re-derives the family version from evolution-host/package.json, so a
// --version that drifted from the manifests publishes cleanly and then bricks
// every scoped install with "staging was built for X but this tree is Y" —
// a mismatch must fail HERE, naming both sides.
{
  const manifestVersion = JSON.parse(readFileSync(join(evolutionRoot, 'evolution-host', 'package.json'), 'utf8')).version
  if (manifestVersion !== releaseVersion) {
    if (devBuild) {
      console.log(
        `prepare-release: dev build — version reconciliation skipped (manifests ${manifestVersion}, staging ${releaseVersion}); `
        + 'this staging is a CI diagnostic and is not publishable',
      )
    } else {
      throw new Error(
        `prepare-release: --version ${releaseVersion} != package manifests ${manifestVersion} — `
        + 'bump the manifests/CHANGELOG (normalize-mirror) or pass the matching --version',
      )
    }
  }
}

// R-06: the two vendored framework ranges the release metadata pins. Sync
// source: the upstream checkout's vendor/ tags these ranges target
// (vendor/cordis, vendor/schemastery) — update HERE and the upstream vendor
// tag in the same change, or the published ranges drift from the validated
// compat anchor. (zod is likewise double-pinned in tsconfig.base.json + the
// dependency manifests; a cross-checking guard for it is deliberately
// deferred — optimization plan §5, R-06b.)
// v46 S2.2 (finding T7-04): schemastery's floor is the CAPABILITY floor, not a convenience value —
// `.volatile()` (the marker every family E3 field carries) exists only from the 0.2.x line's
// vendored schemastery (3.18.4); the 0.1.5 line's 3.18.2 lacks it, and that is exactly what
// smoke-built-entries.mjs fails on. `^3.18.1` published a range that resolves the builds the
// family's own smoke guard rejects. verify-platform-ranges.mjs --upstream now asserts the pairing;
// the cordis value below is a registered exception (see VENDORED_FLOOR_EXCEPTIONS there).
// G1-S6: vendored framework ranges live in ONE table (lib-vendored-ranges.mjs) shared with
// verify-platform-ranges; a new @deepseek-ai/* non-dsh dependency must be added there.

// R-05: the workspace protocols the rewrite understands. A literal
// `workspace:` spec that does not match must fail loud — silently shipping the
// literal into a published manifest is exactly the defect class this rewrite
// exists to prevent.
const WORKSPACE_SPEC_RE = /^workspace:(\^|~|\*)$/

const sourceDirs = publishableDirs(evolutionRoot)

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/**
 * `npm pack --json` normally prints ONE JSON document, but npm runs the package's `prepare`
 * script first and forwards that script's stdout into the same stream (measured on npm 11/12:
 * packing the build-time engine bundle emits its bundle-source/build lines before the JSON).
 * Parsing the whole capture would turn a green pack into `Unexpected token 'b'`, so the JSON
 * document is located at the first line that opens an array/object; the JSON itself is the only
 * remaining content and is parsed as a whole.
 */
function parsePackJson(raw) {
  const start = raw.search(/^(?:\[|\{)/m)
  if (start < 0) throw new Error('npm pack --json printed no JSON document: ' + JSON.stringify(raw.slice(0, 200)))
  return JSON.parse(raw.slice(start))
}

function npmPack(cwd) {
  if (process.platform === 'win32') {
    const node = process.env.EVOLUTION_NPM_NODE
    const cli = process.env.EVOLUTION_NPM_CLI
    if (node !== undefined && cli !== undefined) {
      return execFileSync(node, [cli, 'pack', '--json'], { cwd, encoding: 'utf8' })
    }
    // Node's piped stdio deadlocks npm's pack child on Windows; redirect to a
    // file and inherit the console instead (manual shell pack is reliable).
    const out = join(cwd, '.npm-pack.json')
    try {
      execFileSync('cmd.exe', ['/c', 'npm pack --json > .npm-pack.json'], { cwd, stdio: 'inherit' })
      return readFileSync(out, 'utf8')
    } finally {
      try { unlinkSync(out) } catch {}
    }
  }
  return execFileSync('npm', ['pack', '--json'], { cwd, encoding: 'utf8' })
}

function currentGitSha() {
  const command = process.platform === 'win32'
    ? ['cmd.exe', ['/c', 'git', 'rev-parse', 'HEAD']]
    : ['git', ['rev-parse', 'HEAD']]
  try {
    return execFileSync(command[0], command[1], { encoding: 'utf8' }).trim()
  } catch {
    return ''
  }
}

function scopedPackageName(name) {
  if (!scope) return name
  const slash = name.indexOf('/')
  return `${scope}/${slash >= 0 ? name.slice(slash + 1) : name}`
}

function releaseSpec(name, ourNames, protocol = '^', exactFamily = false) {
  if (ourNames.has(name)) return exactFamily ? releaseVersion : `${protocol === '~' ? '~' : '^'}${releaseVersion}`
  const vendoredRange = vendoredRangeFor(name)
  if (vendoredRange !== undefined) return vendoredRange
  // Platform packages range against the published upstream version, NOT the
  // development baseline — CI guards manifest parity with the compat anchor
  // (verify-platform-ranges.mjs, N-2).
  if (name.startsWith('@deepseek-ai/dsh-')) {
    return platformLine.peersRange
  }
  // D-7 (v18): the `npm view` registry lookup that used to sit here was dead
  // for the current dependency set — all 16 external workspace deps hit a
  // branch above — while costing 16 network calls per pack (and a fail-loud
  // escape hatch that could never fire). A NEW external must not silently ship
  // our release version as its range: name it here and pin its range.
  throw new Error(`prepare-release: no range rule for external dependency ${name} — add a branch to releaseSpec with the version range to publish`)
}

function rewritePackage(pkg, ourNames, sourceDir) {
  pkg.version = releaseVersion
  // G1-S5: the host-side support window, derived from the same platform line (peers=^floor is the
  // instance-sharing anchor; engines.dsh is the declared window for `npm`/installers).
  pkg.engines = { ...(pkg.engines ?? {}), dsh: platformLine.enginesRange }
  for (const section of ['dependencies', 'peerDependencies', 'devDependencies', 'optionalDependencies']) {
    // A bundle's install graph is its production dependencies. Pin family
    // members exactly there so updating `all` pulls every sibling to the same
    // version; peers/dev deps keep their declared compatibility range.
    const exactFamily = section === 'dependencies' || section === 'optionalDependencies'
    for (const [name, spec] of Object.entries(pkg[section] ?? {})) {
      let rewritten = name
      if (scope && ourNames.has(name)) rewritten = scopedPackageName(name)
      if (typeof spec === 'string' && spec.startsWith('workspace:')) {
        // R-05: accept every common workspace protocol (^, ~, *) —
        // `workspace:*` / `workspace:~` used to sail through and ship their
        // literal into the tarball. A protocol outside the whitelist fails
        // loud instead. `*` publishes as ^<version>: `*` itself would resolve
        // to anything, and verify-platform-ranges (N-2) demands a ^-range for
        // platform deps.
        const match = WORKSPACE_SPEC_RE.exec(spec)
        if (!match) throw new Error(`prepare-release: ${name} uses unsupported protocol "${spec}" — only workspace:^ / workspace:~ / workspace:* are rewritten; refusing to ship the literal`)
        pkg[section][name] = releaseSpec(name, ourNames, match[1], exactFamily)
      }
      // The exact-pin contract is judged on the FINAL spec, not only on the
      // workspace branch: a family dependency already written as ^/~/exact in
      // source must not bypass the single-bundle upgrade guarantee.
      if (exactFamily && ourNames.has(name) && pkg[section][name] !== releaseVersion) {
        throw new Error(`prepare-release: family dependency ${name} in ${section} must be pinned exactly to ${releaseVersion}; got ${String(pkg[section][name])}`)
      }
      if (rewritten !== name) {
        pkg[section][rewritten] = pkg[section][name]
        delete pkg[section][name]
      }
    }
  }
  // SC1c-07 fallout (0.64.0): `dsh.resolverDependencies` is a SECOND name table the platform
  // resolver reads, not a dependency section — the loop above never touched it, so the published
  // manifest kept `@deepseek-ai/dsh-evolution-*` literals (the widened tarball audit caught it:
  // "@lmzhen/dsh-evolution-agent-preset: package.json still carries a @deepseek-ai/dsh-evolution-
  // literal"). Rewrite it through the same family map so the packed manifest names the release scope.
  if (scope && Array.isArray(pkg.dsh?.resolverDependencies)) {
    pkg.dsh.resolverDependencies = pkg.dsh.resolverDependencies.map((name) => (ourNames.has(name) ? scopedPackageName(name) : name))
  }
  if (scope) {
    pkg.name = scopedPackageName(pkg.name)
    pkg.repository = {
      type: 'git',
      url: 'git+https://github.com/lmzhen/dsh-evolution.git',
      // P2-14 (V10-17): derive from the PACKAGED directory name (the flat
      // public mirror layout, e.g. packages/evolution-core) — the previous
      // name-derived path (packages/dsh-evolution-core after the scope
      // rewrite) never existed, so every npm source link was dead.
      directory: `packages/${sourceDir}`,
    }
    delete pkg.exports?.['./src/*']
    if (typeof pkg.description === 'string') pkg.description = `${pkg.description} (community build)`
  }
  return pkg
}

function rewriteScopedText(text, names) {
  if (!scope) return text
  let out = text
  for (const name of names) out = out.split(name).join(scopedPackageName(name))
  // JSDoc module tags and generated client ids spell the family package name without
  // passing through the dependency map; rescope the whole family prefix as a backstop.
  if (out.includes('@deepseek-ai/dsh-evolution-')) out = out.split('@deepseek-ai/dsh-evolution-').join(scope + '/dsh-evolution-')
  return out
}

function rewriteScopedJs(stagedDir, names) {
  if (!scope) return
  const libRoot = join(stagedDir, 'lib')
  if (!existsSync(libRoot)) return
  const stack = [libRoot]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name)
      if (entry.isDirectory()) stack.push(path)
      // F-104: published `files` whitelists carry `lib/types/**/*.d.ts` (e.g.
      // evolution-approval), so a published .d.ts that re-exports a family
      // package under its original `@deepseek-ai/dsh-*` name surfaces a TS2307
      // in the consumer. Rewrite .d.ts with the SAME scope replacement used for
      // .js (`export type X from '@deepseek-ai/...'`, `import type` and source
      // lines all reduce to the same text substitution).
      else if (entry.isFile() && (path.endsWith('.js') || path.endsWith('.d.ts'))) {
        writeFileSync(path, rewriteScopedText(readFileSync(path, 'utf8'), names))
      }
    }
  }
}

/**
 * Operator scripts are shipped as `scripts/*.mjs` by packages that expose a `bin` (the merge
 * migration entry). They import family packages by the workspace name, so the same scope
 * rewrite lib receives must run here; otherwise the published CLI resolves
 * `@deepseek-ai/dsh-evolution-core`, which does not exist under the publish scope.
 * @param stagedDir - the staged package root.
 * @param names - the family package names to rewrite.
 */
function rewriteScopedScripts(stagedDir, names) {
  if (!scope) return
  const scriptsRoot = join(stagedDir, 'scripts')
  if (!existsSync(scriptsRoot)) return
  for (const entry of readdirSync(scriptsRoot, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue
    const path = join(scriptsRoot, entry.name)
    writeFileSync(path, rewriteScopedText(readFileSync(path, 'utf8'), names))
  }
}

/** Relative paths (posix separators) of every runtime bundle under lib/,
 * skipping the tsc-only `types/` tree (never ships; it still carries the
 * workspace names and would trip the unrewritten-scope guard). */
function libBundles(libRoot) {
  const out = []
  const stack = [libRoot]
  while (stack.length > 0) {
    const current = stack.pop()
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!(current === libRoot && entry.name === 'types')) stack.push(join(current, entry.name))
      } else if (entry.isFile() && entry.name.endsWith('.js')) {
        out.push(join(current, entry.name).slice(libRoot.length + 1).split('\\').join('/'))
      }
    }
  }
  return out
}

/** The exact paths npm resolved into the tarball (from `npm pack --json`
 * `files`), normalized to posix with any leading `./` stripped so they line up
 * with `exports` targets, `main`/`types` and `lib/...` bundle imports. */
function shippedPaths(packed) {
  return (packed.files ?? []).map(f => (typeof f === 'string' ? f : f.path).replace(/^\.\//, '').replace(/\\/g, '/'))
}

/**
 * Swap `next` into `target`, keeping the prior `target` recoverable until the
 * new content is in place (0.3.28): the old rm-target-then-rename was two
 * steps, so a failure between them destroyed the previous good staging/dist
 * with no recovery. Moving the target aside first means an interrupted swap
 * leaves the previous good build at `<target>.previous`. Re-runnable: a stale
 * `.previous` from an earlier interrupted swap is removed first.
 */
function atomicSwap(next, target) {
  const previous = `${target}.previous`
  // V5-13 (0.3.31): a rerun after an interrupted swap may find the target
  // ABSENT with the previous good build still at `.previous` — the old code
  // removed it first and destroyed the only recovery copy. Restore it before
  // anything else (idempotent: a healthy run has no `.previous`).
  if (!existsSync(target) && existsSync(previous)) renameSync(previous, target)
  rmSync(previous, { recursive: true, force: true })
  if (existsSync(target)) renameSync(target, previous)
  try {
    renameSync(next, target)
  } catch (error) {
    if (existsSync(previous)) renameSync(previous, target)
    throw error
  }
  rmSync(previous, { recursive: true, force: true })
}

const staging = join(evolutionRoot, '.release-staging')
// Build into `.next` dirs and swap at the end (F-350): the live dist/staging
// are only touched once the whole build AND its guard pass, so a mid-build or
// mid-pack failure never leaves a partial `dist` or a partially-populated
// `.release-staging` for a later step (e.g. verify-platform-ranges or the
// scoped installer) to pick up.
const distNext = `${distRoot}.next`
const stagingNext = `${staging}.next`
rmSync(distNext, { recursive: true, force: true })
rmSync(stagingNext, { recursive: true, force: true })
mkdirSync(distNext, { recursive: true })
mkdirSync(stagingNext, { recursive: true })

const names = new Map(sourceDirs.map(dir => [readJson(join(evolutionRoot, dir, 'package.json')).name, dir]))

const tarballs = []
for (const dir of sourceDirs) {
  const original = join(evolutionRoot, dir)
  const staged = join(stagingNext, dir)
  // The staging copy keeps `lib/` (only node_modules/tests are excluded): the
  // published tarball must ship the built runtime, so filtering `lib/` here
  // would break the package. The freshness contract belongs to the caller —
  // CI runs build-lib.mjs (tsc + tsdown) before prepare-release, so `lib/` is
  // fresh there; a LOCAL prepare-release without a prior build copies whatever
  // `lib/` is already on disk, so run build-lib.mjs first or accept a stale
  // bundle.
  cpSync(original, staged, {
    recursive: true,
    force: true,
    filter(path) {
      const base = path.slice(original.length + 1)
      return base !== 'node_modules' && !base.startsWith('tests')
    },
  })
  const manifestPath = join(staged, 'package.json')
  const manifest = rewritePackage(readJson(manifestPath), new Set(names.keys()), dir)
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  // 0.3.75: EVERY staged YAML is rewritten, not a hardcoded four-file list —
  // preset.ptc.yml (the ptc variant's metadata) was outside the list and only
  // the V24-18 shipped-list scan below stood between it and a published raw
  // `@deepseek-ai/dsh-*` reference. Walking the staged copy (tests/ and
  // node_modules are filtered out by the cpSync above) also covers the next
  // composition file without an edit here. The scan stays as the backstop.
  for (const path of stagedYamlFiles(staged)) {
    writeFileSync(path, rewriteScopedText(readFileSync(path, 'utf8'), names.keys()))
  }
  // names.keys() is a ONE-SHOT iterator: passing it straight into the walk
  // would let the first file's rewrite consume every name and leave all
  // later files unrewritten (0.3.0 bug: tools.js kept @deepseek-ai/dsh-*).
  // A materialized array stays re-iterable for each file.
  const familyNames = [...names.keys()]
  rewriteScopedJs(staged, familyNames)
rewriteScopedScripts(staged, familyNames)
  // PLAN S5.6 (2026-09-16, audit P2-24): npm pack ALWAYS ships the package
  // root's README.md, but the rewrite face only covered manifests, YAML and
  // lib/**.{js,d.ts} — a published @lmzhen package kept advertising its
  // `@deepseek-ai/dsh-*` family/seam names (evolution-host's README even mixed
  // both scopes). README.md joins the SAME rewriteScopedText face: the matcher
  // replaces exact family package names only, so platform references
  // (`@deepseek-ai/dsh-storage`, `@deepseek-ai/dsh-tool-session-query`) pass
  // through untouched.
  const readmePath = join(staged, 'README.md')
  if (existsSync(readmePath)) {
    writeFileSync(readmePath, rewriteScopedText(readFileSync(readmePath, 'utf8'), familyNames))
  }
  // R-05: fail fast BEFORE packing when the staged package carries no
  // built bundle — a missing lib/ used to surface as a raw readdirSync ENOENT
  // in the validation loop, after every package had already packed. (The
  // validation loop below unconditionally walks lib/, so lib/ is a hard
  // prerequisite for every family package.)
  // v31 GUARD-02: freshness warning — `tsc -b` does not remove declarations for
  // deleted modules, and packing without a rebuild ships those orphaned lib/types
  // bytes. build-lib.mjs does `rmSync(lib)` per package before every build, so the
  // stale-output risk is specifically pack-without-rebuild, not a normal build.
  {
    // v46 S1.12 (finding T5-12) turned this from a warn into a FAIL: stale bytes under lib/types
    // ship to users and the warn fired twice without stopping a release. v46 review (CI-caught): the
    // first form read MTIMES on the staged copy, and the cpSync above does not preserve timestamps —
    // every staged file carries the copy instant, so `max(src) > min(lib)` (a max against a MIN)
    // was decided by traversal order and flipped red in CI for evolution-activity while the same
    // tree passed on NTFS. The risk is a rename or delete followed by a pack without a rebuild,
    // which leaves lib/ outputs whose source is gone: that is a NAME-SET question, answered the
    // same way on every platform and independent of how the copy walked the tree.
    const sourceModules = new Set()
    const walkSrc = (dirPath) => {
      for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
        const full = join(dirPath, entry.name)
        if (entry.isDirectory()) { walkSrc(full); continue }
        const match = /\.(?:ts|tsx|mts|cts|js|mjs|cjs|json|ya?ml)$/.exec(entry.name)
        if (match === null) continue
        const module = relative(join(staged, 'src'), full).split(/[\\/]/).join('/').slice(0, -match[0].length)
        sourceModules.add(module)
        // `src/client/index.ts` also answers for a bundled `lib/client.js`.
        if (module.endsWith('/index')) sourceModules.add(module.slice(0, -'/index'.length))
      }
    }
    try { walkSrc(join(staged, 'src')) } catch { /* no src — skip the check */ }
    const orphans = []
    const walkLib = (dirPath) => {
      for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
        const full = join(dirPath, entry.name)
        if (entry.isDirectory()) { walkLib(full); continue }
        const match = /\.(?:js|mjs|cjs|d\.ts)(?:\.map)?$/.exec(entry.name)
        if (match === null) continue
        const raw = relative(join(staged, 'lib'), full).split(/[\\/]/).join('/').slice(0, -match[0].length)
        // `tsc` writes the declaration tree under lib/types, so that prefix is not a module segment.
        const module = raw.startsWith('types/') ? raw.slice('types/'.length) : raw
        if (sourceModules.has(module)) continue
        // tsdown code-splits shared modules into `<name>-<hash>.js` (`enrichment-CjZmhRI9`), so a
        // trailing hash segment is not a source name: retry with it stripped before calling it stale.
        // The hash may itself contain a hyphen (`ensure-DEWwc877`, `composition-DE6-ZDaq`), so the
        // strip pattern has to accept `-` inside the segment.
        // tsdown code-splits shared modules into `<module>-<hash>.js`. The hash may contain
        // hyphens (`composition-DE6-ZDaq`, `http-routes-CB80sVnx`), so a suffix regex cannot
        // separate them reliably: strip against the SOURCE name instead — a chunk is valid when
        // its module starts with a known source module and the remainder is hash-shaped.
        const hashShaped = (remainder) => /^-[A-Za-z0-9_-]{4,}$/.test(remainder)
        if ([...sourceModules].some((candidate) => module.startsWith(candidate + '-') && hashShaped(module.slice(candidate.length)))) continue
        // A code-split chunk may also be named after the SOURCE BASENAME only
        // (`ensure-DEWwc877.js` for `src/composition/ensure.ts`). The hash can
        // itself contain hyphens (`tree-manifest-Dbn-MfNl`), so try every
        // prefix split and accept the first whose remainder is hash-shaped.
        // Resolve a unique basename match; an ambiguous or missing basename
        // stays an orphan (never silently accepted).
        const basenameMatches = (stem) => [...sourceModules].filter((candidate) => candidate === stem || candidate.endsWith('/' + stem)).length
        const parts = module.split('-')
        let matched = false
        for (let split = 1; split < parts.length; split += 1) {
          const stem = parts.slice(0, split).join('-')
          const remainder = '-' + parts.slice(split).join('-')
          if (!hashShaped(remainder)) continue
          // A prose-looking remainder is not a tsdown hash; require at least
          // one digit/uppercase/underscore after the separator.
          if (!/[0-9A-Z_]/.test(remainder.slice(1))) continue
          if (basenameMatches(stem) === 1) { matched = true; break }
        }
        if (matched) continue
        orphans.push(`lib/${raw}`)
      }
    }
    try { walkLib(join(staged, 'lib')) } catch { /* lib absence handled below */ }
    if (dir !== 'evolution-merge-engine' && sourceModules.size > 0 && orphans.length > 0) {
      const shown = `${orphans.slice(0, 5).join(', ')}${orphans.length > 5 ? ', …' : ''}`
      console.error(
        `prepare-release: FAIL — ${dir}: lib/ carries ${orphans.length} output(s) whose source is gone (${shown})`
        + ' — a rename or delete was packed without a rebuild (build-lib.mjs never removes orphaned'
        + " outputs, and tsc -b keeps deleted modules' declarations).",
      )
      process.exit(1)
    }
  }
  if (!existsSync(join(staged, 'lib'))) {
    console.error(`prepare-release: ${dir} has no lib/ build output — run build-lib.mjs first, then prepare-release`)
    process.exit(1)
  }
  let packed
  try {
    const raw = parsePackJson(npmPack(staged))
    // npm 11 packs as an array; npm 12 switched to an object keyed by the
    // package id. Accept both so the loop (and local runs) stay portable.
    packed = Array.isArray(raw) ? raw[0] : Object.values(raw)[0]
  } catch (error) {
    console.error(`pack failed: ${dir}`)
    console.error(error?.stderr ?? error?.message ?? error)
    process.exit(1)
  }
  const tarball = join(staged, packed.filename)
  cpSync(tarball, join(distNext, packed.filename))
  const shipped = shippedPaths(packed)
  tarballs.push({ name: packed.name, dir, file: packed.filename, size: packed.size, files: shipped.length, shipped })
  console.log(`${packed.name}  ${packed.size} bytes  ${shipped.length} files`)
}

const failures = []
for (const item of tarballs) {
  const staged = join(stagingNext, item.dir)
  const manifest = readJson(join(staged, 'package.json'))
  // F-356: validate the ACTUAL tarball contents (packed.files), not staging
  // disk — the `files` whitelist can exclude a bundle/chunk that exists on
  // disk, so a staging-disk check silently passes a tarball that ships a
  // broken module. Every entry point and every bundle import must exist in the
  // packed file list.
  const shipped = new Set(item.shipped)
  const inShipped = (rel) => shipped.has(rel.replace(/^\.\//, '').replace(/\\/g, '/'))
  if (typeof manifest.main === 'string' && !inShipped(manifest.main)) {
    failures.push(`${item.name}: packed ${manifest.main} is missing`)
  }
  if (typeof manifest.types === 'string' && !inShipped(manifest.types)) {
    failures.push(`${item.name}: packed ${manifest.types} (types) is missing`)
  }
  const libRoot = join(staged, 'lib')
  for (const rel of libBundles(libRoot)) {
    const text = readFileSync(join(libRoot, rel), 'utf8')
    for (const originalName of names.keys()) {
      const releasedName = scopedPackageName(originalName)
      // The community client kit is already published under @lmzhen; its source name and
      // release name are identical, so "still contains the original" is not a drift here.
      if (releasedName !== originalName && text.includes(originalName)) {
        failures.push(`${item.name}: lib/${rel} still imports ${originalName} (unrewritten scope)`)
      }
    }
    // P2-38 (v11): the local-import guard only recognizes DOUBLE-QUOTED
    // static `from "./x.js"` (what tsdown emits today). Single-quote imports,
    // dynamic `import("./x.js")` and re-exports are outside its scope — if the
    // bundler style changes, extend this pattern or the guard silently turns
    // vacuum-pass.
    for (const match of text.matchAll(/from\s+"(\.\/[^"]+\.js)"/g)) {
      const local = join(libRoot, dirname(rel), match[1].slice(2))
      if (!inShipped(relative(staged, local).replace(/\\/g, '/'))) {
        failures.push(`${item.name}: lib/${rel} imports ${match[1]} which is missing from the tarball`)
      }
    }
  }
  // A wildcard subpath export (`./locale/*.json`) names a FAMILY of files, so the packed set can never
  // contain the pattern itself: requiring the literal path would fail every wildcard export, and
  // skipping the check would let a package publish the export with nothing behind it. Require at least
  // one packed file under the pattern's directory, which is the condition a consumer needs.
  const covered = (target) => {
    if (!target.includes('*')) return inShipped(target)
    const clean = target.replace(/^\.\//, '').replace(/\\/g, '/')
    const prefix = clean.slice(0, clean.indexOf('*'))
    for (const file of shipped) if (file.startsWith(prefix)) return true
    return false
  }
  for (const [name, target] of Object.entries(manifest.exports ?? {})) {
    // V8-20 (0.3.48): the guard covered ONLY string-form exports (35 of 96) —
    // the object form ({ types, default }: 61 entries incl. every main entry
    // and ./invariant) was never checked. Recurse one level over the object
    // values (types/default) with the same test.
    if (typeof target === 'string' && !covered(target)) {
      failures.push(`${item.name}: export ${name} -> ${target} is missing from the tarball`)
    } else if (typeof target === 'object' && target !== null) {
      for (const [sub, value] of Object.entries(target)) {
        if (typeof value === 'string' && !covered(value)) {
          failures.push(`${item.name}: export ${name}.${sub} -> ${value} is missing from the tarball`)
        }
      }
    }
  }
  // D-8 (v18): the manifest can DECLARE a bundle/preset file the tarball does
  // not ship — a `files` whitelist regression then publishes a package
  // `dsh plugin add` cannot mount while every check above stays green.
  const bundlePatch = manifest.dsh?.bundle?.patch
  if (typeof bundlePatch === 'string' && !inShipped(bundlePatch)) {
    failures.push(`${item.name}: manifest dsh.bundle.patch -> ${bundlePatch} is missing from the tarball`)
  }
  // The preset container is mountable only with its composition; the exports
  // map is the declaration that says "this package is that container". 0.2.x
  // deleted the per-variant metadata files (a declarative row carries its own
  // display copy), so the only half left to require is the composition — and a
  // shipped preset*.yml reappearing here would be caught by this same loop.
  const presetExports = Object.keys(manifest.exports ?? {})
    .map(key => key.replace(/^\.\//, ''))
    .filter(rel => /^preset[^/]*\.ya?ml$/.test(rel))
  if (presetExports.length > 0 || manifest.exports?.['./agent.cordis.yml'] !== undefined) {
    for (const rel of ['agent.cordis.yml', ...presetExports]) {
      if (!inShipped(rel)) failures.push(`${item.name}: preset container is missing ${rel}`)
    }
  }
  // V24-18 (v24, wording corrected by v46 S2.7/T7-15): every SHIPPED .yml gets
  // the same unrewritten-scope scan the lib/ bundles get. The rewrite step above
  // walks EVERY staged YAML (`stagedYamlFiles`, 0.3.75) — this scan is the
  // backstop, not a second whitelist: it reads the package's own shipped list, so
  // a composition file added to files/exports without staging it still fails here.
  // Scanning the shipped list (not staging disk) matches the F-356 posture.
  for (const rel of item.shipped) {
    if (!rel.endsWith('.yml') && !rel.endsWith('.yaml')) continue
    const text = readFileSync(join(staged, ...rel.split('/')), 'utf8')
    for (const originalName of names.keys()) {
      const releasedName = scopedPackageName(originalName)
      // A package already published under the release scope has identical source/release
      // names; its own composition row is not scope drift.
      if (releasedName === originalName) continue
      if (text.includes(originalName)) {
        failures.push(`${item.name}: ${rel} still references ${originalName} (unrewritten scope in a shipped composition file)`)
      }
    }
  }
  // PLAN S5.6 (2026-09-16): the README rewrite above gets the same backstop
  // scan the shipped YAML gets — a future file-layout change that moves
  // README.md out of the rewrite's reach must fail here, not publish a
  // tarball advertising @deepseek-ai/dsh-* under the @lmzhen scope.
  for (const rel of item.shipped) {
    if (rel.replace(/^\.\//, '') !== 'README.md') continue
    const text = readFileSync(join(staged, ...rel.split('/')), 'utf8')
    for (const originalName of names.keys()) {
      const releasedName = scopedPackageName(originalName)
      if (releasedName !== originalName && text.includes(originalName)) {
        failures.push(`${item.name}: ${rel} still references ${originalName} (unrewritten scope in the shipped README)`)
      }
    }
  }
}
if (failures.length > 0) {
  console.error(failures.join('\n'))
  process.exit(1)
}

// F-213 freshness credential: record exactly what this staging run was built
// for, so install-layered can refuse a stale `.release-staging` — the
// persistent dir has historically leaked old package code (0.3.1-test) into a
// new install. `.version` is the guard; `createdAt`/`gitSha` are provenance.
// PLAN S5.8 (2026-09-16, audit P2-26): `scope` records the --scope this
// staging's package names were rewritten to, so the scoped installer can
// refuse a staging whose names do not match the EVOLUTION_SCOPE it is being
// installed under (the version check alone accepted a @deepseek-ai-named
// staging for an @lmzhen install).
writeFileSync(join(stagingNext, '.staging-manifest.json'), JSON.stringify({
  version: releaseVersion,
  scope,
  createdAt: new Date().toISOString(),
  gitSha: currentGitSha(),
}, null, 2) + '\n')

writeFileSync(join(distNext, 'manifest.json'), JSON.stringify(Object.fromEntries(tarballs.map(item => [item.name, item.file])), null, 2) + '\n')

const nameByDir = Object.fromEntries(tarballs.map(item => [item.dir, item.name]))
// W10 M4: the publish order is DERIVED from the workspace dependency graph (dependencies first),
// not a hand-maintained table. The old table drifted once already ("publish-order tables out of
// sync"); a derived order cannot disagree with the published set, and a cycle fails loudly here
// instead of surfacing as an npm 404 mid-publish.
//   layering = repeatedly take the packages whose family deps were all published in earlier
//   layers; ties sort by package name so dist/publish-order.json is deterministic.
const familyNames = new Set(tarballs.map(item => item.name))
const dirByName = Object.fromEntries(tarballs.map(item => [item.name, item.dir]))
const depsOfDir = new Map()
for (const item of tarballs) {
  const manifest = readJson(join(stagingNext, item.dir, 'package.json'))
  const declared = new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.peerDependencies ?? {})])
  depsOfDir.set(item.dir, new Set([...declared].filter(name => familyNames.has(name) && name !== item.name)))
}
const remainingDirs = new Set(tarballs.map(item => item.dir))
const publishGroups = []
while (remainingDirs.size > 0) {
  const layer = [...remainingDirs].filter(dir => [...depsOfDir.get(dir)].every(name => !remainingDirs.has(dirByName[name])))
  if (layer.length === 0) {
    throw new Error('prepare-release: the workspace dependency graph has a cycle among ' + [...remainingDirs].join(', ') + ' — a publish order does not exist')
  }
  layer.sort((left, right) => nameByDir[left].localeCompare(nameByDir[right]))
  publishGroups.push(layer.map(dir => nameByDir[dir]))
  for (const dir of layer) remainingDirs.delete(dir)
}
if (publishGroups.flat().length !== tarballs.length) {
  throw new Error('prepare-release: derived publish order covers ' + publishGroups.flat().length + ' package(s), the staged set has ' + tarballs.length)
}
writeFileSync(join(distNext, 'publish-order.json'), JSON.stringify(publishGroups, null, 2) + '\n')

// P3 (v15): the `smoke-package.json` artifact was removed — nothing in the
// repo (workflows, scripts, docs) ever read it; it was residue of a
// historical manual smoke-install flow. `publish-order.json` above stays:
// the publish step consumes it.

// G1-S5 (W2): release-evidence records WHAT this staging was validated against. The CI gates
// (verify-platform-ranges, release workflow) append/assert against it; `ciFace` stays null here
// and is filled by the workflow, while `platformLine` is never re-spelled by hand.
const { version: semverVersion } = loadSemver(platformLineRoot)
const evidence = releaseEvidenceSkeleton({
  familyVersion: releaseVersion,
  platformLine,
  semverVersion,
  ciFace: null,
  cohort: { versions: platformLine.cohort, readings: [] },
  manifests: {
    count: tarballs.length,
    enginesRange: platformLine.enginesRange,
    peerRange: platformLine.peersRange,
  },
  gates: [],
  frozenLines: ['0.2.0'],
  generatedAt: new Date().toISOString(),
})
writeFileSync(join(distNext, 'release-evidence.json'), JSON.stringify(evidence, null, 2) + '\n')

// G8/W3: the publish job downloads ONLY the dist/scripts artifacts (no checkout), so the ONE
// platform line must travel WITH the evidence — the strict evidence check resolves it beside the
// file instead of walking up a tree the publish runner does not have.
writeFileSync(join(distNext, 'platform-line.json'), JSON.stringify(platformLine, null, 2) + '\n')

// Atomic swap: only now that the whole build (and its guard) passed do the
// live `.release-staging` and `dist` replace their `.next` siblings. A failed
// build never disturbs a previously good dist or a previously fresh staging.
// Each swap keeps the prior target recoverable until the new content is in
// place, so an interrupted swap can be re-run (see atomicSwap).
atomicSwap(stagingNext, staging)
atomicSwap(distNext, distRoot)

console.log(`packed ${tarballs.length} packages -> ${distRoot}`)

