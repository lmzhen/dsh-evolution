#!/usr/bin/env node
/**
 * G01 verify-budget — the ONE counting authority for Evolution 1.0 (10 §5.5 / 18 §4).
 *
 * Usage:
 *   node packages/scripts/verify-budget.mjs [--root <tree>] [--typescript <path>] [--json] [--json-out <path>]
 *   node packages/scripts/verify-budget.mjs --help
 *
 * Counters (non-empty physical lines; CRLF/LF split; at least one non-whitespace char):
 *   - handwritten src: all .ts under packages/evolution/src (generated dir excluded, counted as generated)
 *     buckets kernel<=4,000 · shared<=2,712 · domain<=30,000 · platform<=4,000 · rows<=1,500 ·
 *     vault<=2,600 · change<=5,000 · diagnosis<=2,200 · agency<=1,500 · client<=10,000 · migrate<=2,500 ·
 *     total<=50,000 lines / <=380 files · single handwritten file<=600
 *   - functions: <=100 lines; apply* / rows files <=200; >=200 lines = 0; >=80 lines <=30
 *     F2/33 review: TS AST is REQUIRED. Resolution: --typescript <path> / DSH_EVOLUTION_TYPESCRIPT /
 *     packages/evolution/node_modules/typescript / root node_modules/typescript (/ overlay upstream).
 *     No resolvable typescript => CANNOT-DECIDE exit 2 (lexical fallback removed: it missed
 *     object-property arrows, class-field arrows and regex `/}`); this gate can never PASS without TS.
 *   - tests: all .ts under tests <=55,000 lines / <=450 spec files / single spec <=1,000 / meta-gate tests 0.
 *     Current counts are never hardcoded: actual is measured every run.
 *   - generated: 3 packages x 8 locale + 2 bundle patches <=30 files, <=3,000 lines, single file <=1,000.
 *     F1/33 review: generated is NON-CODE only — src/generated allows `locale/<lang>.json` and
 *     `*.patch.yml|yaml`; package locale allows `locale/<lang>.json`; patches allow `cordis.patch.yml`.
 *     Any code (.ts/.tsx/.js/.mjs/.cjs) or unknown extension under generated => GENERATED_CODE
 *     (counted in generated files/lines, never hidden behind PENDING). Not generated yet => PENDING.
 *   - scripts: <=30 files / <=8,000 non-empty lines (code + JSON; README counted in files only).
 *   - gates: scripts/gates.json rows <=12.
 *   - docs: active docs tree (markdown, archive excluded) <=80 files / <=10,000 lines; none yet => PENDING.
 *   - packages: <=3 (expected 3: evolution, evolution-all, evolution-host; missing => PENDING).
 *
 * Exit: 0 pass · 1 violation · 2 cannot-decide · 3 contract/harness error.
 * PENDING (not generated / docs not written / all+host not created yet) is reported explicitly
 * and never counted as a passing check; only violations fail the gate.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  SCRIPTS_DIR, countLines, exitCodeFor, fileLines, findRepoRoot, fmt, isAllowedGeneratedLocale,
  isAllowedGeneratedPatch, isAllowedGeneratedSrc, locateLayout, packageDirs, parseCli, readJson,
  relPosix, resolveTypeScript, typescriptUnavailableMessage, walk, writeJsonOut,
} from './_lib/gate-common.mjs'

/** For the scripts tree, `_lib/` is source (not a build directory; root .gitignore ignores `lib/`) — only skip vendored/build caches. */
const SCRIPTS_SKIP = new Set(['node_modules', '.git', 'dist', '.cache', 'out', 'tmp'])

const LIMITS = {
  src: {
    runtime: 43000, kernel: 4000, shared: 2712, domain: 30000, platform: 4000, rows: 1500,
    vault: 2600, change: 5000, diagnosis: 2200, agency: 1500,
    client: 10000, migrate: 2500, total: 50000, files: 380, singleFile: 600,
  },
  functions: { max: 100, applyRow: 200, ge200: 0, ge80: 30 },
  tests: { lines: 55000, specs: 450, maxSpec: 1000, meta: 0 },
  generated: { files: 30, lines: 3000, maxFile: 1000, expectedLocales: 24, expectedPatches: 2, expectedTotal: 26 },
  scripts: { files: 30, lines: 8000 },
  gates: { rows: 12 },
  docs: { files: 80, lines: 10000 },
  packages: { expected: 3, max: 3 },
}

