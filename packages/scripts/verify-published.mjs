#!/usr/bin/env node
/**
 * G09 verify-published — registry bytes = packed bytes; fresh registry profile all/host shape
 * (18 §3.1 / §10, 10 §6.12, DCR-BUILD-10). Post-publish gate; PRE-RELEASE IT NEVER FAKES A PASS.
 *
 * Registry (one of):
 *   --registry-dir <dir>   local npm-layout fixture: <dir>/<@scope/name>/<version>.json with
 *                          { name, version, dist: { tarball, sha256?/integrity?/shasum? } } and the
 *                          tarball path relative to the metadata file (offline tests / mirror).
 *   --registry-url <url>   live registry, e.g. https://registry.npmjs.org (fetches
 *                          <url>/<encoded-name>/<version> + dist.tarball; 10s timeout).
 *   neither                => CANNOT-DECIDE/PENDING (no publish is attempted by this gate).
 *   All 3 packages absent (404 / missing metadata) => CANNOT-DECIDE/PENDING (not published yet);
 *   some published + some absent => FAIL (broken partial publish); a published tarball whose
 *   sha256/size != the local packed dist tarball, or whose dist.integrity/shasum disagrees => FAIL.
 *
 * Fresh profile evidence: `--fresh-evidence <json>` or <dist>/fresh-profile.json /
 * <root>/dist/fresh-profile.json / <root>/evidence/fresh-profile.json. Missing => CANNOT-DECIDE.
 * Shape: { source:'registry', freshHome:true, version, packages:[3 names],
 *          all:{boot:'pass',rows:12,bareRoots:1,loadsClient:true,rowIds?},
 *          host:{boot:'pass',rows:8,bareRoots:0,loadsClient:false,rowIds?}, rehearsal? }
 * Rows missing / host loads client / old home (source != registry or freshHome false) => FAIL.
 *
 * Exit: 0 pass · 1 violation · 2 cannot-decide (unpublished/unreachable/no fresh evidence) · 3 harness.
 * Usage: node packages/scripts/verify-published.mjs [--root <tree>] [--dist <dir>] [--version 0.71.0]
 *        [--registry-url <url> | --registry-dir <dir>] [--fresh-evidence <json>] [--json] [--json-out <path>]
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  ALL_ROWS, HOST_ROWS, PACKAGES, PACKAGE_NAMES, RELEASE_VERSION, finish, isPlainObject, parseCli,
  readJsonFile, resolveDist, sha256File,
} from './_lib/release-common.mjs'

const USAGE = 'Usage: node packages/scripts/verify-published.mjs [--root <tree>] [--dist <dir>] [--version 0.71.0] [--registry-url <url> | --registry-dir <dir>] [--fresh-evidence <json>] [--json] [--json-out <path>]'
const FRESH_DEFAULT = ['fresh-profile.json', 'dist/fresh-profile.json', 'evidence/fresh-profile.json']

function rowsOf(part) {
  if (!isPlainObject(part)) return null
  if (Number.isInteger(part.rows)) return part.rows
  if (Array.isArray(part.rows)) return part.rows.length
  if (Array.isArray(part.rowIds)) return part.rowIds.length
  return null
}
function idsOf(part) {
  if (Array.isArray(part?.rowIds)) return part.rowIds
  if (Array.isArray(part?.rows)) return part.rows
  return null
}

function checkFresh(fresh, version, add, info) {
  if (!isPlainObject(fresh)) { add('FRESH_PROFILE', 'fresh', 'evidence is not an object'); return }
  info.rehearsal = fresh.rehearsal === true
  info.source = fresh.source ?? null
  info.freshHome = fresh.freshHome ?? null
  info.packages = fresh.packages ?? null
  if (fresh.source !== 'registry') add('FRESH_PROFILE_SOURCE', 'fresh', `source ${String(fresh.source)} != registry (old home/state cannot prove a fresh install)`)
  if (fresh.freshHome !== true) add('FRESH_PROFILE_SOURCE', 'fresh', 'freshHome must be true (old home masks missing rows)')
  if (fresh.version !== version) add('FRESH_PROFILE', 'fresh', `version ${String(fresh.version)} != ${version}`)
  if (JSON.stringify(fresh.packages) !== JSON.stringify(PACKAGE_NAMES)) add('FRESH_PROFILE_PACKAGES', 'fresh', `installed packages ${JSON.stringify(fresh.packages)} != released 3 ${JSON.stringify(PACKAGE_NAMES)}`)
  const all = fresh.all ?? {}
  const host = fresh.host ?? {}
  info.all = { boot: all.boot ?? null, rows: rowsOf(all), bareRoots: all.bareRoots ?? null, loadsClient: all.loadsClient ?? null }
  info.host = { boot: host.boot ?? null, rows: rowsOf(host), bareRoots: host.bareRoots ?? null, loadsClient: host.loadsClient ?? null }
  if (all.boot !== 'pass') add('FRESH_PROFILE_ALL', 'fresh.all', `all bundle boot ${String(all.boot)} != pass`)
  const allRows = rowsOf(all)
  if (allRows !== 12) add('FRESH_PROFILE_ALL', 'fresh.all', `all bundle rows ${String(allRows)} != 12 (all rows: 12)`)
  const allIds = idsOf(all)
  if (allIds && JSON.stringify(allIds) !== JSON.stringify(ALL_ROWS)) add('FRESH_PROFILE_ALL', 'fresh.all', `all rowIds ${allIds.join(',')} != ${ALL_ROWS.join(',')}`)
  if (all.bareRoots !== 1) add('FRESH_PROFILE_ALL', 'fresh.all', `all bundle bare root rows ${String(all.bareRoots)} != 1`)
  if (all.loadsClient !== true) add('FRESH_PROFILE_ALL', 'fresh.all', 'all bundle must load the client (ui row)')
  if (host.boot !== 'pass') add('FRESH_PROFILE_HOST', 'fresh.host', `host bundle boot ${String(host.boot)} != pass`)
  const hostRows = rowsOf(host)
  if (hostRows !== 8) add('FRESH_PROFILE_HOST', 'fresh.host', `host bundle rows ${String(hostRows)} != 8 (host rows: 8)`)
  const hostIds = idsOf(host)
  if (hostIds && JSON.stringify(hostIds) !== JSON.stringify(HOST_ROWS)) add('FRESH_PROFILE_HOST', 'fresh.host', `host rowIds ${hostIds.join(',')} != ${HOST_ROWS.join(',')}`)
  if (host.bareRoots !== 0) add('FRESH_PROFILE_HOST', 'fresh.host', `host bundle bare root rows ${String(host.bareRoots)} != 0`)
  if (host.loadsClient !== false) add('FRESH_PROFILE_HOST_CLIENT', 'fresh.host', `host bundle loadsClient ${String(host.loadsClient)} != false (host must not load the client)`)
}

async function fetchRegistry(base, name, version) {
  const url = `${base.replace(/\/+$/, '')}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`
  let res
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { accept: 'application/json' } })
  } catch (err) {
    return { status: 'unreachable', detail: `${err?.name ?? 'fetch'}: ${err?.message ?? err}` }
  }
  if (res.status === 404) return { status: 'absent', detail: 'HTTP 404 not published' }
  if (!res.ok) return { status: 'unreachable', detail: `HTTP ${res.status} from ${url}` }
  let meta
  try { meta = await res.json() } catch (err) { return { status: 'unreachable', detail: `registry metadata invalid JSON: ${err.message}` } }
  return { status: 'published', meta }
}
async function fetchTarball(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) })
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` }
    return { ok: true, bytes: Buffer.from(await res.arrayBuffer()) }
  } catch (err) {
    return { ok: false, error: `${err?.name ?? 'fetch'}: ${err?.message ?? err}` }
  }
}

async function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log(USAGE)
    return 0
  }
  const root = resolve(values.root ?? process.cwd())
  const version = values.version ?? RELEASE_VERSION
  if (version !== RELEASE_VERSION) {
    console.error(`verify-published: CONTRACT ERROR: this gate certifies the ${RELEASE_VERSION} release only; --version ${version} not supported`)
    return 3
  }
  const violations = []
  const cannotDecide = []
  const add = (code, where, message) => violations.push({ code, where, message })
  const report = {
    schemaVersion: 1, gate: 'verify-published', root, version, dist: null,
    registry: { mode: 'none', source: null, packages: [] },
    fresh: { path: null, found: false, rehearsal: false, source: null, freshHome: null, packages: null, all: null, host: null },
    violations, cannotDecide, exit: 0,
  }
  const lines = []

  // 1) local packed bytes to compare against.
  const di = resolveDist(root, values.dist)
  report.dist = di.dist ?? null
  const expected = new Map()
  if (!di.dist) cannotDecide.push(...di.cannotDecide)
  else {
    const mr = readJsonFile(di.manifestPath)
    if (!mr.ok) {
      if (mr.missing) cannotDecide.push(`dist manifest.json missing in ${di.dist}: cannot compare registry bytes to packed bytes`)
      else add('DIST_MANIFEST', di.manifestPath, `unreadable manifest: ${mr.error}`)
    } else {
      for (const p of PACKAGES) {
        const e = (Array.isArray(mr.value?.packages) ? mr.value.packages : []).find((x) => x?.name === p.name)
        const tarball = e?.tarball
        if (!e || !tarball) { cannotDecide.push(`dist manifest has no entry for ${p.name}: cannot compare packed bytes`); continue }
        const tarPath = join(di.dist, tarball)
        if (!existsSync(tarPath)) { cannotDecide.push(`dist tarball missing: ${tarPath}`); continue }
        const actual = sha256File(tarPath)
        const bytes = readFileSync(tarPath).length
        if (!e.sha256 || e.sha256 !== actual) add('DIST_TARBALL', p.name, `local dist tarball sha256 ${actual} != manifest ${String(e.sha256)}`)
        expected.set(p.name, { tarball, sha256: actual, bytes, manifestSha256: e.sha256 ?? null })
      }
    }
  }

  // 2) registry: never query by default; a missing registry input is PENDING, not PASS.
  const regDir = values['registry-dir'] ? resolve(values['registry-dir']) : null
  const regUrl = values['registry-url'] ? String(values['registry-url']) : null
  if (!regDir && !regUrl) cannotDecide.push(`registry not queried: pass --registry-dir <fixture> (lab) or --registry-url <url> after publish; pre-release: ${RELEASE_VERSION} is not published yet`)
  else if (regDir && !existsSync(regDir)) cannotDecide.push(`--registry-dir does not exist: ${regDir}`)
  else {
    report.registry.mode = regDir ? 'fixture-dir' : 'http'
    report.registry.source = regDir ?? regUrl
    let published = 0
    let absent = 0
    let unreachable = 0
    for (const pkg of PACKAGES) {
      const row = { name: pkg.name, status: 'unknown', detail: null, tarball: null, bytes: null, sha256: null, expectedSha256: expected.get(pkg.name)?.sha256 ?? null, matches: null, metadataChecks: [] }
      report.registry.packages.push(row)
      let meta = null
      if (regDir) {
        const metaPath = join(regDir, pkg.name, `${version}.json`)
        const m = readJsonFile(metaPath)
        if (!m.ok) {
          if (m.missing) { row.status = 'absent'; row.detail = `no metadata at ${metaPath}`; absent += 1; continue }
          add('REGISTRY_METADATA', pkg.name, `unreadable metadata ${metaPath}: ${m.error}`)
          row.status = 'invalid'
          continue
        }
        meta = m.value
        row.tarball = typeof meta?.dist?.tarball === 'string' ? resolve(dirname(metaPath), meta.dist.tarball) : null
      } else {
        const r = await fetchRegistry(regUrl, pkg.name, version)
        if (r.status !== 'published') {
          row.status = r.status
          row.detail = r.detail
          if (r.status === 'absent') absent += 1
          else unreachable += 1
          continue
        }
        meta = r.meta
        row.tarball = typeof meta?.dist?.tarball === 'string' ? meta.dist.tarball : null
      }
      if (!meta || typeof meta.dist?.tarball !== 'string') { add('REGISTRY_METADATA', pkg.name, 'metadata has no dist.tarball'); row.status = 'invalid'; continue }
      row.status = 'published'
      published += 1
      if (meta.name !== pkg.name) add('REGISTRY_METADATA', pkg.name, `metadata name ${String(meta.name)} != ${pkg.name}`)
      if (meta.version !== version) add('REGISTRY_METADATA', pkg.name, `metadata version ${String(meta.version)} != ${version}`)
      let bytes = null
      if (regDir) {
        if (!existsSync(row.tarball)) { add('PUBLISHED_TARBALL_MISSING', pkg.name, `published tarball missing: ${row.tarball}`); row.matches = false; continue }
        bytes = readFileSync(row.tarball)
      } else {
        const f = await fetchTarball(row.tarball)
        if (!f.ok) { add('PUBLISHED_TARBALL_UNREACHABLE', pkg.name, `tarball download failed: ${f.error}`); row.matches = false; continue }
        bytes = f.bytes
      }
      row.bytes = bytes.length
      row.sha256 = createHash('sha256').update(bytes).digest('hex')
      const exp = expected.get(pkg.name)
      row.matches = Boolean(exp && exp.sha256 === row.sha256 && exp.bytes === row.bytes)
      if (exp && exp.sha256 !== row.sha256) add('PUBLISHED_BYTES_MISMATCH', pkg.name, `registry tarball sha256 ${row.sha256} != packed sha256 ${exp.sha256}`)
      if (exp && exp.bytes !== row.bytes) add('PUBLISHED_BYTES_MISMATCH', pkg.name, `registry tarball bytes ${row.bytes} != packed bytes ${exp.bytes}`)
      const d = meta.dist ?? {}
      if (typeof d.sha256 === 'string') {
        const ok = d.sha256.replace(/^sha256:/, '') === row.sha256
        row.metadataChecks.push({ field: 'dist.sha256', ok })
        if (!ok) add('PUBLISHED_METADATA_SHA', pkg.name, `dist.sha256 ${d.sha256} != computed ${row.sha256}`)
      }
      if (typeof d.integrity === 'string') {
        const [algo, b64] = d.integrity.split('-')
        let ok = false
        if (algo === 'sha512' && b64) ok = createHash('sha512').update(bytes).digest('base64') === b64
        else if (algo === 'sha256' && b64) ok = createHash('sha256').update(bytes).digest('base64') === b64
        row.metadataChecks.push({ field: 'dist.integrity', ok })
        if (!ok) add('PUBLISHED_INTEGRITY', pkg.name, `dist.integrity ${d.integrity} does not match downloaded bytes`)
      }
      if (typeof d.shasum === 'string') {
        const ok = createHash('sha1').update(bytes).digest('hex') === d.shasum
        row.metadataChecks.push({ field: 'dist.shasum', ok })
        if (!ok) add('PUBLISHED_INTEGRITY', pkg.name, `dist.shasum ${d.shasum} does not match downloaded bytes`)
      }
    }
    if (unreachable > 0) cannotDecide.push(`registry unreachable for ${unreachable} package(s): ${report.registry.packages.filter((p) => p.status === 'unreachable').map((p) => `${p.name} (${p.detail})`).join('; ')}`)
    else if (published === 0 && absent === PACKAGES.length) cannotDecide.push(`none of the 3 packages is published at ${version} (${report.registry.mode}: ${report.registry.source}); pre-release PENDING — rerun after publish`)
    else if (absent > 0) {
      for (const p of report.registry.packages.filter((x) => x.status === 'absent')) add('PUBLISHED_MISSING', p.name, `not published while other package(s) are: ${p.detail ?? '404'}`)
    }
  }

  // 3) fresh registry profile evidence.
  const freshPath = values['fresh-evidence'] ? resolve(values['fresh-evidence'])
    : FRESH_DEFAULT.map((rel) => (rel.startsWith('dist/') || rel.startsWith('evidence/') ? join(root, rel) : join(di.dist ?? join(root, 'dist'), rel))).find((p) => existsSync(p)) ?? null
  report.fresh.path = freshPath
  if (!freshPath || !existsSync(freshPath)) cannotDecide.push(`fresh registry profile evidence missing: pass --fresh-evidence <json> (or provide <dist>/fresh-profile.json); pre-release: fresh-profile run happens post-publish`)
  else {
    report.fresh.found = true
    const fr = readJsonFile(freshPath)
    if (!fr.ok) add('FRESH_PROFILE', freshPath, `unreadable JSON: ${fr.error}`)
    else checkFresh(fr.value, version, add, report.fresh)
  }

  report.exit = violations.length > 0 ? 1 : cannotDecide.length > 0 ? 2 : 0
  lines.push(`verify-published root=${root} version=${version} dist=${di.dist ?? '(none)'} registry=${report.registry.mode}${report.registry.source ? `:${report.registry.source}` : ''}`)
  for (const p of report.registry.packages) lines.push(`  registry ${p.name}: status=${p.status} bytes=${p.bytes ?? '-'} sha256=${p.sha256 ? `${p.sha256.slice(0, 12)}…` : '-'} matches=${p.matches ?? '-'}${p.detail ? ` (${p.detail})` : ''}`)
  if (report.fresh.found) lines.push(`  fresh profile: path=${freshPath}${report.fresh.rehearsal ? ' [REHEARSAL FIXTURE]' : ''} source=${report.fresh.source} freshHome=${report.fresh.freshHome} all=${report.fresh.all?.rows ?? '?'} rows/host=${report.fresh.host?.rows ?? '?'} rows/hostLoadsClient=${report.fresh.host?.loadsClient}`)
  for (const c of cannotDecide) lines.push(`  cannot-decide: ${c}`)
  for (const v of violations) lines.push(`  - [${v.code}] ${v.where}: ${v.message}`)
  return finish(report, { jsonOut: values['json-out'], wantJson: flags.has('json'), lines })
}

main().then((code) => process.exit(code), (err) => { console.error(`verify-published: harness error: ${err?.stack ?? err}`); process.exit(3) })
