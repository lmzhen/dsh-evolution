#!/usr/bin/env node
/**
 * verify-check-registry.mjs (G2/M5): ONE account over the six axes of every declared check.
 *
 * Why it exists: the criteria that judge a check live in five places (the facts branch, the
 * meta-gate's observations, the taxonomy view, the requires static half, the vacuum fixture).
 * Before a release somebody has to READ the whole face at once - "which check is missing what,
 * and is that gap registered?". This ledger answers only that. It does NOT re-derive anything:
 * the meta-gate's observations are consumed as JSON, the closure is computed from the two data
 * homes, and an axis nobody can measure is reported cannot-decide rather than green.
 *
 * Axes: closure / argv-ci-parity / executability / no-placeholders / expiry-due /
 * falsifiability-carrier / mutation-coverage / producer-wiring. Every non-zero gap must be registered in the checks
 * fact's pendingAxes with a measured row count, a reason, an expiry and an owner - a live count
 * that differs from the registered one is the violation this ledger is for.
 *
 * Report half (plan step 3): the default run prints the account and exits 0 (M5 flips --strict
 * into the gate table). --strict exits 1 on any violation. An EMPTY input (no rows, or no
 * declarations) is cannot-decide with exit 2, never a clean account.
 *
 * Usage: node <scripts-dir>/verify-check-registry.mjs [--json] [--strict]
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { probeSignature } from './lib-probes.mjs'
import { verifyGateManifest } from './verify-gate-manifest.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const TREE = resolve(HERE, '..')
const MANIFEST = join(HERE, 'gate-manifest.json')
const FACTS = join(HERE, 'family-facts.json')
const json = process.argv.includes('--json')
const strict = process.argv.includes('--strict')
const violations = []

if (!existsSync(MANIFEST) || !existsSync(FACTS)) {
  console.error('verify-check-registry: CANNOT DECIDE - ' + (existsSync(MANIFEST) ? FACTS : MANIFEST) + ' is missing (the two data homes are the input)')
  process.exit(2)
}
const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'))
const asset = JSON.parse(readFileSync(FACTS, 'utf8'))
const checksFact = (asset.facts ?? []).find((fact) => fact?.machine?.kind === 'checks')
const rows = Array.isArray(manifest.gates) ? manifest.gates : []
const declarations = Array.isArray(checksFact?.machine?.declarations) ? checksFact.machine.declarations : []
if (rows.length === 0 || declarations.length === 0) {
  console.error('verify-check-registry: CANNOT DECIDE - ' + rows.length + ' manifest row(s), ' + declarations.length + ' declaration(s): an empty face cannot be accounted (exit 2, not a clean ledger)')
  process.exit(2)
}

// --- closure: the two homes must name exactly the same checks -------------------------------
// The declaration face owns executable checks only; step/external rows are action commands or
// another owner's command and are deliberately not declarations (W11 A2).
const RUNNABLE_KINDS = new Set(['script', 'toolchain'])
const runnableRows = rows.filter((row) => RUNNABLE_KINDS.has(row.kind))
const rowIds = new Set(runnableRows.map((row) => row.id))
const declaredIds = new Set(declarations.map((row) => row.id))
const missingDeclarations = [...rowIds].filter((id) => !declaredIds.has(id))
const staleDeclarations = [...declaredIds].filter((id) => !rowIds.has(id))

// --- armed check + the meta-gate's observations, consumed as data ----------------------------
// A meta-gate that is not armed has no observations, and an empty observation set is NOT a clean
// account: exit 2. A child that exits non-zero (contract violation, stale facts, ...) is fatal,
// never parsed as data (P0-7).
const repoMarker = join('.github', 'actions', 'evolution-validate', 'action.yml')
let armed = false
for (let dir = TREE; ; ) {
  if (existsSync(join(dir, repoMarker))) { armed = true; break }
  const up = resolve(dir, '..')
  if (up === dir) break
  dir = up
}
if (!armed) {
  console.error('verify-check-registry: CANNOT DECIDE - no repository marker above ' + TREE + ' (the meta-gate cannot arm here; an unarmed ledger must not pass)')
  process.exit(2)
}
let gateRun

try {
  gateRun = verifyGateManifest([TREE, '--json'], { silent: true })
} catch (error) {
  console.error('verify-check-registry: CANNOT DECIDE - the meta-gate crashed (' + (error instanceof Error ? error.message : String(error)) + ')')
  process.exit(2)
}
if (gateRun.status !== 0 || gateRun.json === null) {
  const detail = (gateRun.json?.problems ?? []).slice(-6).join('\n')
  console.error('verify-check-registry: CANNOT DECIDE - meta-gate status=' + String(gateRun.status) + ' (its observations are this ledger\'s other half)')
  if (detail !== '') console.error('verify-check-registry: meta-gate problems tail:\n' + detail)
  process.exit(2)
}
const observations = Array.isArray(gateRun.json.observations) ? gateRun.json.observations : []
// P1-10: `live=0` is only a measured zero when the meta-gate actually scanned rows.
// An empty scan is cannot-decide, never green.
const observedRows = Number.isInteger(gateRun.json.observedRows) ? gateRun.json.observedRows : 0
const liveCount = (criterion) => observations.filter((entry) => entry.criterion === criterion).length

// --- the register: a gap is a debt with a measured size, an expiry and an owner --------------
const register = Array.isArray(checksFact.machine.pendingAxes) ? checksFact.machine.pendingAxes : {}
const registeredOf = (axis) => (Array.isArray(register) ? register.find((entry) => entry.axis === axis) : undefined)

const axes = []
const addAxis = (axis, live, state, detail) => axes.push({ axis, live, registered: registeredOf(axis) === undefined ? null : registeredOf(axis).rows, state, detail })
addAxis('closure', missingDeclarations.length + staleDeclarations.length, missingDeclarations.length + staleDeclarations.length === 0 ? 'pass' : 'fail', missingDeclarations.length + staleDeclarations.length === 0 ? 'both homes name the same checks' : 'missing declarations: ' + missingDeclarations.join(',') + '; stale declarations: ' + staleDeclarations.join(','))
for (const [axis, criterion] of [['argv-ci-parity', 'argv-ci-parity'], ['executability', 'executability'], ['no-placeholders', 'no-placeholders'], ['expiry-due', 'expiry-due'], ['falsifiability-carrier', 'falsifiability-carrier']]) {
  const live = liveCount(criterion)
  const entry = registeredOf(axis)
  if (live === 0) {
    if (observedRows === 0) addAxis(axis, 0, 'cannot-decide', 'the meta-gate observed zero rows - an empty scan is not a pass')
    else addAxis(axis, 0, 'pass', 'measured zero across ' + String(observedRows) + ' row(s)')
    continue
  }
  if (entry === undefined) { addAxis(axis, live, 'fail', 'a live gap is not registered - a bare number is not a debt'); continue }
  if (entry.rows !== live) { addAxis(axis, live, 'fail', 'the register says ' + entry.rows + ' row(s), the live observation says ' + live + ' (drift: the debt changed size)'); continue }
  addAxis(axis, live, 'registered', 'registered until ' + entry.expiry + ' (owner ' + entry.owner + ')')
}
// ── measured axes (W9 S4): both now have a data source, so a live gap is a debt, not prose ──
const addMeasuredAxis = (axis, live, detail) => {
  const entry = registeredOf(axis)
  if (live === 0) {
    if (observedRows === 0) addAxis(axis, 0, 'cannot-decide', detail + ' — the meta-gate observed zero rows')
    else addAxis(axis, 0, 'pass', detail + ' — measured zero across ' + String(observedRows) + ' row(s)')
    return
  }
  if (entry === undefined) { addAxis(axis, live, 'fail', detail + ' — the gap is not registered (a bare number is not a debt)'); return }
  if (entry.rows !== live) { addAxis(axis, live, 'fail', 'the register says ' + entry.rows + ' row(s), the live observation says ' + live + ' — ' + detail); return }
  addAxis(axis, live, 'registered', 'registered until ' + entry.expiry + ' (owner ' + entry.owner + '): ' + detail)
}
// mutation-coverage: the probe registry is covered when every probe's current bytes (spec set +
// fixture) are named by a ledger record proven red by `verify-mutations --probes`. A record whose
// signature no longer matches is stale evidence, exactly like a moved mutation anchor.
const ledgerPath = join(HERE, 'reports', 'mutation-coverage.json')
let ledgerRecords = []
let ledgerProblem = null
try {
  const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'))
  ledgerRecords = Array.isArray(ledger.records) ? ledger.records : []
  if (ledgerRecords.length === 0) ledgerProblem = 'ledger ' + ledgerPath + ' has no records - run verify-mutations --probes'
} catch (error) { ledgerProblem = 'ledger unreadable (' + (error instanceof Error ? error.message : String(error)) + ') - run verify-mutations --probes' }
const probeRegistry = Array.isArray(manifest.probes) ? manifest.probes : []
const PROBE_ROOT = resolve(HERE, '..')
const ledgerByProbe = new Map(ledgerRecords.filter((record) => record !== null && typeof record === 'object').map((record) => [record.probe, record]))
const knownProbeIds = new Set(probeRegistry.map((probe) => probe.id))
const orphanRecords = ledgerRecords.filter((record) => record !== null && typeof record === 'object' && !knownProbeIds.has(record.probe))
const uncoveredProbes = probeRegistry.filter((probe) => {
  const record = ledgerByProbe.get(probe.id)
  if (record === undefined || typeof record.signature !== 'string') return true
  try { return probeSignature(PROBE_ROOT, probe) !== record.signature } catch { return true }
})
addMeasuredAxis('mutation-coverage', ledgerProblem === null ? uncoveredProbes.length + orphanRecords.length : probeRegistry.length,
  ledgerProblem === null
    ? 'ledger signatures match ' + String(probeRegistry.length - uncoveredProbes.length) + '/' + String(probeRegistry.length) + ' probe(s)' + (uncoveredProbes.length === 0 ? '' : ' — stale/missing: ' + uncoveredProbes.map((probe) => probe.id).slice(0, 8).join(',')) + (orphanRecords.length === 0 ? '' : ' — orphan records: ' + orphanRecords.map((record) => record.probe).slice(0, 8).join(','))
    : ledgerProblem)
// producer-wiring: every `requires` producer a check declaration names must be wired somewhere a
// reader can find it — a manifest row (producer row) or the CI action that runs before the check.
const actionText = (() => {
  for (let dir = TREE; ; ) {
    const candidate = join(dir, '.github', 'actions', 'evolution-validate', 'action.yml')
    if (existsSync(candidate)) return readFileSync(candidate, 'utf8')
    const up = resolve(dir, '..')
    if (up === dir) return null
    dir = up
  }
})()
const wiredScripts = new Set()
for (const row of rows) for (const text of [Array.isArray(row.argv) ? row.argv.join(' ') : '', Array.isArray(row.ci?.argv) ? row.ci.argv.join(' ') : '', typeof row.command === 'string' ? row.command : '']) if (text !== '') for (const match of text.matchAll(/[A-Za-z0-9._-]+\.mjs/g)) wiredScripts.add(match[0])
if (actionText !== null) for (const match of actionText.matchAll(/[A-Za-z0-9._-]+\.mjs/g)) wiredScripts.add(match[0])
const unwiredProducers = []
for (const declaration of declarations) for (const requirement of Array.isArray(declaration.requires) ? declaration.requires : []) {
  if (typeof requirement?.script !== 'string' || requirement.script === '') continue
  const scriptName = requirement.script.split('/').pop()
  if (!wiredScripts.has(scriptName)) unwiredProducers.push(declaration.id + ':' + scriptName)
}
addMeasuredAxis('producer-wiring', unwiredProducers.length,
  unwiredProducers.length === 0
    ? 'every requires-producer is wired by a manifest row or the CI action'
    : 'unwired producers: ' + unwiredProducers.slice(0, 10).join(','))
// not be identified from the log. Print the observations of every failing axis (the meta-gate's
// own entries, verbatim) so the next run names the rows instead of leaving a bare number.
for (const axis of axes) {
  if (axis.state !== 'fail') continue
  const detailRows = observations.filter((entry) => entry.criterion === axis.axis).slice(0, 25)
  console.error('verify-check-registry: ' + axis.axis + ' has ' + String(detailRows.length) + ' observation(s):')
  for (const entry of detailRows) console.error('  ' + JSON.stringify(entry))
}
for (const id of missingDeclarations) violations.push('closure: ' + id + ' is a manifest row with no declaration')
for (const id of staleDeclarations) violations.push('closure: ' + id + ' is a declaration with no manifest row')

const counts = { pass: axes.filter((a) => a.state === 'pass').length, registered: axes.filter((a) => a.state === 'registered').length, cannotDecide: axes.filter((a) => a.state === 'cannot-decide').length, fail: axes.filter((a) => a.state === 'fail').length }
if (json) {
  console.log(JSON.stringify({ schema: 1, manifestRows: rows.length, declarations: declarations.length, axes, counts, violations }, null, 2))
} else {
  console.log('verify-check-registry: ' + rows.length + ' row(s) / ' + declarations.length + ' declaration(s)')
  for (const axis of axes) console.log('  ' + axis.axis.padEnd(22) + 'live=' + String(axis.live === null ? '-' : axis.live).padEnd(4) + 'registered=' + String(axis.registered === null ? '-' : axis.registered).padEnd(4) + axis.state + '  ' + axis.detail)
  console.log('verify-check-registry: axes pass=' + counts.pass + ' registered=' + counts.registered + ' cannotDecide=' + counts.cannotDecide + ' fail=' + counts.fail + (strict ? ' [strict]' : ' [report half: M5 flips --strict into the table]'))
  for (const violation of violations) console.log('  - ' + violation)
}
// The CLOSURE axis is not one of the six new criteria - it is already enforced by the facts
// branch (id sets both ways) and it has its red-proof, so the ledger fails on it in either mode.
// The six axes stay report-only until M5 flips --strict into the gate table.
const closureBroken = axes.some((axis) => axis.axis === 'closure' && axis.state !== 'pass')
if (closureBroken) process.exit(1)
const axisFailure = axes.some((axis) => axis.state === 'fail')
const axisCannotDecide = axes.some((axis) => axis.state === 'cannot-decide')
if (strict && (violations.length > 0 || axisFailure)) process.exit(1)
if (strict && axisCannotDecide) process.exit(2)
process.exit(0)