const HANDWRITTEN_BUCKETS = ['kernel', 'shared', 'domain', 'platform', 'rows', 'client', 'migrate', 'vault', 'change', 'diagnosis', 'agency', 'root', 'other']
const RUNTIME_BUCKETS = ['kernel', 'platform', 'domain', 'rows', 'shared', 'vault', 'change', 'diagnosis', 'agency', 'root']
const CLIENT_EXTS = /\.(ts|tsx)$/
const ANY_CODE_EXT = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/
const BUCKET_LABEL = {
  kernel: 'src.kernel', shared: 'src.shared', domain: 'src.domain', platform: 'src.platform',
  rows: 'src.rows', client: 'src.client', migrate: 'src.migrate', root: 'src.root', other: 'src.other',
  vault: 'src.vault', change: 'src.change', diagnosis: 'src.diagnosis', agency: 'src.agency',
}
const TEST_META_RE = /verify-(?:budget|structure|generated|expiry|parity|platform-contract|mutations|release)|gates\.json|gate-registry|gen-registry|packages\/scripts|scripts\/verify|scripts\/gen\b/

function item(id, label, actual, limit, status, note) {
  const remaining = typeof limit === 'number' && typeof actual === 'number' ? limit - actual : null
  return { id, label, actual, limit, remaining, status: status ?? (remaining === null ? 'info' : remaining < 0 ? 'over' : 'ok'), ...(note ? { note } : {}) }
}

/** Classify every code file under src (recursively). Unknown top-level locations are `other`. */
function sourceEntries(layout) {
  const entries = []
  if (!layout.srcRoot) return entries
  for (const abs of walk(layout.srcRoot)) {
    if (!ANY_CODE_EXT.test(abs)) continue
    const rel = relPosix(layout.srcRoot, abs)
    const parts = rel.split('/')
    let layer
    if (parts[0] === 'generated') layer = 'generated'
    else if (['kernel', 'shared', 'domain', 'platform', 'rows', 'client', 'migrate', 'vault', 'change', 'diagnosis', 'agency'].includes(parts[0])) layer = parts[0]
    else if (parts.length === 1 && /^(index|runtime)\.tsx?$/.test(parts[0])) layer = 'root'
    else if (parts.length === 1 && /^migrate\.tsx?$/.test(parts[0])) layer = 'migrate'
    else layer = 'other'
    entries.push({ abs, rel, layer, code: /\.(ts|tsx)$/.test(rel) })
  }
  return entries
}

function measureSource(layout, violations, items, pending) {
  const entries = sourceEntries(layout)
  const handwritten = entries.filter((e) => e.layer !== 'generated')
  const generatedTs = entries.filter((e) => e.layer === 'generated')
  const buckets = {}
  for (const name of HANDWRITTEN_BUCKETS) buckets[name] = { files: 0, lines: 0 }
  const fileRows = []
  for (const e of handwritten) {
    const lines = fileLines(e.abs)
    const bucket = buckets[e.layer] ?? buckets.other
    bucket.files += 1
    bucket.lines += lines
    fileRows.push({ file: e.rel, layer: e.layer, lines })
    if (!e.code) violations.push({ code: 'SRC_NON_TS_CODE', file: e.rel, actual: lines, message: `handwritten src file is not .ts/.tsx (${e.rel})` })
  }
  const totalLines = handwritten.reduce((a, e) => a + fileRows.find((r) => r.file === e.rel).lines, 0)
  const totalFiles = handwritten.length
  const runtimeLines = RUNTIME_BUCKETS.reduce((a, k) => a + buckets[k].lines, 0)
  const largest = [...fileRows].sort((a, b) => b.lines - a.lines).slice(0, 10)
  const maxFile = largest[0] ?? { file: null, lines: 0 }
  const over600 = fileRows.filter((f) => f.lines > LIMITS.src.singleFile).sort((a, b) => b.lines - a.lines)
  for (const f of over600) {
    violations.push({ code: 'FILE_OVER_600', file: f.file, actual: f.lines, limit: LIMITS.src.singleFile, message: `handwritten file ${f.lines} lines > ${LIMITS.src.singleFile} (${f.file})` })
  }
  for (const f of fileRows.filter((r) => r.layer === 'other')) {
    violations.push({ code: 'SRC_UNKNOWN_LAYER', file: f.file, message: `unknown src location (${f.file}); allowed: shared|kernel|domain|platform|rows|client|migrate|vault|change|diagnosis|agency|generated|root index.ts/runtime.ts/migrate.ts` })
  }
  const checks = [
    ['kernel', buckets.kernel.lines, LIMITS.src.kernel],
    ['shared', buckets.shared.lines, LIMITS.src.shared],
    ['domain', buckets.domain.lines, LIMITS.src.domain],
    ['platform', buckets.platform.lines, LIMITS.src.platform],
    ['rows', buckets.rows.lines, LIMITS.src.rows],
    ['client', buckets.client.lines, LIMITS.src.client],
    ['migrate', buckets.migrate.lines, LIMITS.src.migrate],
    ['vault', buckets.vault.lines, LIMITS.src.vault],
    ['change', buckets.change.lines, LIMITS.src.change],
    ['diagnosis', buckets.diagnosis.lines, LIMITS.src.diagnosis],
    ['agency', buckets.agency.lines, LIMITS.src.agency],
  ]
  for (const [name, actual, limit] of checks) {
    if (actual > limit) {
      violations.push({ code: `${name.toUpperCase()}_OVER`, actual, limit, message: `${BUCKET_LABEL[name]} ${actual} lines > ${limit}` })
    }
  }
  if (runtimeLines > LIMITS.src.runtime) {
    violations.push({ code: 'RUNTIME_OVER', actual: runtimeLines, limit: LIMITS.src.runtime, message: `runtime (kernel+platform+domain+rows+shared+root) ${runtimeLines} > ${LIMITS.src.runtime}` })
  }
  if (totalLines > LIMITS.src.total) violations.push({ code: 'SRC_TOTAL_OVER', actual: totalLines, limit: LIMITS.src.total, message: `handwritten total ${totalLines} > ${LIMITS.src.total}` })
  if (totalFiles > LIMITS.src.files) violations.push({ code: 'SRC_FILES_OVER', actual: totalFiles, limit: LIMITS.src.files, message: `handwritten files ${totalFiles} > ${LIMITS.src.files}` })
  for (const name of ['kernel', 'shared', 'domain', 'platform', 'rows', 'client', 'migrate', 'vault', 'change', 'diagnosis', 'agency']) {
    items.push(item(BUCKET_LABEL[name], `${name} handwritten`, buckets[name].lines, LIMITS.src[name]))
  }
  items.push(item('src.root', 'root entries (index.ts/runtime.ts)', buckets.root.lines, null, 'info'))
  items.push(item('src.other', 'unknown src locations', buckets.other.lines, null, buckets.other.files > 0 ? 'over' : 'ok'))
  items.push(item('src.runtime', 'runtime total', runtimeLines, LIMITS.src.runtime))
  items.push(item('src.total', 'handwritten total', totalLines, LIMITS.src.total))
  items.push(item('src.files', 'handwritten files', totalFiles, LIMITS.src.files))
  items.push(item('src.maxFile', `largest file (${maxFile.file ?? 'none'})`, maxFile.lines, LIMITS.src.singleFile, maxFile.lines > LIMITS.src.singleFile ? 'over' : 'ok'))
  return {
    buckets, total: { lines: totalLines, files: totalFiles }, runtime: runtimeLines, maxFile,
    over600: over600.map((f) => `${f.file}:${f.lines}`), largest, generatedTs: generatedTs.length,
  }
}

