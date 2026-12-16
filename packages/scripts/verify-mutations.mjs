#!/usr/bin/env node
/**
 * verify-mutations — G07: behaviour/invariant mutation gate (18 §3.2/§11.3, 10 §6.12; replaces the
 * old 60 anchors + 44 exemptions and the 44-guard single file with ≤30 high-value anchors).
 *
 * Each anchor = one targeted mutation on a throw-away copy under `--work` + one expected red:
 *   behaviour anchors  mutate a product source line, run the anchored `node --test` spec (with
 *                      `--test-name-pattern`), expect the test to FAIL (baseline must pass first);
 *   gate anchors       mutate a copied family tree, run the real gate script (G01/G02/G03/G04/G05),
 *                      expect exit 1 with the expected violation code count increasing.
 * Files are restored and hash-checked before the next anchor; the repository tree is never modified
 * (only copied into `--work`, default `<os.tmpdir()>/dsh-evolution-mutations-<pid>`; node_modules is
 * linked read-only). A no-op / non-killing mutation is an anchor failure (exit 1); the old gates are
 * never used as their own anchors (mutations hit the subject tree, not the gate scripts).
 *
 * Usage: node packages/scripts/verify-mutations.mjs [--root <tree>] [--work <dir>] [--typescript <path>]
 *        [--anchors <json>] [--self-test] [--keep] [--list] [--json] [--json-out <path>]
 *   --anchors <json>  run only the given behaviour anchors (JSON array: id/file/spec/pattern/find/replace);
 *                     used by the lab's bad-anchor / no-op negatives; exit 1 when an anchor does not kill.
 *   --self-test       engine self-check on a synthetic fixture: a killing anchor passes, a no-op anchor
 *                     and a mutation whose `find` is absent both FAIL as anchors (exit 0 when the engine
 *                     correctly flags them, exit 1 when it does not).
 * Exit: 0 all anchors killed · 1 anchor not killed / baseline not green · 2 cannot-decide · 3 harness error.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SCRIPTS_DIR, findRepoRoot, locateLayout, parseCli, writeJsonOut } from './_lib/gate-common.mjs'

const sha = (text) => createHash('sha256').update(text).digest('hex')
const GATE_RUNNER = { structure: 'verify-structure.mjs', budget: 'verify-budget.mjs', generated: 'verify-generated.mjs', 'expiry-registry': 'verify-expiry.mjs', 'platform-contract': 'verify-platform-contract.mjs' }
const MAX_ANCHORS = 30
/** 35/G8-1 analogue: the anchor table is frozen — 19 behaviour + 10 gate = 29. Any change to the
 * anchor tables must update this constant deliberately; otherwise the row fails with
 * ANCHOR_REGISTRY_DRIFT (lab `--anchors` override mode is exempt: it runs the given list). */
const EXPECTED_ANCHORS = 29

