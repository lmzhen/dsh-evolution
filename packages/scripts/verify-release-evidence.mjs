#!/usr/bin/env node
/**
 * G11 verify-release-evidence — release-evidence schema v2 is complete, internally consistent,
 * and bound to the packed artifacts (18 §3.1 / §10.2, 10 §6.12, DCR-BUILD-10).
 *
 * The evidence document is never its own witness: it must carry the 12-row gate ledger (each
 * {verdict:'pass', exit:0, evidence:<ref>}), parity 0 blocked/0 unmapped, migration dry-run/commit/
 * rollback/counts/hash, fresh registry profile, Web (mandatory) + desktop real-machine records,
 * tag/measured-commit binding, and an independent 7-axis review. With
 * `--dist` its 3 package sha256/bytes are recomputed from the actual tarballs and compared to both
 * manifest.json and the evidence; no dist => package binding cannot be verified => PENDING.
 *
 * DCR-G6-1 (user 2026-11-18 acceptance): only the Web (npm) real upgrade/verification is required;
 * desktop upgrade/migration/restart verification is NOT required. `realMachine.web` must be
 * `result:'pass'` + nodeVersion + non-empty artifacts[] + engines satisfied. `realMachine.desktop`
 * is accepted as: (a) `result:'pass'` — validated exactly like Web; or (b) an explicit
 * `result:'waived'` entry with a non-empty `reason` and `scope` (or the reason) pointing at the
 * user Web-only criterion — reported as `desktop: waived` (no desktop pass is invented/cleared);
 * `result:'fail'` or any other value is FAIL; a missing desktop entry is FAIL — a waiver must be
 * registered explicitly, never silently omitted.
 *
 * `rehearsal: true` marks a lab fixture: shape is validated and the report echoes [REHEARSAL
 * FIXTURE]; it is never a real release record. Missing evidence => exit 2 (CANNOT-DECIDE).
 *
 * Exit: 0 pass · 1 violation · 2 cannot-decide · 3 contract (unreadable JSON / harness).
 * Usage: node packages/scripts/verify-release-evidence.mjs [--root <tree>] [--evidence <json>]
 *        [--dist <dir>] [--tag v0.73.0] [--json] [--json-out <path>]
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  GATE_ROWS, PACKAGES, PACKAGE_NAMES, RELEASE_VERSION, REVIEW_AXES, expectedEngines, finish,
  isHex40, isHex64, isPlainObject, normSha, parseCli, readJsonFile, resolveDist, satisfiesEngines, sha256File,
} from './_lib/release-common.mjs'

const USAGE = 'Usage: node packages/scripts/verify-release-evidence.mjs [--root <tree>] [--evidence <json>] [--dist <dir>] [--tag v0.73.0] [--json] [--json-out <path>]'
const GATE_NAMES = GATE_ROWS.map(([, n]) => n)
const MIGRATION_BOOLS = ['dryRun', 'commit', 'rollback', 'countsMatch', 'hashMatch', 'unresolvedExplicit']
const MIGRATION_FIELDS = [...MIGRATION_BOOLS, 'reportPath']
/** DCR-G6-1: a desktop waiver must point at the user's Web-only acceptance scope. */
const DESKTOP_WAIVER_SCOPE_RE = /web[- ]?only|仅\s*web|仅.*web\s*端|只要求.*web|web\s*端.*(?:真实|升级|验证)|DCR-G6-1/i

function resolveGateKey(key) {
  const hit = GATE_ROWS.find(([id, name]) => id === key || name === key)
  return hit ? hit[1] : null
}