/* ------------------------------------------------------------------ */
/* Function scanner: TS AST ONLY (F2: no lexical fallback to PASS).    */
/* ------------------------------------------------------------------ */

function functionNameAst(ts, node, sf) {
  if (node.name) return node.name.getText(sf)
  if (ts.isConstructorDeclaration(node)) return 'constructor'
  let p = node.parent
  while (p) {
    if (ts.isVariableDeclaration(p) && p.name) return p.name.getText(sf)
    if (ts.isPropertyAssignment(p) && p.name) return p.name.getText(sf)
    if (ts.isPropertyDeclaration(p) && p.name) return p.name.getText(sf)
    if (ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) break
    p = p.parent
  }
  return '(anonymous)'
}

function scanFunctionsAst(ts, entries) {
  const fns = []
  for (const e of entries) {
    const text = readFileSync(e.abs, 'utf8')
    const sf = ts.createSourceFile(e.abs, text, ts.ScriptTarget.Latest, true, e.abs.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const visit = (n) => {
      const isFn = ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n)
        || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)
      if (isFn) {
        const startLine = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
        const endLine = sf.getLineAndCharacterOfPosition(n.getEnd()).line + 1
        fns.push({
          file: e.rel, name: functionNameAst(ts, n, sf), kind: ts.SyntaxKind[n.kind],
          startLine, endLine, lines: endLine - startLine + 1,
        })
      }
      ts.forEachChild(n, visit)
    }
    visit(sf)
  }
  return fns
}

function isApplyOrRow(fn) {
  return fn.file.startsWith('rows/') || /^apply/.test(fn.name)
}

