#!/usr/bin/env node
/**
 * recompute-release-gates — the INDEPENDENT gate/traceability recompute
 * (SYS-G15-EVIDENCE).
 *
 * The release evidence used to carry gate rows copied from a manifest constant
 * (`--gates-from-manifest`) or from the publish job's own job names, and the
 * traceability reading came out of the rehearsal snapshot — neither is evidence
 * that THIS run's checks passed. This script is run as its own job after the
 * validation jobs; it reads the `run-gates --json-out` artifacts this run wrote
 * and replays the W11 traceability checker, then writes ONE report:
 *
 *   {
 *     schema: 1,
 *     sources: { gates: [...], traceability: <root> },
 *     gates: [{ id, ok, reading, criterionEvaluated }],
 *     traceability: { universe, covered, total, planned, source, measuredCommit }
 *   }
 *
 * The publish job passes that file to `assemble-release-evidence.mjs` (gates and
 * traceability planes); the assembled document is validated there before it is
 * written, so the publish job needs no second verify pass.
 *
 * Usage:
 *   node recompute-release-gates.mjs --gates-dir <dir> --out <report.json>
 *     [--traceability-root <dir> --measured-commit <sha>]
 *
 * Exit: 0 wrote a complete report · 1 a gate did not pass or the ledger does not
 *       recompute · 2 cannot decide (missing/empty inputs, unreadable checker).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gatesLedgerFromRunGates } from './lib-release-evidence.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const valueOf = (name) => { const index = argv.indexOf(name); const value = index >= 0 ? argv[index + 1] : undefined; return value !== undefined && !value.startsWith('--') ? value : '' }

const gatesDir = valueOf('--gates-dir')
const traceabilityRoot = valueOf('--traceability-root')
const measuredCommit = valueOf('--measured-commit') || process.env.MEASURED_COMMIT || ''
const out = valueOf('--out')
if (gatesDir === '' || out === '') {
  console.error('recompute-release-gates: usage: --gates-dir <dir> --traceability-root <dir> --measured-commit <sha> --out <report.json>')
  process.exit(2)
}
if (!existsSync(gatesDir)) { console.error('recompute-release-gates: no gates artifact directory at ' + resolve(gatesDir) + ' (cannot decide)'); process.exit(2) }
const gateFiles = readdirSync(gatesDir).filter((name) => /^gates-.*\.json$/.test(name)).sort()
if (gateFiles.length === 0) { console.error('recompute-release-gates: ' + resolve(gatesDir) + ' carries no gates-*.json artifact (cannot decide)'); process.exit(2) }
const docs = []
for (const name of gateFiles) {
  try { docs.push(JSON.parse(readFileSync(join(gatesDir, name), 'utf8'))) } catch (error) {
    console.error('recompute-release-gates: unreadable gate artifact ' + name + ' (' + (error instanceof Error ? error.message : String(error)) + ') — cannot decide')
    process.exit(2)
  }
}
const ledger = gatesLedgerFromRunGates(docs)
if (ledger.problems.length > 0) {
  console.error('recompute-release-gates: ' + ledger.problems.length + ' gate problem(s):')
  for (const problem of ledger.problems) console.error('  - ' + problem)
  process.exit(1)
}
let traceability = null

if (traceabilityRoot !== '') {
  if (!existsSync(traceabilityRoot)) {
    console.error('recompute-release-gates: no traceability tree at ' + resolve(traceabilityRoot) + ' (cannot decide)')
    process.exit(2)
  }
  if (measuredCommit === '') { console.error('recompute-release-gates: --measured-commit is required with --traceability-root — the traceability reading must name the measured family commit (cannot decide)'); process.exit(2) }
  let checkerStdout
  try {
    checkerStdout = execFileSync(process.execPath, [join(HERE, 'verify-traceability.mjs'), traceabilityRoot, '--json'], { encoding: 'utf8' })
  } catch (error) {
    const status = error !== null && typeof error === 'object' && 'status' in error ? error.status : undefined
    const detail = String(error?.stdout ?? '') + String(error?.stderr ?? '')
    if (status === 2) { console.error('recompute-release-gates: verify-traceability could not decide (' + detail.trim().split('\n').slice(-3).join(' | ') + ')'); process.exit(2) }
    console.error('recompute-release-gates: verify-traceability reported a violation:')
    console.error(detail.trim().split('\n').slice(-8).join('\n'))
    process.exit(1)
  }
  let checker
  try { checker = JSON.parse(checkerStdout.slice(checkerStdout.indexOf('{'))) } catch (error) {
    console.error('recompute-release-gates: verify-traceability printed no JSON report (' + (error instanceof Error ? error.message : String(error)) + ') — cannot decide')
    process.exit(2)
  }
  if (checker?.ok !== true) {
    console.error('recompute-release-gates: verify-traceability did not pass — the traceability reading cannot be recomputed')
    process.exit(1)
  }
  traceability = {
    universe: { ...(checker.universe ?? {}) },
    covered: checker.items,
    total: Number(checker.universe?.A ?? 0) + Number(checker.universe?.B ?? 0) + Number(checker.universe?.C ?? 0),
    planned: checker.planned === true,
    source: 'verify-traceability --strict (recomputed by the independent gates job)',
    measuredCommit,
  }
}
const report = {
  schema: 1,
  generatedBy: 'recompute-release-gates.mjs',
  sources: { gates: gateFiles, ...(traceability === null ? {} : { traceabilityRoot: resolve(traceabilityRoot) }) },
  gates: ledger.gates,
  ...(traceability === null ? {} : { traceability }),
}
const target = resolve(out)
mkdirSync(dirname(target), { recursive: true })
writeFileSync(target, JSON.stringify(report, null, 2) + '\n')
console.log('recompute-release-gates: wrote ' + target + ' (gates ' + report.gates.length + (traceability === null ? '' : ', traceability ' + traceability.covered + '/' + traceability.total + ' on ' + measuredCommit) + ')')
