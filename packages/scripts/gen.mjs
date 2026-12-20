#!/usr/bin/env node
/**
 * gen — the ONE generator for Evolution 1.0 (G03: single entry, <=1,000 lines, no second compiler).
 *
 * Generates exactly:
 *   - 24 locale JSON: 3 packages (evolution, evolution-all, evolution-host) x 8 locales, plugin-page meta
 *     (`meta.title` / `meta.description`, read by the platform `readPluginMeta`);
 *   - 2 bundle patches: evolution-all/cordis.patch.yml (12 rows) and evolution-host/cordis.patch.yml (8 rows);
 *   - 1 registry: scripts/gen-registry.json (artifact/source hashes, kinds, caps, generator lines).
 * It does NOT generate commands, tools, routes, DTOs, docs, capability graphs, tests or any code.
 * It also does NOT generate or verify UI runtime dictionaries (`client/i18n/catalog.*.ts`,
 * `client/settings/param-copy.ts`): those are reviewed hand-maintained TS checked by client tests.
 *
 * Source of truth: `evolution/src/shared/capabilities.ts` (runtime data; erasable TS imported directly
 * under Node >= 24) plus `evolution/package.json` (family version, sanity check only). The family
 * package scope is a generator constant (FAMILY_PACKAGE below), never a literal in `shared/` (the
 * shared layer stays platform-free); module specifiers are derived from the row id:
 *   ui -> <family>   runtime -> <family>/runtime   anything else -> <family>/rows/<id>.
 * Paths in the registry are family-relative and layout-independent, so the same registry is valid in
 * the flat repo (`<repo>/packages`) and in the overlay (`<upstream>/packages/evolution`).
 *
 * Usage:
 *   node packages/scripts/gen.mjs [--family <dir>] [--root <tree>] [--check] [--json]
 *     --family <dir>  family package root (default: the parent of this script's directory)
 *     --root <tree>   repo/overlay root; derives the family root from the tree layout
 *     --check         re-render and compare bytes (artifacts + registry); exit 1 when stale
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const has = (name) => argv.includes(name)
const value = (name) => {
  const index = argv.indexOf(name)
  if (index < 0) return undefined
  const next = argv[index + 1]
  return next === undefined || next.startsWith('--') ? undefined : next
}
const CHECK = has('--check')
const JSON_OUT = has('--json')
const GENERATOR = 'scripts/gen.mjs'
/** Source package name; `prepare-release --scope @lmzhen` rewrites the family prefix in shipped artifacts. */
const FAMILY_PACKAGE = '@deepseek-ai/dsh-evolution'
/** The 3 release packages, in publish order. */
const PACKAGES = ['evolution', 'evolution-all', 'evolution-host']
const MAX_GENERATOR_LINES = 1000
const SOURCE_REL = 'evolution/src/shared/capabilities.ts'
const MAX_LOCALE_LINES = 200
const MAX_PATCH_LINES = 1000
const EXPECTED_LOCALE_COUNT = 24
const EXPECTED_PATCH_COUNT = 2

function fail(message) {
  console.error(`gen: ${message}`)
  process.exit(1)
}

/** Non-empty physical lines — the one line definition used by the gates. */
function countLines(text) {
  let n = 0
  for (const line of text.split(/\r?\n/)) if (line.trim() !== '') n += 1
  return n
}

function sha256(text) {
  return createHash('sha256').update(text).digest('hex')
}

/** Resolve the family root: explicit --family / --root, else the parent of this script's directory. */
function resolveFamily() {
  const familyArg = value('--family')
  if (familyArg !== undefined) return resolve(familyArg)
  const rootArg = value('--root')
  if (rootArg !== undefined) {
    const root = resolve(rootArg)
    const overlay = join(root, 'packages', 'evolution')
    if (existsSync(join(overlay, 'evolution', 'package.json'))) return overlay
    if (existsSync(join(overlay, 'package.json'))) return join(root, 'packages')
    fail(`--root ${root} has no family packages (expected packages/evolution/evolution or packages/evolution)`)
  }
  return resolve(HERE, '..')
}