function checkLedger(ledger, add, report) {
  const rows = new Map()
  const put = (key, row, where) => {
    if (!key) { add('EVIDENCE_GATE_UNKNOWN', where, `ledger row ${where} is not one of the 12 registered gates`); return }
    if (rows.has(key)) { add('EVIDENCE_GATE_DUPLICATE', key, 'gate row appears more than once in the ledger'); return }
    rows.set(key, row)
  }
  if (Array.isArray(ledger)) {
    for (const [i, row] of ledger.entries()) {
      const raw = isPlainObject(row) ? (row.id ?? row.gate ?? row.name) : null
      put(typeof raw === 'string' ? resolveGateKey(raw) : null, row, typeof raw === 'string' ? raw : `index ${i}`)
    }
  } else if (isPlainObject(ledger)) {
    for (const [k, row] of Object.entries(ledger)) {
      put(resolveGateKey(isPlainObject(row) && typeof (row.id ?? row.gate) === 'string' ? (row.id ?? row.gate) : k), row, k)
    }
  } else add('EVIDENCE_FIELDS', 'evidence', 'gateLedger missing or not an object/array')
  for (const name of GATE_NAMES) {
    const row = rows.get(name)
    if (row === undefined) { add('EVIDENCE_GATE_MISSING', name, 'gate row missing from the release ledger'); continue }
    if (!isPlainObject(row)) { add('EVIDENCE_GATE_NOT_GREEN', name, 'gate row is not an object'); continue }
    if (row.verdict !== 'pass') add('EVIDENCE_GATE_NOT_GREEN', name, `gate row verdict ${String(row.verdict)} (cannot-decide is never green)`)
    if (row.exit !== 0) add('EVIDENCE_GATE_NOT_GREEN', name, `gate row exit ${String(row.exit)} != 0`)
    if (typeof row.evidence !== 'string' || row.evidence.trim() === '') add('EVIDENCE_GATE_NO_EVIDENCE', name, 'gate row has no evidence ref')
  }
  for (const name of GATE_NAMES) {
    const row = rows.get(name)
    report.ledger.push({ gate: name, verdict: isPlainObject(row) ? row.verdict ?? null : null, exit: isPlainObject(row) ? row.exit ?? null : null, evidence: isPlainObject(row) ? row.evidence ?? null : null })
  }
}

