#!/usr/bin/env node
/**
 * verify-platform-contract — G05: the 1.0 family's public platform contract (18 §9, 10 §6.9/§6.10,
 * 07-platform-interface, DCR-7 / DCR-G1b-16 / DCR-BUILD-08).
 *
 * What is checked (all read-only over the measured tree):
 *   manifests   3 packages (evolution / evolution-all / evolution-host): name, version, private,
 *               publishConfig, type, main/types, engines.node (DCR-8) + engines.dsh, platform-line.json
 *               (version/floor/cohort/contract), dsh.bundle.patch (all/host) and dsh.client (evolution
 *               only: platform=web + current client inject packages), exports whitelist + target shapes,
 *               files[] covering every export target, family/platform dependency cohort.
 *   rows        12-row capabilities manifest (shared/capabilities.ts, imported as erasable TS): ids,
 *               order, install forms, per-install config, tools; row modules export name/inject/apply;
 *               both generated bundle patches: row set/order, row names (bare root only in all, exactly
 *               once; runtime and rows/<id> subpaths), disabled guard (`!ctx.get('profileContext')`, except
 *               shipped-disabled skill-health), config == capabilities row defaults + per-install overrides.
 *   client      src/client/index.ts module shape (name/inject/apply); build-client.mjs wraps the client
 *               into `window.__ModuleLoader__.load({ id, factory })`; only dsh.client package declares a
 *               client; no raw fetch / runtime imports in client; inject names are shipped client packages.
 *   static      public-API-only discipline (deliberately overlapping G02 with a different lens): only
 *               platform/ value-imports @deepseek-ai/*, client only shipped client packages, no deep/old-family
 *               imports; no private fields / ctx cache / module-scope registration / synthetic agent views;
 *               provider registration only through the public ctx.inject(['skills']) scope in
 *               rows/skills.ts (+ platform/); approval.ask/request forbidden; userQuestions/subagent only
 *               platform/; raw dispatch vocabulary only platform/events.ts; configForms only platform/;
 *               settings.yaml + second param tables only migrate/; host bundle never leaks a client.
 *   anchors     0.4.0-rc.1 public-contract facts (atomic-write.withFileLock, app-boot dsh.bundle.patch,
 *               client-modules parseDshClient/exactPackageSpecifier/__ModuleLoader__.load, skill
 *               registerProvider, tool-registry-native allow filter, user-questions blocking timeout,
 *               the 5 client inject packages). Frozen for the target platform line at authoring time;
 *               with `--platform <upstream packages dir>` (or DSH_EVOLUTION_PLATFORM) the anchors are
 *               re-verified against the actual upstream source tree (drift/version/name/path = red).
 *
 * G3/G4-UI surfaces that do not exist yet (event normalizer, configForms, approval/userQuestions/
 * subagent, ptc-review, exact HTTP routes, tool/command registration, client UI) are listed in
 * `deferred` as "absent — not verified here": they are NOT claimed green. Static rules apply
 * automatically as soon as such a file exists (e.g. platform/events.ts must export normalizeToolEvent).
 *
 * Usage: node packages/scripts/verify-platform-contract.mjs [--root <tree>] [--platform <upstream-packages-dir>]
 *        [--json] [--json-out <path>]
 * Exit: 0 pass · 1 violation · 2 cannot-decide · 3 contract/harness error.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseModuleReferences } from './_lib/import-lexer.mjs'
import {
  ALL_ROWS, HOST_ROWS, ROW_NAMES, SCRIPTS_DIR, exitCodeFor, findRepoRoot, locateLayout, parseCli,
  readJson, relPosix, walk, writeJsonOut,
} from './_lib/gate-common.mjs'
import { RELEASE_VERSION } from './_lib/release-common.mjs'

const PLATFORM_VERSION = '0.4.0-rc.1'
const NODE_RANGE = '^24.22.3 || >=26.13.1'
const FAMILY_VERSION_RE = new RegExp('^' + RELEASE_VERSION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:-[0-9A-Za-z.-]+)?$')
const FAMILY = { evolution: '@deepseek-ai/dsh-evolution', 'evolution-all': '@deepseek-ai/dsh-evolution-all', 'evolution-host': '@deepseek-ai/dsh-evolution-host' }
const PACKAGES = ['evolution', 'evolution-all', 'evolution-host']
const CLIENT_INJECT = ['@deepseek-ai/dsh-client-ui-sidebar', '@deepseek-ai/dsh-client-ui-layout', '@deepseek-ai/dsh-client-locale', '@deepseek-ai/dsh-client-ui-renderer', '@deepseek-ai/dsh-api-session-controller', '@deepseek-ai/dsh-client-ui-primitives']
/** Public client-entry import markers (source anchors) for injected client rows that expose a `/client` entry. */
const CLIENT_ANCHOR_FILES = {
  '@deepseek-ai/dsh-client-ui-primitives': { 'src/client/index.ts': ['MarkdownText'], 'src/client/markdown/render.tsx': ['export interface MarkdownLabels'] },
}
/** Map an allowed public client-entry import (`<pkg>/client`) back to the package id in CLIENT_INJECT. */
function clientImportPackage(specifier) {
  const match = /^(@deepseek-ai\/dsh-(?:client-|api-)[^/]+)\/client$/.exec(specifier)
  return match ? match[1] : specifier
}
/** platform packages the family may depend on / value-import: host/neutral packages + client inject list above. */
const PLATFORM_PACKAGES = ['@deepseek-ai/dsh-atomic-write', '@deepseek-ai/dsh-home-paths', '@deepseek-ai/dsh-config-editor', '@deepseek-ai/dsh-settings', '@deepseek-ai/dsh-error', '@deepseek-ai/dsh-app-boot', '@deepseek-ai/dsh-skill', '@deepseek-ai/cordis', '@deepseek-ai/schemastery']
const EXPECTED_INSTALL = { runtime: ['all', 'host'], memory: ['all', 'host'], skills: ['all', 'host'], 'skill-authoring': ['all'], 'skill-search': ['all'], 'skill-health': ['all'], review: ['all', 'host'], 'evolution-approval': ['all', 'host'], curator: ['all', 'host'], merge: ['all', 'host'], maintenance: ['all', 'host'], ui: ['all'] }
const EXPECTED_TOOLS = { memory: 'memory', 'skill-authoring': 'skill_manage', 'skill-search': 'skill_search', merge: 'merge_stage', maintenance: 'maintenance_probe' }
const TOOL_NAMES = ['memory', 'skill_manage', 'skill_search', 'maintenance_probe', 'merge_stage']
const ROW_MODULE = { ui: FAMILY.evolution, runtime: `${FAMILY.evolution}/runtime` }
for (const id of ROW_NAMES) ROW_MODULE[id] = `${FAMILY.evolution}/rows/${id}`

