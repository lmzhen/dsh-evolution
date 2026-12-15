#!/usr/bin/env node
/**
 * run-gates — execute the 12-row gate registry (packages/scripts/gates.json) and the
 * informational lane steps. G01–G12 mapping per 18 §3.1 / 12 §6.
 *
 * Usage:
 *   node packages/scripts/run-gates.mjs [--root <tree>] [--typescript <path>] [--json] [--json-out <path>]
 *        [--lane <name>] [--only G01,G02] [--allow-pending] [--skip-tests] [--skip-doc-links] [--list]
 *
 * Semantics (DCR-GATE-02 / 18 §3.3, confirmed by Lead):
 *   - implemented rows are executed for real; exit 0 = PASS, 1 = FAIL, 2 = CANNOT-DECIDE,
 *     3 = contract error; PENDING rows (not implemented yet) are never executed and never pass.
 *   - overall exit: 1 if any implemented row/step FAILs; 3 on registry/contract error;
 *     2 if any implemented row is CANNOT-DECIDE or (unless --allow-pending) any row/step is PENDING;
 *     0 only when all selected rows PASS and no step is PENDING/FAIL.
 *   - `--allow-pending` is for local development only: it relaxes exit 2 for PENDING rows/steps,
 *     never for FAIL or CANNOT-DECIDE; the verdict stays "incomplete", pending rows stay PENDING.
 *   - steps: `tests` (node --test over tests/**\/*.test.ts; lane step, not a gate row) and
 *     `doc-links` (active docs relative Markdown links). A failing step fails the run; a PENDING
 *     step (no tests / no active docs yet) is reported PENDING and is not counted as passing.
 *   - `--only` / `--lane` select a subset of rows; steps are skipped in a filtered run.
 *   - F2/33 review: G01 requires TypeScript AST; run-gates forwards `--typescript <path>` to every
 *     runner and inherits `DSH_EVOLUTION_TYPESCRIPT` via env. Without TS G01 exits 2 (CANNOT-DECIDE),
 *     so G01/G02/overall can never PASS; `--allow-pending` never relaxes CANNOT-DECIDE/FAIL.
 *   - G05 (platform-contract): inherits DSH_EVOLUTION_PLATFORM for live rc.2 anchor verification
 *     (frozen anchors otherwise; absent is printed as DEFERRED and never claimed green).
 *   - G06 (parity): a PENDING requirement makes the row CANNOT-DECIDE (exit 2; never PASS); a partial
 *     implementation surface or a broken registry entry makes it FAIL (exit 1). --allow-pending does
 *     not relax either: parity stays incomplete until every C1/C2 registry item is implemented.
 *   - G07 (mutations): runs <=30 anchors on a throw-away copy in the OS temp dir (or --work <dir>;
 *     row timeout 360s); a non-killing anchor fails the row.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import {
  SCRIPTS_DIR, findRepoRoot, locateLayout, parseCli, relPosix, walk, writeJsonOut,
} from './_lib/gate-common.mjs'

const EXPECTED_IDS = ['G01', 'G02', 'G03', 'G04', 'G05', 'G06', 'G07', 'G08', 'G09', 'G10', 'G11', 'G12']

function readRegistry(root, layout) {
  const candidates = [layout.scriptsRoot && join(layout.scriptsRoot, 'gates.json'), join(SCRIPTS_DIR, 'gates.json')].filter(Boolean)
  const path = candidates.find((p) => existsSync(p))
  if (!path) return { path: null, error: `gates.json not found (looked in ${candidates.join(', ')})` }
  let reg
  try {
    reg = JSON.parse(readFileSync(path, 'utf8'))
  } catch (err) {
    return { path, error: `gates.json is not valid JSON: ${err.message}` }
  }
  if (!reg || !Array.isArray(reg.rows)) return { path, error: 'gates.json has no rows[]' }
  const ids = reg.rows.map((r) => r?.id)
  if (reg.rows.length !== EXPECTED_IDS.length) return { path, error: `gates.json must contain exactly ${EXPECTED_IDS.length} rows G01–G12; found ${reg.rows.length} (${ids.join(',')})` }
  if (ids.join(',') !== EXPECTED_IDS.join(',')) return { path, error: `gates.json row ids must be exactly G01..G12 in order; found ${ids.join(',')}` }
  for (const r of reg.rows) {
    if (!r.name || !r.runner || !Array.isArray(r.lanes) || !['implemented', 'pending'].includes(r.status)) {
      return { path, error: `row ${r.id} is malformed (needs name/runner/lanes/status implemented|pending)` }
    }
    if (r.status === 'implemented' && typeof r.runner !== 'string') return { path, error: `row ${r.id} is implemented but has no runner` }
  }
  return { path, reg, error: null }
}

function parseSummary(gateName, stdout) {
  let text = stdout.trim()
  if (!text) return null
  try {
    const parsed = JSON.parse(text)
    if (gateName === 'verify-budget') {
      const v = parsed.violations ?? []
      return {
        verdict: parsed.exit === 0 ? 'PASS' : parsed.exit === 1 ? 'FAIL' : parsed.exit === 2 ? 'CANNOT-DECIDE' : 'CONTRACT',
        scanner: parsed.scanner ?? null,
        buckets: parsed.source?.buckets ?? null,
        functions: parsed.functions ? { scanner: parsed.functions.scanner, total: parsed.functions.total, ge80: parsed.functions.ge80, over100: parsed.functions.over100Count, ge200: parsed.functions.ge200, applyRowMax: parsed.functions.applyRowMax?.lines, max: parsed.functions.max?.lines } : null,
        tests: parsed.tests ? { specs: parsed.tests.specs, lines: parsed.tests.lines, declared: parsed.tests.declaredTests, maxSpec: parsed.tests.maxSpec?.lines } : null,
        scripts: parsed.scripts ? { files: parsed.scripts.files, lines: parsed.scripts.lines, root: parsed.scripts.root, fallback: parsed.scripts.fallback } : null,
        generated: parsed.generated ?? null,
        typescript: parsed.typescript ?? null,
        pending: parsed.pending ?? [],
        cannotDecide: parsed.cannotDecide ?? [],
        violations: v.map((x) => ({ code: x.code, message: x.message, file: x.file, line: x.line })),
      }
    }
    if (gateName === 'verify-structure') {
      const v = parsed.violations ?? []
      return {
        verdict: parsed.exit === 0 ? 'PASS' : parsed.exit === 1 ? 'FAIL' : parsed.exit === 2 ? 'CANNOT-DECIDE' : 'CONTRACT',
        rules: parsed.rules ?? [],
        exports: parsed.exports ? { keys: parsed.exports.keys?.length, expected: parsed.exports.expected?.length, missing: parsed.exports.missing, extra: parsed.exports.extra, forbidden: parsed.exports.forbidden, entries: parsed.exports.entries?.map((e) => ({ key: e.key, built: Boolean(e.source) })) } : null,
        rows: parsed.rows ? { plan: parsed.rows.plan?.counts, all: parsed.rows.all?.count ?? null, allPresent: Boolean(parsed.rows.all?.present), host: parsed.rows.host?.count ?? null, hostPresent: Boolean(parsed.rows.host?.present) } : null,
        imports: parsed.imports ? { files: parsed.imports.files, edges: parsed.imports.edges, value: parsed.imports.value, typeOnly: parsed.imports.typeOnly, platformPackages: parsed.imports.platformPackages?.map((x) => `${x.file}:${x.line} ${x.specifier}`), domainKernelType: parsed.imports.domainKernelType?.length, crossDomain: parsed.imports.domainCrossEdges?.length } : null,
        generated: parsed.generated ?? null,
        dynamic: parsed.dynamic ?? [],
        policy: parsed.policy ?? null,
        pending: parsed.pending ?? [],
        cannotDecide: parsed.cannotDecide ?? [],
        violations: v.map((x) => ({ rule: x.rule, code: x.code, message: x.message, file: x.file, line: x.line })),
      }
    }
    if (gateName === 'verify-platform-contract') {
      return {
        verdict: parsed.exit === 0 ? 'PASS' : parsed.exit === 1 ? 'FAIL' : parsed.exit === 2 ? 'CANNOT-DECIDE' : 'CONTRACT',
        anchors: parsed.anchors ? { source: parsed.anchors.source, verifiedAgainstSource: parsed.anchors.verifiedAgainstSource, checks: parsed.anchors.checks, expectedVersion: parsed.anchors.expectedVersion } : null,
        manifests: parsed.manifests ? { familyVersion: parsed.manifests.familyVersion, packages: Object.keys(parsed.manifests.packages ?? {}).length } : null,
        rows: parsed.rows?.rows ?? null,
        client: parsed.client ? { envelope: parsed.client.envelope, inject: parsed.client.inject?.length ?? 0, files: parsed.client.files } : null,
        deferred: (parsed.static?.deferred ?? []).map((d) => d.surface),
        pending: parsed.pending ?? [],
        cannotDecide: parsed.cannotDecide ?? [],
        violations: parsed.violations ?? [],
      }
    }
    if (gateName === 'verify-parity') {
      return {
        verdict: parsed.exit === 0 ? 'PASS' : parsed.exit === 1 ? 'FAIL' : parsed.exit === 2 ? 'CANNOT-DECIDE' : 'CONTRACT',
        parity: parsed.summary ?? null,
        pending: parsed.pending ?? [],
        pendingItems: (parsed.pendingItems ?? []).slice(0, 80).map((p) => `${p.id} [${p.phase ?? '?'}]: ${p.reason}`),
        cannotDecide: parsed.cannotDecide ?? [],
        violations: (parsed.violations ?? []).map((v) => ({ code: v.code, message: `${v.id}: ${v.message}` })),
      }
    }
    if (gateName === 'verify-mutations') {
      return {
        verdict: parsed.exit === 0 ? 'PASS' : parsed.exit === 1 ? 'FAIL' : parsed.exit === 2 ? 'CANNOT-DECIDE' : 'CONTRACT',
        mutations: parsed.summary ?? null,
        anchors: (parsed.anchors ?? []).map((a) => ({ id: a.id, kind: a.kind, gate: a.gate ?? null, status: a.status, ms: a.ms, ...(a.reason ? { reason: a.reason } : {}), ...(a.deltas ? { deltas: a.deltas } : {}) })),
        cannotDecide: parsed.cannotDecide ?? [],
        violations: (parsed.violations ?? []).map((v) => ({ code: v.code, message: `${v.id}: ${v.message}` })),
      }
    }
    return { verdict: parsed.exit === 0 ? 'PASS' : parsed.exit === 1 ? 'FAIL' : parsed.exit === 2 ? 'CANNOT-DECIDE' : 'CONTRACT', violations: parsed.violations ?? [], pending: parsed.pending ?? [] }
  } catch {
    return null
  }
}

function runGate(row, root, scriptsDir, tsArg) {
  const runnerPath = resolve(scriptsDir, row.runner)
  const started = Date.now()
  if (!existsSync(runnerPath)) {
    return { id: row.id, name: row.name, status: 'CANNOT-DECIDE', exit: null, ms: Date.now() - started, reason: `implemented row ${row.id} is missing runner ${runnerPath}`, summary: null }
  }
  const timeout = row.timeoutMs ?? 180000
  const args = [runnerPath, '--root', root, '--json']
  if (tsArg !== undefined) args.push('--typescript', tsArg)
  const res = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024 })
  const ms = Date.now() - started
  const exit = res.status
  let status
  if (res.error && res.error.code === 'ETIMEDOUT') status = 'FAIL'
  else if (exit === 0) status = 'PASS'
  else if (exit === 1) status = 'FAIL'
  else if (exit === 2) status = 'CANNOT-DECIDE'
  else if (exit === 3) status = 'CONTRACT'
  else status = 'FAIL'
  const summary = parseSummary(row.name, res.stdout ?? '')
  const stderr = (res.stderr ?? '').trim()
  return {
    id: row.id, name: row.name, status, exit: exit ?? null, ms,
    ...(res.error ? { reason: `spawn error: ${res.error.message}` } : {}),
    ...(stderr ? { stderr: stderr.slice(-2000) } : {}),
    ...(summary ? { summary } : { reason: 'runner produced no parseable --json report' }),
  }
}

function collectSpecs(packageRoot) {
  const testsRoot = packageRoot ? join(packageRoot, 'tests') : null
  if (!testsRoot || !existsSync(testsRoot)) return []
  return walk(testsRoot).filter((f) => /\.(test|spec)\.tsx?$/.test(f)).sort()
}

function runTestsStep(root, layout, timeoutMs) {
  const specs = collectSpecs(layout.packageRoot)
  if (specs.length === 0) return { id: 'tests', title: 'existing test suite (node --test)', status: 'PENDING', exit: null, reason: 'no tests/**/*.test.ts specs found', summary: { specs: 0 } }
  const started = Date.now()
  // Absolute paths so the step works for --root snapshots/overlays; cwd = root keeps relative test fixtures stable.
  const res = spawnSync(process.execPath, ['--test', ...specs], { cwd: root, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 })
  const ms = Date.now() - started
  const out = `${res.stdout ?? ''}\n${res.stderr ?? ''}`
  const num = (re) => { const m = out.match(re); return m ? Number(m[1]) : null }
  const tests = num(/^ℹ tests (\d+)\s*$/m)
  const pass = num(/^ℹ pass (\d+)\s*$/m)
  const fail = num(/^ℹ fail (\d+)\s*$/m)
  const cancelled = num(/^ℹ cancelled (\d+)\s*$/m)
  const durationMs = num(/^ℹ duration_ms ([\d.]+)\s*$/m)
  const ok = res.status === 0 && (fail === null || fail === 0)
  return {
    id: 'tests', title: 'existing test suite (node --test)', status: ok ? 'PASS' : 'FAIL', exit: res.status ?? null, ms,
    summary: { specs: specs.length, tests, pass, fail, cancelled, durationMs, reporter: 'node --test' },
    ...(res.error ? { reason: res.error.message } : {}),
    ...(ok ? {} : { outputTail: out.trim().split(/\r?\n/).slice(-25).join('\n') }),
  }
}

