#!/usr/bin/env node
/**
 * G08 verify-release-artifacts — release artifact closure (18 §3.1 / §10, 10 §5.5, DCR-BUILD-10).
 *
 * Input: `--dist <dir>` (default discovery: <root>/packages/evolution/dist, <root>/packages/dist,
 * <root>/dist) holding the 3 tarballs produced by prepare-release + manifest.json +
 * publish-order.json. Optional `--evidence <release-evidence.json>` binds the manifest to the
 * release evidence packages. Optional `--json-out <path>`.
 *
 * Checks: exactly 3 tarballs (`@lmzhen/dsh-evolution`, `-all`, `-host` 0.70.1) + no old family
 * tarballs; manifest scope/version/platformLine/audit.violations===0/publishOrder; publish-order.json
 * order; per tarball: sha256 + size match manifest, tar listing (no dirs/dupes/forbidden payload,
 * file count, all/host exactly 12 files), extracted package.json (name/version/engines.dsh/
 * engines.node/repository.directory/exports/files/deps: no `workspace:`, no old 19 packages/old
 * names, all/host depend on `@lmzhen/dsh-evolution` 0.70.1), 8 locales valid JSON, base dsh.client +
 * `lib/client.js` `window.__ModuleLoader__.load(` envelope + 14 export targets, all=12/host=8 patch
 * rows in canonical order with bare-root count 1/0 and the separate `cordis.patch.yml`.
 *
 * Exit: 0 pass · 1 violation · 2 cannot-decide (no dist/manifest yet — pre-release, never PASS) · 3 harness.
 * Usage: node packages/scripts/verify-release-artifacts.mjs [--root <tree>] [--dist <dir>]
 *        [--evidence <json>] [--json] [--json-out <path>]
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  BASE_EXPORTS, BASE_NAME, LOCALES, PACKAGES, PACKAGE_NAMES,
  RELEASE_SCOPE, RELEASE_VERSION, expectedEngines, expectedTarballName, finish, globRe, isHex64,
  isOldFamilyName, isPlainObject, listTarballs, normSha, parseCli, readJsonFile, readPlatformLine,
  resolveDist, sha256File, tarExtract, tarList, withTempDir,
} from './_lib/release-common.mjs'

const USAGE = 'Usage: node packages/scripts/verify-release-artifacts.mjs [--root <tree>] [--dist <dir>] [--evidence <json>] [--json] [--json-out <path>]'
const FORBIDDEN_ENTRY = /^(?:tests|src|node_modules)\//i
const EXPORTS_BY_KIND = {
  base: BASE_EXPORTS,
  bundle: ['.', './cordis.patch.yml', './locale/*.json', './package.json'],
}
const FILES_BY_KIND = {
  base: ['README.md', 'lib/*.js', 'lib/migrate/*.js', 'lib/rows/*.js', 'lib/types/**/*.d.ts', 'locale/*.json'],
  bundle: ['README.md', 'lib/*.js', 'lib/types/**/*.d.ts', 'cordis.patch.yml', 'locale/*.json'],
}

function rowNames(rows) {
  return rows.map((row) => (row === 'runtime' ? `${BASE_NAME}/runtime` : row === 'ui' ? BASE_NAME : `${BASE_NAME}/rows/${row}`))
}

function checkTar(tarPath, pkg, add, ctx) {
  const out = { name: pkg.name, fileCount: 0, rows: null, bareRoots: null, files: [] }
  const listing = tarList(tarPath)
  if (!listing.ok) {
    add('TARBALL_UNREADABLE', pkg.name, `cannot list tarball: ${listing.error}`)
    return out
  }
  const entries = listing.entries
  out.fileCount = entries.length
  const set = new Set()
  for (const raw of entries) {
    if (!raw.startsWith('package/')) add('TARBALL_ENTRY', pkg.name, `entry outside package/: ${raw}`)
    if (raw.endsWith('/')) add('TARBALL_ENTRY', pkg.name, `directory entry not allowed: ${raw}`)
    if (set.has(raw)) add('TARBALL_ENTRY', pkg.name, `duplicate entry: ${raw}`)
    set.add(raw)
  }
  const rels = entries.map((e) => e.replace(/^package\//, ''))
  const relSet = new Set(rels)
  for (const rel of rels) {
    if (FORBIDDEN_ENTRY.test(rel) || rel === 'package-lock.json' || /\.tgz$/.test(rel) || /^lib\/types\/.*\.js(\.map)?$/.test(rel) || /^lib\/types\/.*\.d\.ts\.map$/.test(rel) || /^\.client-build/.test(rel) || /^tsdown\./.test(rel)) {
      add('TARBALL_FORBIDDEN_PAYLOAD', pkg.name, `forbidden payload entry: package/${rel}`)
    }
  }
  if (entries.length === 0) add('TARBALL_EMPTY', pkg.name, 'tarball has no entries')
  return withTempDir('g08-', (tmp) => {
    const ex = tarExtract(tarPath, tmp)
    if (!ex.ok) {
      add('TARBALL_UNREADABLE', pkg.name, `cannot extract tarball: ${ex.error}`)
      return out
    }
    const pkgDir = join(tmp, 'package')
    const r = readJsonFile(join(pkgDir, 'package.json'))
    if (!r.ok) {
      add('TARBALL_PACKAGE_JSON', pkg.name, 'package/package.json missing or unreadable')
      return out
    }
    const m = r.value
    checkPackageJson(m, pkg, relSet, add, out, ctx, pkgDir)
    return out
  })
}

function checkPackageJson(m, pkg, relSet, add, out, ctx, pkgDir) {
  const where = pkg.name
  const platform = ctx.platform
  const expectedEngine = ctx.engines
  if (m.name !== pkg.name) add('TARBALL_NAME', where, `package name ${String(m.name)} != ${pkg.name}`)
  if (m.version !== RELEASE_VERSION) add('TARBALL_VERSION', where, `package version ${String(m.version)} != ${RELEASE_VERSION}`)
  if (m.repository?.directory !== `packages/${pkg.dir}`) add('TARBALL_REPOSITORY', where, `repository.directory ${String(m.repository?.directory)} != packages/${pkg.dir}`)
  if (m.repository?.url !== 'git+https://github.com/lmzhen/dsh-evolution.git') add('TARBALL_REPOSITORY', where, `repository.url ${String(m.repository?.url)} must be the lmzhen mirror`)
  if (m.homepage !== 'https://github.com/lmzhen/dsh-evolution#readme') add('TARBALL_REPOSITORY', where, `homepage ${String(m.homepage)} must be the lmzhen mirror`)
  if (m.bugs?.url !== 'https://github.com/lmzhen/dsh-evolution/issues') add('TARBALL_REPOSITORY', where, `bugs.url ${String(m.bugs?.url)} must be the lmzhen mirror`)
  if (m.engines?.dsh !== (platform?.version ?? m.engines?.dsh)) add('TARBALL_ENGINES_DSH', where, `engines.dsh ${String(m.engines?.dsh)} != platform line ${String(platform?.version)}`)
  if (m.engines?.node !== expectedEngine) add('TARBALL_ENGINES_NODE', where, `engines.node ${String(m.engines?.node)} != expected ${expectedEngine}`)
  if (typeof m.repository?.directory !== 'string') add('TARBALL_REPOSITORY', where, 'repository.directory missing')
  // dependency hygiene: no workspace: literal, no old family/scope names, platform ranges pinned to the line.
  const deps = {}
  for (const section of ['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies']) {
    for (const [name, spec] of Object.entries(m[section] ?? {})) {
      if (section !== 'devDependencies') deps[name] = spec
      if (typeof spec === 'string' && spec.startsWith('workspace:')) add('TARBALL_WORKSPACE_LITERAL', where, `${section}.${name} is ${spec}`)
      if (isOldFamilyName(name)) add('TARBALL_OLD_FAMILY', where, `${section} still depends on old family package ${name}`)
      if (name.startsWith('@deepseek-ai/dsh-') && spec !== platform?.version && section !== 'devDependencies') add('TARBALL_PLATFORM_RANGE', where, `${section}.${name} is ${String(spec)}; expected platform line ${String(platform?.version)}`)
      if (name.startsWith('@deepseek-ai/dsh-evolution')) add('TARBALL_OLD_SCOPE', where, `${section} still uses old @deepseek-ai family name ${name}`)
    }
  }
  const expectedExports = (pkg.bundle ? EXPORTS_BY_KIND.bundle : EXPORTS_BY_KIND.base).slice().sort()
  const gotExports = Object.keys(m.exports ?? {}).sort()
  if (JSON.stringify(gotExports) !== JSON.stringify(expectedExports)) add('TARBALL_EXPORTS', where, `exports keys ${gotExports.join(',')} != expected ${expectedExports.join(',')}`)
  if (m.exports?.['./rows/*'] !== undefined || m.exports?.['./rows/ui'] !== undefined) add('TARBALL_EXPORTS', where, 'wildcard/ui row exports are forbidden')
  for (const [key, exp] of Object.entries(m.exports ?? {})) {
    if (key === './locale/*.json') continue
    for (const target of [typeof exp === 'string' ? exp : exp?.default, typeof exp === 'object' ? exp?.types : undefined].filter(Boolean)) {
      const rel = String(target).replace(/^\.\//, '')
      if (!relSet.has(rel)) add('TARBALL_EXPORT_TARGET', where, `export ${key} target missing in tarball: ${String(target)}`)
    }
  }
  const files = Array.isArray(m.files) ? m.files : []
  const expectedFiles = (pkg.bundle ? FILES_BY_KIND.bundle : FILES_BY_KIND.base).slice().sort()
  if (JSON.stringify([...files].sort()) !== JSON.stringify(expectedFiles)) add('TARBALL_FILES', where, `files ${JSON.stringify(files)} != expected ${JSON.stringify(expectedFiles)}`)
  const matchers = files.map((f) => globRe(f))
  for (const rel of relSet) if (rel !== 'package.json' && !matchers.some((re) => re.test(rel))) add('TARBALL_FILE_UNLISTED', where, `tarball payload package/${rel} is not matched by files[]`)
  for (const [i, f] of files.entries()) { const re = globRe(f); if (relSet.size > 0 && ![...relSet].some((rel) => re.test(rel))) add('TARBALL_FILES_EMPTY', where, `files pattern ${i} (${f}) matches no payload file`) }
  // 8 locales, exactly, valid JSON.
  const localeFiles = [...relSet].filter((rel) => rel.startsWith('locale/')).sort()
  const expectedLocales = LOCALES.map((l) => `locale/${l}.json`).sort()
  if (JSON.stringify(localeFiles) !== JSON.stringify(expectedLocales)) add('TARBALL_LOCALES', where, `locale files ${localeFiles.join(',')} != 8 language files ${expectedLocales.join(',')}`)
  for (const rel of localeFiles) {
    try { JSON.parse(readFileSync(join(pkgDir, rel), 'utf8')) } catch (err) { add('TARBALL_LOCALE_JSON', where, `${rel} is not valid JSON: ${err.message}`) }
  }
  if (!pkg.bundle) {
    if (m.dsh?.client === undefined) add('TARBALL_CLIENT_DECL', where, 'runtime package must declare dsh.client')
    if (m.dsh?.client?.platform !== 'web') add('TARBALL_CLIENT_DECL', where, `dsh.client.platform ${String(m.dsh?.client?.platform)} != web`)
    const inject = Array.isArray(m.dsh?.client?.inject) ? m.dsh.client.inject : []
    if (inject.length === 0) add('TARBALL_CLIENT_DECL', where, 'dsh.client.inject is empty')
    for (const n of inject) {
      if (n.startsWith('@lmzhen/')) add('TARBALL_CLIENT_INJECT', where, `dsh.client.inject names a family package ${n}`)
      if (!n.startsWith('@deepseek-ai/')) add('TARBALL_CLIENT_INJECT', where, `dsh.client.inject names a non-platform package ${n}`)
    }
    if (m.exports?.['./client'] === undefined) add('TARBALL_CLIENT_DECL', where, 'exports ./client missing')
    if (m.dsh?.bundle !== undefined || m.dsh?.client?.patch !== undefined) add('TARBALL_CLIENT_DECL', where, 'runtime package must not declare a bundle patch')
    if (!relSet.has('lib/client.js')) add('TARBALL_CLIENT_ENVELOPE', where, 'lib/client.js missing')
    else {
      const client = readFileSync(join(pkgDir, 'lib', 'client.js'), 'utf8')
      if (!client.startsWith('window.__ModuleLoader__.load(')) add('TARBALL_CLIENT_ENVELOPE', where, 'lib/client.js does not start with window.__ModuleLoader__.load(')
      if (!client.includes(`id: ${JSON.stringify(BASE_NAME)}`)) add('TARBALL_CLIENT_ENVELOPE', where, `lib/client.js is not registered for ${BASE_NAME}`)
    }
    if (relSet.has('cordis.patch.yml')) add('TARBALL_CLIENT_DECL', where, 'runtime package must not ship cordis.patch.yml')
    const familyDeps = Object.keys(deps).filter((n) => n.startsWith('@lmzhen/'))
    if (familyDeps.length > 0) add('TARBALL_DEPS', where, `runtime package must not depend on family packages: ${familyDeps.join(', ')}`)
  } else {
    if (m.dsh?.client !== undefined) add('TARBALL_BUNDLE_CLIENT', where, 'all/host bundle must not declare dsh.client')
    if (relSet.has('lib/client.js')) add('TARBALL_BUNDLE_CLIENT', where, 'all/host bundle must not ship lib/client.js')
    if (m.dsh?.bundle?.patch !== './cordis.patch.yml') add('TARBALL_BUNDLE_PATCH', where, `dsh.bundle.patch ${String(m.dsh?.bundle?.patch)} != ./cordis.patch.yml`)
    if (m.exports?.['./cordis.patch.yml'] === undefined) add('TARBALL_BUNDLE_PATCH', where, 'exports ./cordis.patch.yml missing')
    if (!relSet.has('cordis.patch.yml')) add('TARBALL_BUNDLE_PATCH', where, 'cordis.patch.yml missing from tarball')
    else {
      const patch = readFileSync(join(pkgDir, 'cordis.patch.yml'), 'utf8')
      const names = [...patch.matchAll(/^\s+name:\s*'?([^'\s]+)'?\s*$/gm)].map((x) => x[1])
      const expected = rowNames(pkg.rows)
      out.rows = names.length
      out.bareRoots = names.filter((n) => n === BASE_NAME).length
      if (names.length !== expected.length) add('TARBALL_PATCH_ROWS', where, `patch has ${names.length} rows; expected ${expected.length}`)
      if (JSON.stringify(names) !== JSON.stringify(expected)) add('TARBALL_PATCH_ROWS', where, `patch rows/order ${names.join(',')} != ${expected.join(',')}`)
      if (out.bareRoots !== pkg.bareRoots) add('TARBALL_BARE_ROOT', where, `bare root row count ${out.bareRoots} != ${pkg.bareRoots}`)
      for (const n of names) if (!isOldFamilyName(n) && !n.startsWith(`${BASE_NAME}/`) && n !== BASE_NAME) add('TARBALL_PATCH_ROWS', where, `row name ${n} is outside the release family`)
      if (pkg.dir === 'evolution-host' && names.includes(BASE_NAME)) add('TARBALL_BARE_ROOT', where, 'host patch must not mount the bare root UI row')
      if (pkg.dir === 'evolution-host' && names.some((n) => /rows\/(?:ui|skill-authoring|skill-search|skill-health)$/.test(n))) add('TARBALL_PATCH_ROWS', where, 'host patch mounts an all-only row')
    }
    const depKeys = Object.keys(deps).sort()
    if (JSON.stringify(depKeys) !== JSON.stringify([BASE_NAME])) add('TARBALL_DEPS', where, `bundle dependencies ${depKeys.join(',') || '(none)'} != only ${BASE_NAME}`)
    if (deps[BASE_NAME] !== RELEASE_VERSION) add('TARBALL_DEPS', where, `${BASE_NAME} must be pinned to ${RELEASE_VERSION}; got ${String(deps[BASE_NAME])}`)
  }
}

function checkManifest(m, root, add) {
  if (m.schemaVersion !== 1) add('MANIFEST_SCHEMA', 'manifest.json', `schemaVersion ${String(m.schemaVersion)} != 1`)
  if (m.version !== RELEASE_VERSION) add('MANIFEST_VERSION', 'manifest.json', `version ${String(m.version)} != ${RELEASE_VERSION}`)
  if (m.scope !== RELEASE_SCOPE) add('MANIFEST_SCOPE', 'manifest.json', `scope ${String(m.scope)} != ${RELEASE_SCOPE}`)
  if (m.audit?.violations !== 0) add('MANIFEST_AUDIT', 'manifest.json', `audit.violations ${String(m.audit?.violations)} != 0`)
  if (JSON.stringify(m.publishOrder) !== JSON.stringify(PACKAGE_NAMES)) add('MANIFEST_PUBLISH_ORDER', 'manifest.json', `publishOrder ${JSON.stringify(m.publishOrder)} != ${JSON.stringify(PACKAGE_NAMES)}`)
  const ctx = readPlatformLine(root)
  const pl = m.platformLine
  if (!isPlainObject(pl) || typeof pl.version !== 'string' || typeof pl.floor !== 'string' || !Array.isArray(pl.cohort) || pl.cohort.length === 0) add('MANIFEST_PLATFORM_LINE', 'manifest.json', 'platformLine needs version/floor/cohort[]')
  else if (ctx) {
    if (pl.version !== ctx.version) add('MANIFEST_PLATFORM_LINE', 'manifest.json', `platformLine.version ${pl.version} != platform-line.json ${ctx.version}`)
    if (pl.floor !== ctx.floor) add('MANIFEST_PLATFORM_LINE', 'manifest.json', `platformLine.floor ${pl.floor} != platform-line.json ${ctx.floor}`)
    if (JSON.stringify(pl.cohort) !== JSON.stringify(ctx.cohort)) add('MANIFEST_PLATFORM_LINE', 'manifest.json', `platformLine.cohort ${JSON.stringify(pl.cohort)} != platform-line.json ${JSON.stringify(ctx.cohort)}`)
  }
  const pkgs = Array.isArray(m.packages) ? m.packages : []
  if (pkgs.length !== PACKAGES.length) add('MANIFEST_PACKAGES', 'manifest.json', `packages has ${pkgs.length} entries; expected 3`)
  const names = pkgs.map((p) => p?.name)
  if (JSON.stringify(names) !== JSON.stringify(PACKAGE_NAMES)) add('MANIFEST_PACKAGES', 'manifest.json', `packages ${JSON.stringify(names)} != ${JSON.stringify(PACKAGE_NAMES)}`)
  for (const pkg of PACKAGES) {
    const e = pkgs.find((p) => p?.name === pkg.name)
    if (!e) continue
    const expectedTar = expectedTarballName(pkg.name, RELEASE_VERSION)
    if (e.dir !== pkg.dir) add('MANIFEST_PACKAGES', pkg.name, `dir ${String(e.dir)} != ${pkg.dir}`)
    if (e.version !== RELEASE_VERSION) add('MANIFEST_VERSION', pkg.name, `package version ${String(e.version)} != ${RELEASE_VERSION}`)
    if (e.tarball !== expectedTar) add('MANIFEST_TARBALL', pkg.name, `tarball ${String(e.tarball)} != ${expectedTar}`)
    if (!isHex64(e.sha256)) add('MANIFEST_TARBALL', pkg.name, `sha256 ${String(e.sha256)} is not 64 lowercase hex`)
    if (!Number.isInteger(e.size) || e.size <= 0) add('MANIFEST_TARBALL', pkg.name, `size ${String(e.size)} is not a positive integer`)
  }
}

function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log(USAGE)
    return 0
  }
  const root = resolve(values.root ?? process.cwd())
  const violations = []
  const cannotDecide = []
  const add = (code, where, message) => violations.push({ code, where, message })
  const di = resolveDist(root, values.dist)
  const report = {
    schemaVersion: 1, gate: 'verify-release-artifacts', root, dist: di.dist ?? null, version: RELEASE_VERSION,
    manifest: null, publishOrder: null, platformLine: null, packages: [], evidence: null, violations, cannotDecide, exit: 0,
  }
  const lines = []
  if (!di.dist) cannotDecide.push(...di.cannotDecide)
  else if (!existsSync(di.manifestPath)) cannotDecide.push(`manifest.json missing in ${di.dist}: release artifacts incomplete (run prepare-release first)`)
  else {
    const mr = readJsonFile(di.manifestPath)
    if (!mr.ok) add('MANIFEST_INVALID', 'manifest.json', `unreadable JSON: ${mr.error}`)
    else if (!isPlainObject(mr.value)) add('MANIFEST_INVALID', 'manifest.json', 'manifest is not an object')
    else {
      const m = mr.value
      report.manifest = { schemaVersion: m.schemaVersion, version: m.version, scope: m.scope, platformLine: m.platformLine ?? null, audit: m.audit ?? null, publishOrder: m.publishOrder ?? null }
      report.platformLine = readPlatformLine(root)
      checkManifest(m, root, add)
      // publish-order.json
      const poPath = join(di.dist, 'publish-order.json')
      const por = readJsonFile(poPath)
      if (!por.ok) add('PUBLISH_ORDER_MISSING', 'publish-order.json', por.missing ? 'publish-order.json missing' : `unreadable: ${por.error}`)
      else {
        report.publishOrder = por.value?.order ?? null
        if (JSON.stringify(por.value?.order) !== JSON.stringify(PACKAGE_NAMES)) add('PUBLISH_ORDER', 'publish-order.json', `order ${JSON.stringify(por.value?.order)} != ${JSON.stringify(PACKAGE_NAMES)}`)
        if (JSON.stringify(por.value?.order) !== JSON.stringify(m.publishOrder)) add('PUBLISH_ORDER', 'publish-order.json', 'order differs from manifest.publishOrder')
      }
      // dist tarball set: exactly the 3 expected tarballs; old family tarballs are violations.
      const expectedTars = PACKAGES.map((p) => expectedTarballName(p.name, RELEASE_VERSION))
      const actualTars = listTarballs(di.dist)
      for (const t of actualTars) if (!expectedTars.includes(t)) add('DIST_EXTRA_TARBALL', t, `unexpected tarball in dist (old/extra package): ${t}`)
      for (const pkg of PACKAGES) {
        const e = (Array.isArray(m.packages) ? m.packages : []).find((p) => p?.name === pkg.name)
        const tarball = e?.tarball ?? expectedTarballName(pkg.name, RELEASE_VERSION)
        const tarPath = join(di.dist, tarball)
        const row = { name: pkg.name, dir: pkg.dir, version: e?.version ?? null, tarball, sha256: null, size: null, fileCount: null, rows: null, bareRoots: null, ok: true }
        report.packages.push(row)
        if (!existsSync(tarPath)) {
          add('TARBALL_MISSING', pkg.name, `tarball missing: ${tarball}`)
          row.ok = false
          continue
        }
        const actualSha = sha256File(tarPath)
        const actualSize = readFileSync(tarPath).length
        row.sha256 = actualSha
        row.size = actualSize
        if (!isHex64(e?.sha256) || normSha(e.sha256) !== actualSha) add('TARBALL_SHA256', pkg.name, `sha256 ${actualSha} != manifest ${String(e?.sha256)}`)
        if (e?.size !== actualSize) add('TARBALL_SIZE', pkg.name, `size ${actualSize} != manifest ${String(e?.size)}`)
        const before = violations.length
        const info = checkTar(tarPath, pkg, add, { platform: report.platformLine, engines: expectedEngines(root).range })
        row.fileCount = info.fileCount
        row.rows = info.rows
        row.bareRoots = info.bareRoots
        row.ok = violations.length === before
        if (pkg.bundle) {
          const expectedCount = 13
          if (info.fileCount !== expectedCount) add('TARBALL_FILE_COUNT', pkg.name, `tarball has ${info.fileCount} files; expected ${expectedCount} (package.json + README.md + lib/index.js + lib/types/index.d.ts + 8 locales + cordis.patch.yml)`)
        }
      }
      if (values.evidence) {
        const evPath = resolve(values.evidence)
        const er = readJsonFile(evPath)
        const evInfo = { path: evPath, rehearsal: false, packagesMatched: false }
        report.evidence = evInfo
        if (!er.ok) {
          if (er.missing) cannotDecide.push(`--evidence file does not exist: ${evPath}`)
          else add('EVIDENCE_INVALID', 'evidence', `unreadable JSON: ${er.error}`)
        } else {
          const ev = er.value ?? {}
          evInfo.rehearsal = ev.rehearsal === true
          if (ev.schemaVersion !== 2) add('EVIDENCE_BINDING', 'evidence', `schemaVersion ${String(ev.schemaVersion)} != 2`)
          if (ev.version !== RELEASE_VERSION) add('EVIDENCE_BINDING', 'evidence', `version ${String(ev.version)} != ${RELEASE_VERSION}`)
          const evPkgs = Array.isArray(ev.packages) ? ev.packages : []
          let matched = evPkgs.length === PACKAGES.length
          for (const pkg of PACKAGES) {
            const ep = evPkgs.find((p) => p?.name === pkg.name)
            const mp = (Array.isArray(m.packages) ? m.packages : []).find((p) => p?.name === pkg.name)
            if (!ep || !mp) { matched = false; add('EVIDENCE_BINDING', pkg.name, 'package missing from evidence or manifest'); continue }
            if (normSha(ep.tarballSha256) !== normSha(mp.sha256)) { matched = false; add('EVIDENCE_BINDING', pkg.name, `evidence tarballSha256 ${String(ep.tarballSha256)} != manifest ${String(mp.sha256)}`) }
            if (ep.tarballBytes !== mp.size) { matched = false; add('EVIDENCE_BINDING', pkg.name, `evidence tarballBytes ${String(ep.tarballBytes)} != manifest ${String(mp.size)}`) }
          }
          evInfo.packagesMatched = matched
        }
      }
    }
  }
  report.exit = violations.length > 0 ? 1 : cannotDecide.length > 0 ? 2 : 0
  lines.push(`verify-release-artifacts root=${root} dist=${di.dist ?? '(none)'} version=${RELEASE_VERSION}`)
  if (report.manifest) {
    const pl = report.manifest.platformLine
    lines.push(`  manifest: scope=${report.manifest.scope} version=${report.manifest.version} platformLine=${pl?.version ?? '?'} audit.violations=${report.manifest.audit?.violations} publishOrder=${(report.manifest.publishOrder ?? []).length}`)
  }
  for (const p of report.packages) lines.push(`  ${p.name}: ${p.tarball} size=${p.size ?? '?'} sha256=${p.sha256 ? p.sha256.slice(0, 12) : '?'}… files=${p.fileCount ?? '?'}${p.rows != null ? ` rows=${p.rows} bareRoots=${p.bareRoots}` : ''} ${p.ok ? 'ok' : 'FAILED'}`)
  for (const c of cannotDecide) lines.push(`  cannot-decide: ${c}`)
  for (const v of violations) lines.push(`  - [${v.code}] ${v.where}: ${v.message}`)
  return finish(report, { jsonOut: values['json-out'], wantJson: flags.has('json'), lines })
}

try {
  process.exit(main())
} catch (err) {
  console.error(`verify-release-artifacts: harness error: ${err?.stack ?? err}`)
  process.exit(3)
}
