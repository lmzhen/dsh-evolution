#!/usr/bin/env node
/**
 * prepare-release — stage, rewrite, pack and audit the three Evolution 1.0 packages.
 *
 * Runs in the overlay after `build-lib` (needs lib/ + generated locale/patch + gen-registry):
 *   node packages/scripts/prepare-release.mjs --scope @lmzhen --version 0.70.1 [--root <overlay>]
 *
 * What it does (19 §4.2 / §5.2):
 *   1. stage each package into `.release-staging/<dir>` with exactly its manifest `files` payload
 *      (no tests/, src/, node_modules/, lib/types/**\/*.js, staging residue, .tgz);
 *   2. rewrite the family scope (`@deepseek-ai/dsh-evolution*` -> `@lmzhen/dsh-evolution*`) and the
 *      release version: package names/versions, exact family dependency pins, `engines.dsh` from
 *      `platform-line.json`, `repository.directory`, bundle patch row names, client wrapper id, lib text;
 *   3. `npm pack` the 3 tarballs into `<familyRoot>/dist/` plus manifest.json + publish-order.json;
 *   4. audit the produced tarballs: 3 packages, exports targets present, single client, no all/host
 *      client, patch rows 12/8 with the release scope, exact family pins, no `@deepseek-ai/dsh-evolution`
 *      literal left in shipped text, no forbidden payload paths.
 *
 * Exit 0 = packed + audit clean; 1 = failure/audit violation; 3 = harness error.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const PACKAGES = ['evolution', 'evolution-all', 'evolution-host']
const FAMILY_SOURCE = '@deepseek-ai/dsh-evolution'
const SOURCE_NAMES = { evolution: FAMILY_SOURCE, 'evolution-all': `${FAMILY_SOURCE}-all`, 'evolution-host': `${FAMILY_SOURCE}-host` }
const TEXT_EXT = /\.(json|ya?ml|js|mjs|cjs|d\.ts|ts|md|txt)$/
const EXPECTED_ROWS = { 'evolution-all': 12, 'evolution-host': 8 }

function fail(message) {
  console.error(`prepare-release: ${message}`)
  process.exit(1)
}

function parseArgs() {
  const argv = process.argv.slice(2)
  const value = (name) => {
    const index = argv.indexOf(name)
    if (index < 0) return undefined
    const next = argv[index + 1]
    return next === undefined || next.startsWith('--') ? undefined : next
  }
  return { scope: value('--scope'), version: value('--version'), root: value('--root') }
}

function resolveRoots(explicit) {
  if (explicit !== undefined) return resolve(explicit)
  const overlayRoot = resolve(HERE, '..', '..', '..')
  if (existsSync(join(overlayRoot, 'packages', 'evolution', 'evolution', 'package.json')) && existsSync(join(overlayRoot, 'node_modules'))) return overlayRoot
  fail('this is a flat family tree; prepare-release runs in the overlay only (after ci-overlay + build-lib)')
}

function walkFiles(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(abs))
    else if (entry.isFile()) out.push(abs)
  }
  return out
}

/** Minimal `files` glob matcher: `*` = one segment, `**` = any segments. */
function globToRegExp(pattern) {
  let re = ''
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        re += '.*'
        i += 1
        if (pattern[i + 1] === '/') i += 1
      } else re += '[^/]*'
    } else if (ch === '?') re += '[^/]'
    else re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`)
}

function scopedName(scope, sourceName) {
  const base = sourceName.includes('/') ? sourceName.slice(sourceName.indexOf('/') + 1) : sourceName
  return scope ? `${scope}/${base}` : sourceName
}

function rewriteFamilyText(text, scope) {
  if (!scope) return text
  return text
    .split(`${FAMILY_SOURCE}-`).join(`${scope}/dsh-evolution-`)
    .split(FAMILY_SOURCE).join(`${scope}/dsh-evolution`)
}

function main() {
  const args = parseArgs()
  if (!args.scope || !/^@[a-z0-9][a-z0-9-]*$/i.test(args.scope)) fail('--scope <@scope> is required (e.g. --scope @lmzhen)')
  if (!args.version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(args.version)) fail('--version <x.y.z> is required')
  const repoRoot = resolveRoots(args.root)
  const familyRoot = join(repoRoot, 'packages', 'evolution')
  const platformLinePath = join(repoRoot, 'platform-line.json')
  if (!existsSync(platformLinePath)) fail(`platform-line.json not found at ${platformLinePath}`)
  const platformLine = JSON.parse(readFileSync(platformLinePath, 'utf8'))
  if (typeof platformLine.version !== 'string') fail('platform-line.json has no version')
  const sourceNames = new Set([FAMILY_SOURCE, `${FAMILY_SOURCE}-all`, `${FAMILY_SOURCE}-host`])
  const releaseNames = new Map([...sourceNames].map((name) => [name, scopedName(args.scope, name)]))
  // Platform packages range over the cohort (platform-line.json); vendored packages pin the vendor major line.
  const platformRange = (Array.isArray(platformLine.cohort) ? platformLine.cohort : [platformLine.version]).join(' || ')
  const VENDORED_DIRS = { '@deepseek-ai/cordis': 'cordis', '@deepseek-ai/schemastery': 'schemastery', '@deepseek-ai/cordis-plugin-include': 'include' }
  const vendoredRanges = {}
  for (const [name, dir] of Object.entries(VENDORED_DIRS)) {
    const file = join(repoRoot, 'vendor', dir, 'package.json')
    if (existsSync(file)) vendoredRanges[name] = `^${JSON.parse(readFileSync(file, 'utf8')).version}`
  }
  const stagingRoot = join(familyRoot, '.release-staging')
  const dist = join(familyRoot, 'dist')
  rmSync(stagingRoot, { recursive: true, force: true })
  rmSync(dist, { recursive: true, force: true })
  mkdirSync(stagingRoot, { recursive: true })
  mkdirSync(dist, { recursive: true })

  const violations = []
  const add = (code, message) => { violations.push({ code, message }); console.error(`prepare-release: [${code}] ${message}`) }

  // 1) validate build inputs: every exports target in the runtime package must exist.
  for (const pkg of PACKAGES) {
    const manifest = JSON.parse(readFileSync(join(familyRoot, pkg, 'package.json'), 'utf8'))
    if (manifest.name !== SOURCE_NAMES[pkg]) {
      add('MANIFEST_NAME', `${pkg}/package.json name ${String(manifest.name)} is not the expected source family name ${SOURCE_NAMES[pkg]}`)
    }
    for (const [key, target] of Object.entries(manifest.exports ?? {})) {
      if (key === './locale/*.json' || key === './package.json') continue
      const file = typeof target === 'string' ? target : target?.default
      if (typeof file !== 'string') continue
      const abs = join(familyRoot, pkg, file)
      if (!existsSync(abs)) add('MISSING_BUILD_TARGET', `${pkg}: export "${key}" -> ${file} is missing (run build-lib; not-yet-built sources are not releasable)`)
    }
  }

  // 2) stage exactly the manifest `files` payload, then rewrite package.json + shipped text.
  const staged = new Map()
  for (const pkg of PACKAGES) {
    const srcDir = join(familyRoot, pkg)
    const outDir = join(stagingRoot, pkg)
    const manifest = JSON.parse(readFileSync(join(srcDir, 'package.json'), 'utf8'))
    const patterns = (manifest.files ?? []).map(globToRegExp)
    const files = walkFiles(srcDir)
      .map((abs) => relative(srcDir, abs).split(sep).join('/'))
      .filter((rel) => rel !== 'package.json' && patterns.some((re) => re.test(rel)))
    mkdirSync(outDir, { recursive: true })
    for (const rel of files) {
      const target = join(outDir, rel)
      mkdirSync(dirname(target), { recursive: true })
      cpSync(join(srcDir, rel), target)
    }
    // package.json rewrite: name/version/engines.dsh/family pins/repository.directory.
    const out = { ...manifest }
    const sourceBase = pkg === 'evolution' ? FAMILY_SOURCE : `${FAMILY_SOURCE}-${pkg.slice('evolution-'.length)}`
    out.name = releaseNames.get(sourceBase)
    out.version = args.version
    out.engines = { ...(out.engines ?? {}), dsh: platformLine.version }
    for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']) {
      const table = out[section]
      if (table === undefined) continue
      const next = {}
      for (const [name, spec] of Object.entries(table)) {
        const target = releaseNames.get(name)
        if (target !== undefined) {
          if (typeof spec !== 'string' || !spec.startsWith('workspace:')) add('FAMILY_SPEC', `${pkg}: ${name} must be declared with a workspace: spec in source, got ${String(spec)}`)
          next[target] = args.version
        } else if (typeof spec === 'string' && spec.startsWith('workspace:')) {
          if (name.startsWith('@deepseek-ai/dsh-')) next[name] = platformRange
          else if (vendoredRanges[name] !== undefined) next[name] = vendoredRanges[name]
          else {
            add('RELEASE_SPEC', `${pkg}: no release range rule for workspace dependency ${name}; refusing to ship a workspace: literal`)
            next[name] = spec
          }
        } else next[name] = spec
      }
      out[section] = next
    }
    // Scoped @lmzhen packages live in this mirror, never in the upstream platform repository:
    // stamp the release repository/homepage/bugs so the npm page source/bugs links resolve (the
    // 0.70.1 publish left the upstream deepseek-ai/deepseek-harness URL; old 0.69.1 stamped lmzhen).
    out.repository = { type: 'git', url: 'git+https://github.com/lmzhen/dsh-evolution.git', directory: `packages/${pkg}` }
    out.homepage = 'https://github.com/lmzhen/dsh-evolution#readme'
    out.bugs = { url: 'https://github.com/lmzhen/dsh-evolution/issues' }
    if (out.dsh?.client !== undefined) {
      out.dsh = { ...out.dsh, client: { ...out.dsh.client, inject: (out.dsh.client.inject ?? []).map((name) => releaseNames.get(name) ?? name) } }
    }
    writeFileSync(join(outDir, 'package.json'), `${JSON.stringify(out, null, 2)}\n`)
    // Rewrite shipped text in place (client wrapper id, bundle patch row names, lib comments/ids, d.ts names).
    for (const rel of files) {
      if (!TEXT_EXT.test(rel)) continue
      const target = join(outDir, rel)
      const text = readFileSync(target, 'utf8')
      const rewritten = rewriteFamilyText(text, args.scope)
      if (rewritten !== text) writeFileSync(target, rewritten)
    }
    staged.set(pkg, { outDir, manifest: out, files })
  }

  // 3) pack the 3 tarballs with npm (local, offline).
  const packed = []
  for (const pkg of PACKAGES) {
    const { outDir, manifest } = staged.get(pkg)
    const res = spawnSync('npm', ['pack', '--pack-destination', dist, '--json'], { cwd: outDir, encoding: 'utf8', shell: process.platform === 'win32', timeout: 120000 })
    if (res.error) { add('PACK_FAILED', `${pkg}: npm pack could not start: ${res.error.message}`); continue }
    if (res.status !== 0) { add('PACK_FAILED', `${pkg}: npm pack exit ${String(res.status)}: ${(res.stderr ?? '').trim().slice(-400)}`); continue }
    let json
    try { json = JSON.parse((res.stdout ?? '').trim()) } catch { add('PACK_FAILED', `${pkg}: npm pack produced no JSON: ${(res.stdout ?? '').trim().slice(-200)}`); continue }
    // npm 10+ returns an object keyed by package name; older versions return an array of pack results.
    const list = Array.isArray(json) ? json : (json && typeof json === 'object' ? (typeof json.filename === 'string' ? [json] : Object.values(json)) : [])
    const info = list.find((item) => item && typeof item.filename === 'string') ?? list[0]
    const tarball = info?.filename
    if (typeof tarball !== 'string' || !existsSync(join(dist, tarball))) { add('PACK_FAILED', `${pkg}: npm pack reported no tarball`); continue }
    const abs = join(dist, tarball)
    const bytes = readFileSync(abs)
    packed.push({ dir: pkg, name: manifest.name, version: manifest.version, tarball, file: abs, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
  }
  if (packed.length !== 3) add('PACK_COUNT', `expected 3 tarballs, packed ${packed.length}`)

  // 4) audit.
  for (const item of packed) {
    const listing = spawnSync('tar', ['-tzf', item.file], { encoding: 'utf8', timeout: 60000 })
    if (listing.status !== 0) { add('AUDIT_TAR', `${item.tarball}: cannot list tarball (${(listing.stderr ?? '').trim().slice(0, 200)})`); continue }
    const entries = (listing.stdout ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => line.replace(/^package\//, '').replace(/^\.\//, ''))
    const set = new Set(entries)
    for (const entry of entries) {
      if (/^(tests|src|node_modules)\//.test(entry) || entry === 'package-lock.json' || /\.tgz$/.test(entry) || /^lib\/types\/.*\.js(\.map)?$/.test(entry) || /^lib\/types\/.*\.d\.ts\.map$/.test(entry) || /^\.client-build/.test(entry) || /^tsdown\./.test(entry)) {
        add('PAYLOAD_FORBIDDEN', `${item.tarball}: forbidden payload entry ${entry}`)
      }
    }
    const extractDir = join(stagingRoot, '_audit', item.dir)
    mkdirSync(extractDir, { recursive: true })
    const extract = spawnSync('tar', ['-xzf', item.file, '-C', extractDir], { encoding: 'utf8', timeout: 60000 })
    if (extract.status !== 0) { add('AUDIT_TAR', `${item.tarball}: cannot extract for audit`); continue }
    const pkgDir = join(extractDir, 'package')
    const manifest = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'))
    const expectedName = scopedName(args.scope, item.dir === 'evolution' ? FAMILY_SOURCE : `${FAMILY_SOURCE}-${item.dir.slice('evolution-'.length)}`)
    if (manifest.name !== expectedName) add('AUDIT_NAME', `${item.tarball}: package name ${String(manifest.name)} != ${expectedName}`)
    if (manifest.version !== args.version) add('AUDIT_VERSION', `${item.tarball}: version ${String(manifest.version)} != ${args.version}`)
    if (manifest.engines?.dsh !== platformLine.version) add('AUDIT_ENGINES', `${item.tarball}: engines.dsh ${String(manifest.engines?.dsh)} != ${platformLine.version}`)
    if (manifest.repository?.directory !== `packages/${item.dir}`) add('AUDIT_REPOSITORY', `${item.tarball}: repository.directory ${String(manifest.repository?.directory)} != packages/${item.dir}`)
    if (manifest.repository?.url !== 'git+https://github.com/lmzhen/dsh-evolution.git') add('AUDIT_REPOSITORY', `${item.tarball}: repository.url ${String(manifest.repository?.url)} must be the lmzhen mirror`)
    if (manifest.homepage !== 'https://github.com/lmzhen/dsh-evolution#readme') add('AUDIT_REPOSITORY', `${item.tarball}: homepage ${String(manifest.homepage)} must be the lmzhen mirror`)
    if (manifest.bugs?.url !== 'https://github.com/lmzhen/dsh-evolution/issues') add('AUDIT_REPOSITORY', `${item.tarball}: bugs.url ${String(manifest.bugs?.url)} must be the lmzhen mirror`)
    for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']) {
      for (const [name, spec] of Object.entries(manifest[section] ?? {})) {
        if (typeof spec === 'string' && spec.startsWith('workspace:')) add('AUDIT_WORKSPACE_LITERAL', `${item.tarball}: ${section}.${name} still ships the workspace: literal`)
        if (name.startsWith('@deepseek-ai/dsh-') && spec !== platformRange) add('AUDIT_PLATFORM_RANGE', `${item.tarball}: ${section}.${name} is ${String(spec)}; expected the platform cohort range ${platformRange}`)
      }
    }
    if (item.dir !== 'evolution') {
      if (manifest.dsh?.client !== undefined) add('AUDIT_CLIENT', `${item.tarball}: all/host must not declare dsh.client`)
      if (set.has('lib/client.js')) add('AUDIT_CLIENT', `${item.tarball}: all/host must not ship lib/client.js`)
      if (manifest.dependencies?.[`${args.scope}/dsh-evolution`] !== args.version) add('AUDIT_FAMILY_PIN', `${item.tarball}: ${args.scope}/dsh-evolution must be pinned exactly to ${args.version}`)
      const patch = readFileSync(join(pkgDir, 'cordis.patch.yml'), 'utf8')
      const names = [...patch.matchAll(/^\s+name:\s*'?([^'\s]+)'?\s*$/gm)].map((m) => m[1])
      if (names.length !== EXPECTED_ROWS[item.dir]) add('AUDIT_ROWS', `${item.tarball}: patch has ${names.length} rows; expected ${EXPECTED_ROWS[item.dir]}`)
      for (const name of names) {
        if (!(name === `${args.scope}/dsh-evolution` || name.startsWith(`${args.scope}/dsh-evolution/`))) add('AUDIT_ROW_NAME', `${item.tarball}: patch row name ${name} is outside the release family scope`)
      }
      if (item.dir === 'evolution-host' && names.includes(`${args.scope}/dsh-evolution`)) add('AUDIT_ROWS', `${item.tarball}: host patch must not mount the bare root UI row`)
    } else {
      if (manifest.dsh?.client === undefined) add('AUDIT_CLIENT', `${item.tarball}: runtime package must declare dsh.client`)
      if (manifest.dsh?.client?.inject?.some((name) => name.startsWith(`${args.scope}/dsh-evolution`))) add('AUDIT_CLIENT', `${item.tarball}: dsh.client.inject names a family package (it lists platform client packages only)`)
      if (!set.has('lib/client.js')) add('AUDIT_CLIENT', `${item.tarball}: lib/client.js is missing`)
      else {
        const client = readFileSync(join(pkgDir, 'lib', 'client.js'), 'utf8')
        if (!client.includes('window.__ModuleLoader__.load(') || !client.includes(`id: ${JSON.stringify(`${args.scope}/dsh-evolution`)}`)) add('AUDIT_CLIENT', `${item.tarball}: lib/client.js is not wrapped for ${args.scope}/dsh-evolution`)
      }
      for (const target of ['.', './runtime', './client', './migrate', ...['memory', 'skills', 'skill-authoring', 'skill-search', 'skill-health', 'review', 'evolution-approval', 'curator', 'merge', 'maintenance'].map((row) => `./rows/${row}`)]) {
        const exp = manifest.exports?.[target]
        const file = typeof exp === 'string' ? exp : exp?.default
        if (typeof file !== 'string' || !existsSync(join(pkgDir, file.slice(2)))) add('AUDIT_EXPORT', `${item.tarball}: export ${target} target missing (${String(file)})`)
      }
      if (manifest.exports?.['./rows/*'] !== undefined || manifest.exports?.['./rows/ui'] !== undefined) add('AUDIT_EXPORT', `${item.tarball}: wildcard/ui row exports are forbidden`)
    }
    for (const locale of ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']) {
      if (!set.has(`locale/${locale}.json`)) add('AUDIT_LOCALE', `${item.tarball}: locale/${locale}.json is missing`)
    }
    // No source-scope family literal may remain in shipped text.
    for (const rel of walkFiles(pkgDir)) {
      if (!TEXT_EXT.test(rel)) continue
      const text = readFileSync(rel, 'utf8')
      if (text.includes(FAMILY_SOURCE)) add('AUDIT_SCOPE_LITERAL', `${item.tarball}: ${relative(pkgDir, rel)} still carries the source-scope family literal`)
    }
  }

  // 5) dist manifest + publish order.
  const order = ['evolution', 'evolution-all', 'evolution-host']
  const manifestOut = {
    schemaVersion: 1,
    version: args.version,
    scope: args.scope,
    platformLine: { version: platformLine.version, floor: platformLine.floor, cohort: platformLine.cohort },
    publishOrder: order.map((dir) => packed.find((item) => item.dir === dir)?.name).filter(Boolean),
    packages: order.map((dir) => {
      const item = packed.find((p) => p.dir === dir)
      return item ? { dir, name: item.name, version: item.version, tarball: item.tarball, size: item.size, sha256: item.sha256 } : { dir, missing: true }
    }),
    audit: { violations: violations.length },
  }
  writeFileSync(join(dist, 'manifest.json'), `${JSON.stringify(manifestOut, null, 2)}\n`)
  writeFileSync(join(dist, 'publish-order.json'), `${JSON.stringify({ order: manifestOut.publishOrder }, null, 2)}\n`)

  if (violations.length > 0) {
    console.error(`prepare-release: FAILED — ${violations.length} audit violation(s); tarballs left in ${dist} for inspection`)
    process.exit(1)
  }
  rmSync(join(stagingRoot, '_audit'), { recursive: true, force: true })
  console.log(`prepare-release: OK — ${packed.map((p) => `${p.tarball} (${p.size} B)`).join(', ')} -> ${dist}`)
  return 0
}

try {
  process.exit(main())
} catch (error) {
  console.error(`prepare-release: harness error: ${error?.stack ?? error}`)
  process.exit(3)
}
