#!/usr/bin/env node
/**
 * verify-lint — gate-02: the family lint check (G09/PKG-08).
 *
 * Replaces the retired family-side `oxlint.release.json` overlay. There is ONE rule source:
 * the platform checkout's `.oxlintrc.json` (the file the platform's own `pnpm lint`
 * reads). This runner does not keep a second rule set; it only defines the GATE SCOPE
 * and the legacy debt:
 *
 *   - style/formatting diagnostics are out of scope. That was always gate-02's intent
 *     (`-A style` in the old command); the platform implements its style category with
 *     the `@stylistic` JS plugin, and oxlint's CLI allow flags do not reach JS-plugin
 *     rules, so the scope is applied here instead of in a parallel config.
 *   - generated sources (`**&#47;generated/**`, `generated-*`, `*.generated.ts`) and the
 *     frozen `archive/` tree are not linted (same ignore set the platform writes for
 *     its own generated trees; archive is explicitly outside workspace/build/release).
 *   - existing non-style findings are registered line by line in `lint-waivers.json`
 *     (file + rule + source-line text, with ONE expiry for the whole debt). A finding
 *     that is NOT registered fails: new violations are caught by the platform rules,
 *     including the four type rules the deleted overlay used to switch off on the write
 *     path (`no-base-to-string`, `restrict-plus-operands`,
 *     `no-unnecessary-condition`, `no-unnecessary-type-assertion`).
 *
 * CANNOT DECIDE (exit 2) when the platform config, the oxlint executable or the family
 * tree is absent — a missing input is not a pass.
 *
 * Usage: node packages/evolution/scripts/verify-lint.mjs [oxlint-executable] [root]
 *   oxlint-executable  default `node_modules/oxlint/bin/oxlint`, resolved against root
 *   root               overlay root (default: cwd, which the gate runner sets)
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, matchesGlob, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { familyVersion, versionReached } from './lib-family-version.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2).filter((arg) => !arg.startsWith('-'))
const root = resolve(args[1] ?? process.cwd())
const platformConfig = join(root, '.oxlintrc.json')
const oxlint = resolve(root, args[0] ?? 'node_modules/oxlint/bin/oxlint')
const familyTree = join(root, 'packages', 'evolution')
const waiversPath = join(HERE, 'lint-waivers.json')

/** The four write-path rules the deleted overlay switched off package-wide (PKG-08). */
const PROTECTED_RULES = [
  'typescript/no-base-to-string',
  'typescript/restrict-plus-operands',
  'typescript/no-unnecessary-condition',
  'typescript/no-unnecessary-type-assertion',
]
/** One file per package the overlay used to exempt; the gate proves the rules reach them. */
const PROTECTED_PROBES = [
  'packages/evolution/evolution-core/src/skill-store.ts',
  'packages/evolution/evolution-merge/src/index.ts',
  'packages/evolution/evolution-merge-ui/src/client/Panel.ts',
]
/** Generated and frozen trees: never judged (see the module docblock). */
const IGNORES = [
  '**/tests/**',
  '**/vendor/**',
  '**/scripts/**',
  '**/generated/**',
  '**/generated-*',
  '**/*.generated.ts',
  '**/archive/**',
  // Release staging is a build product (prepare-release writes it before the static lane
  // runs in CI): its package copies carry their own tsconfig paths and duplicate sources,
  // so linting it would report staging artifacts as family source. It is the pack step's
  // subject, not this gate's.
  '**/.release-staging/**',
  '**/.release-staging.next/**',
  '**/.release-staging.previous/**',
]
/** The platform's style category lives in a JS plugin; CLI `-A style` cannot reach it. */
const STYLE_RULE = /^@stylistic\(/

const fail = (message) => { console.error('verify-lint: ' + message); process.exit(1) }
const cannotDecide = (message) => { console.error('verify-lint: CANNOT DECIDE: ' + message); process.exit(2) }

if (!existsSync(platformConfig)) cannotDecide('no platform lint config at ' + platformConfig + ' — the gate has no rule source')
if (!existsSync(oxlint)) cannotDecide('no oxlint executable at ' + oxlint + ' — the platform checkout is not installed')
if (!existsSync(familyTree)) cannotDecide('no family tree at ' + familyTree)
if (!existsSync(waiversPath)) cannotDecide('no waiver register at ' + waiversPath)

const familyVer = familyVersion(familyTree) ?? undefined
const register = JSON.parse(readFileSync(waiversPath, 'utf8'))
if (register.expiry !== undefined) {
  if (familyVer === undefined) cannotDecide('cannot read the family version for the lint-waiver expiry')
  const reached = versionReached(familyVer, register.expiry)
  if (reached === null) fail('lint-waivers.json expiry "' + String(register.expiry) + '" is not a version')
  if (reached === true) fail('the lint debt expired at ' + register.expiry + ' (family is ' + familyVer + ') — burn it down, do not renew silently')
}

// ── PKG-08 invariant 1: no family-side lint config may exist again ──────────────
const strayConfigs = []
const walkConfigs = (dir) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry === 'lib' || entry === 'dist' || entry === '.release-staging') continue
      walkConfigs(full)
      continue
    }
    if (/^\.oxlintrc.*/.test(entry) || /^oxlint\..*\.json$/.test(entry)) strayConfigs.push(full)
  }
}
walkConfigs(familyTree)
if (strayConfigs.length > 0) {
  fail('the family carries its own lint config again (PKG-08: ONE rule source, the platform config):\n  ' + strayConfigs.map((path) => path.slice(root.length + 1)).join('\n  '))
}