function checkEvidence(ev, ctx, add, report) {
  const { tag, engines } = ctx
  if (ev.schemaVersion !== 2) add('EVIDENCE_SCHEMA', 'evidence', `schemaVersion ${String(ev.schemaVersion)} != 2`)
  if (ev.version !== RELEASE_VERSION) add('EVIDENCE_VERSION', 'evidence', `version ${String(ev.version)} != ${RELEASE_VERSION}`)
  if (ev.tag !== tag) add('TAG_EVIDENCE', 'evidence', `tag ${String(ev.tag)} != ${tag}`)
  if (!isHex40(ev.measuredCommit)) add('TAG_EVIDENCE', 'evidence', `measuredCommit ${String(ev.measuredCommit)} is not a 40-hex commit`)
  if (!isHex40(ev.tagCommit)) add('TAG_EVIDENCE', 'evidence', `tagCommit ${String(ev.tagCommit)} is not a 40-hex commit`)
  if (isHex40(ev.measuredCommit) && ev.tagCommit === ev.measuredCommit) add('TAG_EVIDENCE', 'evidence', 'tag must point at a commit after the measured commit (tag cannot be its own fixed point)')
  if (ev.evidenceOnlyDiff !== true) add('TAG_EVIDENCE', 'evidence', 'only the evidence files may differ between measured commit and tag (evidenceOnlyDiff must be true)')
  if (typeof ev.engines !== 'string' || ev.engines.trim() === '') add('ENGINES_EVIDENCE', 'evidence', 'engines range missing')
  else if (ev.engines !== engines.range) add('ENGINES_EVIDENCE', 'evidence', `evidence engines ${ev.engines} != source engines ${engines.range} (${engines.source})`)
  if (!Array.isArray(ev.authors) || ev.authors.length === 0 || ev.authors.some((a) => typeof a !== 'string' || !a.trim())) add('EVIDENCE_FIELDS', 'evidence', 'authors[] (non-empty names) missing')
  // packages: exactly 3, bound to manifest + recomputed tarballs when dist is available.
  const pkgs = Array.isArray(ev.packages) ? ev.packages : []
  if (pkgs.length !== PACKAGES.length || pkgs.some((p) => !PACKAGE_NAMES.includes(p?.name))) add('EVIDENCE_PACKAGES', 'evidence', `expected exactly the 3 packages ${PACKAGE_NAMES.join(', ')}; got ${pkgs.map((p) => p?.name).join(', ')}`)
  for (const pkg of PACKAGES) {
    const p = pkgs.find((x) => x?.name === pkg.name)
    const row = { name: pkg.name, sha256: p ? normSha(p.tarballSha256) ?? null : null, bytes: p?.tarballBytes ?? null, bound: null, actualSha256: null }
    report.packages.push(row)
    if (!p) continue
    if (!isHex64(normSha(p.tarballSha256))) add('EVIDENCE_PACKAGES', pkg.name, `tarballSha256 ${String(p.tarballSha256)} is not 64 hex`)
    if (!Number.isInteger(p.tarballBytes) || p.tarballBytes <= 0) add('EVIDENCE_PACKAGES', pkg.name, `tarballBytes ${String(p.tarballBytes)} is not a positive integer`)
    if (p.version !== undefined && p.version !== RELEASE_VERSION) add('EVIDENCE_PACKAGES', pkg.name, `package version ${String(p.version)} != ${RELEASE_VERSION}`)
    const mp = ctx.manifestPackages?.get(pkg.name)
    if (ctx.distAvailable) {
      if (!mp) { row.bound = false; add('EVIDENCE_PACKAGES_BINDING', pkg.name, 'package missing from dist manifest'); continue }
      if (!ctx.actualTarballs.has(pkg.name)) { row.bound = false; add('EVIDENCE_PACKAGES_BINDING', pkg.name, 'dist tarball missing: cannot recompute sha256'); continue }
      const actual = ctx.actualTarballs.get(pkg.name)
      row.actualSha256 = actual.sha256
      const ok = normSha(p.tarballSha256) === actual.sha256 && p.tarballBytes === actual.bytes && normSha(mp.sha256) === actual.sha256 && mp.size === actual.bytes
      row.bound = ok
      if (!ok) add('EVIDENCE_PACKAGES_BINDING', pkg.name, `evidence ${String(p.tarballSha256).slice(0, 12)}…/${String(p.tarballBytes)}B vs actual ${actual.sha256.slice(0, 12)}…/${actual.bytes}B vs manifest ${String(mp.sha256).slice(0, 12)}…/${String(mp.size)}B`)
    }
  }
  // 12-row ledger.
  checkLedger(ev.gateLedger, add, report)
  // parity.
  const parity = ev.parity ?? {}
  if (!parity.assertionsSha || typeof parity.assertionsSha !== 'string') add('PARITY_NOT_GREEN', 'parity', 'assertionsSha missing')
  if (!Number.isInteger(parity.total) || parity.total <= 0) add('PARITY_NOT_GREEN', 'parity', `total ${String(parity.total)} is not a positive integer`)
  if (parity.passed !== parity.total) add('PARITY_NOT_GREEN', 'parity', `parity ${String(parity.passed)}/${String(parity.total)} assertions passed`)
  if (parity.blocked !== 0) add('PARITY_NOT_GREEN', 'parity', `parity has ${String(parity.blocked)} blocked assertions (unmapped item blocks release)`)
  if (parity.deletionsUnmapped !== 0) add('PARITY_NOT_GREEN', 'parity', `parity reports ${String(parity.deletionsUnmapped)} unmapped deletions`)
  if (['implemented', 'equivalent', 'deleted'].every((k) => Number.isInteger(parity[k])) && parity.implemented + parity.equivalent + parity.deleted !== parity.total) add('PARITY_NOT_GREEN', 'parity', `implemented+equivalent+deleted ${parity.implemented + parity.equivalent + parity.deleted} != total ${parity.total}`)
  report.parity = { assertionsSha: parity.assertionsSha ?? null, total: parity.total ?? null, passed: parity.passed ?? null, blocked: parity.blocked ?? null, deletionsUnmapped: parity.deletionsUnmapped ?? null }
  // migration: dry-run + commit + rollback + report + counts/hash/unresolved.
  const mig = ev.migration ?? {}
  if (!isPlainObject(mig)) add('MIGRATION_EVIDENCE', 'migration', 'migration section is not an object')
  else {
    for (const k of MIGRATION_FIELDS) {
      if (mig[k] === undefined || mig[k] === null || mig[k] === '') add('MIGRATION_EVIDENCE', 'migration', `migration.${k} missing`)
      else if (MIGRATION_BOOLS.includes(k) && mig[k] !== true) add('MIGRATION_EVIDENCE', 'migration', `migration.${k} is ${String(mig[k])}, expected true`)
    }
    if (typeof mig.reportPath === 'string' && mig.reportPath.trim() === '') add('MIGRATION_EVIDENCE', 'migration', 'migration.reportPath is empty')
  }
  report.migration = isPlainObject(mig) ? Object.fromEntries(MIGRATION_FIELDS.map((k) => [k, mig[k] ?? null])) : null
  // fresh registry profile.
  const fresh = ev.freshProfile ?? {}
  if (!isPlainObject(fresh)) add('FRESH_PROFILE_EVIDENCE', 'freshProfile', 'freshProfile is not an object')
  else {
    if (fresh.source !== 'registry') add('FRESH_PROFILE_EVIDENCE', 'freshProfile', `source ${String(fresh.source)} != registry`)
    if (fresh.freshHome !== true) add('FRESH_PROFILE_EVIDENCE', 'freshProfile', 'freshHome must be true')
    if (JSON.stringify(fresh.packages) !== JSON.stringify(PACKAGE_NAMES)) add('FRESH_PROFILE_EVIDENCE', 'freshProfile', `packages ${JSON.stringify(fresh.packages)} != released 3`)
    if (fresh.allBoot !== 'pass') add('FRESH_PROFILE_EVIDENCE', 'freshProfile', `allBoot ${String(fresh.allBoot)} != pass`)
    if (fresh.hostBoot !== 'pass') add('FRESH_PROFILE_EVIDENCE', 'freshProfile', `hostBoot ${String(fresh.hostBoot)} != pass`)
    if (fresh.hostLoadsClient !== false) add('FRESH_PROFILE_EVIDENCE', 'freshProfile', 'hostLoadsClient must be false (host must not load the client)')
    if (fresh.allRows !== undefined && fresh.allRows !== 12) add('FRESH_PROFILE_EVIDENCE', 'freshProfile', `allRows ${String(fresh.allRows)} != 12`)
    if (fresh.hostRows !== undefined && fresh.hostRows !== 8) add('FRESH_PROFILE_EVIDENCE', 'freshProfile', `hostRows ${String(fresh.hostRows)} != 8`)
    if (fresh.allBareRoots !== undefined && fresh.allBareRoots !== 1) add('FRESH_PROFILE_EVIDENCE', 'freshProfile', `allBareRoots ${String(fresh.allBareRoots)} != 1`)
    if (fresh.hostBareRoots !== undefined && fresh.hostBareRoots !== 0) add('FRESH_PROFILE_EVIDENCE', 'freshProfile', `hostBareRoots ${String(fresh.hostBareRoots)} != 0`)
  }
  report.freshProfile = isPlainObject(fresh) ? { source: fresh.source ?? null, freshHome: fresh.freshHome ?? null, packages: fresh.packages ?? null, allBoot: fresh.allBoot ?? null, hostBoot: fresh.hostBoot ?? null, hostLoadsClient: fresh.hostLoadsClient ?? null } : null
  // realMachine (DCR-G6-1): web is mandatory; desktop is pass OR an explicit registered waiver.
  const real = ev.realMachine ?? {}
  const desktop = real.desktop
  const desktopReport = { result: null, waived: false, reason: null, scope: null, nodeVersion: null, artifacts: null }
  if (!isPlainObject(desktop)) add('REAL_MACHINE_EVIDENCE', 'desktop', 'desktop real-machine evidence missing (DCR-G6-1: register an explicit {result:"waived", reason, scope} entry instead of omitting it)')
  else if (desktop.result === 'waived') {
    const reason = typeof desktop.reason === 'string' ? desktop.reason.trim() : ''
    const scope = typeof desktop.scope === 'string' ? desktop.scope.trim() : ''
    if (reason === '') add('REAL_MACHINE_WAIVER', 'desktop', 'desktop waiver needs a non-empty reason (DCR-G6-1: user Web-only acceptance criterion)')
    if (!DESKTOP_WAIVER_SCOPE_RE.test(scope) && !DESKTOP_WAIVER_SCOPE_RE.test(reason)) add('REAL_MACHINE_WAIVER', 'desktop', 'desktop waiver must point at the user Web-only scope: set scope to a Web-only value (e.g. "user-2026-11-18-web-only") or state it in reason (DCR-G6-1)')
    desktopReport.result = 'waived'
    desktopReport.waived = true
    desktopReport.reason = reason || null
    desktopReport.scope = scope || null
  } else if (desktop.result === 'pass') {
    desktopReport.result = 'pass'
    desktopReport.nodeVersion = desktop.nodeVersion ?? null
    desktopReport.artifacts = Array.isArray(desktop.artifacts) ? desktop.artifacts.length : null
    if (typeof desktop.nodeVersion !== 'string' || desktop.nodeVersion.trim() === '') add('REAL_MACHINE_EVIDENCE', 'desktop', 'desktop needs nodeVersion')
    if (!Array.isArray(desktop.artifacts) || desktop.artifacts.length === 0 || desktop.artifacts.some((a) => typeof a !== 'string' || !a.trim())) add('REAL_MACHINE_EVIDENCE', 'desktop', 'desktop needs non-empty artifacts[] (boot log / screenshots / API round-trips)')
    if (typeof desktop.nodeVersion === 'string' && typeof ev.engines === 'string' && ev.engines.trim() !== '' && !satisfiesEngines(desktop.nodeVersion, ev.engines)) add('ENGINES_EVIDENCE', 'desktop', `desktop node ${desktop.nodeVersion} does not satisfy engines ${ev.engines}`)
  } else add('REAL_MACHINE_EVIDENCE', 'desktop', `desktop real-machine result ${String(desktop.result)} (only "pass" or a registered "waived" with reason+scope is accepted; DCR-G6-1)`)
  const web = real.web
  if (!isPlainObject(web)) add('REAL_MACHINE_EVIDENCE', 'web', 'web real-machine evidence missing (web is mandatory under DCR-G6-1)')
  else {
    if (web.result !== 'pass') add('REAL_MACHINE_EVIDENCE', 'web', `web real-machine result ${String(web.result)} (web is mandatory under DCR-G6-1)`)
    if (typeof web.nodeVersion !== 'string' || web.nodeVersion.trim() === '') add('REAL_MACHINE_EVIDENCE', 'web', 'web needs nodeVersion')
    if (!Array.isArray(web.artifacts) || web.artifacts.length === 0 || web.artifacts.some((a) => typeof a !== 'string' || !a.trim())) add('REAL_MACHINE_EVIDENCE', 'web', 'web needs non-empty artifacts[] (boot log / screenshots / API round-trips)')
    if (typeof web.nodeVersion === 'string' && typeof ev.engines === 'string' && ev.engines.trim() !== '' && !satisfiesEngines(web.nodeVersion, ev.engines)) add('ENGINES_EVIDENCE', 'web', `web node ${web.nodeVersion} does not satisfy engines ${ev.engines}`)
  }
  report.realMachine = {
    desktop: desktopReport,
    web: isPlainObject(web) ? { result: web.result ?? null, nodeVersion: web.nodeVersion ?? null, artifacts: Array.isArray(web.artifacts) ? web.artifacts.length : null } : null,
  }
  // independent review record (separate record shape is G12's job).
  const rv = ev.review ?? {}
  if (!isPlainObject(rv)) add('EVIDENCE_FIELDS', 'review', 'review section missing or not an object')
  else {
    if (typeof rv.reviewer !== 'string' || rv.reviewer.trim() === '') add('REVIEW_NOT_INDEPENDENT', 'review', 'review.reviewer missing')
    if (rv.independent !== true) add('REVIEW_NOT_INDEPENDENT', 'review', 'review.independent must be true')
    if (typeof rv.reviewer === 'string' && ((Array.isArray(ev.authors) && ev.authors.includes(rv.reviewer)) || (Array.isArray(rv.authors) && rv.authors.includes(rv.reviewer)))) add('REVIEW_NOT_INDEPENDENT', 'review', `reviewer ${rv.reviewer} is an author`)
    if (rv.verdict !== 'pass') add('REVIEW_NOT_PASS', 'review', `independent review verdict ${String(rv.verdict)}`)
    const covers = Array.isArray(rv.covers) ? rv.covers : []
    const missingAxes = REVIEW_AXES.filter((a) => !covers.includes(a))
    if (missingAxes.length > 0) add('REVIEW_SCOPE', 'review', `independent review misses axes: ${missingAxes.join(', ')}`)
  }
  report.review = isPlainObject(rv) ? rv : null
}

