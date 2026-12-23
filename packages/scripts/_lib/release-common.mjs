/**
 * Shared helpers/constants for the Evolution 1.0 release gates (G08–G12) AND the 1.0
 * release contracts they enforce (18 §3.1 / §10, 10 §5.5/§6.12, DCR-BUILD-10).
 *
 * These gates never invent a PASS: missing dist/tag/registry/receipt/evidence => exit 2
 * (CANNOT-DECIDE / PENDING), present-but-wrong => exit 1 (FAIL), unreadable JSON / bad
 * harness invocation => exit 3 (CONTRACT). Fixtures live in the lab only; a fixture that
 * carries `rehearsal: true` is echoed as such in the report and is never a release record.
 */
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  ALL_ROWS, EXPORTS_WHITELIST, HOST_ROWS, ROW_NAMES, locateLayout, parseCli,
} from './gate-common.mjs'

export { parseCli }
// Canonical row plan re-exported from gate-common (single source; DCR-G5-1 renames the family
// approval row to `evolution-approval` while keeping all=12/host=8).
export { ALL_ROWS, HOST_ROWS, ROW_NAMES }
export const RELEASE_VERSION = '0.77.0'
export const RELEASE_SCOPE = '@lmzhen'
export const BASE_NAME = '@lmzhen/dsh-evolution'
export const FALLBACK_ENGINES = '^24.22.3 || >=26.13.1'
export const LOCALES = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']
/** Base package exports: the 16-key whitelist from gate-common (root ., ./runtime, 10 rows, ./client, ./migrate, ./locale/*.json, ./package.json). */
export const BASE_EXPORTS = EXPORTS_WHITELIST
export const PACKAGES = [
  { dir: 'evolution', name: '@lmzhen/dsh-evolution', bundle: false },
  { dir: 'evolution-all', name: '@lmzhen/dsh-evolution-all', bundle: true, rows: ALL_ROWS, bareRoots: 1 },
  { dir: 'evolution-host', name: '@lmzhen/dsh-evolution-host', bundle: true, rows: HOST_ROWS, bareRoots: 0 },
]
export const PACKAGE_NAMES = PACKAGES.map((p) => p.name)
export const EVIDENCE_ONLY_FILES = ['review-receipt.json', 'host-readings.json', 'release-evidence-rehearsal.json']
export const REVIEW_AXES = ['budget', 'structure', 'parity', 'platform-contract', 'migration', 'real-machine', 'release']
export const GATE_ROWS = [
  ['G01', 'verify-budget'], ['G02', 'verify-structure'], ['G03', 'verify-generated'], ['G04', 'verify-expiry'],
  ['G05', 'verify-platform-contract'], ['G06', 'verify-parity'], ['G07', 'verify-mutations'],
  ['G08', 'verify-release-artifacts'], ['G09', 'verify-published'], ['G10', 'verify-tag-evidence'],
  ['G11', 'verify-release-evidence'], ['G12', 'verify-review'],
]

/** 0.69.x family packages (old scope and old sibling names) are forbidden in 1.0 artifacts. */
export function isOldFamilyName(name) {
  if (typeof name !== 'string') return false
  if (/^@deepseek-ai\/dsh-evolution(?:-|$)/.test(name)) return true
  return name.startsWith('@lmzhen/dsh-evolution-') && !['@lmzhen/dsh-evolution-all', '@lmzhen/dsh-evolution-host'].includes(name)
}

export function sha256Hex(buf) {
  return createHash('sha256').update(buf).digest('hex')
}
export function sha256File(file) {
  return sha256Hex(readFileSync(file))
}
export function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}
export function isHex40(v) {
  return typeof v === 'string' && /^[0-9a-f]{40}$/.test(v)
}
export function isHex64(v) {
  return typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
}
export function normSha(v) {
  return typeof v === 'string' ? v.replace(/^sha256:/, '') : v
}
export function readJsonFile(file) {
  if (!existsSync(file)) return { ok: false, missing: true, error: 'file missing' }
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, 'utf8')) }
  } catch (err) {
    return { ok: false, missing: false, error: err.message }
  }
}