function isPlainObject(v) {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const PLAIN_KEY = /^[A-Za-z_][A-Za-z0-9_-]*$/

function yamlScalar(v) {
  if (typeof v === 'string') return `'${v.replace(/'/g, "''")}'`
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return `[${v.map(yamlScalar).join(', ')}]`
  throw new Error(`unsupported config scalar ${typeof v}`)
}

/** Deterministic YAML block for plain nested config maps (insertion order preserved; no anchors/tags). */
function renderMapLines(value, indent) {
  const pad = ' '.repeat(indent)
  const out = []
  for (const [key, item] of Object.entries(value)) {
    const renderedKey = PLAIN_KEY.test(key) ? key : `'${key.replace(/'/g, "''")}'`
    if (isPlainObject(item)) {
      out.push(`${pad}${renderedKey}:`)
      out.push(...renderMapLines(item, indent + 2))
    } else {
      out.push(`${pad}${renderedKey}: ${yamlScalar(item)}`)
    }
  }
  return out
}

function renderLocale(meta, pkg, lang) {
  if (!isPlainObject(meta) || typeof meta.title !== 'string' || meta.title === '' || typeof meta.description !== 'string' || meta.description === '') {
    fail(`META[${pkg}][${lang}] must carry non-empty title and description`)
  }
  return `${JSON.stringify({ meta: { title: meta.title, description: meta.description } }, null, 2)}\n`
}

/** Row module specifier derived from the row id (the manifest itself carries no package-scope literal). */
function moduleOf(row) {
  if (row.id === 'ui') return FAMILY_PACKAGE
  if (row.id === 'runtime') return `${FAMILY_PACKAGE}/runtime`
  return `${FAMILY_PACKAGE}/rows/${row.id}`
}

/** Effective config of one row in one install form: base `config` overlaid by `allConfig` / `hostConfig`. */
function rowConfig(row, form) {
  const base = isPlainObject(row.config) ? row.config : {}
  const formExtra = form === 'all' ? row.allConfig : row.hostConfig
  return { ...base, ...(isPlainObject(formExtra) ? formExtra : {}) }
}

function renderPatch(form, rows, allRows, hostRows) {
  const selected = rows.filter((row) => Array.isArray(row.install) && row.install.includes(form))
  const header = form === 'all'
    ? [
        '# GENERATED by packages/scripts/gen.mjs from src/shared/capabilities.ts — do not edit by hand.',
        `# Evolution 1.0 all bundle: ${allRows} rows = runtime + 10 capability rows + 1 bare package-root UI row.`,
        '# Row ids are the capability ids (settings/config keys use <bundle>#<rowId>); row names are the runtime',
        '# package and its explicit exports. Only the bare root row triggers the client half (lib/client.js).',
        '# The disabled guard keeps every row off outside a profile boot: the runtime resolves its roots from',
        '# configEditor + profileContext, so a non-profile launch must not leave rows pending.',
      ]
    : [
        '# GENERATED by packages/scripts/gen.mjs from src/shared/capabilities.ts — do not edit by hand.',
        `# Evolution 1.0 host bundle: ${hostRows} rows = runtime + 7 capability rows; no bare root UI row, so the`,
        '# client half (lib/client.js) is never loaded and no all-only row (skill-authoring, skill-search,',
        '# skill-health, ui) is mounted. memory.modelTool=false and skills.catalog.enabled=false are per-install',
        '# defaults: no model-facing memory/skill tools and no platform SkillProvider in the host form.',
        '# The disabled guard keeps every row off outside a profile boot (roots come from configEditor/profileContext).',
      ]
  const out = [...header, '- insert:']
  for (const row of selected) {
    out.push(`    - id: ${row.id}`)
    out.push(`      name: '${moduleOf(row)}'`)
    const config = rowConfig(row, form)
    if (Object.keys(config).length > 0) {
      out.push('      config:')
      out.push(...renderMapLines(config, 8))
    }
    out.push(row.disabled === true ? '      disabled: true' : '      disabled: !!js "!ctx.get(\'profileContext\')"')
  }
  return `${out.join('\n')}\n`
}

/** Validate the manifest itself: the generator refuses to render a drifted row plan. */
function validateManifest(mod, version) {
  const { LOCALES, ROWS, META } = mod
  if (!Array.isArray(LOCALES) || LOCALES.length !== 8 || new Set(LOCALES).size !== 8) fail('capabilities.LOCALES must be 8 unique locales')
  if (!Array.isArray(ROWS) || ROWS.length !== 12) fail('capabilities.ROWS must define exactly 12 rows (runtime + 10 capability + ui)')
  const ids = ROWS.map((row) => row.id)
  if (new Set(ids).size !== ids.length) fail('capabilities.ROWS has duplicate row ids')
  const required = ['runtime', 'memory', 'skills', 'skill-authoring', 'skill-search', 'skill-health', 'review', 'evolution-approval', 'curator', 'merge', 'maintenance', 'ui']
  for (const id of required) if (!ids.includes(id)) fail(`capabilities.ROWS is missing row "${id}"`)
  for (const row of ROWS) {
    if (!Array.isArray(row.install) || row.install.length === 0 || row.install.some((f) => f !== 'all' && f !== 'host')) fail(`row ${row.id} has invalid install forms`)
  }
  const allRows = ROWS.filter((row) => row.install.includes('all'))
  const hostRows = ROWS.filter((row) => row.install.includes('host'))
  if (allRows.length !== 12 || hostRows.length !== 8) fail(`row plan must be all=12 / host=8; got all=${allRows.length} host=${hostRows.length}`)
  const bare = ROWS.filter((row) => row.id === 'ui')
  if (bare.length !== 1 || bare[0].install.join(',') !== 'all') fail('exactly one bare package-root row (id=ui, install=all) is required')
  if (!isPlainObject(META)) fail('capabilities.META is missing')
  for (const pkg of PACKAGES) {
    for (const lang of LOCALES) {
      const meta = META[pkg]?.[lang]
      if (!isPlainObject(meta) || typeof meta.title !== 'string' || typeof meta.description !== 'string') fail(`capabilities.META.${pkg}.${lang} is missing title/description`)
    }
  }
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+/.test(version)) fail(`evolution/package.json version is invalid: ${String(version)}`)
  return { LOCALES, PACKAGES, ROWS, META, allRows: allRows.length, hostRows: hostRows.length }
}

