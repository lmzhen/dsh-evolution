#!/usr/bin/env node
/**
 * G03 verify-generated — the generated-artifact gate (10 §5.5/§6.8, 18 §6, DCR-BUILD-04, DCR-GATE-10).
 *
 * Generated artifacts are ONLY: 3 packages x 8 locale plugin-meta JSON + the 2 bundle patches
 * (all/host cordis.patch.yml), registry `scripts/gen-registry.json`, single generator `scripts/gen.mjs`.
 * Freshness = registry hashes (artifact/source) + `gen.mjs --check` re-render byte comparison.
 *
 * Usage: node packages/scripts/verify-generated.mjs [--root <tree>] [--json] [--json-out <path>]
 * Exit: 0 pass · 1 violation · 2 cannot-decide (registry absent) · 3 contract/harness error.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  SCRIPTS_DIR, countLines, exitCodeFor, fileLines, findRepoRoot, locateLayout, parseCli, readJson,
  relPosix, walk, writeJsonOut,
} from './_lib/gate-common.mjs'

const LOCALES = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']
const PACKAGES = ['evolution', 'evolution-all', 'evolution-host']
const MAX_FILES = 30
const MAX_LINES = 3000
const MAX_FILE_LINES = 1000
const MAX_GENERATOR_LINES = 1000
const GENERATOR_PATH = 'scripts/gen.mjs'
const KINDS = new Set(['locale', 'bundle-patch', 'schema-const'])
const FORBIDDEN_KIND_RE = /^(command|commands|tool|tools|route|routes|dto|docs?|capability|capabilities|tests?|errors?|param|params|graph|generated-params|host-commands|route-client)$/
const LOCALE_PATH_RE = /^(evolution|evolution-all|evolution-host)\/locale\/([a-z-]+)\.json$/
const PATCH_PATH_RE = /^(evolution-all|evolution-host)\/cordis\.patch\.ya?ml$/
const SRC_GENERATED_RE = /^evolution\/src\/generated\/(?:locale\/[^/]+\.json|.+\/[^/]+\.patch\.ya?ml|[^/]+\.patch\.ya?ml)$/

const sha256 = (text) => createHash('sha256').update(text).digest('hex')

function parseRegistry(path) {
  try {
    return { registry: readJson(path), error: null }
  } catch (error) {
    return { registry: null, error: error instanceof Error ? error.message : String(error) }
  }
}

/** On-disk generated candidates under the family root: src/generated/**, package locale/**, 2 patches. */
function onDiskGenerated(familyRoot) {
  const out = []
  for (const abs of walk(join(familyRoot, 'evolution', 'src', 'generated'))) out.push(relPosix(familyRoot, abs))
  for (const pkg of PACKAGES) for (const abs of walk(join(familyRoot, pkg, 'locale'))) out.push(relPosix(familyRoot, abs))
  for (const pkg of ['evolution-all', 'evolution-host']) {
    for (const name of ['cordis.patch.yml', 'cordis.patch.yaml']) {
      const abs = join(familyRoot, pkg, name)
      if (existsSync(abs)) out.push(relPosix(familyRoot, abs))
    }
  }
  return [...new Set(out)].sort()
}

