#!/usr/bin/env node
/**
 * G04 verify-expiry — the single expiry registry and its single evaluator (10 §5.5/§6.11, 18 §7, DCR-GATE-09).
 *
 * One registry: `scripts/expiry-registry.json` with 5 kinds — waiver (0 at 0.70.0), compat-package (only with
 * external evidence; not counted in the 3 packages), migrator (sunset 0.72.0, expires >= sunset),
 * legacy-data-window (read-only window with a sunset), platform-exception (named owner/reason/expiry).
 * Every entry needs id/kind/owner/reason/expires; `expires <= current` is red; an expiry in the next minor
 * is a reminder (warning, not failure); expiry/expires/sunset keys outside the registry are a second
 * registry (EXPIRY_SECOND_REGISTRY).
 *
 * Usage: node packages/scripts/verify-expiry.mjs [--root <tree>] [--version <x.y.z>] [--json] [--json-out <path>]
 * Exit: 0 pass · 1 violation · 2 cannot-decide (registry absent) · 3 contract/harness error.
 */
import { existsSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import {
  SCRIPTS_DIR, exitCodeFor, findRepoRoot, locateLayout, parseCli, readJson, relPosix, walk, writeJsonOut,
} from './_lib/gate-common.mjs'

const KINDS = new Set(['waiver', 'compat-package', 'migrator', 'legacy-data-window', 'platform-exception'])
const MIGRATOR_SUNSET = '0.72.0'
const WAIVER_FLOOR = '0.70.0'
const KEY_RE = /\b(expiry|expires|sunset)\s*:|["'](expiry|expires|sunset)["']\s*:/
const SELF_EXCLUDE = /^verify-expiry\./

function parseVersion(raw) {
  if (typeof raw !== 'string') return null
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(raw.trim())
  if (match === null) return null
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), text: `${match[1]}.${match[2]}.${match[3]}` }
}

function cmp(a, b) {
  if (a.major !== b.major) return a.major - b.major
  if (a.minor !== b.minor) return a.minor - b.minor
  return a.patch - b.patch
}

/** Strip // and /* *\/ comments so prose that mentions a key is not mistaken for a registry key. */
function stripComments(text) {
  let out = ''
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    out += ch
    i += 1
  }
  return out
}

function jsonKeyHits(value, trail, hits) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) jsonKeyHits(value[i], `${trail}[${i}]`, hits)
    return
  }
  if (typeof value !== 'object' || value === null) return
  for (const [key, item] of Object.entries(value)) {
    const path = trail === '' ? key : `${trail}.${key}`
    if (key === 'expiry' || key === 'expires' || key === 'sunset') hits.push(path)
    jsonKeyHits(item, path, hits)
  }
}

