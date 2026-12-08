#!/usr/bin/env node
/**
 * Assemble the release-evidence acceptance planes (W2/W3/W10/W11).
 *
 * prepare-release writes the schema-2 skeleton; this script merges the readings that belong to the
 * run that produced them:
 *   --rehearsal <json>          { spikes[], gates[], traceability } recorded by the pre-tag rehearsal
 *   --gates-report <json>       the INDEPENDENT gates report (recompute-release-gates.mjs) — the
 *                               gate ledger is this run's own run-gates verdicts
 *   --traceability-report <json> the same report's recomputed W11 reading
 *   --generated-at / EVIDENCE_GENERATED_AT   the CI-injected assembly instant
 *   --evidence-status / EVIDENCE_STATUS      the CI-injected status (release requires `measured`)
 *   --ci-face / --os CI identity injected by the workflow (never guessed here)
 * then validates the result — including the platform-line copy that used to live only in the
 * post-assembly verify step — and writes it. `--release` applies the publish-time gate, so a
 * tagging run fails BEFORE the publish job when any plane is missing or a spike is not a pass.
 *
 * Usage:
 *   node packages/evolution/scripts/assemble-release-evidence.mjs <dist/release-evidence.json>
 *     --rehearsal <release-evidence-inputs.json> [--gates-report <gates.json>]
 *     [--traceability-report <gates.json>] [--ci-face <ref>] [--os <os>]
 *     [--generated-at <ISO>] [--evidence-status <status>] [--release]
 * Exit: 0 written/valid · 1 violation · 2 cannot decide (missing/unreadable inputs).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { comparePlatformLine, validateReleaseEvidence } from './lib-release-evidence.mjs'
import { readDistArtifacts } from './lib-release-artifacts.mjs'
import { familyVersion } from './lib-family-version.mjs'
import { readPlatformLine, resolvePlatformLineRoot } from './lib-platform-line.mjs'

const argv = process.argv.slice(2)
const flag = (name) => { const index = argv.indexOf(name); const value = index >= 0 ? argv[index + 1] : undefined; return value !== undefined && !value.startsWith('--') ? value : '' }
// P2-39: a positional is any token that is neither a flag nor the VALUE of a
// value-taking flag. The previous list missed --gates-from-manifest, so a
// flags-first invocation read its profile ("ci") as the evidence path.
const VALUE_FLAGS = new Set(['--rehearsal', '--ci-face', '--os', '--gates-report', '--traceability-report', '--cohort-evidence', '--measured-commit', '--commit', '--tag', '--version', '--dist', '--generated-at', '--evidence-status'])
const file = argv.find((arg, index) => !arg.startsWith('--') && !VALUE_FLAGS.has(argv[index - 1]))
const rehearsalPath = flag('--rehearsal')
const ciFace = flag('--ci-face') || process.env.GITHUB_WORKFLOW_REF || ''
const os = flag('--os') || process.env.RUNNER_OS || ''
const distDir = flag('--dist')
const gatesReport = flag('--gates-report')
const traceabilityReport = flag('--traceability-report')
const cohortEvidence = flag('--cohort-evidence')
const measuredCommitArg = flag('--measured-commit')
const commit = flag('--commit')
const tag = flag('--tag')
// SYS-G15-EVIDENCE: the document does not fill its own attestation fields. The
// CI job injects the assembly instant/status through its environment; a release
// assembly without them cannot decide (it does not invent them).
const generatedAt = flag('--generated-at') || process.env.EVIDENCE_GENERATED_AT || ''
const evidenceStatus = flag('--evidence-status') || process.env.EVIDENCE_STATUS || ''
const version = (flag('--version') || process.env.RELEASE_VERSION || '').replace(/^v/, '')
const release = argv.includes('--release')
let artifacts
if (distDir !== '') {
  try { artifacts = readDistArtifacts(resolve(distDir)) } catch (error) { console.error('assemble-release-evidence: cannot bind dist artifacts (' + (error instanceof Error ? error.message : String(error)) + ')'); process.exit(2) }
}
if (release && artifacts === undefined) { console.error('assemble-release-evidence: --dist <packed dist> is required at the release gate (cannot decide)'); process.exit(2) }
if (file === undefined || file === '') { console.error('assemble-release-evidence: usage: <release-evidence.json> --rehearsal <inputs.json> [--gates-report <recompute-release-gates.json>] [--traceability-report <recompute-release-gates.json>] [--ci-face <ref>] [--os <os>] [--generated-at <ISO>] [--evidence-status <status>] [--commit <sha>] [--tag <v...>] [--release]'); process.exit(2) }
const evidencePath = resolve(file)
if (!existsSync(evidencePath)) { console.error('assemble-release-evidence: no staging evidence at ' + evidencePath + ' (cannot decide)'); process.exit(2) }
let evidence
try { evidence = JSON.parse(readFileSync(evidencePath, 'utf8')) } catch (error) { console.error('assemble-release-evidence: unreadable evidence (' + (error instanceof Error ? error.message : String(error)) + ')'); process.exit(2) }
let rehearsal = { spikes: [], gates: [], traceability: null }
if (rehearsalPath !== '') {
  if (!existsSync(resolve(rehearsalPath))) { console.error('assemble-release-evidence: no rehearsal snapshot at ' + resolve(rehearsalPath) + ' (cannot decide)'); process.exit(2) }
  try { rehearsal = JSON.parse(readFileSync(resolve(rehearsalPath), 'utf8')) } catch (error) { console.error('assemble-release-evidence: unreadable inputs (' + (error instanceof Error ? error.message : String(error)) + ')'); process.exit(2) }
}
let cohort
if (cohortEvidence !== '') {
  if (!existsSync(resolve(cohortEvidence))) { console.error('assemble-release-evidence: no cohort evidence at ' + resolve(cohortEvidence) + ' (cannot decide)'); process.exit(2) }
  try { cohort = JSON.parse(readFileSync(resolve(cohortEvidence), 'utf8')) } catch (error) { console.error('assemble-release-evidence: unreadable cohort evidence (' + (error instanceof Error ? error.message : String(error)) + ')'); process.exit(2) }
}
const problems = []
let gates = Array.isArray(rehearsal.gates) ? rehearsal.gates : []
// W3: the gate ledger is THIS run's own `run-gates --json-out` verdicts, read
// from the independent gates job's report. No manifest constant fabricates a
// pass and no job name substitutes for a check.
if (gatesReport !== '') {
  if (!existsSync(resolve(gatesReport))) { console.error('assemble-release-evidence: no gates report at ' + resolve(gatesReport) + ' (cannot decide)'); process.exit(2) }
  try {
    const report = JSON.parse(readFileSync(resolve(gatesReport), 'utf8'))
    const rows = Array.isArray(report) ? report : Array.isArray(report.gates) ? report.gates : []
    gates = rows.map((row) => ({ id: String(row.id ?? row.subject ?? 'unknown'), ok: row.verdict === undefined ? row.ok === true : row.verdict === 'pass', reading: String(row.reading ?? row.detail ?? row.verdict ?? ''), ...(row.criterionEvaluated === true ? { criterionEvaluated: true } : {}) }))
  } catch (error) {
    problems.push('gate report could not be read for --gates-report: ' + (error instanceof Error ? error.message : String(error)))
  }
}
if (!Array.isArray(rehearsal.spikes) || rehearsal.spikes.length === 0) problems.push('rehearsal.spikes must carry the S1-S4 rehearsal evidence')
if (gates.length === 0) problems.push('gate readings must come from this run: pass --gates-report <recompute-release-gates.json> (a synthetic manifest constant is not a reading)')
let traceability = rehearsal.traceability ?? evidence.traceability
// SYS-G15-EVIDENCE: the W11 reading is recomputed by the independent gates job
// and shipped beside the gate ledger. The rehearsal reading is the local
// fallback only; at the release gate it must be the recomputed one.
if (traceabilityReport !== '') {
  if (!existsSync(resolve(traceabilityReport))) { console.error('assemble-release-evidence: no traceability report at ' + resolve(traceabilityReport) + ' (cannot decide)'); process.exit(2) }
  try {
    const report = JSON.parse(readFileSync(resolve(traceabilityReport), 'utf8'))
    traceability = report?.traceability ?? report
  } catch (error) {
    problems.push('traceability report could not be read for --traceability-report: ' + (error instanceof Error ? error.message : String(error)))
  }
}
if (traceability === undefined || traceability === null) problems.push('traceability reading is required (--traceability-report from the independent recompute, or the rehearsal reading)')
const measuredCommit = measuredCommitArg !== '' ? measuredCommitArg : (Array.isArray(rehearsal.spikes) && rehearsal.spikes.length > 0 ? rehearsal.spikes[0]?.commit : undefined)
if (release && (typeof traceability?.measuredCommit !== 'string' || traceability.measuredCommit !== measuredCommit)) {
  problems.push('release: traceability.measuredCommit must equal the measured commit; re-run the traceability measurement at this commit (old rehearsal data is not accepted)')
}
const rawSpikes = Array.isArray(rehearsal.spikes) ? rehearsal.spikes : evidence.spikes
const spikes = Array.isArray(rawSpikes) && typeof measuredCommit === 'string'
  ? rawSpikes.map((spike) => typeof spike?.commit === 'string' && /^[a-f0-9]{7,40}$/.test(spike.commit) && measuredCommit.startsWith(spike.commit) ? { ...spike, commit: measuredCommit } : spike)
  : rawSpikes
// SYS-G15-EVIDENCE: generatedAt/evidenceStatus are CI-injected (runner clock /
// job status), never invented by the document being verified.
if (release) {
  // The release gate only accepts THIS run's recomputed planes: a rehearsal
  // snapshot and a manifest constant are pre-run inputs, not evidence.
  if (gatesReport === '') problems.push('release: --gates-report (the independent recompute-release-gates artifact) is required')
  if (traceabilityReport === '') problems.push('release: --traceability-report (the independent recompute-release-gates artifact) is required')
  if (generatedAt === '' || Number.isNaN(Date.parse(generatedAt))) { console.error('assemble-release-evidence: the release assembly needs the CI-injected instant (--generated-at or EVIDENCE_GENERATED_AT) (cannot decide)'); process.exit(2) }
  if (evidenceStatus === '') { console.error('assemble-release-evidence: the release assembly needs the CI-injected status (--evidence-status or EVIDENCE_STATUS=measured) (cannot decide)'); process.exit(2) }
  if (evidenceStatus !== 'measured') problems.push('release: evidenceStatus must be the CI-injected measured status, got ' + evidenceStatus)
}
const assembled = {
  ...evidence,
  ...(typeof measuredCommit === 'string' ? { measuredCommit } : {}),
  cohort: cohort ?? rehearsal.cohort ?? evidence.cohort,
  spikes,
  gates: gates.length > 0 ? gates : evidence.gates,
  traceability,
  faces: rehearsal.faces ?? evidence.faces,
  ciFace: ciFace === '' ? evidence.ciFace : { os: os === '' ? 'unknown' : os, workflowRef: ciFace },
  ...(artifacts === undefined ? {} : { artifacts }),
  ...(commit === '' ? {} : { commit }),
  ...(tag === '' ? {} : { tag }),
  ...(generatedAt === '' ? {} : { generatedAt }),
  ...(evidenceStatus === '' ? {} : { evidenceStatus }),
}
// The platform-line copy is checked BEFORE the write (its old home was the
// now-removed post-assembly verify step in the publish job): prefer the sibling
// platform-line.json prepare-release ships beside the evidence, fall back to the
// repository line for a local run.
try {
  const sibling = join(dirname(evidencePath), 'platform-line.json')
  const line = existsSync(sibling) ? JSON.parse(readFileSync(sibling, 'utf8')) : readPlatformLine(resolvePlatformLineRoot(import.meta.url))
  problems.push(...comparePlatformLine(assembled, line))
} catch (error) {
  problems.push('platform-line.json could not be read: ' + (error instanceof Error ? error.message : String(error)))
}
const expectedFamilyVersion = release ? (version !== '' ? version : familyVersion(resolve(dirname(fileURLToPath(import.meta.url)), '..'))) : null
problems.push(...validateReleaseEvidence(assembled, { release, ...(expectedFamilyVersion === null ? {} : { expectedFamilyVersion }), ...(release ? { maxAgeMs: 7 * 24 * 60 * 60 * 1000 } : {}), ...(commit === '' ? {} : { expectedCommit: commit }), ...(tag === '' ? {} : { expectedTag: tag }) }))
if (release && (expectedFamilyVersion === null || expectedFamilyVersion === undefined || expectedFamilyVersion === '')) problems.push('release: --version (or a readable family tree) is required')
if (problems.length > 0) { for (const problem of problems) console.error('  - ' + problem); console.error('assemble-release-evidence: ' + problems.length + ' problem(s)'); process.exit(1) }
writeFileSync(evidencePath, JSON.stringify(assembled, null, 2) + '\n')
console.log('assemble-release-evidence: wrote ' + evidencePath + ' (spikes ' + assembled.spikes.length + ', gates ' + assembled.gates.length + ', traceability ' + (assembled.traceability === null ? 'none' : String(assembled.traceability.covered) + '/' + String(assembled.traceability.total)) + ')')