/* ----------------------- 20 behaviour/invariant anchors ----------------------- */
/** Each: mutate `file` (under packages/evolution/), run `spec` with `pattern`; the test must turn red. */
const BEHAVIOR_ANCHORS = [
  { id: 'kernel.cas-stale', invariant: 'CAS/STALE (apply rejects a stale expectedBefore without partial writes)', file: 'src/kernel/engine.ts', spec: 'tests/kernel/kernel.test.ts', pattern: 'CAS stale, no-op',
    find: "      if (currentHash !== op.expectedBefore) throw new EvolutionError('STALE', { path: op.path, expected: op.expectedBefore, actual: currentHash })",
    replace: "      if (false && currentHash !== op.expectedBefore) throw new EvolutionError('STALE', { path: op.path, expected: op.expectedBefore, actual: currentHash })" },
  { id: 'kernel.dirty-blocks-apply', invariant: 'dirty rows block apply (HOME_DIRTY_UNRESOLVED) until healed', file: 'src/kernel/engine.ts', spec: 'tests/kernel/kernel.test.ts', pattern: 'touched dirty blocks apply',
    find: "  if (pending.length > 0) throw new EvolutionError('HOME_DIRTY_UNRESOLVED', { paths: pending })", replace: "  if (false && pending.length > 0) throw new EvolutionError('HOME_DIRTY_UNRESOLVED', { paths: pending })" },
  { id: 'kernel.heal-clears-dirty', invariant: 'reopen heals dirty rows (materialize) and clears the dirty table once', file: 'src/kernel/engine.ts', spec: 'tests/kernel/kernel.test.ts', pattern: 'fault after commit leaves dirty',
    find: "        if (o.op === 'write') db.prepare('UPDATE path SET materialized_hash=?, disk_size=?, disk_mtime_ms=? WHERE path=?').run(o.diskHash, o.stat?.size ?? null, o.stat?.mtimeMs ?? null, o.path)\n        else db.prepare('UPDATE path SET materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL WHERE path=?').run(o.path)\n        db.prepare('DELETE FROM dirty WHERE path=?').run(o.path)",
    replace: "        if (o.op === 'write') db.prepare('UPDATE path SET materialized_hash=?, disk_size=?, disk_mtime_ms=? WHERE path=?').run(o.diskHash, o.stat?.size ?? null, o.stat?.mtimeMs ?? null, o.path)\n        else db.prepare('UPDATE path SET materialized_hash=NULL, disk_size=NULL, disk_mtime_ms=NULL WHERE path=?').run(o.path)\n        if (false) db.prepare('DELETE FROM dirty WHERE path=?').run(o.path)" },
  { id: 'kernel.external-edit-import', invariant: 'external edits are imported into the DB (never overwritten)', file: 'src/kernel/sync.ts', spec: 'tests/kernel/kernel.test.ts', pattern: 'external edit import',
    find: "      if (imp.ok) report.imported.push(cand.logical)", replace: "      if (false && imp.ok) report.imported.push(cand.logical)" },
  { id: 'kernel.symlink-escape', invariant: 'materialize/sync/heal refuse a symlinked parent or target (no outside write/read)', file: 'src/shared/paths.ts', spec: 'tests/kernel/kernel.test.ts', pattern: 'symlink escape',
    find: "    if (state === 'link') return 'symlink-component'", replace: "    if (false && state === 'link') return 'symlink-component'" },
  { id: 'kernel.run-claim', invariant: 'run claim is single-flight (second claimer is busy, never claims)', file: 'src/kernel/runs.ts', spec: 'tests/kernel/kernel.test.ts', pattern: 'run claim is single-flight',
    find: "        return { claimed: true, runId, ...(stageDir ? { stageDir } : {}), ...(record ? { activeRun: record } : {}) }",
    replace: "        return { claimed: false, runId, ...(stageDir ? { stageDir } : {}), ...(record ? { activeRun: record } : {}) }" },
  { id: 'platform.own-pid-lock', invariant: 'own-PID stale lock is repaired only for own PID; other/malformed/absent are never removed', file: 'src/platform/lock.ts', spec: 'tests/platform/lock.test.ts', pattern: 'own-PID residual is repaired',
    find: "      const expected = `${pid}\\n`", replace: "      const expected = ''" },
  { id: 'policy.read-evidence-stale', invariant: 'read evidence gate: READ_REQUIRED / STALE / PLAN_INVALID (stale evidence never admitted)', file: 'src/domain/policy/read-ledger.ts', spec: 'tests/domain/policy.test.ts', pattern: 'evidence gate READ_REQUIRED',
    find: "  if (ev.hash !== currentHash) throw new EvolutionError('STALE', { resource, expected: ev.hash, actual: currentHash })", replace: "  if (false && ev.hash !== currentHash) throw new EvolutionError('STALE', { resource, expected: ev.hash, actual: currentHash })" },
  { id: 'policy.protection-bundled', invariant: 'bundled/hub-installed skills reject every writer; protection is fail-closed', file: 'src/domain/policy/protection.ts', spec: 'tests/domain/write-policy.test.ts', pattern: 'bundled/hub-installed reject every writer',
    find: "    if (state.bundled) return 'bundled'", replace: "    if (false && state.bundled) return 'bundled'" },
  { id: 'policy.threat-block', invariant: 'block-level threat content is refused on every write path without writing', file: 'src/domain/policy/threat.ts', spec: 'tests/domain/write-policy.test.ts', pattern: 'block-level content is refused',
    find: "  return { blocked: findings.some(finding => finding.severity !== 'report'), findings }", replace: "  return { blocked: false, findings }" },
  { id: 'domain.extract-approval', invariant: 'extract approval on: the proposal stays pending on resume; only operator approval applies it', file: 'src/domain/skills/extract-service.ts', spec: 'tests/domain/skill-archive-extract.test.ts', pattern: 'extract \\(approval on\\)',
    find: "    if (requiresApproval || approvalOn) {", replace: "    if (false && (requiresApproval || approvalOn)) {" },
  { id: 'domain.extract-cs11-baseline', invariant: 'extract target-support baseline change → SUPPORT_CHANGED, intruder never overwritten', file: 'src/domain/skills/extract-plan.ts', spec: 'tests/domain/skill-archive-extract.test.ts', pattern: 'CS-11 target-support baseline',
    find: "    if (actual !== anchor.expectedHash) {", replace: "    if (false && actual !== anchor.expectedHash) {" },
  { id: 'domain.archive-markers', invariant: 'archive carries the marker sidecar and restores markers exactly (bundled markers round-trip)', file: 'src/domain/skills/plan-common.ts', spec: 'tests/domain/skill-archive-extract.test.ts', pattern: 'bundled markers round-trip',
    find: "  return unique.length === 0 ? '' : unique.join('\\n') + '\\n'", replace: "  return ''" },
  { id: 'domain.provider-publish-filter', invariant: 'provider never publishes 0-byte/empty-description/no-body/no-frontmatter skills', file: 'src/domain/skills/provider-rows.ts', spec: 'tests/platform/skill-provider.test.ts', pattern: '0-byte/empty-description',
    find: "        : parsed === null", replace: "        : false" },
  { id: 'domain.search-limit', invariant: 'skill_search limit defaults to 3 (and clamps 1..20); truncation counts filtered hits', file: 'src/domain/skills/search-service.ts', spec: 'tests/domain/search-service.test.ts', pattern: 'limits default 3, clamp 1..20',
    find: "  if (typeof limit !== 'number' || Number.isNaN(limit)) return SKILL_SEARCH_DEFAULT_LIMIT", replace: "  if (typeof limit !== 'number' || Number.isNaN(limit)) return 1" },
  { id: 'domain.skill-doc-bom', invariant: 'SkillDoc codec repairs a leading BOM (CS-01) without losing content', file: 'src/domain/skills/frontmatter-block.ts', spec: 'tests/domain/skill-doc.test.ts', pattern: 'bom-lf-cs01',
    find: "  const text = bom ? content.slice(1) : content", replace: "  const text = content" },
  { id: 'domain.memory-noop', invariant: 'memory duplicate add is a noop (no new tx/event, revision unchanged)', file: 'src/domain/memory/memory-service.ts', spec: 'tests/domain/memory-service.test.ts', pattern: 'memory-service: add/read/file/event',
    find: "    const noop = current.raw !== null && current.raw === nextContent", replace: "    const noop = false && current.raw !== null && current.raw === nextContent" },
  { id: 'migrate.backup-allowlist', invariant: 'tampered backup manifest cannot write outside the home (PLAN_INVALID, zero writes, victim untouched)', file: 'src/migrate/backup.ts', spec: 'tests/migrate/security.test.ts', pattern: 'tampered backup manifest',
    find: "    if (exp === undefined || exp.backup !== t.backup || exp.kind !== t.kind || normPath(exp.original) !== normPath(t.original)) {", replace: "    if (false && (exp === undefined || exp.backup !== t.backup || exp.kind !== t.kind || normPath(exp.original) !== normPath(t.original))) {" },
  { id: 'migrate.activate-allowlist', invariant: 'tampered ACTIVATE manifest is rejected fail-closed (illegal move → no outside move, no legacy/home.db)', file: 'src/migrate/activate.ts', spec: 'tests/migrate/security.test.ts', pattern: 'tampered ACTIVATE manifest',
    find: "    if (!isLegalMove(roots, move)) return bad('activate-manifest-illegal')", replace: "    if (false && !isLegalMove(roots, move)) return bad('activate-manifest-illegal')" },
]
/* ------------------------- 10 gate/behaviour anchors -------------------------- */
/** mutate the copied gate tree (`packages/evolution/...` relative), run a real gate, expect red codes. */
const GATE_ANCHORS = [
  { id: 'gate.f1-generated-code', invariant: 'F1: src/generated/** is non-code only; a hidden .ts is GENERATED_CODE', gate: 'structure', codes: ['GENERATED_CODE'],
    mutation: { kind: 'add', path: 'packages/evolution/src/generated/hidden.ts', content: 'export const hidden = 1\n' } },
  { id: 'gate.f3-dynamic-eval', invariant: 'F3: eval/new Function/process.getBuiltinModule forbidden in all src', gate: 'structure', codes: ['DYNAMIC_CODE_EXEC'],
    mutation: { kind: 'add', path: 'packages/evolution/src/shared/eval-mutation.ts', content: "export const a = eval('1+1')\n" } },
  { id: 'gate.f4-policy-leaf', invariant: 'F4: domain/policy/** is a pure leaf (no skills/kernel values)', gate: 'structure', codes: ['POLICY_LEAF_IMPORT'],
    mutation: { kind: 'add', path: 'packages/evolution/src/domain/policy/leaf-mutation.ts', content: "import { parseSkillDoc } from '../skills/skill-doc.ts'\nexport const p = parseSkillDoc\n" } },
  { id: 'gate.structure-import-matrix', invariant: 'G02 import matrix: domain may not import platform', gate: 'structure', codes: ['IMPORT_EDGE'],
    mutation: { kind: 'add', path: 'packages/evolution/src/domain/skills/platform-mutation.ts', content: "import { createPlatformLockPort } from '../../platform/lock.ts'\nexport const l = createPlatformLockPort\n" } },
  { id: 'gate.f2-fn-over-100', invariant: 'F2: TS-AST function budget catches an object-property arrow >100 lines (lexical fallback missed it)', gate: 'budget', codes: ['FN_OVER_100'],
    mutation: { kind: 'add', path: 'packages/evolution/src/domain/skills/fn-mutation.ts', content: `export const handlers = {\n  big: (): number => {\n${Array.from({ length: 130 }, (_, i) => `    let v${i} = ${i}`).join('\n')}\n    return 0\n  },\n}\n` } },
  { id: 'gate.file-over-600', invariant: 'G01 single handwritten file budget (>600 non-empty lines is red)', gate: 'budget', codes: ['FILE_OVER_600'],
    mutation: { kind: 'add', path: 'packages/evolution/src/domain/skills/file-mutation.ts', content: `${Array.from({ length: 601 }, (_, i) => `export const pad${i} = ${i}`).join('\n')}\n` } },
  { id: 'gate.generated-stale-artifact', invariant: 'G03 generated artifact freshness: an edited locale file is GENERATED_STALE', gate: 'generated', codes: ['GENERATED_STALE'],
    mutation: { kind: 'json-append', path: 'packages/evolution-all/locale/zh.json', key: 'meta.description', text: ' (mutated)' } },
  { id: 'gate.generated-stale-source', invariant: 'G03 generated source freshness: an edited capabilities.ts source is GENERATED_SOURCE_STALE', gate: 'generated', codes: ['GENERATED_SOURCE_STALE'],
    mutation: { kind: 'edit', path: 'packages/evolution/src/shared/capabilities.ts', find: 'export const LOCALES', replace: '// generated-source mutation\nexport const LOCALES' } },
  { id: 'gate.expiry-second-registry', invariant: 'G04 single registry: an expiry/expires/sunset key outside the registry is EXPIRY_SECOND_REGISTRY', gate: 'expiry-registry', codes: ['EXPIRY_SECOND_REGISTRY'],
    // built at runtime so this gate script itself never declares an expiry key (G04 scans scripts/ too)
    mutation: { kind: 'add', path: 'packages/evolution/src/shared/expiry-mutation.ts', content: `export const bad = { ${'expires'}: '0.70.0' }\n` } },
  { id: 'gate.platform-client-declaration', invariant: 'G05 platform contract: removing dsh.client from the runtime package is red', gate: 'platform-contract', codes: ['DSH_CLIENT_MISSING'],
    mutation: { kind: 'json-delete', path: 'packages/evolution/package.json', key: 'dsh.client' } },
]