function scanDocLinks(root, layout) {
  const docsDirs = (layout.docsRoots ?? []).filter((d) => existsSync(d))
  const files = []
  for (const d of docsDirs) for (const abs of walk(d)) if (/\.md$/i.test(abs)) files.push(abs)
  const readme = layout.layout === 'flat' ? join(root, 'README.md') : join(root, 'packages', 'evolution', 'README.md')
  if (existsSync(readme)) files.push(readme)
  if (files.length === 0) return { id: 'doc-links', title: 'active docs relative Markdown links', status: 'PENDING', exit: null, reason: 'no active docs yet (docs/**/*.md / README.md)', summary: { docs: 0, links: 0, broken: [] } }
  const broken = []
  let links = 0
  for (const abs of files) {
    const text = readFileSync(abs, 'utf8')
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const re = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
      let m
      while ((m = re.exec(lines[i])) !== null) {
        let target = m[1].trim()
        if (target.startsWith('<') && target.endsWith('>')) target = target.slice(1, -1)
        if (!target || target.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue // anchor / external
        links += 1
        const clean = target.split('#')[0].split('?')[0]
        if (!clean) continue
        const base = clean.startsWith('/') ? root : dirname(abs)
        const dest = clean.startsWith('/') ? join(root, clean.slice(1)) : resolve(base, clean)
        if (!existsSync(dest)) broken.push({ file: relPosix(root, abs), line: i + 1, target })
      }
    }
  }
  return {
    id: 'doc-links', title: 'active docs relative Markdown links', status: broken.length === 0 ? 'PASS' : 'FAIL', exit: broken.length === 0 ? 0 : 1, ms: 0,
    summary: { docs: files.length, links, broken },
    ...(broken.length ? { reason: `${broken.length} broken relative link(s)` } : {}),
  }
}