/** target-platform public-contract anchors; `dir` is relative to the upstream `packages/` root. `files` = source markers. */
const ANCHORS = [
  { name: '@deepseek-ai/dsh-atomic-write', dir: 'util/atomic-write', files: { 'src/index.ts': ['export async function withFileLock', 'export async function writeFileAtomic'] } },
  { name: '@deepseek-ai/dsh-app-boot', dir: 'boot/app-boot', files: { 'src/profile.ts': ['dsh?.bundle', 'dsh.bundle.patch'] } },
  { name: '@deepseek-ai/dsh-client-modules', dir: 'client/modules', files: { 'src/client/manifest.ts': ['parseDshClient', 'exactPackageSpecifier'], 'src/client/system.ts': ['__ModuleLoader__.load'] } },
  { name: '@deepseek-ai/dsh-skill', dir: 'skill/skill', files: { 'src/index.ts': ['registerProvider('] } },
  { name: '@deepseek-ai/dsh-tool-registry-native', dir: 'core/tool-registry-native', files: { 'src/index.ts': ['allow?: string[]', 'allowed.has(name)', 'getAll:'] } },
  { name: '@deepseek-ai/dsh-user-questions', dir: 'interaction/user-questions', files: { 'src/index.ts': ['timeoutMs: number', 'ASK_TIMED_OUT', 'watchTimeout(', 'holdTimeout('] } },
  ...CLIENT_INJECT.map((name) => ({ name, dir: { '@deepseek-ai/dsh-client-ui-sidebar': 'client/ui-sidebar', '@deepseek-ai/dsh-client-ui-layout': 'client/ui-layout', '@deepseek-ai/dsh-client-locale': 'client/locale', '@deepseek-ai/dsh-client-ui-renderer': 'client/ui-renderer', '@deepseek-ai/dsh-api-session-controller': 'api/session-controller', '@deepseek-ai/dsh-client-ui-primitives': 'client/ui-primitives' }[name], ...(CLIENT_ANCHOR_FILES[name] === undefined ? {} : { files: CLIENT_ANCHOR_FILES[name] }) })),
]

/* ------------------------------- text helpers ------------------------------- */

function stripComments(text) {
  let out = ''
  let quote = null
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    const nx = text[i + 1]
    if (quote !== null) {
      out += ch
      if (ch === '\\') { out += nx ?? ''; i += 1 } else if (ch === quote) quote = null
      continue
    }
    if (ch === '/' && nx === '/') { while (i < text.length && text[i] !== '\n') i += 1; out += '\n'; continue }
    if (ch === '/' && nx === '*') { i += 2; while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1; i += 1; continue }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch
    out += ch
  }
  return out
}

/** Drop string/template literal contents (keeps code structure) so copy text never fakes an API call. */
function stripStrings(text) {
  let out = ''
  let quote = null
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (quote !== null) {
      if (ch === '\\') { i += 1; continue }
      if (ch === quote) { quote = null; out += ch } else if (ch === '\n') out += '\n'
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; out += ch; continue }
    out += ch
  }
  return out
}

function scalar(raw) {
  const t = String(raw ?? '').trim()
  if (t === 'true') return true
  if (t === 'false') return false
  if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t)
  if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) return t.slice(1, -1)
  return t
}

function parseMap(lines, start, indent) {
  const obj = {}
  let i = start
  while (i < lines.length) {
    const line = lines[i]
    const t = line.trim()
    if (t === '' || t.startsWith('#')) { i += 1; continue }
    const ind = line.length - line.trimStart().length
    if (ind < indent) break
    const m = t.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/)
    if (!m || ind > indent) { i += 1; continue }
    if (m[2] === '') { const [child, next] = parseMap(lines, i + 1, indent + 2); obj[m[1]] = child; i = next } else { obj[m[1]] = scalar(m[2]); i += 1 }
  }
  return [obj, i]
}

/** Parse the generated `cordis.patch.yml` subset: rows with id/name/disabled and a nested config map. */
function parsePatchRows(text) {
  const lines = text.split(/\r?\n/)
  const rows = []
  let row = null
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const t = line.trim()
    if (t === '' || t.startsWith('#')) { i += 1; continue }
    const ind = line.length - line.trimStart().length
    if (t.startsWith('- id:')) { row = { id: scalar(t.slice(5)), name: null, disabled: null, hasConfig: false, config: {} }; rows.push(row); i += 1; continue }
    if (row === null) { i += 1; continue }
    const m = t.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/)
    if (!m) { i += 1; continue }
    if (ind === 6 && m[1] === 'name') { row.name = scalar(m[2]); i += 1; continue }
    if (ind === 6 && m[1] === 'disabled') { row.disabled = scalar(m[2]); i += 1; continue }
    if (ind === 6 && m[1] === 'config' && m[2] === '') { const [cfg, next] = parseMap(lines, i + 1, 8); row.config = cfg; row.hasConfig = true; i = next; continue }
    i += 1
  }
  return rows
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable)
  if (value !== null && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) out[key] = stable(value[key])
    return out
  }
  return value
}
const sameJson = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b))

function globToRe(pattern) {
  let re = ''
  let i = 0
  while (i < pattern.length) {
    const ch = pattern[i]
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        i += 2
        if (pattern[i] === '/') { re += '(?:.*/)?'; i += 1 } else { re += '.*' }
        continue
      }
      re += '[^/]*'
    } else if (ch === '?') {
      re += '[^/]'
    } else {
      re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
    i += 1
  }
  return new RegExp(`^${re}$`)
}
const coveredByFiles = (file, patterns) => patterns.some((p) => globToRe(p).test(file))

