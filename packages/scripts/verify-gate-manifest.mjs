#!/usr/bin/env node
/**
 * verify-gate-manifest — the gate table, the CI job and reality must agree (v46 S1.8).
 *
 * Finding T7-05: the table in CONTRIBUTING.md was hand-copied, so three rows pointed at
 * machine-local absolute paths, row 18 pointed at the PREVIOUS platform line, and the prose
 * counted the steps two different ways. The rule implemented here is deliberately one-way:
 *   every declared in-repo check must be executed somewhere (the CI action, or a register
 *   entry naming why not and when that closes); CI-only extras are reported, not failed.
 *
 * Four checks: (1) row numbering is contiguous and every row is a command; (2) an absolute
 * path in a command is only allowed when the row says machine-local AND the script is in
 * MACHINE_LOCAL with a reason and an expiry; (3) an `--upstream <path>` argument must end in
 * `dsh-upstream-<PLATFORM_VERSION>` read from .github/workflows/release.yml (the single source
 * for the platform line); (4) every step-count word in the docs equals the row count.
 *
 * Usage: node <scripts-dir>/verify-gate-manifest.mjs <evolution-root> [--strict]
 *   --strict  accepted for uniformity; this one always fails loud.
 */
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { familyGateRegisters } from './lib-doc-facts.mjs'
import { familyVersion } from './lib-family-version.mjs'
import { exemptionProblems } from './lib-exemptions.mjs'
import { softOverlay } from './lib-env.mjs'
import { registry } from './gates/registry.mjs'
import { validateRegistry } from './gates/model.mjs'
import { renderManifestGates, renderTableBlock, renderTableRows, TABLE_HEADER } from './gates/views.mjs'