// ── PKG-08 invariant 2: the four write-path type rules stay enabled ─────────────
const severityOf = (value) => {
  const raw = Array.isArray(value) ? value[0] : value
  if (raw === 'error' || raw === 'deny') return 'error'
  if (raw === 'warn') return 'warn'
  return 'off'
}
const effectiveRulesFor = (config, relPath) => {
  const rules = { ...(config.rules ?? {}) }
  for (const override of config.overrides ?? []) {
    if (!Array.isArray(override.files)) continue
    let matches = false
    for (const pattern of override.files) {
      try { if (matchesGlob(relPath, pattern)) { matches = true; break } } catch { /* an unusable pattern is oxlint's own problem */ }
    }
    if (matches) Object.assign(rules, override.rules ?? {})
  }
  return rules
}
const printConfig = (relPath) => {
  const result = spawnSync(process.execPath, [oxlint, '-c', '.oxlintrc.json', '--print-config', relPath], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  if (result.status !== 0 || result.error !== undefined) fail('oxlint --print-config failed for ' + relPath + ': ' + String(result.stderr ?? result.error))
  try { return JSON.parse(result.stdout) } catch { fail('oxlint --print-config did not return JSON for ' + relPath) }
}
for (const probe of PROTECTED_PROBES) {
  const rules = effectiveRulesFor(printConfig(probe), probe)
  for (const rule of PROTECTED_RULES) {
    if (severityOf(rules[rule]) !== 'error') fail(rule + ' is not an enabled rule for ' + probe + ' in the platform config — the write-path exemption PKG-08 removed must not come back')
  }
}

// ── the lint run ────────────────────────────────────────────────────────────────
const argv = [oxlint, '-c', '.oxlintrc.json', 'packages/evolution', ...IGNORES.flatMap((pattern) => ['--ignore-pattern', pattern]), '--format=json']
const run = spawnSync(process.execPath, argv, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
let report
try { report = JSON.parse(run.stdout) } catch {
  fail('oxlint produced no JSON report (exit ' + String(run.status) + '): ' + String(run.stderr ?? '').split('\n').slice(-6).join('\n'))
}
const diagnostics = Array.isArray(report.diagnostics) ? report.diagnostics : []
const errors = diagnostics.filter((entry) => entry.severity === 'error')
const style = errors.filter((entry) => STYLE_RULE.test(String(entry.code ?? '')))
const nonStyle = errors.filter((entry) => !STYLE_RULE.test(String(entry.code ?? '')))

/** Compute the observed multiset key: file + rule + trimmed source line. */
const sourceLines = new Map()
const lineText = (file, line) => {
  let lines = sourceLines.get(file)
  if (lines === undefined) {
    try { lines = readFileSync(join(root, file), 'utf8').split(/\r?\n/) } catch { lines = [] }
    sourceLines.set(file, lines)
  }
  return (lines[line - 1] ?? '').trim()
}
const keyOf = (file, rule, text) => file + '\0' + rule + '\0' + text
const registered = new Map()
for (const [file, rows] of Object.entries(register.files ?? {})) {
  for (const waiver of rows) {
    const key = keyOf(file, waiver.rule, waiver.text)
    registered.set(key, (registered.get(key) ?? 0) + 1)
  }
}
const blocking = []
const waived = []
for (const entry of nonStyle) {
  const file = String(entry.filename ?? '')
  const rule = String(entry.code ?? '')
  const label = (entry.labels ?? [])[0]
  if (label === undefined) { blocking.push({ file, line: 0, rule, message: entry.message, key: keyOf(file, rule, '') }); continue }
  const key = keyOf(file, rule, lineText(file, label.span.line))
  const remaining = registered.get(key) ?? 0
  if (remaining > 0) { registered.set(key, remaining - 1); waived.push(entry); continue }
  blocking.push({ file, line: label.span.line, rule, message: entry.message, key })
}
const stale = [...registered.entries()].filter(([, remaining]) => remaining > 0)

if (blocking.length > 0) {
  for (const entry of blocking.slice(0, 40)) console.error('  ' + entry.file + ':' + String(entry.line) + '  ' + entry.rule + '  ' + entry.message)
  if (blocking.length > 40) console.error('  ... and ' + String(blocking.length - 40) + ' more')
  fail(String(blocking.length) + ' blocking lint finding(s) not registered in lint-waivers.json (' + String(waived.length) + ' registered legacy finding(s) waived, ' + String(style.length) + ' style diagnostic(s) out of scope)')
}
if (stale.length > 0) {
  // A missing rule set (an older upstream line) or an edited source line can make a waiver
  // match nothing; that is not a pass or a failure, it is debt to re-baseline.
  console.log('verify-lint: ' + String(stale.length) + ' waiver row(s) matched nothing (re-baseline lint-waivers.json if the source moved)')
}
console.log('verify-lint: platform config .oxlintrc.json; style out of scope ' + String(style.length) + ' diagnostic(s); ' + String(waived.length) + ' registered legacy finding(s); 0 blocking')