function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log(USAGE)
    return 0
  }
  const root = resolve(values.root ?? process.cwd())
  const tag = values.tag ?? 'v' + RELEASE_VERSION
  const violations = []
  const cannotDecide = []
  const add = (code, where, message) => violations.push({ code, where, message })
  const engines = expectedEngines(root)
  const di = resolveDist(root, values.dist)
  const evidencePath = values.evidence
    ? resolve(values.evidence)
    : [di.dist ? join(di.dist, 'release-evidence.json') : null, join(root, 'dist', 'release-evidence.json'), join(root, 'evidence', 'release-evidence.json'), join(root, 'release-evidence.json')].filter(Boolean).find((p) => existsSync(p)) ?? null
  const report = {
    schemaVersion: 1, gate: 'verify-release-evidence', root, evidence: evidencePath, rehearsal: false, isReleaseRecord: false,
    tag, version: RELEASE_VERSION, dist: di.dist ?? null, distAvailable: false, actualTarballs: [], packages: [], ledger: [],
    parity: null, migration: null, freshProfile: null, realMachine: null, review: null,
    violations, cannotDecide, contract: null, exit: 0,
  }
  const lines = []

  // dist binding: evidence is never its own witness; missing dist => cannot verify binding.
  let manifestPackages = null
  const actualTarballs = new Map()
  if (values.dist && !di.dist) cannotDecide.push(...di.cannotDecide)
  else if (!di.dist) cannotDecide.push(`no release dist artifacts found to bind evidence packages against (pass --dist <dir>); pre-release PENDING — evidence alone is not self-witnessing`)
  else {
    const mr = readJsonFile(di.manifestPath)
    if (!mr.ok) cannotDecide.push(mr.missing ? `dist manifest.json missing in ${di.dist}: cannot bind evidence packages` : `manifest unreadable: ${mr.error}`)
    else {
      manifestPackages = new Map()
      for (const p of Array.isArray(mr.value?.packages) ? mr.value.packages : []) if (p?.name) manifestPackages.set(p.name, p)
      for (const pkg of PACKAGES) {
        const e = manifestPackages.get(pkg.name)
        if (!e?.tarball || !existsSync(join(di.dist, e.tarball))) { cannotDecide.push(`dist tarball missing for ${pkg.name}: cannot recompute packed bytes`); continue }
        actualTarballs.set(pkg.name, { sha256: sha256File(join(di.dist, e.tarball)), bytes: readFileSync(join(di.dist, e.tarball)).length })
      }
      report.distAvailable = actualTarballs.size === PACKAGES.length
      if (report.distAvailable) report.actualTarballs = PACKAGES.map((p) => ({ name: p.name, ...actualTarballs.get(p.name) }))
    }
  }

  // evidence itself: missing => PENDING; unreadable => contract; present-but-invalid => FAIL.
  if (!evidencePath || !existsSync(evidencePath)) cannotDecide.push(`release evidence missing: ${evidencePath ?? '(no candidate path)'} (pass --evidence <json>; pre-release: schema-v2 evidence is assembled at release/G6)`)
  else {
    const er = readJsonFile(evidencePath)
    if (!er.ok) report.contract = `unreadable evidence JSON ${evidencePath}: ${er.error}`
    else if (!isPlainObject(er.value)) add('EVIDENCE_FIELDS', 'evidence', 'evidence document is not a JSON object')
    else {
      const ev = er.value
      report.rehearsal = ev.rehearsal === true
      report.isReleaseRecord = !report.rehearsal
      report.note = typeof ev.note === 'string' ? ev.note : null
      report.measuredCommit = ev.measuredCommit ?? null
      report.tagCommit = ev.tagCommit ?? null
      report.engines = ev.engines ?? null
      checkEvidence(ev, { tag, engines, manifestPackages, actualTarballs, distAvailable: report.distAvailable }, add, report)
    }
  }
  report.exit = report.contract ? 3 : violations.length > 0 ? 1 : cannotDecide.length > 0 ? 2 : 0
  lines.push(`verify-release-evidence root=${root} evidence=${evidencePath ?? '(none)'} tag=${tag}${report.rehearsal ? ' [REHEARSAL FIXTURE — not a release record]' : ''}`)
  if (report.ledger.length > 0) {
    const green = report.ledger.filter((r) => r.verdict === 'pass' && r.exit === 0 && r.evidence).length
    lines.push(`  ledger: ${green}/12 gates pass+exit0+evidence; tag=${report.tagCommit ?? '?'} measured=${report.measuredCommit ?? '?'}`)
  }
  if (report.parity) lines.push(`  parity: ${report.parity.passed}/${report.parity.total}, blocked=${report.parity.blocked}, deletionsUnmapped=${report.parity.deletionsUnmapped}`)
  if (report.freshProfile) lines.push(`  freshProfile: source=${report.freshProfile.source} freshHome=${report.freshProfile.freshHome} all=${report.freshProfile.allBoot} host=${report.freshProfile.hostBoot} hostLoadsClient=${report.freshProfile.hostLoadsClient}`)
  if (report.realMachine) {
    const d = report.realMachine.desktop
    const desktopText = d?.result === 'waived' ? `waived${d.scope ? `(${d.scope})` : ''}` : `${d?.nodeVersion ?? '?'}/${d?.result ?? '?'}`
    lines.push(`  realMachine: desktop=${desktopText} web=${report.realMachine.web?.nodeVersion ?? '?'}/${report.realMachine.web?.result ?? '?'}`)
  }
  if (report.review) lines.push(`  review: reviewer=${report.review.reviewer ?? '?'} independent=${report.review.independent ?? '?'} verdict=${report.review.verdict ?? '?'}`)
  if (report.packages.length > 0) lines.push(`  packages: ${report.packages.map((p) => `${p.name} bound=${p.bound ?? 'n/a'}`).join('; ')}`)
  if (report.contract) lines.push(`  contract: ${report.contract}`)
  for (const c of cannotDecide) lines.push(`  cannot-decide: ${c}`)
  for (const v of violations) lines.push(`  - [${v.code}] ${v.where}: ${v.message}`)
  return finish(report, { jsonOut: values['json-out'], wantJson: flags.has('json'), lines })
}

try {
  process.exit(main())
} catch (err) {
  console.error(`verify-release-evidence: harness error: ${err?.stack ?? err}`)
  process.exit(3)
}