export function tarList(file) {
  const res = spawnSync('tar', ['-tzf', file], { encoding: 'utf8', timeout: 120000, maxBuffer: 64 * 1024 * 1024 })
  if (res.error || res.status !== 0) return { ok: false, entries: [], error: `${res.error?.message ?? ''} ${(res.stderr ?? '').trim()}`.trim() }
  return { ok: true, error: null, entries: (res.stdout ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean) }
}
export function tarExtract(file, dir) {
  const res = spawnSync('tar', ['-xzf', file, '-C', dir], { encoding: 'utf8', timeout: 120000 })
  return res.error || res.status !== 0 ? { ok: false, error: `${res.error?.message ?? ''} ${(res.stderr ?? '').trim()}`.trim() } : { ok: true, error: null }
}
export function withTempDir(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  try {
    return fn(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Minimal `files` glob matcher: `**` any segments, `*` one segment. */
export function globRe(pattern) {
  let out = '^'
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        out += pattern[i + 2] === '/' ? '(?:.*/)?' : '.*'
        i += pattern[i + 2] === '/' ? 2 : 1
      } else {
        out += '[^/]*'
      }
    } else {
      out += /[.+^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch
    }
  }
  return new RegExp(`${out}$`)
}

/** Package name in the release scope: `@lmzhen/dsh-evolution`, `-all`, `-host` only. */
export function expectedTarballName(name, version) {
  return `${name.replace(/^@/, '').replace(/\//g, '-')}-${version}.tgz`
}

/** Where `prepare-release` puts artifacts (18 §10: `<familyRoot>/dist`). */
export function resolveDist(root, explicit, extraCandidates = []) {
  if (explicit) {
    const abs = resolve(explicit)
    if (!existsSync(abs)) return { dist: null, manifestPath: null, cannotDecide: [`--dist directory does not exist: ${abs}`] }
    return { dist: abs, manifestPath: join(abs, 'manifest.json'), cannotDecide: [] }
  }
  const candidates = [...extraCandidates, join(root, 'packages', 'evolution', 'dist'), join(root, 'packages', 'dist'), join(root, 'dist')]
  for (const c of candidates) {
    if (existsSync(c) && existsSync(join(c, 'manifest.json'))) return { dist: c, manifestPath: join(c, 'manifest.json'), cannotDecide: [] }
  }
  return { dist: null, manifestPath: null, cannotDecide: [`no release dist artifacts found under ${root} (looked in packages/evolution/dist, packages/dist, dist); pass --dist <dir>; pre-release: run prepare-release in the overlay first`] }
}

export function readPlatformLine(root) {
  for (const p of [join(root, 'platform-line.json'), join(root, 'packages', 'evolution', 'platform-line.json')]) {
    const r = readJsonFile(p)
    if (r.ok && isPlainObject(r.value)) return { version: r.value.version, floor: r.value.floor, cohort: r.value.cohort, path: p }
  }
  return null
}

/** Expected runtime engines from the source manifest when present (DCR-BUILD-10), else the 1.0 constant. */
export function expectedEngines(root) {
  const layout = locateLayout(root)
  for (const p of [layout.packageRoot && join(layout.packageRoot, 'package.json'), join(root, 'packages', 'evolution', 'package.json')].filter(Boolean)) {
    const r = readJsonFile(p)
    if (r.ok && typeof r.value?.engines?.node === 'string') return { range: r.value.engines.node, source: p }
  }
  return { range: FALLBACK_ENGINES, source: 'constant' }
}

/** DCR-BUILD-10 engine range: `^24.22.3 || >=26.13.1` (subset parser: `||`, `^`, `>=`). */
export function satisfiesEngines(nodeVersion, range) {
  const num = (s) => String(s).trim().replace(/^v/, '').split('-')[0].split('.').map((x) => Number(x))
  const v = num(nodeVersion)
  if (v.length !== 3 || v.some((x) => Number.isNaN(x))) return false
  const cmp = (a, b) => (a[0] - b[0]) || (a[1] - b[1]) || (a[2] - b[2])
  return String(range).split('||').map((s) => s.trim()).filter(Boolean).some((part) => {
    if (part.startsWith('^')) return cmp(v, num(part.slice(1))) >= 0 && v[0] === num(part.slice(1))[0]
    if (part.startsWith('>=')) return cmp(v, num(part.slice(2))) >= 0
    if (part.startsWith('>')) return cmp(v, num(part.slice(1))) > 0
    return cmp(v, num(part)) === 0
  })
}

/** `node --json`/report emission shared by G08–G12 (prints human lines or the JSON report). */
export function finish(report, { jsonOut, wantJson, lines }) {
  if (jsonOut) {
    mkdirSync(resolve(jsonOut, '..'), { recursive: true })
    writeFileSync(resolve(jsonOut), `${JSON.stringify(report, null, 2)}\n`)
  }
  if (wantJson) console.log(JSON.stringify(report, null, 2))
  else {
    for (const l of lines) console.log(l)
    if (report.exit === 0) console.log('PASS')
    else if (report.exit === 1) console.log(`FAIL (${report.violations.length} violation(s))`)
    else if (report.exit === 2) console.log(`CANNOT-DECIDE (${report.cannotDecide.length}; pre-release/PENDING is never PASS)`)
    else console.log('CONTRACT ERROR')
  }
  return report.exit
}
export function listTarballs(dir, pattern = /\.tgz$/) {
  try {
    return readdirSync(dir).filter((f) => pattern.test(f)).sort()
  } catch {
    return []
  }
}

/** Git helper for G10 (no shell interpolation; returns {ok, out, err}). */
export function git(repo, args, opts = {}) {
  const res = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', timeout: opts.timeout ?? 30000, maxBuffer: 16 * 1024 * 1024 })
  const out = (res.stdout ?? '').trim()
  const err = (res.stderr ?? '').trim()
  return { ok: !res.error && res.status === 0, status: res.status, out, err: err || res.error?.message || '' }
}
