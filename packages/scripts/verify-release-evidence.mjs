#!/usr/bin/env node
/**
 * Release-evidence guard (W2/W3/W10/W11): one release-evidence.json must be readable, match the
 * ONE platform line, carry all four spike verdicts, the CI face and the complete 52-item
 * traceability reading — and, when the independent inputs are supplied, its gate ledger and
 * traceability reading are RECOMPUTED from this run's own `run-gates` artifacts / ledgers instead
 * of being trusted (SYS-G15-EVIDENCE). The document is never its own witness.
 *
 * The publish job does NOT run this guard after `assemble-release-evidence.mjs --release`
 * (assemble validates before writing, including the platform-line copy). This guard remains the
 * independent replay: local gates, the release-gates job and any operator re-check can point it at
 * the artifacts and get a fresh verdict.
 *
 * Usage:
 *   node packages/scripts/verify-release-evidence.mjs <release-evidence.json>
 *     [--release] [--json] [--dist <dist>] [--gates-artifacts <dir>]
 *     [--traceability-root <dir>] [--measured-commit <sha>]
 * Exit: 0 pass · 1 violation · 2 cannot decide (missing/unreadable/unsupported input).
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  EVIDENCE_SCHEMA_VERSION,
  compareGateLedger,
  comparePlatformLine,
  compareTraceability,
  gatesLedgerFromRunGates,
  traceabilityReadingFromChecker,
  validateReleaseEvidence,
} from './lib-release-evidence.mjs'
import { verifyEvidenceArtifacts } from './lib-release-artifacts.mjs'
import { readPlatformLine, resolvePlatformLineRoot } from './lib-platform-line.mjs'
import { familyVersion } from './lib-family-version.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const VALUE_FLAGS = new Set(['--commit', '--tag', '--version', '--dist', '--gates-artifacts', '--traceability-root', '--measured-commit'])
const file = argv.find((arg, index) => !arg.startsWith('--') && !VALUE_FLAGS.has(argv[index - 1]))
const valueOf = (name) => { const index = argv.indexOf(name); const value = index >= 0 ? argv[index + 1] : undefined; return value !== undefined && !value.startsWith('--') ? value : '' }
const release = argv.includes('--release')
const json = argv.includes('--json')
const expectedCommit = valueOf('--commit')
const expectedTag = valueOf('--tag')
const version = (valueOf('--version') || process.env.RELEASE_VERSION || '').replace(/^v/, '')
const dist = valueOf('--dist')
const gatesArtifacts = valueOf('--gates-artifacts')
const traceabilityRoot = valueOf('--traceability-root')
const measuredCommit = valueOf('--measured-commit') || (release ? expectedCommit : '')
if (file === undefined) { console.error('verify-release-evidence: usage: <release-evidence.json> [--release] [--json] [--commit <sha>] [--tag <v...>] [--dist <dist>] [--gates-artifacts <dir>] [--traceability-root <dir>]'); process.exit(2) }
const path = resolve(file)
if (!existsSync(path)) { console.error('verify-release-evidence: no evidence at ' + path + ' (cannot decide)'); process.exit(2) }
let evidence
try { evidence = JSON.parse(readFileSync(path, 'utf8')) } catch (error) { console.error('verify-release-evidence: unreadable evidence (' + (error instanceof Error ? error.message : String(error)) + ')'); process.exit(2) }
const expectedFamilyVersion = release ? (version !== '' ? version : familyVersion(resolve(dirname(fileURLToPath(import.meta.url)), '..'))) : null
const problems = validateReleaseEvidence(evidence, { release, ...(expectedFamilyVersion === null ? {} : { expectedFamilyVersion }), ...(release ? { maxAgeMs: 7 * 24 * 60 * 60 * 1000 } : {}), ...(expectedCommit === '' ? {} : { expectedCommit }), ...(expectedTag === '' ? {} : { expectedTag }) })
if (release && (expectedFamilyVersion === null || expectedFamilyVersion === undefined || expectedFamilyVersion === '')) problems.push('release: --version (or a readable family tree) is required')
const recomputed = {}
// W3: the evidence's platform line must agree with the ONE platform-line.json, never a hand copy.
// In the publish job there is no checkout (only the dist/scripts artifacts), so prepare-release ships
// platform-line.json next to the evidence — prefer that sibling and fall back to resolving the tree.
try {
  const sibling = join(dirname(path), 'platform-line.json')
  const line = existsSync(sibling) ? JSON.parse(readFileSync(sibling, 'utf8')) : readPlatformLine(resolvePlatformLineRoot(import.meta.url))
  problems.push(...comparePlatformLine(evidence, line))
} catch (error) {
  problems.push('platform-line.json could not be read: ' + (error instanceof Error ? error.message : String(error)))
}
// SYS-G15-EVIDENCE: the gate ledger is replayed from THIS run's run-gates artifacts when supplied.
if (gatesArtifacts !== '') {
  const dir = resolve(gatesArtifacts)
  if (!existsSync(dir)) { console.error('verify-release-evidence: no gates artifact directory at ' + dir + ' (cannot decide)'); process.exit(2) }
  const files = readdirSync(dir).filter((name) => /^gates-.*\.json$/.test(name)).sort()
  if (files.length === 0) { console.error('verify-release-evidence: ' + dir + ' carries no gates-*.json artifact (cannot decide)'); process.exit(2) }
  const docs = []
  for (const name of files) {
    try { docs.push(JSON.parse(readFileSync(join(dir, name), 'utf8'))) } catch (error) {
      console.error('verify-release-evidence: unreadable gate artifact ' + name + ' (' + (error instanceof Error ? error.message : String(error)) + ') (cannot decide)')
      process.exit(2)
    }
  }
  const ledger = gatesLedgerFromRunGates(docs)
  recomputed.gates = ledger.gates.length
  problems.push(...ledger.problems)
  if (ledger.problems.length === 0) problems.push(...compareGateLedger(evidence, ledger))
}
// ...and the traceability reading is replayed by the checker itself when a tree is supplied.
if (traceabilityRoot !== '') {
  const root = resolve(traceabilityRoot)
  if (!existsSync(root)) { console.error('verify-release-evidence: no traceability tree at ' + root + ' (cannot decide)'); process.exit(2) }
  let stdout
  try {
    stdout = execFileSync(process.execPath, [join(HERE, 'verify-traceability.mjs'), root, '--json'], { encoding: 'utf8' })
  } catch (error) {
    const status = error !== null && typeof error === 'object' && 'status' in error ? error.status : undefined
    const detail = String(error?.stdout ?? '') + String(error?.stderr ?? '')
    if (status === 2) { console.error('verify-release-evidence: verify-traceability could not decide (' + detail.trim().split('\n').slice(-3).join(' | ') + ')'); process.exit(2) }
    console.error('verify-release-evidence: verify-traceability reported a violation:')
    console.error(detail.trim().split('\n').slice(-8).join('\n'))
    process.exit(1)
  }
  let report
  try { report = JSON.parse(stdout.slice(stdout.indexOf('{'))) } catch (error) {
    console.error('verify-release-evidence: verify-traceability printed no JSON report (' + (error instanceof Error ? error.message : String(error)) + ') (cannot decide)')
    process.exit(2)
  }
  const rebuilt = traceabilityReadingFromChecker(report, measuredCommit)
  recomputed.traceability = rebuilt.reading === null ? null : rebuilt.reading.covered
  problems.push(...rebuilt.problems)
  if (rebuilt.reading !== null) problems.push(...compareTraceability(evidence, rebuilt.reading, measuredCommit))
}
if (dist !== '') {
  try { problems.push(...verifyEvidenceArtifacts(evidence, dist)) } catch (error) { console.error('verify-release-evidence: cannot bind dist artifacts (' + (error instanceof Error ? error.message : String(error)) + ')'); process.exit(2) }
}
if (problems.length > 0) {
  if (json) console.log(JSON.stringify({ ok: false, release, problems }, null, 2))
  else { console.error('verify-release-evidence: ' + problems.length + ' problem(s):'); for (const problem of problems) console.error('  - ' + problem) }
  process.exit(1)
}
const summary = { ok: true, release, schemaVersion: EVIDENCE_SCHEMA_VERSION, familyVersion: evidence.familyVersion, spikes: (evidence.spikes ?? []).map((spike) => spike.spike + ':' + spike.verdict), gates: (evidence.gates ?? []).length, traceability: evidence.traceability ?? null, recomputed }
if (json) console.log(JSON.stringify(summary, null, 2))
else console.log('verify-release-evidence: OK — ' + (release ? 'release gate' : 'staging') + ' evidence (schema v' + String(EVIDENCE_SCHEMA_VERSION) + ', spikes ' + (summary.spikes.join(',') || '(pending)') + (recomputed.gates === undefined ? '' : ', gates recomputed=' + String(recomputed.gates)) + (recomputed.traceability === undefined ? '' : ', traceability recomputed=' + String(recomputed.traceability)) + ')')