function fmtMs(ms) { return ms === null || ms === undefined ? '-' : `${(ms / 1000).toFixed(1)}s` }

function rowDetail(r) {
  const s = r.summary
  if (r.status === 'PENDING') return `— ${r.reason}`
  if (r.status === 'CANNOT-DECIDE') {
    if (s?.cannotDecide?.length) return `— ${s.cannotDecide[0]}`
    if (s?.pendingItems?.length) return `— ${s.parity?.pending ?? s.pendingItems.length} PENDING requirement(s); first: ${s.pendingItems[0]}`
    if (s?.parity) return `— ${s.parity.implemented} implemented, ${s.parity.deleted} deleted, ${s.parity.pending} pending, ${s.parity.violations} violation(s)`
    if (s?.pending?.length) return `— ${s.pending.length} pending item(s)`
    return `— ${r.reason ?? 'cannot decide'}`
  }
  if (r.status === 'PASS') {
    if (s?.mutations) return `— ${s.mutations.killed}/${s.mutations.anchors} anchors killed in ${(s.mutations.totalMs / 1000).toFixed(1)}s`
    if (s?.parity) return `— ${s.parity.implemented} implemented, ${s.parity.deleted} deleted, ${s.parity.pending} pending, ${s.parity.violations} violation(s)`
    if (s?.anchors) return `— rc.2 anchors ${s.anchors.source} (${s.anchors.checks} live checks); rows ${s.rows?.all ?? '?'}/${s.rows?.host ?? '?'}; client envelope=${s.client?.envelope}`
    return `— ${s?.violations?.length ?? 0} violation(s), ${s?.pending?.length ?? 0} pending section(s)`
  }
  const base = `— ${s?.violations?.length ?? 0} violation(s)`
  if (s?.parity) return `${base}; ${s.parity.implemented} implemented, ${s.parity.deleted} deleted, ${s.parity.pending} pending`
  if (s?.mutations) return `${base}; ${s.mutations.killed}/${s.mutations.anchors} anchors killed`
  return `${base}${r.reason ? `; ${r.reason}` : ''}`
}