function exportedStrings(text, name) {
  const m = new RegExp(`export\\s+const\\s+${name}\\s*(?::\\s*string\\[\\])?\\s*=\\s*\\[([^\\]]*)\\]`).exec(stripComments(text))
  if (!m) return null
  return [...m[1].matchAll(/'([^']*)'|"([^"]*)"/g)].map((x) => x[1] ?? x[2])
}
function exportedName(text) {
  return /export\s+const\s+name\s*=\s*'([^']+)'/.exec(text)?.[1] ?? null
}
function hasApply(text) {
  return /export\s+(?:async\s+)?function\s+apply\s*\(/.test(text)
}

/* --------------------------------- checks --------------------------------- */

function checkPlatformLine(root, anchors, add, cannotDecide) {
  const p = join(root, 'platform-line.json')
  if (!existsSync(p)) { cannotDecide.push('platform-line.json not found at the tree root (platform cohort cannot be evaluated)'); return null }
  let line
  try { line = readJson(p) } catch (e) { add('PLATFORM_LINE_INVALID', 'platform-line.json', `not valid JSON: ${e.message}`); return null }
  const cohort = Array.isArray(line?.cohort) ? line.cohort : []
  if (typeof line?.version !== 'string' || typeof line?.floor !== 'string' || cohort.length === 0 || !cohort.every((v) => typeof v === 'string')) {
    add('PLATFORM_LINE_INVALID', 'platform-line.json', 'needs string version/floor and non-empty cohort[]')
    return line
  }
  if (!cohort.includes(line.version)) add('PLATFORM_COHORT', 'platform-line.json', `version ${line.version} is not in cohort [${cohort.join(', ')}]`)
  if (!cohort.includes(line.floor)) add('PLATFORM_COHORT', 'platform-line.json', `floor ${line.floor} is not in cohort [${cohort.join(', ')}]`)
  if (line.contract !== 1) add('PLATFORM_COHORT', 'platform-line.json', `contract generation must be 1; got ${String(line.contract)}`)
  if (line.version !== PLATFORM_VERSION || anchors.expectedVersion !== PLATFORM_VERSION) add('PLATFORM_COHORT', 'platform-line.json', `the frozen ${PLATFORM_VERSION} contract anchors target ${PLATFORM_VERSION}; platform-line.version is ${line.version} (next-rc rehearsal must update the anchor registry deliberately)`)
  return line
}

/** Re-verify the frozen target-platform anchors against a real upstream packages tree (`--platform` / env). */
function indexPlatform(dir) {
  const base = existsSync(join(dir, 'util', 'atomic-write')) ? dir : (existsSync(join(dir, 'packages', 'util', 'atomic-write')) ? join(dir, 'packages') : null)
  if (base === null) return null
  const index = new Map()
  for (const cat of walk(base, { skip: new Set(['node_modules', '.git', 'vendor']) })) {
    if (!/package\.json$/.test(cat)) continue
    if (cat.split(/[\\/]/).length - base.split(/[\\/]/).length > 3) continue
    try {
      const pj = readJson(cat)
      if (typeof pj?.name === 'string') index.set(pj.name, { dir: dirname(cat), pj })
    } catch { /* ignore unreadable manifests */ }
  }
  return { base, index }
}

function checkAnchors(platformArg, anchors, add, cannotDecide) {
  const report = { source: platformArg ? 'platform-source' : 'frozen-platform-contract', platformDir: platformArg ? resolve(platformArg) : null, expectedVersion: PLATFORM_VERSION, verifiedAgainstSource: false, checks: 0, packages: [] }
  if (!platformArg) return report
  const idx = indexPlatform(resolve(platformArg))
  if (idx === null) { cannotDecide.push(`--platform ${resolve(platformArg)} is not an upstream packages tree (expected <dir>/util/atomic-write or <dir>/packages/util/atomic-write)`); return report }
  report.verifiedAgainstSource = true
  for (const a of ANCHORS) {
    report.checks += 1
    const hit = idx.index.get(a.name)
    if (!hit) { add('PLATFORM_ANCHOR_MISSING', a.name, `platform package missing at ${a.dir} under ${idx.base}`); continue }
    report.packages.push(`${a.name}@${hit.pj.version}`)
    if (hit.pj.version !== PLATFORM_VERSION) add('PLATFORM_ANCHOR_VERSION', a.name, `contract anchor is @${PLATFORM_VERSION}; source has @${String(hit.pj.version)} (platform drift needs an ADR + anchor update)`)
    if (Math.abs(relPosix(idx.base, hit.dir).length - a.dir.length) > 0 && relPosix(idx.base, hit.dir) !== a.dir) add('PLATFORM_ANCHOR_PATH', a.name, `expected at ${a.dir}, found at ${relPosix(idx.base, hit.dir)}`)
    for (const [rel, markers] of Object.entries(a.files ?? {})) {
      const file = join(hit.dir, rel)
      if (!existsSync(file)) { add('PLATFORM_ANCHOR_DRIFT', a.name, `anchor source ${rel} missing`); continue }
      const text = readFileSync(file, 'utf8')
      for (const marker of markers) if (!text.includes(marker)) add('PLATFORM_ANCHOR_DRIFT', a.name, `anchor "${marker}" not found in ${rel}`)
    }
  }
  return report
}

function checkManifests(root, familyRoot, platformLine, add, cannotDecide) {
  const manifests = {}
  const out = { familyVersion: null, packages: {} }
  for (const pkg of PACKAGES) {
    const path = join(familyRoot, pkg, 'package.json')
    if (!existsSync(path)) { add('PACKAGE_MISSING', `packages/${pkg}/package.json`, `family package ${pkg} is missing (the 1.0 layout is 3 packages)`); continue }
    let m
    try { m = readJson(path) } catch (e) { add('MANIFEST_JSON_INVALID', `packages/${pkg}/package.json`, e.message); continue }
    manifests[pkg] = m
    if (m.name !== FAMILY[pkg]) add('MANIFEST_NAME', `packages/${pkg}/package.json`, `name must be ${FAMILY[pkg]}; got ${String(m.name)}`)
    if (m.private === true) add('MANIFEST_PRIVATE', `packages/${pkg}/package.json`, 'release packages must not be private')
    if (m.publishConfig?.access !== 'public') add('MANIFEST_PUBLISH_ACCESS', `packages/${pkg}/package.json`, 'publishConfig.access must be "public"')
    if (m.type !== 'module') add('MANIFEST_TYPE', `packages/${pkg}/package.json`, 'type must be "module"')
    if (typeof m.license !== 'string' || m.license === '') add('MANIFEST_LICENSE', `packages/${pkg}/package.json`, 'license is required')
    if (typeof m.version !== 'string' || !FAMILY_VERSION_RE.test(m.version)) add('MANIFEST_VERSION', `packages/${pkg}/package.json`, `family version must be ${RELEASE_VERSION} (1.x); got ${String(m.version)}`)
    if (out.familyVersion === null) out.familyVersion = m.version
    else if (m.version !== out.familyVersion) add('MANIFEST_VERSION', `packages/${pkg}/package.json`, `version ${String(m.version)} differs from ${String(out.familyVersion)} (the 3 packages ship one family version)`)
    const bundled = pkg !== 'evolution'
    if (m.engines?.node !== NODE_RANGE) add('ENGINE_NODE', `packages/${pkg}/package.json`, `engines.node must be "${NODE_RANGE}" (DCR-8); got ${String(m.engines?.node)}`)
    if (platformLine !== null && m.engines?.dsh !== platformLine.version) add('ENGINE_DSH', `packages/${pkg}/package.json`, `engines.dsh must equal platform-line.version ${platformLine.version}; got ${String(m.engines?.dsh)}`)
    // dsh.bundle / dsh.client
    if (bundled) {
      if (m.dsh?.bundle?.patch !== './cordis.patch.yml') add('DSH_BUNDLE_MISSING', `packages/${pkg}/package.json`, 'bundle package must declare dsh.bundle.patch = "./cordis.patch.yml"')
      if (m.dsh?.client !== undefined) add('HOST_CLIENT_LEAK', `packages/${pkg}/package.json`, 'bundle packages must not declare dsh.client')
      if (Object.keys(m.exports ?? {}).some((k) => k.includes('client'))) add('HOST_CLIENT_LEAK', `packages/${pkg}/package.json`, 'bundle package must not export a client entry')
    } else {
      if (m.dsh?.bundle !== undefined) add('DSH_BUNDLE_UNEXPECTED', `packages/${pkg}/package.json`, 'the runtime package is not a bundle (dsh.bundle belongs to -all/-host)')
      const cl = m.dsh?.client
      if (cl === undefined) add('DSH_CLIENT_MISSING', `packages/${pkg}/package.json`, 'the runtime package must declare dsh.client (single client half)')
      else {
        if (cl.platform !== 'web') add('DSH_CLIENT_INVALID', `packages/${pkg}/package.json`, `dsh.client.platform must be "web"; got ${String(cl.platform)}`)
        const inject = Array.isArray(cl.inject) ? cl.inject : null
        if (inject === null || inject.length === 0) add('DSH_CLIENT_INVALID', `packages/${pkg}/package.json`, 'dsh.client.inject must be a non-empty string array (public client packages)')
        else {
          if (new Set(inject).size !== inject.length) add('DSH_CLIENT_INVALID', `packages/${pkg}/package.json`, 'dsh.client.inject has duplicate entries')
          for (const name of inject) if (!CLIENT_INJECT.includes(name)) add('DSH_CLIENT_INVALID', `packages/${pkg}/package.json`, `dsh.client.inject "${String(name)}" is not a shipped client package (allowed: ${CLIENT_INJECT.join(', ')})`)
        }
      }
    }
    // exports + main/types + files coverage
    const exp = m.exports ?? {}
    const expectKeys = bundled ? ['.', './cordis.patch.yml', './locale/*.json', './package.json'] : ['.', './runtime', ...ROW_NAMES.map((n) => `./rows/${n}`), './client', './migrate', './migrate-e2', './locale/*.json', './package.json']
    const keys = Object.keys(exp)
    for (const key of expectKeys) if (!(key in exp)) add('EXPORT_MISSING', `packages/${pkg}/package.json`, `exports["${key}"] is missing`)
    for (const key of keys) if (!expectKeys.includes(key)) add('EXPORT_EXTRA', `packages/${pkg}/package.json`, `exports["${key}"] is not in the 1.0 whitelist`)
    if (bundled) {
      if (exp['./cordis.patch.yml'] !== './cordis.patch.yml') add('EXPORT_TARGET', `packages/${pkg}/package.json`, 'exports["./cordis.patch.yml"] must be "./cordis.patch.yml"')
      if (!existsSync(join(familyRoot, pkg, 'cordis.patch.yml'))) add('DSH_BUNDLE_MISSING', `packages/${pkg}/cordis.patch.yml`, 'bundle patch file is missing')
    } else {
      const fileOf = (key, want) => {
        const e = exp[key]
        const target = typeof e === 'string' ? e : e?.default
        if (typeof target !== 'string') { add('EXPORT_TARGET', `packages/${pkg}/package.json`, `exports["${key}"] must have a default target`); return }
        if (want !== null && target !== want) add('EXPORT_TARGET', `packages/${pkg}/package.json`, `exports["${key}"].default must be ${want}; got ${target}`)
        const types = typeof e === 'object' && e !== null ? e.types : undefined
        if (want !== null && typeof types !== 'string') add('EXPORT_TARGET', `packages/${pkg}/package.json`, `exports["${key}"].types is missing`)
      }
      fileOf('.', './lib/index.js')
      fileOf('./runtime', './lib/runtime.js')
      for (const name of ROW_NAMES) fileOf(`./rows/${name}`, `./lib/rows/${name}.js`)
      fileOf('./client', './lib/client.js')
      fileOf('./migrate', './lib/migrate.js')
      if (exp['./locale/*.json'] !== './locale/*.json') add('EXPORT_TARGET', `packages/${pkg}/package.json`, 'exports["./locale/*.json"] must be "./locale/*.json"')
      if (exp['./package.json'] !== './package.json') add('EXPORT_TARGET', `packages/${pkg}/package.json`, 'exports["./package.json"] must be "./package.json"')
      if (m.main !== './lib/index.js' && m.main !== 'lib/index.js') add('MANIFEST_ENTRY', `packages/${pkg}/package.json`, `main must be lib/index.js; got ${String(m.main)}`)
    }
    // files[] must cover every export target file
    const files = Array.isArray(m.files) ? m.files.map(String) : []
    if (files.length === 0) add('FILES_EMPTY', `packages/${pkg}/package.json`, 'files[] is required (npm pack payload)')
    const targets = []
    if (bundled) targets.push('cordis.patch.yml', 'locale/zh.json')
    else targets.push('lib/index.js', 'lib/runtime.js', 'lib/client.js', 'lib/migrate.js', 'lib/types/index.d.ts', 'locale/zh.json', ...ROW_NAMES.map((n) => `lib/rows/${n}.js`))
    for (const t of targets) if (!coveredByFiles(t, files)) add('FILES_NOT_COVERING_EXPORT', `packages/${pkg}/package.json`, `files[] does not cover shipped target ${t}`)
    // dependency cohort
    const deps = { ...(m.dependencies ?? {}), ...(m.peerDependencies ?? {}), ...(m.optionalDependencies ?? {}) }
    for (const [name, spec] of Object.entries(deps)) {
      if (name.startsWith('@lmzhen/')) { add('DEP_OLD_SCOPE', `packages/${pkg}/package.json`, `source manifests must use the @deepseek-ai source scope, not ${name}`); continue }
      if (Object.values(FAMILY).includes(name)) {
        if (spec !== 'workspace:^') add('DEP_FAMILY_SPEC', `packages/${pkg}/package.json`, `${name} must be "workspace:^" in source (prepare-release pins the exact version); got ${String(spec)}`)
        if (name === FAMILY.evolution && pkg === 'evolution') add('DEP_FAMILY_SPEC', `packages/${pkg}/package.json`, 'the runtime package cannot depend on itself')
      } else if (name.startsWith('@deepseek-ai/')) {
        if (!PLATFORM_PACKAGES.includes(name)) add('DEP_UNKNOWN_PLATFORM', `packages/${pkg}/package.json`, `${name} is not a platform package in the contract registry`)
        if (typeof spec !== 'string' || !(spec === 'workspace:^' || spec === PLATFORM_VERSION)) add('DEP_PLATFORM_SPEC', `packages/${pkg}/package.json`, `${name} must be "workspace:^" in source (rewritten to the cohort ${PLATFORM_VERSION} at release) or pinned to ${PLATFORM_VERSION}; got ${String(spec)}`)
      } else if (typeof spec === 'string' && /^(workspace:|file:|link:)/.test(spec)) add('DEP_SPEC', `packages/${pkg}/package.json`, `${name} uses a non-shippable spec ${spec}`)
    }
    if (bundled && deps[FAMILY.evolution] !== 'workspace:^') add('DEP_FAMILY_MISSING', `packages/${pkg}/package.json`, `bundle must depend on ${FAMILY.evolution} as "workspace:^"`)
    out.packages[pkg] = { name: m.name, version: m.version, exports: keys.length, dsh: bundled ? 'bundle' : 'client' }
  }
  const rootPkg = join(root, 'package.json')
  if (out.familyVersion !== null && existsSync(rootPkg)) {
    try {
      const rp = readJson(rootPkg)
      if (rp.name === 'dsh-evolution' && rp.version !== out.familyVersion) add('MANIFEST_VERSION', 'package.json', `root package version ${String(rp.version)} != family version ${out.familyVersion}`)
    } catch { /* root manifest is optional for the contract */ }
  }
  return { manifests, out }
}

async function loadCapabilities(familyRoot, add) {
  const capsPath = join(familyRoot, 'evolution', 'src', 'shared', 'capabilities.ts')
  if (!existsSync(capsPath)) { add('CAPABILITIES_UNREADABLE', 'evolution/src/shared/capabilities.ts', 'the capability manifest source is missing'); return null }
  try {
    const mod = await import(`${pathToFileURL(capsPath).href}?t=${Date.now()}`)
    if (!Array.isArray(mod.ROWS) || !Array.isArray(mod.LOCALES)) { add('CAPABILITIES_UNREADABLE', 'evolution/src/shared/capabilities.ts', 'ROWS[] / LOCALES[] exports are required'); return null }
    return mod
  } catch (e) { add('CAPABILITIES_UNREADABLE', 'evolution/src/shared/capabilities.ts', `cannot import as erasable TypeScript: ${e.message}`); return null }
}

function checkRowsAndBundles(familyRoot, caps, add) {
  const report = { rows: { all: 0, host: 0, capability: 0 }, bundles: {} }
  if (caps === null) return report
  const rows = caps.ROWS
  const ids = rows.map((r) => r?.id)
  if (ids.length !== 12 || !sameJson(ids, ALL_ROWS)) add('ROWS_SET', 'evolution/src/shared/capabilities.ts', `ROWS must be exactly the 12 rows [${ALL_ROWS.join(', ')}]; got [${ids.join(', ')}]`)
  for (const row of rows) {
    if (!row || typeof row.id !== 'string') continue
    if (!sameJson(row.install, EXPECTED_INSTALL[row.id] ?? null)) add('ROW_INSTALL', `capabilities.ts#${row.id}`, `install must be ${JSON.stringify(EXPECTED_INSTALL[row.id])}; got ${JSON.stringify(row.install)}`)
    if (row.disabled === true && row.id !== 'skill-health') add('ROW_DISABLED', `capabilities.ts#${row.id}`, 'only skill-health ships disabled')
    if (row.tools !== undefined) {
      if (!Array.isArray(row.tools)) add('ROW_TOOL_SET', `capabilities.ts#${row.id}`, 'tools must be an array of model tool names')
      else {
        const want = EXPECTED_TOOLS[row.id] ? [EXPECTED_TOOLS[row.id]] : []
        if (!sameJson(row.tools, want)) add('ROW_TOOL_SET', `capabilities.ts#${row.id}`, `tools must be ${JSON.stringify(want)}; got ${JSON.stringify(row.tools)}`)
        for (const tool of row.tools) if (!TOOL_NAMES.includes(tool)) add('ROW_TOOL_UNKNOWN', `capabilities.ts#${row.id}`, `tool "${String(tool)}" is not one of the 5 C1 model tools (${TOOL_NAMES.join(', ')})`)
      }
    }
  }
  // locale meta: 8 locales x 3 packages x {title, description}
  const wantLocales = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']
  if (!sameJson(caps.LOCALES, wantLocales)) add('LOCALES_SET', 'evolution/src/shared/capabilities.ts', `LOCALES must be ${wantLocales.join('/')}; got ${JSON.stringify(caps.LOCALES)}`)
  for (const pkg of PACKAGES) {
    const meta = caps.META?.[pkg]
    if (meta === undefined) { add('LOCALE_META_MISSING', `capabilities.ts#META.${pkg}`, 'plugin-page meta copy is required for 3 packages'); continue }
    for (const lang of wantLocales) {
      const entry = meta[lang]
      for (const key of ['title', 'description']) if (typeof entry?.[key] !== 'string' || entry[key].trim() === '') add('LOCALE_META_MISSING', `capabilities.ts#META.${pkg}.${lang}.${key}`, 'non-empty title/description required')
    }
  }
  // locale files on disk: 3 x 8 with meta.title/description (generated; G03 owns freshness)
  for (const pkg of PACKAGES) for (const lang of wantLocales) {
    const p = join(familyRoot, pkg, 'locale', `${lang}.json`)
    if (!existsSync(p)) { add('LOCALE_FILE_MISSING', `packages/${pkg}/locale/${lang}.json`, 'generated locale file is missing'); continue }
    try {
      const j = readJson(p)
      for (const key of ['title', 'description']) if (typeof j?.meta?.[key] !== 'string' || j.meta[key].trim() === '') add('LOCALE_KEY_MISSING', `packages/${pkg}/locale/${lang}.json`, `meta.${key} is missing/empty`)
    } catch (e) { add('LOCALE_FILE_INVALID', `packages/${pkg}/locale/${lang}.json`, e.message) }
  }
  // row modules: name/inject/apply
  const rowDir = join(familyRoot, 'evolution', 'src', 'rows')
  for (const id of ALL_ROWS) {
    const rel = id === 'ui' ? 'evolution/src/index.ts' : `evolution/src/rows/${id}.ts`
    const abs = join(familyRoot, rel)
    if (!existsSync(abs)) { add('ROW_MODULE_MISSING', rel, `row module for "${id}" is missing`); continue }
    const text = stripComments(readFileSync(abs, 'utf8'))
    const name = exportedName(text)
    const inject = exportedStrings(text, 'inject')
    if (id === 'ui') {
      if (name !== 'evolution-ui') add('ROW_NAME', rel, `UI root row name must be "evolution-ui"; got ${String(name)}`)
      if (inject === null || inject.length !== 0) add('ROW_INJECT', rel, 'UI root row exports inject = [] (host half has no dependencies)')
    } else {
      const wantName = id.startsWith('evolution-') ? id : `evolution-${id}`
      if (name !== wantName) add('ROW_NAME', rel, `row name must be "${wantName}"; got ${String(name)}`)
      const wantInject = id === 'runtime' ? ['configEditor'] : ['evolution']
      if (inject === null || !sameJson(inject, wantInject)) add('ROW_INJECT', rel, `inject must be ${JSON.stringify(wantInject)}; got ${JSON.stringify(inject)}`)
    }
    if (!hasApply(text)) add('ROW_APPLY_MISSING', rel, 'row module must export function apply(ctx)')
  }
  // Round 11 P1 regression guard: tool schema validation rejects property-level
  // `required: true` (JSON-Schema draft-4 form) in tool parameters/output schemas. A rejected output
  // schema makes tools.register throw and the tool silently never enters the catalog.
  const toolSchemaFiles = [
    ...walk(join(familyRoot, 'evolution', 'src', 'rows')).filter((p) => p.endsWith('.ts')),
    join(familyRoot, 'evolution', 'src', 'domain', 'merge', 'stage-tool.ts'),
  ]
  for (const abs of toolSchemaFiles) {
    if (!existsSync(abs)) continue
    if (/['"]?required['"]?\s*:\s*(?:true|!0)\b/.test(stripComments(readFileSync(abs, 'utf8')))) add('TOOL_SCHEMA_REQUIRED', relPosix(familyRoot, abs), 'property-level required:true is rejected by platform schema validation; use an object-level required:[...] array')
  }
  const runtimeEntry = join(familyRoot, 'evolution', 'src', 'runtime.ts')
  if (!existsSync(runtimeEntry) || !/from\s+['"]\.\/rows\/runtime\.ts['"]/.test(readFileSync(runtimeEntry, 'utf8'))) add('ROW_MODULE_MISSING', 'evolution/src/runtime.ts', 'runtime entry must re-export rows/runtime.ts')
  // bundle patches
  for (const [form, wantRows] of [['all', ALL_ROWS], ['host', HOST_ROWS]]) {
    const rel = `evolution-${form}/cordis.patch.yml`
    const abs = join(familyRoot, rel)
    if (!existsSync(abs)) { add('PATCH_MISSING', rel, 'bundle patch is missing'); continue }
    const parsed = parsePatchRows(readFileSync(abs, 'utf8'))
    report.bundles[form] = parsed.length
    const gotIds = parsed.map((r) => r.id)
    if (!sameJson(gotIds, wantRows)) add('PATCH_ROWS', rel, `rows must be exactly [${wantRows.join(', ')}]; got [${gotIds.join(', ')}]`)
    const seen = new Set()
    const byId = new Map(rows.map((r) => [r.id, r]))
    for (const row of parsed) {
      if (seen.has(row.id)) add('PATCH_ROWS', rel, `duplicate row id ${String(row.id)}`)
      seen.add(row.id)
      if (row.name !== ROW_MODULE[row.id]) add('PATCH_ROW_NAME', rel, `row ${String(row.id)} name must be ${String(ROW_MODULE[row.id])}; got ${String(row.name)}`)
      if (row.id === 'skill-health') {
        if (row.disabled !== true) add('PATCH_DISABLED_GUARD', rel, 'skill-health must ship disabled: true')
        if (row.hasConfig) add('ROW_CONFIG_MISMATCH', rel, 'skill-health declares no config')
      } else if (typeof row.disabled !== 'string' || !row.disabled.includes("ctx.get('profileContext')") || !row.disabled.startsWith('!')) {
        add('PATCH_DISABLED_GUARD', rel, `row ${String(row.id)} disabled must be the profile-boot guard \`!ctx.get('profileContext')\` (or true only for skill-health); got ${JSON.stringify(row.disabled)}`)
      }
      const spec = byId.get(row.id)
      if (spec === undefined) continue
      const expected = { ...(spec.config ?? {}), ...(form === 'all' ? (spec.allConfig ?? {}) : (spec.hostConfig ?? {})) }
      const actualCfg = row.hasConfig ? row.config : {}
      if (!sameJson(actualCfg, expected)) add('ROW_CONFIG_MISMATCH', rel, `row ${row.id} config must be ${JSON.stringify(expected)}; got ${JSON.stringify(actualCfg)}`)
      for (const key of Object.keys(actualCfg)) if (!(key in expected)) add('ROW_CONFIG_UNDECLARED', rel, `row ${row.id} config key "${key}" is not declared in capabilities.ts`)
    }
  }
  const capabilityRows = rows.filter((r) => r && r.id !== 'runtime' && r.id !== 'ui').length
  return { ...report, rows: { all: report.bundles.all ?? 0, host: report.bundles.host ?? 0, capability: capabilityRows } }
}

function checkClient(root, familyRoot, layout, add) {
  const report = { entry: null, envelope: false, inject: [], files: 0 }
  const entryRel = 'evolution/src/client/index.ts'
  const entry = join(familyRoot, entryRel)
  if (!existsSync(entry)) { add('CLIENT_ENTRY_MISSING', entryRel, 'src/client/index.ts is missing (the single client whole)'); return report }
  report.entry = entryRel
  const text = stripComments(readFileSync(entry, 'utf8'))
  if (exportedName(text) !== 'evolution-ui') add('CLIENT_ENTRY_SHAPE', entryRel, 'client module must export const name = "evolution-ui"')
  if (exportedStrings(text, 'inject') === null) add('CLIENT_ENTRY_SHAPE', entryRel, 'client module must export inject (string[])')
  if (!hasApply(text)) add('CLIENT_ENTRY_SHAPE', entryRel, 'client module must export function apply')
  // loader envelope: build-client.mjs wraps the CJS body into window.__ModuleLoader__.load({id, factory})
  const builder = join(layout.scriptsRoot ?? SCRIPTS_DIR, 'build-client.mjs')
  if (!existsSync(builder)) add('CLIENT_ENVELOPE_MISSING', 'scripts/build-client.mjs', 'client builder missing; the platform loader needs window.__ModuleLoader__.load({id, factory})')
  else {
    const b = readFileSync(builder, 'utf8')
    report.envelope = /window\.__ModuleLoader__\.load\s*\(/.test(b) && /factory\s*:/.test(b) && /id:\s*\$\{JSON\.stringify\(id\)\}/.test(b)
    if (!report.envelope) add('CLIENT_ENVELOPE_MISSING', 'scripts/build-client.mjs', 'client bundle must be wrapped as window.__ModuleLoader__.load({ id, factory }); the platform loader refuses artifacts without it')
    if (!/dsh\?\.client\s*!==\s*undefined/.test(b)) add('CLIENT_ENVELOPE_MISSING', 'scripts/build-client.mjs', 'client builder must select packages by dsh.client (host bundle must never build/load a client)')
  }
  const manifest = existsSync(join(familyRoot, 'evolution', 'package.json')) ? readJson(join(familyRoot, 'evolution', 'package.json')) : null
  report.inject = Array.isArray(manifest?.dsh?.client?.inject) ? manifest.dsh.client.inject : []
  const srcRoot = join(familyRoot, 'evolution', 'src')
  const clientDir = join(srcRoot, 'client')
  for (const abs of walk(clientDir)) {
    if (!/\.(ts|tsx|js|mjs|cjs)$/.test(abs)) continue
    report.files += 1
    const rel = `evolution/src/client/${relPosix(clientDir, abs)}`
    const ctext = stripComments(readFileSync(abs, 'utf8'))
    const ccode = stripStrings(ctext)
    if (rel !== 'evolution/src/client/transport-browser.ts' && !/(^|\/)i18n\/catalog\.[^/]+\.ts$/.test(rel) && /\bfetch\s*\(|XMLHttpRequest/.test(ccode)) add('CLIENT_RAW_FETCH', rel, 'client must use the shared request helper, not raw fetch/XMLHttpRequest (sole exception: transport-browser.ts, DCR-G4-5)')
    for (const edge of parseModuleReferences(readFileSync(abs, 'utf8'), rel).edges) {
      const { specifier } = edge
      if (specifier.startsWith('@deepseek-ai/')) {
        if (!CLIENT_INJECT.includes(clientImportPackage(specifier))) add('CLIENT_PLATFORM_PACKAGE', rel, `client may only import shipped client packages (${CLIENT_INJECT.join(', ')}); got ${specifier}`)
      } else if (specifier.startsWith('.')) {
        const targetRel = relPosix(srcRoot, resolve(dirname(abs), specifier))
        if (!(targetRel.startsWith('client/') || targetRel.startsWith('shared/'))) add('CLIENT_IMPORTS_RUNTIME', rel, `client must import only client/ or shared/ modules; got ${specifier}`)
      } else if (!['react', 'react-dom', 'react/jsx-runtime', 'react-dom/client'].includes(specifier)) add('CLIENT_IMPORTS_RUNTIME', rel, `client may not import ${specifier}`)
    }
  }
  return report
}

function checkStatic(root, familyRoot, layout, add) {
  const srcRoot = join(familyRoot, 'evolution', 'src')
  const report = { files: 0, imports: 0, platformImports: [], privateFields: 0, deferred: [] }
  const PRIVATE = [[/\.registrations\b/, 'ToolsService.registrations is private'], [/\bimportLegacyDocument\b/, 'SettingsForms.importLegacyDocument is private'], [/\.(?:snapshotEvents|eventAt|ownEvents)\b/, 'deprecated session-log accessors'], [/\.afterResult\b/, 'afterResult is dead on the real platform'], [/\bautoGenerate\b/, 'autoGenerate is not a platform contract']]
  const RAW_EVENTS = /['"`](?:tool\/call|tool\/result|tool\/ptc-dispatch|tool\/ptc-dispatch-start|session\/event)['"`]/
  const srcFiles = walk(srcRoot).filter((abs) => /\.(ts|tsx)$/.test(abs))
  const NORMALIZER_EXPORT = /export\s+(?:async\s+)?(?:function|const)\s+normalizeToolEvent\b|export\s+class\s+ToolDispatchNormalizer\b/
  const normalizerFiles = srcFiles.map((abs) => ({ abs, rel: relPosix(srcRoot, abs) })).filter((f) => NORMALIZER_EXPORT.test(stripComments(readFileSync(f.abs, 'utf8')))).map((f) => f.rel)
  const normalizer = normalizerFiles[0] ?? null
  const platformTexts = []
  const clientTexts = []
  for (const abs of srcFiles) {
    report.files += 1
    const rel = relPosix(srcRoot, abs)
    const raw = readFileSync(abs, 'utf8')
    const text = stripComments(raw)
    const code = stripStrings(text)
    const isCopyCatalog = /(^|\/)client\/i18n\/catalog\.[^/]+\.ts$/.test(rel)
    const mod = rel.split('/')[0]
    const inPlatform = mod === 'platform'
    const inClient = mod === 'client'
    for (const edge of parseModuleReferences(raw, rel).edges) {
      report.imports += 1
      const { specifier } = edge
      if (specifier.startsWith('@lmzhen/')) { add('OLD_FAMILY_IMPORT', rel, `old family specifier ${specifier} in src`); continue }
      if (!specifier.startsWith('@deepseek-ai/')) continue
      report.platformImports.push(`${rel} -> ${specifier}${edge.typeOnly ? ' (type)' : ''}`)
      if (/^@deepseek-ai\/dsh-evolution(?:$|-)/.test(specifier)) { add('OLD_FAMILY_IMPORT', rel, `family package ${specifier} must not be imported inside src (row modules are loaded by the bundle patches)`); continue }
      if (/\/(?:src|lib|dist)\//.test(specifier)) { add('PLATFORM_DEEP_IMPORT', rel, `deep platform import ${specifier} (only public package entries)`); continue }
      if (specifier.startsWith('@deepseek-ai/dsh-client-') || specifier.startsWith('@deepseek-ai/dsh-api-')) {
        if (!inClient) add('CLIENT_PLATFORM_PACKAGE_OUTSIDE_CLIENT', rel, `client platform package ${specifier} may only be imported from client/`)
        else if (!CLIENT_INJECT.includes(clientImportPackage(specifier))) add('CLIENT_PLATFORM_PACKAGE', rel, `${specifier} is not in the shipped client inject registry`)
        continue
      }
      if (!inPlatform) { add('PLATFORM_IMPORT_OUTSIDE_PLATFORM', rel, `${specifier} imported from ${mod}/ (only platform/ may value-import platform packages)`); continue }
      if (!PLATFORM_PACKAGES.includes(specifier)) add('PLATFORM_PACKAGE_UNKNOWN', rel, `${specifier} is not a platform package in the contract registry`)
    }
    if (isCopyCatalog) continue
    if (inPlatform) platformTexts.push({ rel, text, code })
    if (inClient) clientTexts.push({ rel, text, code })
    for (const [re, msg] of PRIVATE) if (re.test(code)) { report.privateFields += 1; add('PRIVATE_FIELD', rel, `${msg}`) }
    if (/Object\.create\(\s*parentAgent\s*\)/.test(code) && rel !== 'platform/ptc-review.ts') add('SYNTHETIC_AGENT_VIEW', rel, 'Object.create(parentAgent) is allowed only in platform/ptc-review.ts (DCR-16b-1)')
    if (/(?:this|self)\.ctx\s*=|(?:savedCtx|cachedCtx|ctxCache|boundCtx|ctxRef)\b/.test(code)) add('CTX_CACHE', rel, 'bound ctx cached across reloads (PF-01): register in the current ctx scope only')
    if (/^ctx\.(?:on|effect|commands\.register|tools\.register|connection\.fetch\.register|sessionProjection\.register)\(/m.test(code)) add('MODULE_SCOPE_REGISTRATION', rel, 'module-scope ctx registration: must live in an apply/effect scope (HMR disposes first)')
    if (/\.approval\.ask\s*\(|approval\.ask\s*\(|\.approval\.request\s*\(|approval\.request\s*\(/.test(code)) add('APPROVAL_API_MISUSE', rel, 'proposal/tool flow must not call approval.ask/request (userQuestions.ask for tool confirm; family proposal table for pending)')
    if (/\buserQuestions\.ask\s*\(/.test(code) && !inPlatform) add('USER_QUESTIONS_OUTSIDE_PLATFORM', rel, 'userQuestions.ask only through a platform/ port (live root agent tool)')
    if (/\bstartActivation\s*\(/.test(code) && !inPlatform && rel !== 'agency/executor.ts') add('SUBAGENT_OUTSIDE_PLATFORM', rel, 'subagent activation only in platform/ or the single Agency Runtime platform adapter agency/executor.ts (public subagent API)')
    if (/\bregisterProvider\b/.test(code) && !inPlatform && rel !== 'rows/skills.ts') add('PROVIDER_REGISTRATION_OUTSIDE_ALLOWED', rel, 'registerProvider only through the public ctx.inject(["skills"]) scope in rows/skills.ts (or a platform/ port)')
    if (/\bregisterProvider\b/.test(code) && rel === 'rows/skills.ts' && !/ctx\.inject\?*\.?\(\s*\[['"]skills['"]\]/.test(text)) add('PROVIDER_REGISTRATION_OUTSIDE_ALLOWED', rel, 'rows/skills.ts must register the provider inside ctx.inject(["skills"], scope => ...) (public Cordis scope)')
    if (/(?:connection\.fetch\.register\s*\(|fetch\?*\.register\s*\(|registry\.register\s*\(\s*\{[^}]*\bpath\s*:)/.test(code) && !inPlatform) add('ROUTE_REGISTRATION_OUTSIDE_PLATFORM', rel, 'HTTP route registration only in platform/ (rows call the platform route port)')
    if (rel !== normalizer && RAW_EVENTS.test(text)) add('RAW_EVENT_READER', rel, `raw dispatch vocabulary outside the single normalizer (${normalizer ?? 'none: no file exports normalizeToolEvent'})`)
    if (/\bconfigForms\b/.test(code) && !inPlatform && !inClient) add('CONFIGFORMS_OUTSIDE_PLATFORM', rel, 'configForms is read through the platform/ port or the public client seat only')
    if (/settings\.yaml/.test(text) && mod !== 'migrate') add('SETTINGS_LEGACY_READ', rel, 'settings.yaml is migration input only (migrate/)')
    if (/\b(?:PARAM_EXPOSURE|PARAM_NAMESPACES|PARAM_ALIASES)\b/.test(text) && mod !== 'migrate') add('SECOND_PARAM_REGISTRY', rel, 'second hand-written parameter table outside migrate/')
    if (inClient && rel !== 'client/transport-browser.ts' && /\bfetch\s*\(|XMLHttpRequest/.test(code)) add('CLIENT_RAW_FETCH', rel, 'client must use the shared request helper (requestJson/requestRaw), not raw fetch; sole exception: client/transport-browser.ts (DCR-G4-5)')
  }
  // platform seams: required now vs conditional on presence (G3/G4-UI surfaces are deferred, not claimed)
  const platDir = join(srcRoot, 'platform')
  if (!existsSync(join(platDir, 'node-io.ts'))) add('PLATFORM_SEAM_MISSING', 'platform/node-io.ts', 'the single Node IO/lock port over withFileLock is required')
  else if (!/from\s+['"]@deepseek-ai\/dsh-atomic-write['"]/.test(stripComments(readFileSync(join(platDir, 'node-io.ts'), 'utf8')))) add('PLATFORM_SEAM_MISSING', 'platform/node-io.ts', 'the IO port must wrap the public withFileLock from @deepseek-ai/dsh-atomic-write')
  if (normalizerFiles.length > 1) add('NORMALIZER_MULTIPLE', normalizerFiles.join(', '), 'exactly one ToolEventNormalizer is allowed (one file exports normalizeToolEvent or ToolDispatchNormalizer)')
  if (normalizer === null && existsSync(join(platDir, 'events.ts'))) add('NORMALIZER_MISSING', 'platform/events.ts', 'platform/events.ts must export the single normalizeToolEvent normalizer')
  if (existsSync(join(platDir, 'settings.ts')) && !/configForms/.test(stripComments(readFileSync(join(platDir, 'settings.ts'), 'utf8')))) add('SETTINGS_PORT_MISSING', 'platform/settings.ts', 'platform/settings.ts must read configForms (public API)')
  const pText = platformTexts.map((x) => x.text).join('\n')
  const pCode = platformTexts.map((x) => x.code).join('\n')
  const cText = clientTexts.map((x) => x.text).join('\n')
  const regText = [...platformTexts, ...srcFiles.filter((a) => { const r = relPosix(srcRoot, a); return r === 'runtime.ts' || r === 'index.ts' || r.startsWith('rows/') }).map((a) => ({ text: stripComments(readFileSync(a, 'utf8')) }))].map((x) => x.text).join('\n')
  const future = [
    ['tool-event normalizer (normalizeToolEvent / ToolDispatchNormalizer)', normalizer !== null ? `present (${normalizer}; checked)` : 'absent — G3 pending; NOT verified here'],
    ['settings/configForms platform port', /configForms/.test(pCode) ? 'present in platform/ (checked)' : (/\bconfigForms\b/.test(cText) ? 'no platform/ port; client reads the public configForms seat directly (G3/G4-UI)' : 'absent — G3/G4-UI pending')],
    ['approval/userQuestions platform use', /\buserQuestions\b/.test(pText) ? 'present in platform/ (userQuestions ask port; approval.ask/request absent — checked)' : 'absent — G3 pending; NOT verified here'],
    ['subagent/ptc-review platform use', /startActivation\s*\(|Object\.create\(\s*parentAgent\s*\)/.test(pCode) || existsSync(join(platDir, 'ptc-review.ts')) ? 'present in platform/ (checked)' : 'absent — G3 pending; NOT verified here'],
    ['HTTP exact routes (connection.fetch registry)', /registerEvolutionRoutes|connection\.fetch|registry\.register\s*\(\s*\{/.test(regText) && /\.register\s*\(/.test(regText) ? 'present in platform/rows (checked)' : 'absent — G3 pending; NOT verified here'],
    ['client UI registration (workbench/settings/locale)', /registerSurface\s*\(|settings\.section|workbench/.test(cText) ? 'present in client/ (checked)' : 'absent — G4-UI pending; NOT verified here'],
  ]
  for (const [surface, state] of future) report.deferred.push({ surface, state })
  report.normalizer = normalizer
  return report
}

/* ---------------------------------- main ---------------------------------- */

async function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log('Usage: node packages/scripts/verify-platform-contract.mjs [--root <tree>] [--platform <upstream-packages-dir>] [--json] [--json-out <path>]')
    console.log('G05: 3-package manifests / rows / client / platform-import discipline vs the ' + PLATFORM_VERSION + ' public contract; --platform re-verifies the frozen anchors against a real upstream packages tree.')
    return 0
  }
  const root = values.root ? resolve(values.root) : findRepoRoot(resolve(SCRIPTS_DIR, '..'))
  const layout = locateLayout(root)
  const violations = []
  const cannotDecide = []
  const add = (code, file, message) => violations.push({ code, file, message })
  const platformArg = values.platform ?? process.env.DSH_EVOLUTION_PLATFORM
  const report = { schemaVersion: 1, gate: 'verify-platform-contract', root, layout: layout.layout }

  if (!layout.packageRoot || !layout.srcRoot) {
    cannotDecide.push(`not a 1.0 tree under ${root}: packages/evolution/{package.json,src} not found`)
  } else {
    const familyRoot = dirname(layout.packageRoot)
    const anchors = checkAnchors(platformArg ? String(platformArg) : null, null, add, cannotDecide)
    const platformLine = checkPlatformLine(root, anchors, add, cannotDecide)
    const manifests = checkManifests(root, familyRoot, platformLine, add, cannotDecide)
    const caps = await loadCapabilities(familyRoot, add)
    const rows = checkRowsAndBundles(familyRoot, caps, add)
    const client = checkClient(root, familyRoot, layout, add)
    const staticReport = checkStatic(root, familyRoot, layout, add)
    Object.assign(report, {
      anchors,
      platformLine: platformLine === null ? null : { version: platformLine.version, floor: platformLine.floor, cohort: platformLine.cohort, contract: platformLine.contract },
      manifests: manifests.out,
      rows,
      client,
      static: staticReport,
      pending: [],
    })
  }
  const exit = exitCodeFor({ violations, cannotDecide })
  report.cannotDecide = cannotDecide
  report.violations = violations
  report.exit = exit
  if (values['json-out']) writeJsonOut(values['json-out'], report)
  if (flags.has('json')) { console.log(JSON.stringify(report, null, 2)); return exit }
  console.log(`\nverify-platform-contract root=${root} layout=${report.layout}`)
  if (report.manifests) console.log(`  packages: ${Object.entries(report.manifests.packages).map(([k, v]) => `${k}=${v.name}@${v.version}`).join(' ')}`)
  if (report.anchors) console.log(`  platform anchors: source=${report.anchors.source} verifiedAgainstSource=${report.anchors.verifiedAgainstSource} checks=${report.anchors.checks} expected=${report.anchors.expectedVersion}`)
  if (report.rows) console.log(`  rows: all=${report.rows.rows.all} host=${report.rows.rows.host} capability=${report.rows.rows.capability}; client envelope=${report.client?.envelope} inject=${report.client?.inject?.length ?? 0}; static files=${report.static?.files}`)
  for (const d of report.static?.deferred ?? []) console.log(`  DEFERRED: ${d.surface} — ${d.state}`)
  for (const c of cannotDecide) console.log(`  CANNOT-DECIDE: ${c}`)
  for (const v of violations) console.log(`  - [${v.code}] ${v.file}: ${v.message}`)
  console.log(`\n${exit === 0 ? 'PASS' : exit === 1 ? 'FAIL' : exit === 2 ? 'CANNOT-DECIDE' : 'CONTRACT ERROR'} (${violations.length} violation(s), ${cannotDecide.length} cannot-decide)`)
  return exit
}

main().then((code) => { process.exit(code) }).catch((e) => { console.error(`verify-platform-contract: harness error: ${e?.stack ?? e}`); process.exit(3) })