async function main() {
  const family = resolveFamily()
  const manifestPath = join(family, 'evolution', 'src', 'shared', 'capabilities.ts')
  if (!existsSync(manifestPath)) fail(`manifest not found: ${manifestPath}`)
  const pkgPath = join(family, 'evolution', 'package.json')
  if (!existsSync(pkgPath)) fail(`evolution/package.json not found: ${pkgPath}`)
  const version = JSON.parse(readFileSync(pkgPath, 'utf8')).version
  let mod
  try {
    mod = await import(pathToFileURL(manifestPath).href)
  } catch (error) {
    fail(`cannot import ${manifestPath} as erasable TypeScript (Node >= 24 required): ${error instanceof Error ? error.message : String(error)}`)
  }
  const plan = validateManifest(mod, version)
  const sourceText = readFileSync(manifestPath, 'utf8')
  const sourceSha = sha256(sourceText)
  const genLines = countLines(readFileSync(join(HERE, 'gen.mjs'), 'utf8'))
  if (genLines > MAX_GENERATOR_LINES) fail(`gen.mjs is ${genLines} lines > ${MAX_GENERATOR_LINES}`)

  // Render every artifact in memory, in a fixed order: 3 packages x 8 locales, then all/host patches.
  const artifacts = []
  for (const pkg of plan.PACKAGES) {
    for (const lang of plan.LOCALES) {
      const rel = `evolution${pkg === 'evolution' ? '' : `-${pkg.slice('evolution-'.length)}`}/locale/${lang}.json`
      artifacts.push({ path: rel, kind: 'locale', locCap: MAX_LOCALE_LINES, text: renderLocale(plan.META[pkg][lang], pkg, lang) })
    }
  }
  artifacts.push({ path: 'evolution-all/cordis.patch.yml', kind: 'bundle-patch', locCap: MAX_PATCH_LINES, text: renderPatch('all', plan.ROWS, plan.allRows, plan.hostRows) })
  artifacts.push({ path: 'evolution-host/cordis.patch.yml', kind: 'bundle-patch', locCap: MAX_PATCH_LINES, text: renderPatch('host', plan.ROWS, plan.allRows, plan.hostRows) })

  const localeCount = artifacts.filter((a) => a.kind === 'locale').length
  const patchCount = artifacts.filter((a) => a.kind === 'bundle-patch').length
  if (localeCount !== EXPECTED_LOCALE_COUNT || patchCount !== EXPECTED_PATCH_COUNT) fail(`artifact plan must be ${EXPECTED_LOCALE_COUNT} locale + ${EXPECTED_PATCH_COUNT} patches; got ${localeCount} + ${patchCount}`)
  const totalLines = artifacts.reduce((sum, a) => sum + countLines(a.text), 0)
  if (totalLines > 3000) fail(`generated artifacts total ${totalLines} lines > 3000`)

  const entries = artifacts.map((a) => ({
    path: a.path,
    kind: a.kind,
    generator: GENERATOR,
    source: SOURCE_REL,
    sourceSha,
    sha256: sha256(a.text),
    locCap: a.locCap,
  }))
  const registry = {
    version: 1,
    note: 'Single generated-artifact registry (G03): 3 packages x 8 locale plugin-meta JSON + all/host bundle patches. Paths are family-relative (evolution/..., evolution-all/..., evolution-host/...). Freshness = gen.mjs --check re-renders and compares bytes; source = evolution/src/shared/capabilities.ts; family version = evolution/package.json.',
    familyVersion: version,
    generators: [{ id: 'gen', path: GENERATOR, lines: genLines, maxLines: MAX_GENERATOR_LINES }],
    entries,
  }
  const registryPath = join(family, 'scripts', 'gen-registry.json')
  const registryText = `${JSON.stringify(registry, null, 2)}\n`

  if (CHECK) {
    const stale = []
    for (const artifact of artifacts) {
      const abs = join(family, artifact.path)
      const current = existsSync(abs) ? readFileSync(abs, 'utf8') : null
      if (current === artifact.text) continue
      const onDisk = current === null ? [] : current.split('\n')
      const wanted = artifact.text.split('\n')
      let at = 0
      while (at < Math.max(onDisk.length, wanted.length) && onDisk[at] === wanted[at]) at += 1
      stale.push({ path: artifact.path, reason: current === null ? 'missing' : 'differs', line: current === null ? 1 : at + 1, onDisk: current === null ? '<missing>' : (onDisk[at] ?? '<eof>').slice(0, 120), wanted: (wanted[at] ?? '<eof>').slice(0, 120) })
    }
    const currentRegistry = existsSync(registryPath) ? readFileSync(registryPath, 'utf8') : null
    if (currentRegistry !== registryText) stale.push({ path: 'scripts/gen-registry.json', reason: currentRegistry === null ? 'missing' : 'differs', line: 1, onDisk: '<registry>', wanted: '<registry>' })
    if (JSON_OUT) console.log(JSON.stringify({ gate: 'gen', mode: 'check', family, version, artifacts: artifacts.length, locales: localeCount, patches: patchCount, lines: totalLines, generatorLines: genLines, stale, exit: stale.length === 0 ? 0 : 1 }, null, 2))
    else if (stale.length === 0) console.log(`gen: OK — ${localeCount} locale + ${patchCount} patches + registry match the manifest (version ${version}, ${totalLines} lines, generator ${genLines} lines)`)
    else {
      for (const s of stale) console.error(`gen: STALE — ${s.path} (${s.reason}) at line ${s.line}: on disk ${JSON.stringify(s.onDisk)} vs manifest ${JSON.stringify(s.wanted)}`)
      console.error(`gen: ${stale.length} stale artifact(s); run \`node packages/scripts/gen.mjs\` to regenerate`)
    }
    process.exit(stale.length === 0 ? 0 : 1)
  }

  for (const artifact of artifacts) {
    const abs = join(family, artifact.path)
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, artifact.text)
  }
  mkdirSync(dirname(registryPath), { recursive: true })
  writeFileSync(registryPath, registryText)
  if (JSON_OUT) console.log(JSON.stringify({ gate: 'gen', mode: 'write', family, version, artifacts: artifacts.length, locales: localeCount, patches: patchCount, lines: totalLines, generatorLines: genLines, registry: registryPath, exit: 0 }, null, 2))
  else console.log(`gen: wrote ${localeCount} locale + ${patchCount} patches + registry under ${family} (version ${version}, ${totalLines} lines, generator ${genLines} lines)`)
}

main().catch((error) => {
  console.error(`gen: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  process.exit(3)
})