/* --------------------------------- engine --------------------------------- */

function runSpec(cwd, specAbs, pattern) {
  const res = spawnSync(process.execPath, ['--test', '--test-name-pattern', pattern, specAbs], { cwd, encoding: 'utf8', timeout: 120000, maxBuffer: 64 * 1024 * 1024 })
  const out = `${res.stdout ?? ''}\n${res.stderr ?? ''}`
  const num = (re) => { const m = out.match(re); return m ? Number(m[1]) : null }
  const fail = num(/^ℹ fail (\d+)\s*$/m)
  const pass = num(/^ℹ pass (\d+)\s*$/m)
  return {
    exit: res.status, tests: num(/^ℹ tests (\d+)\s*$/m), pass, fail,
    killed: (fail !== null && fail > 0) || (res.status !== 0 && res.status !== null),
    baselineOk: res.status === 0 && (fail === 0 || fail === null) && pass !== null && pass >= 1,
    tail: out.trim().split(/\r?\n/).slice(-6).join('\n'),
  }
}

function runGate(gate, gateRoot, root, tsArg) {
  const runner = GATE_RUNNER[gate]
  const args = [join(SCRIPTS_DIR, runner), '--root', gateRoot, '--json']
  if (gate === 'budget' && tsArg !== null) args.push('--typescript', tsArg)
  const res = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 64 * 1024 * 1024 })
  let report = null
  try { report = JSON.parse(res.stdout) } catch { /* non-JSON */ }
  const codes = {}
  for (const v of report?.violations ?? []) codes[v.code] = (codes[v.code] ?? 0) + 1
  return { exit: res.status, codes, parseable: report !== null, cannotDecide: report?.cannotDecide ?? [], tail: `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim().split(/\r?\n/).slice(-4).join('\n') }
}

function getPath(obj, key) {
  let cur = obj
  for (const seg of key.split('.')) { if (cur === null || typeof cur !== 'object') return undefined; cur = cur[seg] }
  return cur
}
function setPath(obj, key, value) {
  const segs = key.split('.'), last = segs.pop()
  let cur = obj
  for (const seg of segs) cur = cur[seg]
  cur[last] = value
}
function delPath(obj, key) {
  const segs = key.split('.'), last = segs.pop()
  let cur = obj
  for (const seg of segs) cur = cur[seg]
  delete cur[last]
}

/** Apply one mutation to the copied tree; returns a restore thunk. `base` is `gateRoot`; anchor scripts call with root. */
function applyMutation(gateRoot, mut) {
  const abs = join(gateRoot, mut.path)
  if (mut.kind === 'add') {
    const existed = existsSync(abs)
    const original = existed ? readFileSync(abs, 'utf8') : null
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, mut.content)
    return () => { if (original === null) rmSync(abs, { force: true }); else writeFileSync(abs, original) }
  }
  const original = readFileSync(abs, 'utf8')
  if (mut.kind === 'edit') {
    if (!original.includes(mut.find)) throw new Error(`MUTATION_NOT_APPLIED: find text not present in ${mut.path}`)
    const next = mut.all ? original.split(mut.find).join(mut.replace) : original.replace(mut.find, mut.replace)
    writeFileSync(abs, next)
    return () => writeFileSync(abs, original)
  }
  const json = JSON.parse(original)
  if (mut.kind === 'json-append') {
    const cur = getPath(json, mut.key)
    if (typeof cur !== 'string') throw new Error(`MUTATION_NOT_APPLIED: ${mut.key} is not a string in ${mut.path}`)
    setPath(json, mut.key, cur + mut.text)
  } else if (mut.kind === 'json-delete') {
    if (getPath(json, mut.key) === undefined) throw new Error(`MUTATION_NOT_APPLIED: ${mut.key} absent in ${mut.path}`)
    delPath(json, mut.key)
  } else throw new Error(`unknown mutation kind ${mut.kind}`)
  writeFileSync(abs, `${JSON.stringify(json, null, 2)}\n`)
  return () => writeFileSync(abs, original)
}

function firstExisting(paths) {
  for (const p of paths) if (p !== null && p !== undefined && existsSync(p)) return p
  return null
}

/** node_modules candidates for the flat repo or the overlay (`<root>/node_modules`, family root, package root). */
function nodeModulesCandidates(layout) {
  const familyRoot = dirname(layout.packageRoot)
  return [join(layout.root, 'node_modules'), join(familyRoot, 'node_modules'), join(layout.packageRoot, 'node_modules')]
}

function linkNodeModules(layout, work) {
  const nm = firstExisting(nodeModulesCandidates(layout))
  if (nm === null) return false
  try { symlinkSync(nm, join(work, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir'); return true } catch { return false }
}

/**
 * Build a flat, self-contained gate tree in `<work>/gate` from either layout (flat or overlay):
 *   gate/packages/evolution        <- layout.packageRoot (src + tests + manifest + locale)
 *   gate/packages/evolution-all|host <- familyRoot siblings
 *   gate/packages/scripts          <- layout.scriptsRoot (or familyRoot/scripts)
 *   gate/platform-line.json, gate/package.json <- layout root (or family root)
 * The source tree is never modified; gate scripts + behaviour tests run against this flat copy.
 */
function prepareGateTree(layout, work) {
  const root = layout.root
  const familyRoot = dirname(layout.packageRoot)
  const gateRoot = join(work, 'gate')
  mkdirSync(join(gateRoot, 'packages'), { recursive: true })
  cpSync(layout.packageRoot, join(gateRoot, 'packages', 'evolution'), { recursive: true })
  for (const pkg of ['evolution-all', 'evolution-host']) {
    const from = join(familyRoot, pkg)
    if (existsSync(from)) cpSync(from, join(gateRoot, 'packages', pkg), { recursive: true })
  }
  const scriptsFrom = firstExisting([join(familyRoot, 'scripts'), layout.scriptsRoot])
  if (scriptsFrom !== null) cpSync(scriptsFrom, join(gateRoot, 'packages', 'scripts'), { recursive: true })
  for (const f of ['platform-line.json', 'package.json']) {
    const from = firstExisting([join(root, f), join(familyRoot, f)])
    if (from !== null) cpSync(from, join(gateRoot, f))
  }
  linkNodeModules(layout, work)
  return gateRoot
}

/** Emit an early cannot-decide / contract result as JSON on stdout (+ --json-out) so run-gates can parse it. */
function earlyReport(values, flags, root, { exit, verdict, reason, code = null }) {
  const report = {
    schemaVersion: 1, gate: 'verify-mutations', root, verdict, exit, reason,
    anchors: [],
    summary: { anchors: 0, killed: 0, failed: 0, behaviour: 0, gate: 0, budget: MAX_ANCHORS, expected: EXPECTED_ANCHORS, totalMs: 0, tsArg: null },
    violations: code === null ? [] : [{ code, id: 'harness', message: reason }],
    cannotDecide: exit === 2 ? [reason] : [],
  }
  if (values['json-out']) writeJsonOut(values['json-out'], report)
  if (flags.has('json')) console.log(JSON.stringify(report, null, 2))
  else console.error(`verify-mutations: ${verdict === 'cannot-decide' ? 'CANNOT-DECIDE' : 'CONTRACT ERROR'}: ${reason}`)
  return exit
}

function runBehaviorAnchors(anchors, gateRoot, log) {
  const cache = new Map()
  const results = []
  for (const a of anchors) {
    const started = Date.now()
    const abs = join(gateRoot, 'packages', 'evolution', a.file)
    const key = `${a.spec}::${a.pattern}`
    let baseline = cache.get(key)
    try {
      if (!baseline) { baseline = runSpec(gateRoot, join(gateRoot, 'packages', 'evolution', a.spec), a.pattern); cache.set(key, baseline) }
    } catch (e) { baseline = { error: e.message } }
    if (baseline.error || !baseline.baselineOk) {
      results.push({ id: a.id, kind: 'behaviour', invariant: a.invariant, status: 'failed', reason: `ANCHOR_BASELINE_NOT_GREEN: ${baseline.error ?? `exit=${baseline.exit} pass=${baseline.pass} fail=${baseline.fail}`}`, ms: Date.now() - started, ...(baseline.tail ? { tail: baseline.tail } : {}) })
      continue
    }
    let restore = null
    let mutationError = null
    try {
      const original = readFileSync(abs, 'utf8')
      if (!original.includes(a.find)) throw new Error(`MUTATION_NOT_APPLIED: find text not present in ${a.file}`)
      writeFileSync(abs, original.replace(a.find, a.replace))
      restore = () => { const now = readFileSync(abs, 'utf8'); writeFileSync(abs, original); if (sha(readFileSync(abs, 'utf8')) !== sha(original)) throw new Error('restore hash mismatch') }
    } catch (e) { mutationError = e.message }
    let mutated = null
    if (mutationError === null) mutated = runSpec(gateRoot, join(gateRoot, 'packages', 'evolution', a.spec), a.pattern)
    if (restore) restore()
    const ms = Date.now() - started
    if (mutationError !== null) { results.push({ id: a.id, kind: 'behaviour', invariant: a.invariant, status: 'failed', reason: mutationError, ms }); continue }
    if (mutated.killed) results.push({ id: a.id, kind: 'behaviour', invariant: a.invariant, status: 'killed', ms, baseline: { pass: baseline.pass, fail: baseline.fail }, mutated: { exit: mutated.exit, pass: mutated.pass, fail: mutated.fail } })
    else results.push({ id: a.id, kind: 'behaviour', invariant: a.invariant, status: 'failed', reason: 'ANCHOR_NOT_KILLED: the mutated tree still passed the anchored test', ms, baseline: { pass: baseline.pass, fail: baseline.fail }, mutated: { exit: mutated.exit, pass: mutated.pass, fail: mutated.fail }, tail: mutated.tail })
  }
  void log
  return results
}

function runGateAnchors(anchors, gateRoot, root, tsArg) {
  const baselines = new Map()
  const results = []
  for (const a of anchors) {
    const started = Date.now()
    const baseKey = a.gate
    if (!baselines.has(baseKey)) baselines.set(baseKey, runGate(a.gate, gateRoot, root, tsArg))
    const baseline = baselines.get(baseKey)
    if (!baseline.parseable) {
      results.push({ id: a.id, kind: 'gate', invariant: a.invariant, gate: a.gate, status: 'failed', reason: `ANCHOR_BASELINE_UNREADABLE: gate produced no JSON report (exit=${baseline.exit})`, ms: Date.now() - started, tail: baseline.tail })
      continue
    }
    let restore = null
    let mutationError = null
    try { restore = applyMutation(gateRoot, a.mutation) } catch (e) { mutationError = e.message }
    let mutated = null
    if (mutationError === null) { try { mutated = runGate(a.gate, gateRoot, root, tsArg) } catch (e) { mutationError = e.message } }
    if (restore) restore()
    const ms = Date.now() - started
    if (mutationError !== null || mutated === null) { results.push({ id: a.id, kind: 'gate', invariant: a.invariant, gate: a.gate, status: 'failed', reason: mutationError ?? 'MUTATION_NOT_APPLIED', ms }); continue }
    const deltas = a.codes.map((c) => `${c}:${baseline.codes[c] ?? 0}->${mutated.codes[c] ?? 0}`)
    const killed = mutated.exit === 1 && a.codes.every((c) => (mutated.codes[c] ?? 0) > (baseline.codes[c] ?? 0))
    if (killed) results.push({ id: a.id, kind: 'gate', invariant: a.invariant, gate: a.gate, status: 'killed', ms, baselineExit: baseline.exit, mutatedExit: mutated.exit, deltas })
    else results.push({ id: a.id, kind: 'gate', invariant: a.invariant, gate: a.gate, status: 'failed', reason: `ANCHOR_NOT_KILLED: expected ${a.codes.join(',')} count to increase with exit 1; ${deltas.join(' ')} exit=${mutated.exit}`, ms, baselineExit: baseline.exit, mutatedExit: mutated.exit, deltas, tail: mutated.tail })
  }
  return results
}

function selfTest(work) {
  const dir = join(work, 'self')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'src'), { recursive: true })
  mkdirSync(join(dir, 'tests'), { recursive: true })
  writeFileSync(join(dir, 'src', 'value.ts'), 'export const add = (a: number, b: number): number => a + b\n')
  writeFileSync(join(dir, 'tests', 'add.test.ts'), "import assert from 'node:assert/strict'\nimport test from 'node:test'\nimport { add } from '../src/value.ts'\ntest('adds', () => { assert.equal(add(1, 2), 3) })\n")
  const cases = [
    { id: 'self.killing', expect: 'killed', anchor: { id: 'self.killing', file: 'src/value.ts', spec: 'tests/add.test.ts', pattern: 'adds', find: 'a + b', replace: 'a - b' } },
    { id: 'self.noop', expect: 'failed', anchor: { id: 'self.noop', file: 'src/value.ts', spec: 'tests/add.test.ts', pattern: 'adds', find: 'a + b', replace: 'a + b' } },
    { id: 'self.missing-find', expect: 'failed', anchor: { id: 'self.missing-find', file: 'src/value.ts', spec: 'tests/add.test.ts', pattern: 'adds', find: 'not-in-source', replace: 'x' } },
    { id: 'self.bad-pattern', expect: 'failed', anchor: { id: 'self.bad-pattern', file: 'src/value.ts', spec: 'tests/add.test.ts', pattern: 'no-such-test-name', find: 'a + b', replace: 'a - b' } },
  ]
  // Reuse the behaviour engine against the synthetic tree: anchors' `file` is relative to `packages/evolution` there.
  const syntheticRoot = join(dir, 'packages', 'evolution')
  mkdirSync(join(syntheticRoot, 'src'), { recursive: true })
  mkdirSync(join(syntheticRoot, 'tests'), { recursive: true })
  writeFileSync(join(syntheticRoot, 'src', 'value.ts'), 'export const add = (a: number, b: number): number => a + b\n')
  writeFileSync(join(syntheticRoot, 'tests', 'add.test.ts'), "import assert from 'node:assert/strict'\nimport test from 'node:test'\nimport { add } from '../src/value.ts'\ntest('adds', () => { assert.equal(add(1, 2), 3) })\n")
  const results = runBehaviorAnchors(cases.map((c) => c.anchor), dir, () => {})
  const checks = cases.map((c, i) => ({ id: c.id, expected: c.expect, actual: results[i]?.status, ok: results[i]?.status === c.expect, ...(results[i]?.reason ? { reason: results[i].reason } : {}) }))
  const ok = checks.every((c) => c.ok) && results.filter((r) => r.status === 'failed').length === 3
  return { ok, checks }
}

/* ---------------------------------- main ---------------------------------- */

function main() {
  const { values, flags } = parseCli(process.argv.slice(2))
  if (flags.has('help') || flags.has('h')) {
    console.log('Usage: node packages/scripts/verify-mutations.mjs [--root <tree>] [--work <dir>] [--typescript <path>] [--anchors <json>] [--self-test] [--keep] [--list] [--json] [--json-out <path>]')
    console.log('G07: <=30 invariant anchors; each mutates a throw-away copy, expects its test/gate to turn red, restores + hash-checks. Exit 0 all killed, 1 not killed, 2 cannot-decide.')
    return 0
  }
  const root = values.root ? resolve(values.root) : findRepoRoot(resolve(SCRIPTS_DIR, '..'))
  const work = values.work ? resolve(values.work) : join(tmpdir(), `dsh-evolution-mutations-${process.pid}`)
  const keep = flags.has('keep')
  const list = flags.has('list')
  let wantAnchors = null
  try { wantAnchors = values.anchors ? JSON.parse(readFileSync(resolve(values.anchors), 'utf8')) : null } catch (e) {
    if (list) throw e
    return earlyReport(values, flags, root, { exit: 3, verdict: 'contract', reason: `--anchors file is not valid JSON: ${e.message}`, code: 'CONTRACT' })
  }
  if (list) {
    for (const a of BEHAVIOR_ANCHORS) console.log(`${a.id} [behaviour] ${a.file} :: ${a.pattern}`)
    for (const a of GATE_ANCHORS) console.log(`${a.id} [gate:${a.gate}] ${a.codes.join(',')}`)
    return 0
  }
  if (flags.has('self-test')) {
    rmSync(join(work, 'self'), { recursive: true, force: true })
    mkdirSync(work, { recursive: true })
    const report = selfTest(work)
    if (!keep) rmSync(work, { recursive: true, force: true })
    if (flags.has('json')) console.log(JSON.stringify({ schemaVersion: 1, gate: 'verify-mutations', mode: 'self-test', ...report }, null, 2))
    else {
      console.log(`\nverify-mutations self-test (engine): ${report.checks.filter((c) => c.ok).length}/${report.checks.length} engine expectations met`)
      for (const c of report.checks) console.log(`  [${c.ok ? 'OK  ' : 'FAIL'}] ${c.id.padEnd(20)} expected=${c.expected} actual=${c.actual}${c.reason ? ` — ${c.reason}` : ''}`)
      console.log(`\n${report.ok ? 'PASS' : 'FAIL'}: a no-op mutation / absent find text / unmatched test pattern are flagged as anchor failures; a real mutated line is killed`)
    }
    return report.ok ? 0 : 1
  }
  // Layout-aware: flat (<root>/packages/evolution) or overlay (<root>/packages/evolution/evolution).
  const layout = locateLayout(root)
  if (layout.packageRoot === null || layout.srcRoot === null || layout.testsRoot === null || !existsSync(layout.srcRoot) || !existsSync(layout.testsRoot)) {
    return earlyReport(values, flags, root, { exit: 2, verdict: 'cannot-decide', reason: `not a 1.0 tree under ${root}: neither flat packages/evolution/{src,tests} nor overlay packages/evolution/evolution/{src,tests} found` })
  }
  const tsExplicit = values.typescript ?? process.env.DSH_EVOLUTION_TYPESCRIPT ?? null
  const tsDefault = firstExisting(nodeModulesCandidates(layout).map((nm) => join(nm, 'typescript')))
  const tsArg = tsExplicit !== null ? String(tsExplicit) : tsDefault
  if (wantAnchors !== null && (!Array.isArray(wantAnchors) || wantAnchors.length === 0 || wantAnchors.length > MAX_ANCHORS)) {
    return earlyReport(values, flags, root, { exit: 3, verdict: 'contract', reason: `--anchors must be a non-empty JSON array of <=${MAX_ANCHORS} behaviour anchors`, code: 'CONTRACT' })
  }
  const behaviorAnchors = wantAnchors ?? BEHAVIOR_ANCHORS
  const gateAnchors = wantAnchors !== null ? [] : GATE_ANCHORS
  const anchorIds = [...behaviorAnchors, ...gateAnchors].map((a) => a.id)
  if (wantAnchors === null && (anchorIds.length !== EXPECTED_ANCHORS || new Set(anchorIds).size !== anchorIds.length)) {
    // 35/G8-1 analogue: a deleted/added/duplicated anchor must not shrink the gate silently.
    return earlyReport(values, flags, root, { exit: 1, verdict: 'fail', reason: `anchor registry drifted: ${anchorIds.length} anchors (unique ${new Set(anchorIds).size}); frozen EXPECTED_ANCHORS=${EXPECTED_ANCHORS} — update the constant deliberately when the anchor tables change`, code: 'ANCHOR_REGISTRY_DRIFT' })
  }
  if (anchorIds.length > MAX_ANCHORS) {
    return earlyReport(values, flags, root, { exit: 3, verdict: 'contract', reason: `${anchorIds.length} anchors > ${MAX_ANCHORS} (the G07 anchor budget is <=30)`, code: 'CONTRACT' })
  }
  rmSync(work, { recursive: true, force: true })
  mkdirSync(work, { recursive: true })
  let gateRoot
  try { gateRoot = prepareGateTree(layout, work) } catch (e) {
    return earlyReport(values, flags, root, { exit: 2, verdict: 'cannot-decide', reason: `cannot prepare the work copy under ${work}: ${e.message}` })
  }
  const started = Date.now()
  const behavior = runBehaviorAnchors(behaviorAnchors, gateRoot, () => {})
  const gates = runGateAnchors(gateAnchors, gateRoot, root, tsArg)
  const totalMs = Date.now() - started
  if (!keep) rmSync(work, { recursive: true, force: true })
  const results = [...behavior, ...gates]
  const failed = results.filter((r) => r.status !== 'killed')
  const summary = { anchors: results.length, killed: results.length - failed.length, failed: failed.length, behaviour: behavior.length, gate: gates.length, budget: MAX_ANCHORS, expected: EXPECTED_ANCHORS, totalMs, tsArg: tsArg === null ? null : tsArg }
  const exit = failed.length > 0 ? 1 : 0
  const report = { schemaVersion: 1, gate: 'verify-mutations', root, layout: layout.layout, verdict: exit === 0 ? 'pass' : 'fail', exit, reason: exit === 0 ? null : `${failed.length} anchor(s) failed`, work: keep ? work : null, anchors: results, summary, violations: failed.map((f) => ({ code: f.reason?.startsWith('MUTATION_NOT_APPLIED') ? 'MUTATION_NOT_APPLIED' : 'ANCHOR_NOT_KILLED', id: f.id, message: f.reason ?? 'anchor failed' })), cannotDecide: [] }
  if (values['json-out']) writeJsonOut(values['json-out'], report)
  if (flags.has('json')) { console.log(JSON.stringify(report, null, 2)); return exit }
  console.log(`\nverify-mutations root=${root} work=${keep ? work : '(temp, removed)'} anchors=${results.length}/${MAX_ANCHORS} elapsed=${(totalMs / 1000).toFixed(1)}s`)
  for (const r of results) {
    const detail = r.status === 'killed'
      ? (r.kind === 'gate' ? `${r.gate}: ${r.deltas.join(' ')}` : `pass ${r.baseline?.pass}→fail ${r.mutated?.fail}`)
      : `${r.reason}${r.killed === false ? '' : ''}`
    console.log(`  [${r.status === 'killed' ? 'KILLED' : 'FAILED'}] ${r.id.padEnd(32)} ${r.kind === 'gate' ? 'gate:' + r.gate : 'behaviour'} ${String(r.ms ?? '-').padStart(5)}ms — ${detail}`)
  }
  console.log(`\n${exit === 0 ? 'PASS' : 'FAIL'}: ${summary.killed}/${summary.anchors} anchors killed; ${summary.failed} anchor(s) not killed / baseline not green`)
  return exit
}

try { process.exit(main()) } catch (e) { console.error(`verify-mutations: harness error: ${e?.stack ?? e}`); process.exit(3) }