function printReport(report) {
  console.log(`\nrun-gates root=${report.root} layout=${report.layout} registry=${report.registry} lanes=${report.filter.lanes.join(',') || 'all'} rows=${report.filter.only.join(',') || 'all'}`)
  for (const r of report.rows) {
    console.log(`  [${r.status.padEnd(13)}] ${r.id} ${r.name.padEnd(24)} exit=${String(r.exit ?? '-').padStart(2)} ${fmtMs(r.ms).padStart(6)} ${rowDetail(r)}`)
    if (r.status === 'CANNOT-DECIDE' && r.summary?.cannotDecide?.length) {
      for (const c of r.summary.cannotDecide) console.log(`      - cannot-decide: ${c}`)
    }
    if (r.summary?.violations?.length) {
      for (const v of r.summary.violations.slice(0, 12)) console.log(`      - [${v.code}] ${v.file ? `${v.file}${v.line ? `:${v.line}` : ''}: ` : ''}${v.message}`)
      if (r.summary.violations.length > 12) console.log(`      ... ${r.summary.violations.length - 12} more`)
    }
    if (r.summary?.pendingItems?.length) {
      for (const p of r.summary.pendingItems.slice(0, 8)) console.log(`      - pending: ${p}`)
      if (r.summary.pendingItems.length > 8) console.log(`      ... ${r.summary.pendingItems.length - 8} more pending requirement(s)`)
    }
    if (r.summary?.anchors?.length && r.status !== 'PASS') {
      for (const a of r.summary.anchors.filter((x) => x.status !== 'killed').slice(0, 8)) console.log(`      - anchor ${a.id}: ${a.reason ?? a.status}`)
    }
  }
  console.log('  steps:')
  for (const s of report.steps) {
    let detail = ''
    if (s.id === 'tests' && s.summary?.tests != null) detail = `— ${s.summary.pass}/${s.summary.tests} pass, ${s.summary.fail} fail, ${s.summary.specs} specs`
    else if (s.status === 'PENDING' || s.status === 'SKIPPED') detail = `— ${s.reason}`
    else if (s.id === 'doc-links') detail = `— ${s.summary?.docs ?? 0} docs, ${s.summary?.links ?? 0} links, ${s.summary?.broken?.length ?? 0} broken`
    console.log(`  [${s.status.padEnd(13)}] ${s.id.padEnd(24)} exit=${String(s.exit ?? '-').padStart(2)} ${fmtMs(s.ms).padStart(6)} ${detail}`)
    if (s.id === 'tests' && s.outputTail) console.log(s.outputTail.split('\n').map((l) => `      ${l}`).join('\n'))
  }
  const s = report.summary
  console.log(`\nsummary: rows selected ${s.rowsSelected}; implemented ${s.implementedPass}/${s.implementedTotal} PASS; pending ${s.pending}; fail ${s.fail}; cannot-decide ${s.cannotDecide}; contract ${s.contract ?? 0}; steps: ${s.stepsPass} PASS / ${s.stepsPending} PENDING / ${s.stepsFail} FAIL / ${s.stepsSkipped} SKIPPED`)
  if (report.exit === 0 && report.verdict === 'incomplete') console.log(`overall: INCOMPLETE (${s.pending} pending allowed by --allow-pending; pending rows stay PENDING, not PASS); exit 0 (dev only)`)
  else if (report.verdict === 'pass') console.log('overall: PASS; exit 0')
  else if (report.verdict === 'fail') console.log(`overall: FAIL; exit ${report.exit}`)
  else if (report.verdict === 'contract') console.log(`overall: CONTRACT ERROR; exit ${report.exit}`)
  else if (s.cannotDecide > 0) console.log(`overall: INCOMPLETE (cannot-decide; ${s.pending} pending, ${s.cannotDecide} cannot-decide); exit ${report.exit} — CANNOT-DECIDE (e.g. missing typescript) is never relaxed by --allow-pending`)
  else console.log(`overall: INCOMPLETE (cannot-decide; ${s.pending} pending, ${s.cannotDecide} cannot-decide); exit ${report.exit} — use --allow-pending for local dev exit 0`)
}