function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log('Usage: node packages/scripts/verify-generated.mjs [--root <tree>] [--json] [--json-out <path>]')
    console.log('G03: registry (scripts/gen-registry.json) + 24 locale + 2 patches + freshness (gen.mjs --check) + caps; single generator.')
    return 0
  }
  const root = values.root ? resolve(values.root) : findRepoRoot(resolve(SCRIPTS_DIR, '..'))
  const layout = locateLayout(root)
  const violations = []
  const pending = []
  const cannotDecide = []
  const items = []
  const add = (code, message, file = null) => violations.push({ code, file, message })
  const familyRoot = layout.packageRoot ? dirname(layout.packageRoot) : null
  const scriptsRoot = layout.scriptsRoot
  const registryPath = scriptsRoot ? join(scriptsRoot, 'gen-registry.json') : null
  let report = null
  let exit = 0

  if (!layout.packageRoot || !familyRoot || !scriptsRoot) {
    cannotDecide.push(`not a 1.0 tree: missing packages/evolution/... under ${root}`)
  } else if (!registryPath || !existsSync(registryPath)) {
    cannotDecide.push(`generated-artifact registry not found at ${registryPath ?? '(no scripts root)'}; run \`node packages/scripts/gen.mjs\` (G03 stays CANNOT-DECIDE, never PASS without a registry)`)
  } else {
    const { registry, error } = parseRegistry(registryPath)
    const registryRel = relPosix(root, registryPath)
    if (error !== null || registry === null || typeof registry !== 'object') {
      add('GENERATED_REGISTRY_INVALID', `cannot parse ${registryRel}: ${error ?? 'not an object'}`)
    } else {
      const generators = Array.isArray(registry.generators) ? registry.generators : []
      if (registry.version !== 1) add('GENERATED_REGISTRY_INVALID', `${registryRel}: version must be 1`)
      if (generators.length === 0) add('GENERATOR_MISSING', `${registryRel}: generators[] is empty; the single generator is ${GENERATOR_PATH}`)
      if (generators.length > 1) add('GENERATOR_MULTIPLE', `${registryRel}: ${generators.length} generators declared; exactly one (${GENERATOR_PATH}) is allowed`)
      for (const gen of generators) {
        if (!gen || typeof gen.path !== 'string') { add('GENERATOR_INVALID', `${registryRel}: generator entry has no path`); continue }
        if (gen.path !== GENERATOR_PATH) add('GENERATOR_INVALID', `${registryRel}: generator ${gen.path} is not the single entry ${GENERATOR_PATH}`)
        const abs = join(familyRoot, gen.path)
        if (!existsSync(abs)) { add('GENERATOR_MISSING', `generator file not found: ${gen.path}`); continue }
        const actual = fileLines(abs)
        if (actual > MAX_GENERATOR_LINES) add('GENERATOR_OVER', `generator ${gen.path} is ${actual} lines > ${MAX_GENERATOR_LINES}`)
        if (gen.lines !== actual) add('GENERATED_GENERATOR_STALE', `${registryRel}: generator ${gen.path} lines recorded ${String(gen.lines)}, actual ${actual} (re-run gen)`)
      }
      for (const abs of walk(scriptsRoot)) {
        const base = relPosix(scriptsRoot, abs)
        if (/^gen-.+\.(mjs|js|ts)$/.test(base) && base !== 'gen-registry.json') add('GENERATOR_MULTIPLE', `old/second generator script present: scripts/${base}`)
      }
      const generatorIds = new Set(generators.map((gen) => gen && gen.path).filter((p) => typeof p === 'string'))
      const entries = Array.isArray(registry.entries) ? registry.entries : null
      if (entries === null) {
        add('GENERATED_REGISTRY_INVALID', `${registryRel}: entries[] is missing`)
      } else {
        const seen = new Set()
        const paths = new Set()
        let localeCount = 0
        let patchCount = 0
        let schemaCount = 0
        let totalLines = 0
        const byPath = new Map()
        for (const entry of entries) {
          if (!entry || typeof entry !== 'object') { add('GENERATED_REGISTRY_INVALID', `${registryRel}: non-object entry`); continue }
          const where = typeof entry.path === 'string' ? entry.path : '(no path)'
          if (typeof entry.path !== 'string' || entry.path === '') { add('GENERATED_REGISTRY_INVALID', `${registryRel}: entry without path`); continue }
          if (seen.has(entry.path)) add('GENERATED_DUPLICATE', `${where}: duplicate registry entry`)
          seen.add(entry.path)
          if (typeof entry.kind !== 'string' || !KINDS.has(entry.kind)) {
            add(FORBIDDEN_KIND_RE.test(String(entry.kind)) ? 'GENERATED_KIND_FORBIDDEN' : 'GENERATED_KIND_INVALID', `${where}: kind "${String(entry.kind)}" is not allowed (only locale, bundle-patch, schema-const; commands/tools/routes/docs/capability/tests are forbidden)`)
          }
          if (typeof entry.generator !== 'string' || !generatorIds.has(entry.generator)) add('GENERATED_GENERATOR_UNKNOWN', `${where}: generator "${String(entry.generator)}" is not declared in generators[]`)
          if (typeof entry.source !== 'string' || !entry.source.startsWith('evolution/')) add('GENERATED_SOURCE_INVALID', `${where}: source "${String(entry.source)}" must be a family-relative evolution/... path`)
          if (typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sha256)) add('GENERATED_REGISTRY_INVALID', `${where}: sha256 missing/invalid`)
          if (typeof entry.sourceSha !== 'string' || !/^[0-9a-f]{64}$/.test(entry.sourceSha)) add('GENERATED_REGISTRY_INVALID', `${where}: sourceSha missing/invalid`)
          if (typeof entry.locCap !== 'number' || !Number.isFinite(entry.locCap) || entry.locCap <= 0 || entry.locCap > MAX_FILE_LINES) add('GENERATED_REGISTRY_INVALID', `${where}: locCap must be a number in (0, ${MAX_FILE_LINES}]`)
          const allowed = entry.kind === 'locale'
            ? (LOCALE_PATH_RE.test(entry.path) || SRC_GENERATED_RE.test(entry.path))
            : entry.kind === 'bundle-patch'
              ? (PATCH_PATH_RE.test(entry.path) || SRC_GENERATED_RE.test(entry.path))
              : SRC_GENERATED_RE.test(entry.path)
          if (!allowed) add('GENERATED_PATH_FORBIDDEN', `${where}: path is not a registered generated location (packages/evolution*/locale/<lang>.json or evolution-{all,host}/cordis.patch.yml)`)
          const abs = join(familyRoot, entry.path)
          paths.add(entry.path)
          if (!existsSync(abs)) {
            add('GENERATED_MISSING', `${where}: registered artifact is missing on disk (run gen.mjs)`)
            byPath.set(entry.path, { lines: 0, missing: true })
            continue
          }
          const text = readFileSync(abs, 'utf8')
          const lines = countLines(text)
          totalLines += lines
          byPath.set(entry.path, { lines, missing: false })
          if (sha256(text) !== entry.sha256) add('GENERATED_STALE', `${where}: artifact sha256 differs from the registry (stale artifact; run gen.mjs)`)
          const sourceAbs = join(familyRoot, entry.source)
          if (!existsSync(sourceAbs)) add('GENERATED_SOURCE_MISSING', `${where}: source ${entry.source} does not exist`)
          else if (sha256(readFileSync(sourceAbs, 'utf8')) !== entry.sourceSha) add('GENERATED_SOURCE_STALE', `${where}: source ${entry.source} sha256 differs from the registry (re-run gen.mjs)`)
          if (lines > MAX_FILE_LINES) add('GENERATED_FILE_OVER', `${where}: ${lines} lines > ${MAX_FILE_LINES}`)
          if (typeof entry.locCap === 'number' && lines > entry.locCap) add('GENERATED_LOC_OVER', `${where}: ${lines} lines > locCap ${entry.locCap}`)
          if (entry.kind === 'locale') localeCount += 1
          else if (entry.kind === 'bundle-patch') patchCount += 1
          else if (entry.kind === 'schema-const') schemaCount += 1
        }
        if (entries.length > MAX_FILES) add('GENERATED_FILES_OVER', `registered generated files ${entries.length} > ${MAX_FILES}`)
        if (totalLines > MAX_LINES) add('GENERATED_LINES_OVER', `generated lines ${totalLines} > ${MAX_LINES}`)
        if (localeCount !== 24 || patchCount !== 2 || schemaCount > 1) {
          add('GENERATED_COUNT', `generated set must be 24 locale + 2 bundle patches (+ <=1 schema-const); got ${localeCount} locale + ${patchCount} patches + ${schemaCount} schema-const`)
        }
        for (const pkg of PACKAGES) for (const lang of LOCALES) {
          const rel = `${pkg}/locale/${lang}.json`
          if (!paths.has(rel)) add('GENERATED_MISSING', `missing locale artifact in the registry: ${rel}`)
        }
        for (const rel of ['evolution-all/cordis.patch.yml', 'evolution-host/cordis.patch.yml']) {
          if (!paths.has(rel)) add('GENERATED_MISSING', `missing bundle patch in the registry: ${rel}`)
        }
        for (const rel of onDiskGenerated(familyRoot)) if (!paths.has(rel)) add('GENERATED_UNREGISTERED', `unregistered generated file on disk: ${rel}`)

        // Freshness: re-render and compare bytes (registry included) with the single generator.
        const genScript = join(scriptsRoot, 'gen.mjs')
        let freshness = { checked: false, exit: null, stale: [] }
        if (!existsSync(genScript)) add('GENERATOR_MISSING', `gen.mjs not found at ${relPosix(root, genScript)}`)
        else {
          const res = spawnSync(process.execPath, [genScript, '--root', root, '--check', '--json'], { cwd: root, encoding: 'utf8', timeout: 60000 })
          freshness = { checked: true, exit: res.status, stale: [] }
          try {
            const parsed = JSON.parse((res.stdout ?? '').trim() || '{}')
            freshness.stale = Array.isArray(parsed.stale) ? parsed.stale : []
          } catch { /* non-JSON output is reported below */ }
          if (res.status !== 0 || freshness.stale.length > 0) {
            add('GENERATED_FRESHNESS', `gen.mjs --check exit ${String(res.status)}: ${freshness.stale.length} stale item(s)${freshness.stale.length > 0 ? ` (${freshness.stale.map((s) => `${s.path}@${s.line}`).join(', ')})` : ''}`)
          }
        }
        const gatesPath = join(scriptsRoot, 'gates.json')
        if (existsSync(gatesPath)) {
          try {
            const reg = readJson(gatesPath)
            for (const row of Array.isArray(reg.rows) ? reg.rows : []) {
              if (/^gen-|--check$/.test(String(row.name ?? '')) || /^gen-/.test(String(row.runner ?? ''))) add('OLD_GEN_GATE', `gates.json row ${String(row.id)} is an old gen-* gate (${String(row.name)}); generation is covered by G03 + gen.mjs --check`)
            }
          } catch { /* verify-budget owns registry parse */ }
        }
        items.push({ id: 'generated.files', label: 'registered generated files', actual: entries.length, limit: MAX_FILES, status: entries.length > MAX_FILES ? 'over' : 'ok' })
        items.push({ id: 'generated.lines', label: 'generated lines', actual: totalLines, limit: MAX_LINES, status: totalLines > MAX_LINES ? 'over' : 'ok' })
        items.push({ id: 'generated.locale', label: 'locale artifacts (3 x 8)', actual: localeCount, limit: 24, status: localeCount === 24 ? 'ok' : 'over' })
        items.push({ id: 'generated.patches', label: 'bundle patches (all + host)', actual: patchCount, limit: 2, status: patchCount === 2 ? 'ok' : 'over' })
        items.push({ id: 'generator.lines', label: 'single generator lines (gen.mjs)', actual: generators[0] ? fileLines(join(familyRoot, generators[0].path)) : 0, limit: MAX_GENERATOR_LINES, status: 'ok' })
        report = {
          registry: registryRel,
          generator: { path: GENERATOR_PATH, lines: generators[0] ? fileLines(join(familyRoot, generators[0].path)) : 0 },
          entries: { files: entries.length, locale: localeCount, patches: patchCount, schemaConst: schemaCount, lines: totalLines },
          freshness,
        }
      }
    }
  }

  exit = exitCodeFor({ violations, cannotDecide })
  const out = {
    schemaVersion: 1,
    gate: 'verify-generated',
    root,
    layout: layout.layout,
    ...(report ?? {}),
    items,
    pending,
    cannotDecide,
    violations,
    exit,
  }
  if (values['json-out']) writeJsonOut(values['json-out'], out)
  if (flags.has('json')) console.log(JSON.stringify(out, null, 2))
  else {
    console.log(`\nverify-generated root=${root} layout=${layout.layout}`)
    for (const i of items) console.log(`  [${i.status === 'over' ? 'FAIL' : 'PASS'}] ${i.id.padEnd(22)} ${String(i.actual).padStart(5)} / ${String(i.limit ?? '-').padStart(4)}`)
    for (const c of cannotDecide) console.log(`  CANNOT-DECIDE: ${c}`)
    for (const v of violations) console.log(`  - [${v.code}] ${v.file ? `${v.file}: ` : ''}${v.message}`)
    console.log(`\n${exit === 0 ? 'PASS' : exit === 1 ? 'FAIL' : exit === 2 ? 'CANNOT-DECIDE' : 'CONTRACT ERROR'}`)
  }
  return exit
}

try {
  process.exit(main())
} catch (error) {
  console.error(`verify-generated: harness error: ${error?.stack ?? error}`)
  process.exit(3)
}