function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log('Usage: node packages/scripts/verify-expiry.mjs [--root <tree>] [--version <x.y.z>] [--json] [--json-out <path>]')
    console.log('G04: single registry scripts/expiry-registry.json; 5 kinds; expired/waiver@1.0/migrator-sunset/compat-evidence/second-registry are red.')
    return 0
  }
  const root = values.root ? resolve(values.root) : findRepoRoot(resolve(SCRIPTS_DIR, '..'))
  const layout = locateLayout(root)
  const scriptsRoot = layout.scriptsRoot ?? SCRIPTS_DIR
  const registryPath = join(scriptsRoot, 'expiry-registry.json')
  const familyRoot = layout.packageRoot ? resolve(layout.packageRoot, '..') : null
  const violations = []
  const pending = []
  const cannotDecide = []
  const reminders = []
  const add = (code, message, file = null, id = null) => violations.push({ code, file, ...(id === null ? {} : { entry: id }), message })
  let exit = 0
  let report = null

  if (!existsSync(registryPath)) {
    cannotDecide.push(`expiry registry not found at ${registryPath}; G04 stays CANNOT-DECIDE until scripts/expiry-registry.json exists`)
  } else {
    let registry
    try {
      registry = readJson(registryPath)
    } catch (error) {
      add('EXPIRY_REGISTRY_INVALID', `cannot parse ${relPosix(root, registryPath)}: ${error instanceof Error ? error.message : String(error)}`)
      registry = null
    }
    if (registry !== null) {
      const registryRel = relPosix(root, registryPath)
      const target = parseVersion(registry.targetVersion ?? '0.70.0')
      if (target === null) add('EXPIRY_REGISTRY_INVALID', `${registryRel}: targetVersion must be x.y.z`)
      const current = parseVersion(values.version ?? registry.targetVersion ?? '0.70.0')
      if (current === null) add('EXPIRY_VERSION_INVALID', `--version must be x.y.z; got "${String(values.version)}"`)
      if (registry.version !== 1) add('EXPIRY_REGISTRY_INVALID', `${registryRel}: version must be 1`)
      const entries = Array.isArray(registry.entries) ? registry.entries : null
      if (entries === null) add('EXPIRY_REGISTRY_INVALID', `${registryRel}: entries[] is missing`)
      else if (target !== null && current !== null) {
        const seen = new Set()
        const byKind = { waiver: 0, 'compat-package': 0, migrator: 0, 'legacy-data-window': 0, 'platform-exception': 0 }
        for (const entry of entries) {
          if (!entry || typeof entry !== 'object') { add('EXPIRY_REGISTRY_INVALID', `${registryRel}: non-object entry`); continue }
          const id = typeof entry.id === 'string' && entry.id !== '' ? entry.id : '(no id)'
          if (seen.has(id)) add('EXPIRY_DUPLICATE_ID', `${registryRel}: duplicate entry id "${id}"`, registryRel, id)
          seen.add(id)
          const kindOk = typeof entry.kind === 'string' && KINDS.has(entry.kind)
          if (!kindOk) add('EXPIRY_KIND_INVALID', `${id}: kind "${String(entry.kind)}" is not one of ${[...KINDS].join(', ')}`, registryRel, id)
          else byKind[entry.kind] += 1
          for (const field of ['owner', 'reason', 'expires']) {
            if (typeof entry[field] !== 'string' || entry[field].trim() === '') add('EXPIRY_FIELD_MISSING', `${id}: required field "${field}" is missing/empty`, registryRel, id)
          }
          const expires = parseVersion(entry.expires)
          if (entry.expires !== undefined && expires === null) add('EXPIRY_FIELD_INVALID', `${id}: expires must be x.y.z; got "${String(entry.expires)}"`, registryRel, id)
          if (expires !== null && cmp(expires, current) <= 0) add('EXPIRED', `${id}: expires ${expires.text} <= current ${current.text} (${entry.kind})`, registryRel, id)
          if (expires !== null && cmp(expires, current) > 0 && expires.major === current.major && expires.minor === current.minor + 1) {
            reminders.push(`${id}: ${entry.kind} expires ${expires.text} (next minor)`)
          }
          if (entry.kind === 'waiver' && cmp(current, parseVersion(WAIVER_FLOOR)) >= 0) {
            add('WAIVER_AT_1_0', `${id}: waiver entries are not allowed at ${current.text} (0.70.0 ships zero waivers)`, registryRel, id)
          }
          if (entry.kind === 'migrator') {
            const sunset = parseVersion(entry.sunset)
            if (sunset === null || sunset.text !== MIGRATOR_SUNSET) add('MIGRATOR_SUNSET', `${id}: migrator sunset must be ${MIGRATOR_SUNSET}; got "${String(entry.sunset)}"`, registryRel, id)
            else if (expires !== null && cmp(expires, sunset) < 0) add('MIGRATOR_SUNSET', `${id}: migrator expires ${expires.text} < sunset ${sunset.text}`, registryRel, id)
          }
          if (entry.kind === 'legacy-data-window') {
            const sunset = parseVersion(entry.sunset)
            if (sunset === null) add('LEGACY_NO_SUNSET', `${id}: legacy-data-window requires a x.y.z sunset`, registryRel, id)
          }
          if (entry.kind === 'compat-package') {
            const evidence = entry.evidence
            const hasEvidence = (typeof evidence === 'string' && evidence.trim() !== '') || (typeof evidence === 'object' && evidence !== null && Object.keys(evidence).length > 0)
            if (!hasEvidence) add('COMPAT_PACKAGE_NO_EVIDENCE', `${id}: compat packages require named external-consumer evidence`, registryRel, id)
          }
        }
        if (byKind.migrator === 0) add('MIGRATOR_MISSING', `${registryRel}: exactly one migrator entry with sunset ${MIGRATOR_SUNSET} is required`)
        if (byKind.waiver > 0 && cmp(current, parseVersion(WAIVER_FLOOR)) >= 0) add('WAIVER_AT_1_0', `${registryRel}: ${byKind.waiver} waiver entry/entries at ${current.text}`)

        // Single-registry check: no other file under scripts/ or packages/evolution/src/ may declare expiry keys.
        const scanRoots = [{ dir: scriptsRoot, label: 'scripts' }]
        if (familyRoot && layout.packageRoot) scanRoots.push({ dir: join(layout.packageRoot, 'src'), label: 'src' })
        for (const { dir } of scanRoots) {
          for (const abs of walk(dir)) {
            const base = basename(abs)
            if (abs === registryPath || SELF_EXCLUDE.test(base)) continue
            const rel = relPosix(root, abs)
            if (/\.json$/.test(base)) {
              try {
                const hits = []
                jsonKeyHits(readJson(abs), '', hits)
                for (const hit of hits) add('EXPIRY_SECOND_REGISTRY', `${rel}: declares "${hit}" outside ${registryRel}; the single registry owns every expiry key`, rel, hit)
              } catch { /* non-JSON registry file is not a second registry */ }
              continue
            }
            if (!/\.(ts|tsx|mjs|js|cjs)$/.test(base)) continue
            const text = stripComments(readFileSync(abs, 'utf8'))
            const match = KEY_RE.exec(text)
            if (match !== null) add('EXPIRY_SECOND_REGISTRY', `${rel}: declares expiry key "${match[1] ?? match[2]}" outside ${registryRel}; the single registry owns every expiry key`, rel, match[1] ?? match[2])
          }
        }
        report = {
          registry: registryRel,
          targetVersion: target.text,
          currentVersion: current.text,
          entries: entries.length,
          byKind,
          reminders,
        }
      }
    }
  }

  exit = exitCodeFor({ violations, cannotDecide })
  const out = {
    schemaVersion: 1,
    gate: 'verify-expiry',
    root,
    layout: layout.layout,
    ...(report ?? {}),
    pending,
    cannotDecide,
    violations,
    exit,
  }
  if (values['json-out']) writeJsonOut(values['json-out'], out)
  if (flags.has('json')) console.log(JSON.stringify(out, null, 2))
  else {
    console.log(`\nverify-expiry root=${root} layout=${layout.layout}`)
    if (report) {
      console.log(`  registry=${report.registry} current=${report.currentVersion} target=${report.targetVersion} entries=${report.entries}`)
      console.log(`  kinds: waiver=${report.byKind.waiver} compat-package=${report.byKind['compat-package']} migrator=${report.byKind.migrator} legacy-data-window=${report.byKind['legacy-data-window']} platform-exception=${report.byKind['platform-exception']}`)
      for (const r of reminders) console.log(`  REMINDER: ${r}`)
    }
    for (const c of cannotDecide) console.log(`  CANNOT-DECIDE: ${c}`)
    for (const v of violations) console.log(`  - [${v.code}] ${v.entry ? `${v.entry}: ` : ''}${v.message}`)
    console.log(`\n${exit === 0 ? 'PASS' : exit === 1 ? 'FAIL' : exit === 2 ? 'CANNOT-DECIDE' : 'CONTRACT ERROR'}`)
  }
  return exit
}

try {
  process.exit(main())
} catch (error) {
  console.error(`verify-expiry: harness error: ${error?.stack ?? error}`)
  process.exit(3)
}