function measureFunctions(entries, ts, violations, items) {
  const scanner = 'typescript-ast'
  const fns = scanFunctionsAst(ts, entries)
  const sorted = [...fns].sort((a, b) => b.lines - a.lines)
  const ge80 = sorted.filter((f) => f.lines >= 80)
  const ge200 = sorted.filter((f) => f.lines >= 200)
  const over100 = sorted.filter((f) => !isApplyOrRow(f) && f.lines > LIMITS.functions.max && f.lines < 200)
  const applyRow = sorted.filter((f) => isApplyOrRow(f))
  const applyRowMax = applyRow[0] ?? { name: null, file: null, lines: 0 }
  for (const f of ge200) {
    violations.push({
      code: 'FN_GE_200', file: f.file, line: f.startLine, actual: f.lines, limit: 199,
      message: `function ${f.name} (${f.file}:${f.startLine}) is ${f.lines} lines; >=200 lines is forbidden (0 allowed; apply*/rows must stay <200)`,
    })
  }
  for (const f of over100) {
    violations.push({
      code: 'FN_OVER_100', file: f.file, line: f.startLine, actual: f.lines, limit: LIMITS.functions.max,
      message: `function ${f.name} (${f.file}:${f.startLine}) is ${f.lines} lines > ${LIMITS.functions.max} (only apply*/rows/** may exceed 100, and must stay <200)`,
    })
  }
  if (ge80.length > LIMITS.functions.ge80) {
    violations.push({
      code: 'FN_GE_80', actual: ge80.length, limit: LIMITS.functions.ge80,
      message: `${ge80.length} functions are >=80 lines (limit ${LIMITS.functions.ge80}): ${ge80.slice(0, 8).map((f) => `${f.name}@${f.file}:${f.lines}`).join(', ')}`,
    })
  }
  const over100Count = over100.length + ge200.filter((f) => !isApplyOrRow(f)).length
  items.push(item('fn.total', 'functions total', fns.length, null, 'info'))
  items.push(item('fn.ge80', 'functions >=80 lines', ge80.length, LIMITS.functions.ge80))
  items.push(item('fn.over100', 'non-apply functions >100 lines', over100Count, 0))
  items.push(item('fn.ge200', 'functions >=200 lines', ge200.length, 0))
  items.push(item('fn.applyRowMax', `apply*/rows max (${applyRowMax.name ?? 'none'})`, applyRowMax.lines, LIMITS.functions.applyRow, applyRowMax.lines > LIMITS.functions.applyRow ? 'over' : applyRowMax.lines >= 200 ? 'over' : 'ok'))
  return {
    scanner,
    total: fns.length,
    ge80: ge80.length, ge100: sorted.filter((f) => f.lines >= 100).length,
    over100Count, ge200: ge200.length,
    max: sorted[0] ?? { name: null, file: null, lines: 0, startLine: null },
    applyRowMax: { name: applyRowMax.name, file: applyRowMax.file, lines: applyRowMax.lines },
    over100: over100.map((f) => ({ file: f.file, line: f.startLine, name: f.name, lines: f.lines })),
    ge200List: ge200.map((f) => ({ file: f.file, line: f.startLine, name: f.name, lines: f.lines })),
    ge80List: ge80.map((f) => ({ file: f.file, line: f.startLine, name: f.name, lines: f.lines })),
    top: sorted.slice(0, 10).map((f) => ({ file: f.file, line: f.startLine, name: f.name, lines: f.lines, applyOrRow: isApplyOrRow(f) })),
  }
}

/* ------------------------------------------------------------------ */