export function verifyGateManifest(args = process.argv.slice(2), options = {}) {
const argv = args
const root = resolve(argv.find((arg) => !arg.startsWith('--')) ?? 'packages')
const registryGates = renderManifestGates(registry)
const expectedTableRows = renderTableRows(registryGates)
// The repo root is found by walking up from the tree to the directory that owns OUR composite
// action: the released-upstream layout puts the family at <platform>/packages/evolution, whose
// parent is the platform's packages dir - assuming one level up pointed at upstream/packages (and
// then the platform tree's own CONTRIBUTING.md) or missed it entirely and exited 2. The action file
// is a marker only this repository carries, so the walk cannot mistake the platform repo for ours.
const repoMarker = join('.github', 'actions', 'evolution-validate', 'action.yml')
let repo = ''
for (let dir = root; ; ) {
  if (existsSync(join(dir, repoMarker))) { repo = dir; break }
  const up = resolve(dir, '..')
  if (up === dir) break
  dir = up
}
const tableArmed = repo !== ''
const problems = []

// G0-0.2: the manifest generator own --check had NO execution point in the tree (F-15). Wiring it
// here makes it run wherever this meta gate runs (gate-22: local + ci) - one owner, no second
// drift detector. Measured: gen-gate-manifest.mjs --check exits 1 on a stale view.
// The generator computes its view root from its own location: that is the family mirror layout.
// In the released-upstream overlay its parent-of-parent is the platform tree and carries no
// CONTRIBUTING.md, so the probe is only meaningful where that file exists (the mirror verifier
// still owns the freshness check; the overlay gate must not turn a layout into a red). There is
// deliberately no env bypass: the manifest is generated from this registry, so a stale view is
// always a defect, never a deployment choice.
const freshnessHome = resolve(root, '..')
const freshnessArmed = existsSync(join(freshnessHome, 'CONTRIBUTING.md')) && existsSync(join(root, 'scripts', 'gen-gate-manifest.mjs'))
if (freshnessArmed) {
  const probe = spawnSync(process.execPath, [join(root, 'scripts', 'gen-gate-manifest.mjs'), '--check'], { encoding: 'utf8' })
  if (probe.status !== 0) {
    const tail = String(probe.stderr || probe.stdout || '').split('\n').filter((l) => l.trim() !== '').slice(-1)[0] || '(no output)'
    problems.push('gate-manifest.json is stale: rerun gen-gate-manifest.mjs then gen-checks-fact.mjs (that order) - ' + tail)
  }
}
const notes = []

// v46 S2.4 (finding T7-05): both exception registers have ONE home — the `gate-set` fact in
// scripts/family-facts.json — and this guard is one of its two check points (the other is the
// fact-table re-derivation in lib-doc-facts). An unreadable table is a hard failure: treating it
// as 「no exceptions」 would make every declared-but-unexecuted step look like a violation and hide
// the real reason the registers exist.
// Placeholder arguments with a DECLARED value source. One home: scripts/args-sources.json, read
// here directly (the same pattern as the client-exceptions table). A declared token stops being a
// no-placeholders observation; an undeclared one still is, so a live gap with no register entry
// still fails the registry. A malformed table is a hard failure - 「no declarations」 would hide
// exactly the rows the table exists to declare.
let argsSources = {}
const argsPath = join(root, 'scripts', 'args-sources.json')
if (existsSync(argsPath)) {
  try { argsSources = JSON.parse(readFileSync(argsPath, 'utf8')).sources ?? {} }
  catch (error) { console.error('verify-gate-manifest: ' + argsPath + ' is unreadable (' + (error instanceof Error ? error.message : String(error)) + ') - fix the declaration table'); return { status: 2, json: null } }
}
const registers = familyGateRegisters(root)
if (registers === null) {
  console.error('verify-gate-manifest: the gate-set fact (or its machine registers) is missing from scripts/family-facts.json — the exception registers have no home')
  return { status: 2, json: null }
}
const MACHINE_LOCAL = registers.machineLocal
const CI_NOT_EXECUTED = registers.localOnly
const CI_ONLY = Array.isArray(registers.ciOnly) ? registers.ciOnly : []
// Scripts the workflow itself runs as job steps (release evidence assemble/verify). They are not
// gates by design (W11 A3: a gate judges, it does not produce the evidence), so the wild-check half
// accepts the register entry instead of demanding a registry row.
const WORKFLOW_STEPS = new Set((Array.isArray(registers.workflowSteps) ? registers.workflowSteps : []).map((entry) => entry.script))

const contributingPath = join(repo, 'CONTRIBUTING.md')
const actionPath = join(repo, '.github', 'actions', 'evolution-validate', 'action.yml')
const releasePath = join(repo, '.github', 'workflows', 'release.yml')
if (tableArmed && !existsSync(contributingPath)) { console.error('verify-gate-manifest: no CONTRIBUTING.md at ' + contributingPath); return { status: 2, json: null } }
if (tableArmed && !existsSync(actionPath)) { console.error('verify-gate-manifest: no composite action at ' + actionPath); return { status: 2, json: null } }

const tableRows = expectedTableRows
if (!tableArmed) {
  // The register records this row against the repository tree; without the
  // marker every read below (action.yml/CONTRIBUTING) has no subject. A crash
  // here used to exit 1, which reads as a violated invariant (SC1a-05).
  console.error('verify-gate-manifest: table check NOT ARMED in this layout - no repository marker above ' + root + ' (the register records this row against the mirror tree); cannot decide, exit 2')
  return { status: 2, json: null }
}
if (tableArmed) {
  const lines = readFileSync(contributingPath, 'utf8').split('\n')
  const start = lines.findIndex((line) => line.startsWith(TABLE_HEADER))
  if (start < 0) problems.push('CONTRIBUTING.md carries no gate table header (' + TABLE_HEADER + ') — the generated table is the only home of the step numbering')
  else {
    let end = start + 1
    while (end < lines.length && /^\|/.test(lines[end])) end += 1
    const actual = lines.slice(start, end).join('\n')
    if (actual !== renderTableBlock(expectedTableRows)) problems.push('the CONTRIBUTING gate table does not match the registry rendering — rerun gen-gate-manifest.mjs')
    // Independent recompute (DCR-04/P1-10): count table rows straight from the
    // Markdown, without the renderer used to generate it.
    const physicalRows = lines.slice(start + 1, end).filter((line) => /^\|\s*\d+\s*\|/.test(line))
    if (physicalRows.length !== expectedTableRows.length) {
      problems.push('the CONTRIBUTING gate table has ' + physicalRows.length + ' physical row(s), the generated table has ' + expectedTableRows.length + ' — the view hid a row')
    }
  }
}

/** @returns the family script a command runs: `{ name, external }`, or null when the command
 * runs no script (a raw toolchain invocation such as node_modules/typescript/lib/tsc.js is not
 * a family check, and the CI job's build step covers it). */
function scriptOf(command) {
  const match = /(?:^|[\s'"(])([^\s'"();]+?([A-Za-z0-9._-]+)\.(?:mjs|cjs|js))(?=\s|$)/.exec(command)
  if (match === null) return null
  const path = match[1]
  if (path.includes('node_modules/')) return null
  if (!path.includes('scripts/')) return null
  return { name: match[2] + '.' + /(mjs|cjs|js)$/.exec(path)[1], external: /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('/') }
}

const machineLocalNames = new Set(MACHINE_LOCAL.map((entry) => entry.script))
const GENERATOR_PRODUCERS = new Set(['gen-health-baseline.mjs', 'gen-install-counts.mjs'])
for (const entry of [...MACHINE_LOCAL, ...CI_NOT_EXECUTED, ...CI_ONLY]) {
  for (const field of ['script', 'reason']) {
    if (typeof entry[field] !== 'string' || entry[field].trim() === '') problems.push('register entry ' + JSON.stringify(entry.script ?? '?') + ' has no ' + field)
  }
  // A debt names how it ends (semver expiry) OR who owns the permanent exception (owner).
  const expiring = typeof entry.expiry === 'string' && entry.expiry.trim() !== ''
  const owned = typeof entry.owner === 'string' && entry.owner.trim() !== ''
  if (!expiring && !owned) problems.push('register entry ' + JSON.stringify(entry.script ?? '?') + ' has neither an expiry nor an owner — a permanent exception must name its owner')
}

const declaredScripts = new Set()
for (const gate of registryGates) {
  const command = [...(Array.isArray(gate.argv) ? gate.argv : Array.isArray(gate.ci?.argv) ? gate.ci.argv : []), ...(typeof gate.command === 'string' ? [gate.command] : [])].join(' ')
  if (command.trim() === '') continue
  const script = scriptOf(command)
  const isMachineLocal = /machine-local/i.test(String(gate.tree ?? ''))
  if (script === null) continue
  if (script.external && !isMachineLocal) problems.push('row ' + gate.id + ' runs an absolute script path but its working tree does not say machine-local: ' + command)
  if (!script.external && isMachineLocal) problems.push('row ' + gate.id + ' claims machine-local but runs an in-repo command: ' + command)
  // A GENERATOR row registered as a gate must run in its CHECKING form: without --check it rewrites the
  // artifact it publishes and exits 0, repairing the drift it was registered to report.
  const asciiRuns = command.split(new RegExp('[^\\x20-\\x7e]+'))
  const bareGenerators = asciiRuns.filter((run) => /gen-[^\s/]*\.mjs/.test(run) && !run.includes('--check') && !GENERATOR_PRODUCERS.has((/([^\s/]*\.mjs)/.exec(run) ?? [])[1] ?? ''))
  if (!script.external && bareGenerators.length > 0) {
    problems.push('row ' + gate.id + ' runs a generator WITHOUT --check: ' + bareGenerators[0].trim().slice(0, 70))
  }
  if (script.external && !machineLocalNames.has(script.name)) problems.push('row ' + gate.id + ' runs ' + script.name + ', which MACHINE_LOCAL does not register (name the reason and the expiry)')
  if (!script.external) declaredScripts.add(script.name)
}

// (3) the upstream target line has ONE source: platform-line.json at the repository root (G1-S7).
// release.yml reads it through the `platform-line` job outputs and must not duplicate the values.
const platformLinePath = join(repo, 'platform-line.json')
let platformVersion = null
if (!existsSync(platformLinePath)) {
  problems.push('platform-line.json is missing at the repository root — the upstream target line has no single source')
} else {
  try {
    const line = JSON.parse(readFileSync(platformLinePath, 'utf8'))
    if (typeof line.version !== 'string' || typeof line.floor !== 'string') problems.push('platform-line.json must declare version and floor strings')
    else platformVersion = line.version
  } catch { problems.push('platform-line.json is not valid JSON') }
}
if (existsSync(releasePath)) {
  const workflow = readFileSync(releasePath, 'utf8')
  if (/^\s*PLATFORM_VERSION:\s*\S+/m.test(workflow) || /^\s*PLATFORM_FLOOR:\s*\S+/m.test(workflow)) {
    problems.push('release.yml still duplicates the platform line (PLATFORM_VERSION/PLATFORM_FLOOR env) — consume the platform-line job outputs instead')
  }
  if (!workflow.includes('needs.platform-line.outputs')) problems.push('release.yml does not consume the platform-line job outputs (the JSON must drive the jobs)')
}
if (platformVersion === null) problems.push('the upstream target line cannot be read from platform-line.json — it has no single source')
else {
  for (const gate of registryGates) {
    const command = [...(Array.isArray(gate.argv) ? gate.argv : Array.isArray(gate.ci?.argv) ? gate.ci.argv : []), ...(typeof gate.command === 'string' ? [gate.command] : [])].join(' ')
    for (const match of command.matchAll(/--upstream\s+([^\s`]+)/g)) {
      // A `<placeholder>` argument documents the shape without naming a machine path; only a
      // CONCRETE path can be stale, so only a concrete path is judged.
      if (match[1].startsWith('<')) continue
      const expected = 'dsh-upstream-' + platformVersion
      if (!match[1].replace(/\\/g, '/').endsWith(expected)) {
        problems.push('row ' + gate.id + ' points --upstream at ' + match[1] + ' but release.yml declares PLATFORM_VERSION ' + platformVersion + ' (the tree must end in ' + expected + ')')
      }
    }
  }
}

// (4) execution containment: declared in-repo scripts are executed by the CI action or registered.
// Comments are inert: a prose mention of an input or a script is not a reference (the N11
// precedent). Block-scalar comments inside `run: |` are line comments too, so one filter covers both.
const actionText = readFileSync(actionPath, 'utf8')
  .split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n')
// G0-5: the manifest is the register both halves read (direction 2 + toolchain exceptions).
const manifestPath = join(root, 'scripts', 'gate-manifest.json')
const manifestGates = existsSync(manifestPath) ? (JSON.parse(readFileSync(manifestPath, 'utf8')).gates ?? []) : []

// W10 M3b2: the action may run a REGISTRY LANE instead of naming every script. A lane covers the
// rows it selects, so containment must count those rows (CI override argv wins over the table form).
const ACTION_LANE_RUNS = [...actionText.matchAll(/run-gates\.mjs\s+ci\s+--lane\s+(ci-[a-z-]+)/g)].map((match) => match[1])
const laneCoveredScripts = new Set()
const laneCoveredTools = new Set()
for (const gate of manifestGates) {
  if (!ACTION_LANE_RUNS.some((lane) => Array.isArray(gate.lanes) && gate.lanes.includes(lane))) continue
  const declared = gate.ci !== undefined && Array.isArray(gate.ci.argv) ? gate.ci.argv : gate.argv
  // Step rows carry shell `command` text (A1b/A3b); the lane executes it, so its scripts are
  // covered too. Tokenise on shell separators so `a.mjs && b.mjs` counts both.
  const tokens = [...(declared ?? []), ...(typeof gate.command === 'string' ? gate.command.split(/[\s|&;()]+/) : [])]
  for (const token of tokens) {
    if (/scripts\//.test(token) && /\.mjs$/.test(token)) laneCoveredScripts.add(token.replace(/^.*[\\/]/, ''))
    if (token.includes('oxlint/bin/oxlint')) laneCoveredTools.add('oxlint/bin/oxlint')
    if (token.includes('vitest/vitest.mjs')) laneCoveredTools.add('vitest/vitest.mjs')
    if (token.includes('typescript/lib/tsc.js')) laneCoveredTools.add('typescript/lib/tsc.js')
  }
}
/** A script counts as executed when the action names it OR invokes a lane whose rows run it. */
const executedByAction = (script) => actionText.includes(script) || laneCoveredScripts.has(script)
for (const entry of CI_ONLY) {
  if (!executedByAction(entry.script)) problems.push('the ciOnly register names ' + entry.script + ', which the CI action does not execute — stale register entry')
}
for (const script of declaredScripts) {
  if (executedByAction(script)) continue
  if (CI_NOT_EXECUTED.some((entry) => entry.script === script)) { notes.push(script + ' is local-runner only (registered)'); continue }
  problems.push('the table declares ' + script + ' but the CI action never runs it and no register entry covers it — a declared check nobody executes is not a gate')
}

// ── W10 M3: registry -> generated views -> CI wiring ───────────────────────────────────────────
// The registry is the source; the manifest and the CONTRIBUTING table are generated from it. These
// checks judge the committed views and the CI wiring AGAINST the registry (the old direction let a
// hand-edited table or an action text change silently re-number ids).
for (const problem of validateRegistry(registry)) problems.push('registry: ' + problem)
if (registryGates.length !== manifestGates.length || JSON.stringify(registryGates) !== JSON.stringify(manifestGates)) {
  const byId = new Map(manifestGates.map((gate) => [gate.id, gate]))
  const differing = registryGates.filter((gate) => JSON.stringify(gate) !== JSON.stringify(byId.get(gate.id))).map((gate) => gate.id)
  problems.push('gate-manifest.json does not match the registry rendering (first differing: ' + (differing.length === 0 ? 'row count ' + registryGates.length + ' vs ' + manifestGates.length : differing.slice(0, 6).join(', ')) + ') - the manifest is generated; rerun gen-gate-manifest.mjs then gen-checks-fact.mjs')
}
const actionFamilyScripts = new Set([...actionText.matchAll(/scripts\/([A-Za-z0-9._-]+\.mjs)/g)].map((match) => match[1]))
const registryCiScripts = new Set()
for (const gate of registryGates) {
  if (!gate.lanes.some((lane) => lane.startsWith('ci-'))) continue
  // Runnable rows carry argv; step rows carry a shell `command` (A1b). Both name family scripts:
  // tokenise command text on shell separators so `a.mjs && b.mjs` counts both.
  const tokens = [...(gate.argv ?? []), ...(typeof gate.command === 'string' ? gate.command.split(/[\s|&;()]+/) : [])]
  for (const token of tokens) {
    if (!/scripts\//.test(token) || !/\.mjs$/.test(token)) continue
    registryCiScripts.add(token.replace(/^.*[\\/]/, ''))
  }
}
const coveredScripts = new Set([...actionFamilyScripts, ...laneCoveredScripts])
for (const script of registryCiScripts) {
  if (!coveredScripts.has(script)) problems.push('the registry carries ' + script + ' on a ci-* lane but the action neither runs it nor invokes a lane that covers it - declare the lane call (or stop carrying the row)')
}
for (const script of actionFamilyScripts) {
  if (script === 'run-gates.mjs') continue
  if (WORKFLOW_STEPS.has(script)) continue
  if (!registryCiScripts.has(script)) problems.push('the CI action runs ' + script + ' but no registry row carries it on a ci-* lane - a wild check (add it to packages/scripts/gates/registry.mjs or stop running it)')
}
for (const lane of ['ci-static', 'ci-unit']) {
  if (!ACTION_LANE_RUNS.includes(lane)) problems.push('the CI action does not invoke run-gates --lane ' + lane + ' - the action must run the registry lane instead of a hand-written command list (W10 M3b2)')
}

// (4c) G0-5: toolchain rows used to be judged on NEITHER side — scriptOf() returns null for node_modules
// paths, so tsc/oxlint/vitest never reached the containment loop, and deleting the lint step turned
// nothing red (0.24.0 shipped 18 lint errors past every gate this way). Judge them by TOOL NAME, and let
// a manifest entry with a reason stand in for a check this action deliberately does not run.
for (const tool of ['typescript/lib/tsc.js', 'oxlint/bin/oxlint', 'vitest/vitest.mjs']) {
  const row = registryGates.find((entry) => [...(Array.isArray(entry.argv) ? entry.argv : Array.isArray(entry.ci?.argv) ? entry.ci.argv : []), ...(typeof entry.command === 'string' ? [entry.command] : [])].join(' ').includes(tool))
  if (row === undefined) continue
  if (actionText.includes(tool) || laneCoveredTools.has(tool)) continue
  const registered = manifestGates.find((gate) => typeof gate.human === 'string' && gate.human.includes(tool) && typeof gate.reason === 'string')
  if (registered !== undefined) { notes.push(tool + ' is registered as a declared local check: ' + registered.reason); continue }
  problems.push('row ' + row.id + ' declares ' + tool + ' but neither this action nor a manifest entry with a reason covers it — a deleted step would go unnoticed (G0-5)')
}

// (6) composite-action input references must be declared (v46 S1.9, finding T7-01).
// A composite action reads only the inputs its `inputs:` block declares; any other name
// evaluates to the empty string, so an `if:` built on it is false forever and the step is
// dead while the workflow still lists it — the T7-01 failure mode.
const inputsBlock = /^inputs:\n([\s\S]*?)^runs:/m.exec(actionText)
const declaredInputs = new Set([...(inputsBlock === null ? '' : inputsBlock[1]).matchAll(/^ {2}([a-z_]+):/gm)].map((match) => match[1]))
if (declaredInputs.size === 0) problems.push(actionPath + ': the inputs: block parsed empty — the reference check cannot decide (a vacuum pass is not a pass)')
const referencedInputs = new Set([...actionText.matchAll(/\binputs\.([a-z_]+)/g)].map((match) => match[1]))
for (const name of referencedInputs) {
  if (!declaredInputs.has(name)) problems.push(actionPath + ': references inputs.' + name + ', which the inputs: block does not declare — the expression is empty-string false, so that step never runs')
}
notes.push('composite action: ' + declaredInputs.size + ' declared input(s), ' + referencedInputs.size + ' referenced')

// (4b) G0-5 direction 2: CI-only scripts are allowed ONLY when the manifest registers them (with a reason
// where they are not gates). This is the missing half that used to be a note — a wild check could run in CI
// while nothing on either side named it. The old unexplained `verify-client*` filter is gone with it: those
// entries are registered like every other one.
const ciOnly = [...new Set([...actionText.matchAll(/scripts\/([A-Za-z0-9._-]+\.mjs)/g)].map((match) => match[1]))]
  .filter((script) => script !== 'run-gates.mjs')
  .filter((script) => !declaredScripts.has(script))
  .sort()
for (const script of ciOnly) {
  const registered = manifestGates.find((gate) => typeof gate.human === 'string' && gate.human.includes(script))
  if (registered === undefined) problems.push('the CI action runs ' + script + ' but neither the table nor the manifest registers it — a wild check (G0-5 direction 2)')
}
if (ciOnly.length > 0) notes.push('CI-only (registered in the manifest): ' + ciOnly.join(', '))

// (5) every count word in the docs equals the row count.
const countFiles = [contributingPath, join(repo, 'README.md'), join(root, 'scripts', 'verify-client-tokens.mjs')]
const words = { eighteen: 18, twenty: 20, 'twenty-one': 21, 'twenty-two': 22 }
for (const file of countFiles) {
  if (!existsSync(file)) continue
  for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
    // Both spellings the docs use: "22-step gate" and "all 22 steps".
    for (const match of line.matchAll(/([0-9]+)[- ]steps?\b|\b(eighteen|twenty|twenty-one|twenty-two)\b/g)) {
      const value = match[1] !== undefined ? Number(match[1]) : words[match[2]]
      if (value !== tableRows.length) problems.push(file + ':' + (index + 1) + ' says "' + match[0] + '" but the gate table has ' + tableRows.length + ' rows')
    }
  }
}

// P0-prime（迁移角）：不可证伪必须显式声明 —— 每条 script 要么有 drillCmd，要么写明 noDrillReason，
// 两者皆无就是"忘了加"，不得沉默通过（与「没有对象名的绿＝红」同构）。
// ── G2/M1 (report half): four meta-criteria over the MANIFEST (the execution surface).
// They are computed and printed here, but they do NOT decide yet: step ① of the plan keeps this
// gate's verdict unchanged through the observation period, and each criterion earns its enforcing
// flip by its own mutation record at M5. This block is REAL CODE and not a comment precisely
// because the previous revision of this spot was a comment: the rule above was stated in prose
// and its loop body was empty, so `drillCmd-or-noDrillReason` had never been checked once.
const report = argv.includes('--report')
const overlayArg = (argv.find((entry) => entry.startsWith('--overlay=')) ?? '').slice('--overlay='.length)
const overlayRoot = overlayArg === '' ? softOverlay() : resolve(overlayArg)
const familyVer = familyVersion(root)
// SC1a-01: every machine-local/CI registration is a debt with an expiry; the
// gate itself must evaluate that expiry on the CI lane, not only when a local
// run happens to notice. A reached expiry is a problem, never an observation.
if (familyVer !== undefined) {
  for (const entry of [...MACHINE_LOCAL, ...CI_NOT_EXECUTED, ...CI_ONLY]) {
    // Prose expiries are a separate debt (normalising them is S4 follow-up);
    // this check guarantees every VERSION expiry is evaluated in CI.
    if (typeof entry.expiry !== 'string' || !/^\d+\.\d+\.\d+$/.test(entry.expiry)) continue
    const problemsInEntry = exemptionProblems(entry, familyVer)
    if (problemsInEntry.length > 0) problems.push('registration ' + JSON.stringify(entry.script ?? '?') + ': ' + problemsInEntry.join('; '))
  }
}
const observations = []
const axisRegister = (() => {
  try {
    const facts = JSON.parse(readFileSync(join(root, 'scripts', 'family-facts.json'), 'utf8'))
    const checks = (facts.facts ?? []).find((fact) => fact.id === 'checks')
    return new Map((checks?.machine?.pendingAxes ?? []).map((entry) => [entry.axis, entry]))
  } catch { return new Map() }
})()

const note = (criterion, subject, detail) => {
  // G0/0.7 F-04: the register gate lives in the ONE sink, so EVERY axis is covered by
  // construction. It used to sit in observeAxis, which exactly one axis called - so a
  // registered expiry never fired for the other six (measured: expiry set to the current
  // version still exited 0). Keeping one path also means a new axis cannot miss the gate.
  const entry = axisRegister.get(criterion)
  if (entry !== undefined && familyVer !== undefined) {
    const problemsInEntry = exemptionProblems(entry, familyVer)
    if (problemsInEntry.length > 0) {
      problems.push((detail === undefined ? '' : detail) + ' - the ' + criterion + ' register: ' + problemsInEntry.join('; '))
      return
    }
  }
  observations.push({ criterion, subject, detail })
}
for (const gate of manifestGates) {
  // Step rows are command text executed by their lane/action; external rows document another
  // owner's command. Neither is a runnable check, so the executability axis does not judge them.
  if (gate.kind === 'step' || gate.kind === 'external') continue
  const human = String(gate.human ?? '')
  const argvRow = Array.isArray(gate.argv) ? gate.argv : null
  // (R1) executability: the row must declare ONE executable command, and the script it names must
  // exist in the tree the row declares. gate-34 (a composite prose cell: six commands in one row)
  // is the live specimen - its reason is named, not guessed.
  if (argvRow === null || argvRow.length === 0) {
    note('executability', gate.id, (gate.argvProblem === undefined ? 'declares no argv' : gate.argvProblem) + ' - declare one executable command (split the cell or add an argv with a value source)')
  } else if (argvRow[0].startsWith('-')) {
    note('executability', gate.id, 'argv[0]=' + JSON.stringify(argvRow[0]) + ' is not a command - name the script the row runs')
  } else if (argvRow[0] === 'node' && argvRow.length > 1 && !argvRow[1].startsWith('-') && !argvRow[1].startsWith('<')) {
    const target = argvRow[1]
    const base = gate.tree === 'overlay' ? overlayRoot : repo
    const resolved = /^[A-Za-z]:[\\/]/.test(target) ? target : join(base, target)
    // Registered rows are not gaps. gate-13/14/15 run audit scripts that exist only on the machine
    // that owns them (MACHINE_LOCAL) and the local-runner rows are registered too (CI_NOT_EXECUTED);
    // the overlay-tree rows declare a tree this layout does not carry. Their registration IS the
    // machine-local / overlay declaration, so the executability axis must not count them again -
    // otherwise CI reports a live gap for every row that is legitimately un-runnable there.
    const registeredName = target.replace(/^.*[\\/]/, '')
    const registeredElsewhere = MACHINE_LOCAL.some((entry) => entry.script === registeredName) || CI_NOT_EXECUTED.some((entry) => entry.script === registeredName)
    const overlayAbsent = gate.tree === 'overlay' && !existsSync(base)
    if (!registeredElsewhere && !overlayAbsent) {
    if (!existsSync(base)) note('executability', gate.id, 'the ' + String(gate.tree) + ' tree is not present at ' + base + ' - the script cannot be resolved (and that is not a pass)')
    else if (!existsSync(resolved)) note('executability', gate.id, 'runs ' + target + ', which does not exist at ' + resolved)
    }
  }
  // (R2) no placeholders: a `<...>` in the EXECUTABLE form documents a shape and cannot run a
  // criterion. The scan is on the JOINED argv (not the tokenised array), so a multi-word
  // placeholder stays whole (R124); a placeholder that appears only in the human annotation is
  // prose about usage, not an argument this row passes.
  const executable = argvRow === null ? '' : argvRow.join(' ')
  const declaredSources = argsSources[gate.id] ?? {}
  for (const token of executable.matchAll(/<[^>]*>/g)) {
    if (typeof declaredSources[token[0]] === 'string' && declaredSources[token[0]].trim() !== '') continue
    note('no-placeholders', gate.id, 'the row carries ' + token[0] + ' - declare the value (an args source) or register the row as pending')
  }
  // The axis register escalates: a note stays a note during migration, but once the family version
// reaches the register entry's own expiry the same observation becomes a PROBLEM - the debt's
// expiry is what makes it self-enforcing instead of a hint that outlives its migration.
// Declared drills: how a row's green can be turned red (one home: scripts/drill-declarations.json,
// read directly like the args-sources table). The rows the mutation ledger has proven declare the
// ledger invocation itself, so a declaration cannot drift from its proof.
let drillDeclarations = {}
const drillPath = join(root, 'scripts', 'drill-declarations.json')
if (existsSync(drillPath)) {
  try { drillDeclarations = JSON.parse(readFileSync(drillPath, 'utf8')).drills ?? {} }
  catch (error) { console.error('verify-gate-manifest: ' + drillPath + ' is unreadable (' + (error instanceof Error ? error.message : String(error)) + ') - fix the declaration table'); return { status: 2, json: null } }
}
  // (R4) falsifiability carrier: every row states how its green can be turned red (drillCmd), or
  // why it cannot be yet (noDrillReason). Neither means somebody forgot, which G6's gate-truth counts.
  const declaredDrill = drillDeclarations[gate.id]
  if (typeof gate.drillCmd !== 'string' && typeof gate.noDrillReason !== 'string') {
    if (declaredDrill !== undefined && (typeof declaredDrill.drillCmd === 'string' || typeof declaredDrill.noDrillReason === 'string')) {
      // a declared drill satisfies the carrier axis: emit NO observation for this row
    } else
    // G0/0.7 review fix: this call site still named `observeAxis`, the helper the F-04 refactor removed
    // when it moved the register gate into the ONE sink (`note`). The shape was unreachable until a gate
    // with neither drillCmd nor noDrillReason was registered - the 51st row (gen-line-manifest --check)
    // was the first, and it crashed the whole meta-gate with ReferenceError instead of reporting. The
    // comment above `note` claims "a new axis cannot miss the gate"; a new ROW could still miss the sink.
    note('falsifiability-carrier', gate.id, 'declares neither drillCmd nor noDrillReason - a green nobody can turn red is an F=0 candidate')
  }
}
const CRITERIA = [
  'argv-ci-parity', 'executability', 'no-placeholders', 'expiry-due', 'falsifiability-carrier']
// G0-0.4 report-only stage (inserted BEFORE the problems exit, i.e. on every non-json run):
// the manifest argv is the CLAIM about how a gate runs, the composite action is the FACT.
const ACTION_CI_TEXT = readFileSync(actionPath, 'utf8').split(String.fromCharCode(92) + String.fromCharCode(10)).join(String.fromCharCode(32))
const ACTION_CI_LINES = ACTION_CI_TEXT.split(String.fromCharCode(10))
let parityChecked = 0
// Substitution table (G0-0.4 stage 2): flags the composite action legitimately adds or swaps,
// each with the reason it is NOT drift. A mismatch outside this table still fires.
const ARGV_CI_SUBSTITUTIONS = {
  'gate-16': 'ci runs the same profile-bundle verifier against a real home instead of --self-test',
  'gate-25': 'ci adds --upstream: it additionally requires upstream alignment',
  'gate-27': 'ci adds --our-scope: it narrows the platform range check further',
  'gate-28': 'ci runs the --self-test form of the same verifier',
  'gate-46': 'ci runs the probe lane form (--probes with a baseline reporter) instead of --coverage',
}
let paritySubstituted = 0
for (const gate of manifestGates) {
  const row = Array.isArray(gate.argv) ? gate.argv : null
  if (row === null || row.length < 2 || String(row[0]).startsWith('-')) continue
  const script = String(row[1]).split('/').pop()
  if (!script.endsWith('.mjs')) continue
  const ciLines = ACTION_CI_LINES.filter((line) => line.includes(script))
  if (ciLines.length === 0) continue
  parityChecked += 1
  const flagsOf = (text) => text.split(String.fromCharCode(32)).filter((t) => t.startsWith('-') && t.length > 1).sort().join(String.fromCharCode(32))
  const mf = flagsOf(row.join(String.fromCharCode(32)))
  const ciSets = ciLines.map((line) => flagsOf(line))
  if (ARGV_CI_SUBSTITUTIONS[gate.id] !== undefined) { paritySubstituted += 1; continue }
  if (!ciSets.includes(mf)) note('argv-ci-parity', gate.id, 'flag mismatch: manifest [' + mf + '] vs action.yml ' + JSON.stringify(ciSets) + ' for ' + script)
}
if (!argv.includes('--json')) console.log('argv-ci-parity: compared ' + parityChecked + ' gate(s) also invoked by the composite action; ' + paritySubstituted + ' registered substitution(s)')
// G2/M5: the registry is a LEDGER over these observations. It consumes this object instead of
// re-deriving them (a second implementation of a discovery is how two counts start to differ).
if (argv.includes('--json')) {
  const payload = { schema: 1, manifestRows: manifestGates.length, observedRows: manifestGates.length, familyVersion: familyVer === undefined ? null : familyVer, tableRows: tableRows.length, criteria: CRITERIA, observations, problems, notes }
  if (options.silent !== true) console.log(JSON.stringify(payload, null, 2))
  return { status: problems.length > 0 ? 1 : 0, json: payload }
}
if (report) {
  console.log('verify-gate-manifest [report] ' + manifestGates.length + ' manifest row(s), family version ' + String(familyVer) + ' - ' + observations.length + ' observation(s)')
  for (const criterion of CRITERIA) {
    const list = observations.filter((entry) => entry.criterion === criterion)
    console.log('  ' + criterion + ': ' + list.length)
    for (const entry of list.slice(0, 8)) console.log('    - ' + entry.subject + ': ' + entry.detail)
    if (list.length > 8) console.log('    ... ' + (list.length - 8) + ' more')
  }
} else if (observations.length > 0) {
  console.log('verify-gate-manifest: observation period - ' + observations.length + ' pending meta-item(s) over ' + CRITERIA.length + ' criterion(s); run --report for the list (the enforcing half lands with M5)')
}
if (problems.length > 0) {
  console.error('verify-gate-manifest: ' + problems.length + ' problem(s)')
  for (const problem of problems) console.error('  - ' + problem)
  return { status: 1, json: null }
}
console.log('verify-gate-manifest: OK — ' + tableRows.length + ' declared step(s), ' + declaredScripts.size + ' in-repo script(s), upstream line ' + platformVersion
  + (notes.length > 0 ? '; ' + notes.join('; ') : ''))
return { status: 0, json: null }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(verifyGateManifest().status)
}