function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log('Usage: node packages/scripts/run-gates.mjs [--root <tree>] [--typescript <path>] [--json] [--json-out <path>] [--lane <name>] [--only G01,G02] [--allow-pending] [--skip-tests] [--skip-doc-links] [--list]')
    console.log('G01–G12 registry: packages/scripts/gates.json. PENDING rows are never treated as PASS; default exit 2 when incomplete.')
    console.log('G01 requires TypeScript AST: --typescript <path> is forwarded to runners; DSH_EVOLUTION_TYPESCRIPT is inherited from env. No TS => G01 CANNOT-DECIDE exit 2 (never PASS; --allow-pending does not relax it).')
    console.log('G05: set DSH_EVOLUTION_PLATFORM=<rc2 packages dir> to re-verify the frozen rc.2 anchors against a live rc.2 tree (default: frozen anchors; absent G3/G4-UI surfaces are printed as DEFERRED).')
    console.log('G06: PENDING parity requirements => CANNOT-DECIDE exit 2; partial surfaces / broken registry entries => FAIL exit 1; --allow-pending relaxes neither.')
    console.log('G07: 29 mutation anchors run on a temp copy under the OS temp dir (row timeout 360s; no repo writes).')
    return 0
  }
  const root = values.root ? resolve(values.root) : findRepoRoot(resolve(SCRIPTS_DIR, '..'))
  const layout = locateLayout(root)
  const reg = readRegistry(root, layout)
  if (reg.error) {
    console.error(`run-gates: CONTRACT ERROR: ${reg.error}`)
    return 3
  }
  const regDir = dirname(reg.path)
  const tsArg = values.typescript !== undefined ? values.typescript : (flags.has('typescript') ? '' : undefined)
  if (flags.has('list')) {
    for (const r of reg.reg.rows) console.log(`${r.id} ${r.name} [${r.status}] lanes=${r.lanes.join(',')} ${r.purpose ?? ''}`)
    return 0
  }
  const only = values.only ? values.only.split(',').map((s) => s.trim()).filter(Boolean) : []
  const lanes = values.lane ? values.lane.split(',').map((s) => s.trim()).filter(Boolean) : []
  for (const id of only) if (!EXPECTED_IDS.includes(id)) { console.error(`run-gates: CONTRACT ERROR: unknown --only row ${id}`); return 3 }
  for (const lane of lanes) if (!['local', 'ci-static', 'ci-unit', 'ci-release', 'ci-windows', 'ci-setup'].includes(lane)) { console.error(`run-gates: CONTRACT ERROR: unknown --lane ${lane}`); return 3 }
  let selected = reg.reg.rows
  if (only.length > 0) selected = selected.filter((r) => only.includes(r.id))
  if (lanes.length > 0) selected = selected.filter((r) => r.lanes.some((l) => lanes.includes(l)))
  const filtered = only.length > 0 || lanes.length > 0
  if (selected.length === 0) {
    console.error('run-gates: CONTRACT ERROR: empty selection (no rows matched --only/--lane)')
    return 3
  }

  const rows = []
  const steps = []
  for (const row of selected) {
    if (row.status !== 'implemented') {
      rows.push({ id: row.id, name: row.name, status: 'PENDING', exit: null, ms: null, reason: row.pendingReason ?? 'not implemented yet', summary: null })
      continue
    }
    rows.push(runGate(row, root, regDir, tsArg))
  }

  const skipSteps = filtered
  if (skipSteps) {
    steps.push({ id: 'tests', title: 'existing test suite (node --test)', status: 'SKIPPED', exit: null, reason: 'filtered run (--only/--lane)' })
    steps.push({ id: 'doc-links', title: 'active docs relative Markdown links', status: 'SKIPPED', exit: null, reason: 'filtered run (--only/--lane)' })
  } else {
    if (flags.has('skip-tests')) steps.push({ id: 'tests', title: 'existing test suite (node --test)', status: 'SKIPPED', exit: null, reason: '--skip-tests' })
    else steps.push(runTestsStep(root, layout, Number(values['tests-timeout'] ?? 300000)))
    if (flags.has('skip-doc-links')) steps.push({ id: 'doc-links', title: 'active docs relative Markdown links', status: 'SKIPPED', exit: null, reason: '--skip-doc-links' })
    else steps.push(scanDocLinks(root, layout))
  }

  const fail = rows.filter((r) => r.status === 'FAIL').length + steps.filter((s) => s.status === 'FAIL').length
  const contractRows = rows.filter((r) => r.status === 'CONTRACT').length
  const cannotDecide = rows.filter((r) => r.status === 'CANNOT-DECIDE').length
  const pending = rows.filter((r) => r.status === 'PENDING').length
  const skipped = rows.filter((r) => r.status === 'SKIPPED').length
  const stepsFail = steps.filter((s) => s.status === 'FAIL').length
  const stepsPass = steps.filter((s) => s.status === 'PASS').length
  const stepsPending = steps.filter((s) => s.status === 'PENDING').length
  const stepsSkipped = steps.filter((s) => s.status === 'SKIPPED').length
  const implementedRows = rows.filter((r) => r.status === 'PASS' || r.status === 'FAIL' || r.status === 'CANNOT-DECIDE' || r.status === 'CONTRACT').length
  const implementedPass = rows.filter((r) => r.status === 'PASS').length
  const allowPending = flags.has('allow-pending')
  let verdict
  let exit
  if (contractRows > 0) { verdict = 'contract'; exit = 3 }
  else if (fail > 0) { verdict = 'fail'; exit = 1 }
  else if (cannotDecide > 0) { verdict = 'incomplete'; exit = 2 }
  else if ((pending > 0 || stepsPending > 0) && !allowPending) { verdict = 'incomplete'; exit = 2 }
  else if (pending > 0 || stepsPending > 0) { verdict = 'incomplete'; exit = 0 }
  else { verdict = 'pass'; exit = 0 }

  const report = {
    schemaVersion: 1,
    gate: 'run-gates',
    root,
    layout: layout.layout,
    registry: relPosix(root, reg.path),
    filter: { only, lanes, allowPending, skipTests: flags.has('skip-tests'), skipDocLinks: flags.has('skip-doc-links'), typescript: tsArg ?? null, typescriptEnvSet: Boolean(process.env.DSH_EVOLUTION_TYPESCRIPT) },
    rows,
    steps,
    summary: { rowsSelected: selected.length, implementedTotal: implementedRows, implementedPass, pending, fail, cannotDecide, contract: contractRows, skipped, stepsPass, stepsPending, stepsFail, stepsSkipped },
    verdict,
    exit,
  }
  if (values['json-out']) writeJsonOut(values['json-out'], report)
  if (flags.has('json')) console.log(JSON.stringify(report, null, 2))
  else printReport(report)
  return exit
}

try {
  process.exit(main())
} catch (err) {
  console.error(`run-gates: harness error: ${err?.stack ?? err}`)
  process.exit(3)
}