function measureTests(layout, violations, items, pending, cannotDecide) {
  const out = { root: layout.testsRoot, lines: 0, files: 0, specs: 0, maxSpec: { file: null, lines: 0 }, meta: 0, declaredTests: 0, notes: [] }
  if (!layout.testsRoot || !existsSync(layout.testsRoot)) {
    cannotDecide.push(`tests directory missing under ${layout.packageRoot ?? layout.root}; cannot evaluate test budget`)
    items.push(item('tests.lines', 'tests lines', 0, LIMITS.tests.lines, 'cannot-decide'))
    items.push(item('tests.specs', 'spec files', 0, LIMITS.tests.specs, 'cannot-decide'))
    return out
  }
  const files = walk(layout.testsRoot).filter((f) => CLIENT_EXTS.test(f))
  const specs = []
  for (const abs of files) {
    const rel = relPosix(layout.testsRoot, abs)
    const text = readFileSync(abs, 'utf8')
    const lines = countLines(text)
    out.lines += lines
    out.files += 1
    out.declaredTests += (text.match(/^\s*(?:test|it)\s*\(/gm) ?? []).length
    if (/\.(test|spec)\.tsx?$/.test(rel)) {
      specs.push({ file: rel, lines })
      if (lines > LIMITS.tests.maxSpec) {
        violations.push({ code: 'TEST_SPEC_OVER', file: rel, actual: lines, limit: LIMITS.tests.maxSpec, message: `spec ${rel} is ${lines} lines > ${LIMITS.tests.maxSpec}` })
      }
      if (TEST_META_RE.test(text)) {
        out.meta += 1
        violations.push({ code: 'TEST_META', file: rel, message: `spec ${rel} references gate/registry/scripts (product meta/gate tests must be 0)` })
      }
    }
  }
  out.specs = specs.length
  const max = [...specs].sort((a, b) => b.lines - a.lines)[0] ?? { file: null, lines: 0 }
  out.maxSpec = max
  if (specs.length === 0) cannotDecide.push('tests directory exists but contains no *.test.ts/*.spec.ts; cannot decide test budget on an empty set')
  if (out.lines > LIMITS.tests.lines) violations.push({ code: 'TESTS_LINES_OVER', actual: out.lines, limit: LIMITS.tests.lines, message: `tests ${out.lines} lines > ${LIMITS.tests.lines}` })
  if (specs.length > LIMITS.tests.specs) violations.push({ code: 'TESTS_SPECS_OVER', actual: specs.length, limit: LIMITS.tests.specs, message: `${specs.length} spec files > ${LIMITS.tests.specs}` })
  items.push(item('tests.lines', 'tests lines (tests/**/*.ts)', out.lines, LIMITS.tests.lines))
  items.push(item('tests.specs', 'spec files', specs.length, LIMITS.tests.specs))
  items.push(item('tests.maxSpec', `largest spec (${max.file ?? 'none'})`, max.lines, LIMITS.tests.maxSpec, max.lines > LIMITS.tests.maxSpec ? 'over' : 'ok'))
  items.push(item('tests.meta', 'meta/gate tests', out.meta, LIMITS.tests.meta, out.meta > 0 ? 'over' : 'ok'))
  items.push(item('tests.declared', 'declared test cases (static, info)', out.declaredTests, null, 'info', 'runtime pass/fail count is reported by run-gates (node --test)'))
  return out
}

function generatedFiles(layout) {
  const out = []
  const seen = new Set()
  const add = (abs, kind) => {
    if (!existsSync(abs) || seen.has(abs)) return
    seen.add(abs)
    const rel = relPosix(layout.root, abs)
    let allowed = false
    if (kind === 'src') allowed = isAllowedGeneratedSrc(relPosix(layout.srcRoot, abs))
    else if (kind === 'locale') allowed = isAllowedGeneratedLocale(rel)
    else if (kind === 'patch') allowed = isAllowedGeneratedPatch(rel)
    out.push({ abs, rel, kind, allowed })
  }
  if (layout.srcRoot) for (const abs of walk(join(layout.srcRoot, 'generated'))) add(abs, 'src')
  for (const pkg of packageDirs(layout)) {
    const base = layout.layout === 'overlay'
      ? join(layout.root, 'packages', 'evolution', pkg, 'locale')
      : join(layout.root, 'packages', pkg, 'locale')
    for (const abs of walk(base)) add(abs, 'locale')
  }
  if (layout.patches.all) add(layout.patches.all, 'patch')
  if (layout.patches.host) add(layout.patches.host, 'patch')
  return out
}

function measureGenerated(layout, violations, items, pending) {
  const files = generatedFiles(layout)
  const cfg = LIMITS.generated
  if (files.length === 0) {
    pending.push(`generated artifacts not produced yet (expected ${cfg.expectedTotal} = ${cfg.expectedLocales} locale + ${cfg.expectedPatches} patches, cap ${cfg.files} files/${cfg.lines} lines); tracked by pending G03/G04`)
    items.push(item('generated.files', 'generated files', 0, cfg.files, 'pending', '3x8 locale + 2 patches not generated yet (G4); cap 30 files'))
    items.push(item('generated.lines', 'generated lines', 0, cfg.lines, 'pending', 'not generated yet'))
    return { status: 'pending', files: 0, lines: 0, locales: 0, patches: 0, maxFile: { file: null, lines: 0 }, expected: cfg.expectedTotal, note: 'not generated yet' }
  }
  const rows = files.map((f) => ({ file: f.rel, kind: f.kind, allowed: f.allowed, lines: fileLines(f.abs) }))
  const forbidden = rows.filter((r) => !r.allowed)
  for (const r of forbidden) {
    violations.push({
      code: 'GENERATED_CODE', file: r.file, actual: r.lines,
      message: `generated paths are non-code only (DCR-BUILD-04/F1): src/generated allows locale/<lang>.json and *.patch.yml|yaml; package locale allows locale/<lang>.json; bundle patches allow cordis.patch.yml; forbidden file ${r.file} (${r.kind}) — code/unknown extensions must never be hidden in generated/`,
    })
  }
  const lines = rows.reduce((a, r) => a + r.lines, 0)
  const max = [...rows].sort((a, b) => b.lines - a.lines)[0]
  const locales = rows.filter((r) => r.allowed && r.kind === 'locale').length
  const patches = rows.filter((r) => r.allowed && r.kind === 'patch').length
  if (rows.length > cfg.files) violations.push({ code: 'GENERATED_FILES_OVER', actual: rows.length, limit: cfg.files, message: `generated files ${rows.length} > ${cfg.files}` })
  if (lines > cfg.lines) violations.push({ code: 'GENERATED_LINES_OVER', actual: lines, limit: cfg.lines, message: `generated lines ${lines} > ${cfg.lines}` })
  for (const r of rows.filter((x) => x.lines > cfg.maxFile)) {
    violations.push({ code: 'GENERATED_FILE_OVER', file: r.file, actual: r.lines, limit: cfg.maxFile, message: `generated file ${r.file} is ${r.lines} lines > ${cfg.maxFile}` })
  }
  const complete = locales === cfg.expectedLocales && patches === cfg.expectedPatches
  if (!complete) pending.push(`generated artifacts present but incomplete (${locales}/${cfg.expectedLocales} locale, ${patches}/${cfg.expectedPatches} patches); completeness is owned by pending G03 (registry not generated yet)`)
  const fileStatus = rows.length > cfg.files || forbidden.length > 0 ? 'over' : complete ? 'ok' : 'pending'
  items.push(item('generated.files', 'generated files', rows.length, cfg.files, fileStatus, forbidden.length ? `${forbidden.length} forbidden non-generated file(s): ${forbidden.map((r) => r.file).join(', ')}` : undefined))
  items.push(item('generated.lines', 'generated lines', lines, cfg.lines, lines > cfg.lines || forbidden.length > 0 ? 'over' : complete ? 'ok' : 'pending'))
  items.push(item('generated.maxFile', `largest generated file (${max.file})`, max.lines, cfg.maxFile, max.lines > cfg.maxFile ? 'over' : 'ok'))
  return {
    status: forbidden.length > 0 ? 'invalid' : complete ? 'complete' : 'partial',
    files: rows.length, lines, allowed: rows.length - forbidden.length, forbidden: forbidden.map((r) => r.file),
    locales, patches, maxFile: max, expected: cfg.expectedTotal,
  }
}

function measureScripts(layout, violations, items, cannotDecide, pending) {
  const root = layout.scriptsRoot
  if (!root || !existsSync(root)) {
    cannotDecide.push('scripts root not found (neither --root/packages/scripts nor script directory)')
    items.push(item('scripts.files', 'script files', 0, LIMITS.scripts.files, 'cannot-decide'))
    return { root: null, files: 0, lines: 0, codeFiles: 0, jsonFiles: 0, otherFiles: 0, fallback: layout.scriptsFallback }
  }
  const all = walk(root, { skip: SCRIPTS_SKIP })
  const counted = all.filter((f) => /\.(mjs|js|cjs|mts|cts|ts|json)$/.test(f))
  let lines = 0
  for (const abs of counted) lines += fileLines(abs)
  const codeFiles = all.filter((f) => /\.(mjs|js|cjs|mts|cts|ts)$/.test(f)).length
  const jsonFiles = all.filter((f) => /\.json$/.test(f)).length
  if (all.length > LIMITS.scripts.files) violations.push({ code: 'SCRIPTS_FILES_OVER', actual: all.length, limit: LIMITS.scripts.files, message: `scripts files ${all.length} > ${LIMITS.scripts.files}` })
  if (lines > LIMITS.scripts.lines) violations.push({ code: 'SCRIPTS_LINES_OVER', actual: lines, limit: LIMITS.scripts.lines, message: `scripts lines ${lines} > ${LIMITS.scripts.lines}` })
  if (layout.scriptsFallback) pending.push(`--root has no scripts dir; scripts budget measured the running script tree at ${root} (fallback)`)
  items.push(item('scripts.files', 'scripts files', all.length, LIMITS.scripts.files))
  items.push(item('scripts.lines', 'scripts lines (code + JSON)', lines, LIMITS.scripts.lines))
  return { root, files: all.length, lines, codeFiles, jsonFiles, otherFiles: all.length - codeFiles - jsonFiles, fallback: layout.scriptsFallback }
}

function measureGates(layout, violations, items, cannotDecide) {
  const candidates = [layout.scriptsRoot && join(layout.scriptsRoot, 'gates.json'), join(SCRIPTS_DIR, 'gates.json')].filter(Boolean)
  const path = candidates.find((p) => existsSync(p))
  if (!path) {
    cannotDecide.push(`gates.json not found (looked in ${candidates.join(', ')}); cannot count gate rows`)
    items.push(item('gates.rows', 'gate rows', null, LIMITS.gates.rows, 'cannot-decide'))
    return { path: null, rows: null, pending: null, implemented: null }
  }
  let reg
  try {
    reg = readJson(path)
  } catch (err) {
    throw new Error(`gates.json is not valid JSON (${path}): ${err.message}`)
  }
  if (!reg || !Array.isArray(reg.rows)) throw new Error(`gates.json has no rows[] (${path})`)
  const rows = reg.rows.length
  if (rows > LIMITS.gates.rows) violations.push({ code: 'GATES_OVER', actual: rows, limit: LIMITS.gates.rows, message: `gate rows ${rows} > ${LIMITS.gates.rows}` })
  const pendingRows = reg.rows.filter((r) => r && r.status !== 'implemented').map((r) => r.id)
  const implementedRows = reg.rows.filter((r) => r && r.status === 'implemented').map((r) => r.id)
  items.push(item('gates.rows', 'gate rows (gates.json)', rows, LIMITS.gates.rows, rows > LIMITS.gates.rows ? 'over' : 'ok', pendingRows.length ? `implemented: ${implementedRows.join(',') || 'none'}; pending: ${pendingRows.join(',')}` : undefined))
  return { path: relPosix(layout.root, path), rows, pending: pendingRows, implemented: implementedRows }
}

function measureDocs(layout, violations, items, pending) {
  const cfg = LIMITS.docs
  const roots = (layout.docsRoots ?? []).filter((d) => existsSync(d))
  const files = []
  for (const d of roots) for (const abs of walk(d)) if (/\.md$/i.test(abs)) files.push(abs)
  if (files.length === 0) {
    pending.push('active docs not written yet (docs/**/*.md); docs budget (<=80 md / <=10,000 lines) cannot be evaluated')
    items.push(item('docs.files', 'active docs files', 0, cfg.files, 'pending', 'no active docs yet'))
    items.push(item('docs.lines', 'active docs lines', 0, cfg.lines, 'pending', 'no active docs yet'))
    return { status: 'pending', files: 0, lines: 0 }
  }
  let lines = 0
  for (const abs of files) lines += fileLines(abs)
  if (files.length > cfg.files) violations.push({ code: 'DOCS_FILES_OVER', actual: files.length, limit: cfg.files, message: `active docs ${files.length} md > ${cfg.files}` })
  if (lines > cfg.lines) violations.push({ code: 'DOCS_LINES_OVER', actual: lines, limit: cfg.lines, message: `active docs ${lines} lines > ${cfg.lines}` })
  items.push(item('docs.files', 'active docs files', files.length, cfg.files))
  items.push(item('docs.lines', 'active docs lines', lines, cfg.lines))
  return { status: 'present', files: files.length, lines }
}

function measurePackages(layout, violations, items, pending) {
  const cfg = LIMITS.packages
  const dirs = packageDirs(layout)
  if (dirs.length > cfg.max) violations.push({ code: 'PACKAGES_OVER', actual: dirs.length, limit: cfg.max, message: `${dirs.length} packages > ${cfg.max}: ${dirs.join(', ')}` })
  const status = dirs.length > cfg.max ? 'over' : dirs.length < cfg.expected ? 'pending' : 'ok'
  if (dirs.length < cfg.expected) pending.push(`expected 3 packages (evolution, evolution-all, evolution-host); found ${dirs.length} (${dirs.join(', ') || 'none'}); evolution-all/host are created in G4`)
  items.push(item('packages.count', 'release packages', dirs.length, cfg.max, status, `found: ${dirs.join(', ') || 'none'}; expected ${cfg.expected}`))
  return { dirs, count: dirs.length, expected: cfg.expected, status }
}

function printReport(report) {
  console.log(`\nverify-budget root=${report.root} layout=${report.layout} scanner=${report.functions?.scanner ?? '-'}`)
  const groups = [...new Set(report.items.map((i) => i.id.split('.')[0]))]
  for (const g of groups) {
    for (const i of report.items.filter((x) => x.id.split('.')[0] === g)) {
      const st = i.status === 'pending' ? 'PENDING' : i.status === 'over' ? 'FAIL' : i.status === 'cannot-decide' ? 'CANNOT-DECIDE' : i.status === 'info' ? 'INFO' : 'PASS'
      const rem = i.remaining === null ? '' : ` (remaining ${fmt(i.remaining)})`
      console.log(`  [${st.padEnd(13)}] ${i.id.padEnd(18)} ${String(i.actual).padStart(8)} / ${String(i.limit ?? '-').padStart(8)}${rem}${i.note ? ` — ${i.note}` : ''}`)
    }
  }
  if (report.pending.length > 0) {
    console.log(`\nPENDING (${report.pending.length}; not counted as passing):`)
    for (const p of report.pending) console.log(`  - ${p}`)
  }
  if (report.cannotDecide.length > 0) {
    console.log(`\nCANNOT-DECIDE (${report.cannotDecide.length}):`)
    for (const c of report.cannotDecide) console.log(`  - ${c}`)
  }
  if (report.violations.length > 0) {
    console.log(`\nVIOLATIONS (${report.violations.length}):`)
    for (const v of report.violations) {
      const loc = v.file ? `${v.file}${v.line ? `:${v.line}` : ''}: ` : ''
      console.log(`  - [${v.code}] ${loc}${v.message}${v.actual !== undefined ? ` (actual=${v.actual}${v.limit !== undefined ? `, limit=${v.limit}` : ''})` : ''}`)
    }
  }
  console.log(`\n${report.exit === 0 ? 'PASS' : report.exit === 1 ? 'FAIL' : report.exit === 2 ? 'CANNOT-DECIDE' : 'CONTRACT ERROR'}`)
}

async function main() {
  const argv = process.argv.slice(2)
  const { values, flags } = parseCli(argv)
  if (flags.has('help') || flags.has('h')) {
    console.log('Usage: node packages/scripts/verify-budget.mjs [--root <tree>] [--typescript <path>] [--json] [--json-out <path>]')
    console.log('G01: counts non-empty physical lines; see header of this file for the full limit table.')
    console.log('Function budget requires TypeScript AST: --typescript <path> | DSH_EVOLUTION_TYPESCRIPT | packages/evolution/node_modules/typescript | root node_modules/typescript.')
    console.log('No resolvable typescript => CANNOT-DECIDE exit 2 (lexical fallback removed; this gate cannot PASS without TS).')
    return 0
  }
  const root = values.root ? resolve(values.root) : findRepoRoot(resolve(SCRIPTS_DIR, '..'))
  const layout = locateLayout(root)
  const violations = []
  const cannotDecide = []
  const pending = []
  const items = []
  let functions = null
  let source = null
  let tests = null
  let generated = null
  let scripts = null
  let gates = null
  let docs = null
  let packages = null
  let scanner = null
  let tsInfo = null
  let contract = false

  try {
    if (!layout.packageRoot || !layout.srcRoot) {
      cannotDecide.push(`not a 1.0 tree: missing packages/evolution/package.json + src/ (flat) or packages/evolution/evolution/... (overlay) under ${root}`)
    } else {
      source = measureSource(layout, violations, items, pending)
      const explicitTs = values.typescript !== undefined ? values.typescript : (flags.has('typescript') ? '' : undefined)
      tsInfo = await resolveTypeScript(root, layout, explicitTs)
      scanner = tsInfo.ts ? 'typescript-ast' : 'unavailable'
      const fnEntries = []
      for (const abs of walk(layout.srcRoot)) {
        if (!/\.(ts|tsx)$/.test(abs)) continue
        const rel = relPosix(layout.srcRoot, abs)
        if (rel.startsWith('generated/')) continue
        fnEntries.push({ abs, rel })
      }
      if (tsInfo.ts) {
        functions = measureFunctions(fnEntries, tsInfo.ts, violations, items)
      } else {
        cannotDecide.push(typescriptUnavailableMessage(tsInfo))
        functions = { scanner: 'unavailable', total: null, ge80: null, ge100: null, over100Count: null, ge200: null, max: null, applyRowMax: null, over100: [], ge200List: [], ge80List: [], top: [] }
        items.push(item('fn.scanner', 'function scanner (TS AST required)', null, null, 'cannot-decide', 'typescript not resolved; lexical fallback removed (F2)'))
      }
      tests = measureTests(layout, violations, items, pending, cannotDecide)
      generated = measureGenerated(layout, violations, items, pending)
      scripts = measureScripts(layout, violations, items, cannotDecide, pending)
      gates = measureGates(layout, violations, items, cannotDecide)
      docs = measureDocs(layout, violations, items, pending)
      packages = measurePackages(layout, violations, items, pending)
    }
  } catch (err) {
    contract = true
    violations.push({ code: 'HARNESS_ERROR', message: String(err && err.stack ? err.stack : err) })
  }

  const exit = exitCodeFor({ violations, cannotDecide, contract })
  const report = {
    schemaVersion: 1,
    gate: 'verify-budget',
    root,
    layout: layout.layout,
    packageRoot: layout.packageRoot,
    scriptsRoot: scripts?.root ?? layout.scriptsRoot,
    scanner,
    typescript: tsInfo ? { source: tsInfo.source, path: tsInfo.path, explicit: tsInfo.explicit, searched: tsInfo.searched, errors: tsInfo.errors } : null,
    limits: LIMITS,
    items,
    source,
    functions,
    tests,
    generated,
    scripts,
    gates,
    docs,
    packages,
    pending,
    cannotDecide,
    violations,
    exit,
  }
  if (values['json-out']) writeJsonOut(values['json-out'], report)
  if (flags.has('json')) console.log(JSON.stringify(report, null, 2))
  else printReport(report)
  return exit
}

main().then((code) => process.exit(code)).catch((err) => {
  console.error(`verify-budget: harness error: ${err?.stack ?? err}`)
  process.exit(3)
})
