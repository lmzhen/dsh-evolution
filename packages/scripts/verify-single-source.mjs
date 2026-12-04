#!/usr/bin/env node
/**
 * verify-single-source — B9 §2.1: the family's "份数=1" guards as ONE declarative scanner.
 *
 * Six probes used to carry six scripts (verify-{composer,source-text,atomic-write,predicate,
 * subagent,store}-single-source.mjs). They shared a posture — walk a declared family of sources,
 * strip prose before judging code, allow exactly one home, and refuse a vacuum pass — but each one
 * re-implemented the walk and the reporting. This file keeps the POSTURES and puts the RULES in one
 * data table: a rule names its globs, its forbidden/required patterns, its exemptions and whether
 * an empty scan is red (or cannot-decide). The engine below is generic; adding a seventh
 * "only one copy" rule must not add a seventh script.
 *
 * Rule schema (data only — `rules` is the whole declaration):
 *   { id, former, note, checks: [check, ...] }
 * and a check is one of the closed kinds documented in `runCheck`:
 *   ban        globs/exclude; patterns=[{pattern,message,allowPaths?,allowGenerated?}]; stripComments?;
 *              perLine?/skipLineComments?; allow=[{path,why}]; vacuum?: 'red'|'cannot-decide'
 *   cooccur    globs/exclude; tokens=[a,b] must not occur in the same file; stripComments?; vacuum?
 *   mustExist / mustNotExist      files=[...] (the retired file must stay gone / the owner must exist)
 *   mustContain / mustNotContain  file + text|pattern (one required spelling, or one banned one)
 *   mustDeclareDependency         bundles=[...] + dependency
 *   mustCount                     globs/exclude + text + min (the importer/consumer count)
 *   selfProof                     pattern + sample: the net must match its own sample
 * `selfTest` on a ban/cooccur check is a synthetic (path, text, red) sample; `--self-test` replays
 * them without touching the tree, so the merged gate stays falsifiable from its own data.
 *
 * Usage: node packages/scripts/verify-single-source.mjs [packages-root] [--only <rule-id>] [--json] [--self-test]
 *   exit 0 = every rule judged its family; exit 1 = a violation (or a failed self-test);
 *   exit 2 = a rule could not decide (an empty scan family, or a missing input it needs).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { stripComments } from './lib-source-text.mjs'

const ARGV = process.argv.slice(2)
const JSON_OUT = ARGV.includes('--json')
const SELF_TEST = ARGV.includes('--self-test')
const onlyIndex = ARGV.indexOf('--only')
const ONLY = onlyIndex >= 0 ? ARGV[onlyIndex + 1] : undefined
const positional = []
for (let index = 0; index < ARGV.length; index += 1) {
  const arg = ARGV[index]
  if (arg.startsWith('--')) { if (arg === '--only') index += 1; continue }
  if (index > 0 && ARGV[index - 1] === '--only') continue
  positional.push(arg)
}
const root = resolve(positional[0] ?? 'packages')

// ── named homes/exemptions shared by the rules below ──────────────────────────────────────────
const SOURCE_TEXT_HOME = 'scripts/lib-source-text.mjs'
const SELF_REL = 'scripts/verify-single-source.mjs'
const PREDICATE_HOME = 'evolution-core/src/guards.ts'
const SUBAGENT_OWNER = 'evolution-core/src/subagent/channel.ts'
const SUBAGENT_KERNEL = 'evolution-core/src/subagent/kernel.ts'
const SUBAGENT_ADAPTER = 'evolution-platform/src/subagents.ts'
const STORE_ALLOWED = ['evolution-core/src/store/', 'evolution-core/src/state/']

/** G7.1/A8: the plain-object clause (either side of the conjunction). */
const PLAIN_OBJECT_CLAUSE = /typeof\s+[\w.$]+\s*===\s*'object'[^\n]*!Array\.isArray\(|!Array\.isArray\([^\n]*typeof\s+[\w.$]+\s*===\s*'object'/
/** G7-3: the three names a private comment stripper has used, and the block-comment regex literal. */
const STRIPPER_NAME = /(?:function|const)\s+(stripComments|withoutComments|stripBlockComments)\b/
const STRIPPER_REGEX = /\/\\\*\[\\s\\S\]\*\?\\\*\//
/** G7-3 self-proof: built from char codes so this file does not carry its own sample as a match. */
const STRIPPER_SAMPLE = String.fromCharCode(99, 111, 110, 115, 116) + ' withoutComments = (t) => t'
/** G3-S6: the retired subagent API surface. */
const SUBAGENT_FORBIDDEN = [
  [/\.start\('spawn'/, 'legacy subagents.start(spawn) call'],
  [/subagents\.start\(/, 'legacy subagents.start() call'],
  [/withSettleWatchdog/, 'retired settle watchdog'],
  [/\.localAgent/, 'retired SubagentRun.localAgent evidence probe'],
  [/toolFilter\s*:/, 'retired toolFilter request field'],
  [/persona\s*:/, 'retired persona request field'],
  [/MaintainSubagent/, 'retired maintenance subagent view types'],
]
/** G2-S6: restricted presets are delivered at runtime only, never from a profile patch. */
const RESTRICTED_PRESET_IDS = ['evolution-reviewer-readonly', 'evolution-maintainer-readonly', 'evolution-restricted-tools']

const rules = [
  {
    id: 'predicate-single-source',
    former: 'verify-predicate-single-source.mjs',
    note: 'G7.1/A8: the plain-object predicate has ONE author (evolution-core/src/guards.ts); client halves use a GENERATED copy whose header names the home',
    checks: [
      {
        kind: 'ban',
        globs: ['evolution-*/src/**/*.ts'],
        stripComments: true,
        patterns: [{
          pattern: PLAIN_OBJECT_CLAUSE,
          message: 'carries its own plain-object predicate — import it from ' + PREDICATE_HOME + ' (client halves use the generated copy)',
          allowGenerated: { header: '// GENERATED FILE', mentions: 'guards.ts' },
        }],
        allow: [{ path: PREDICATE_HOME, why: 'the one author' }],
        vacuum: 'red',
        selfTest: [
          { path: 'evolution-merge/src/fake.ts', text: "const plain = typeof value === 'object' && value !== null && !Array.isArray(value)", red: true },
          { path: PREDICATE_HOME, text: "const plain = typeof value === 'object' && value !== null && !Array.isArray(value)", red: false },
          { path: 'evolution-client-kit/src/client/guards.ts', text: "// GENERATED FILE — source: evolution-core/src/guards.ts\nconst plain = typeof value === 'object' && value !== null && !Array.isArray(value)", red: false },
        ],
      },
    ],
  },
  {
    id: 'source-text-single-source',
    former: 'verify-source-text-single-source.mjs',
    note: 'G7-3: exactly ONE comment-stripping implementation (scripts/lib-source-text.mjs); every probe imports it, no probe re-spells it',
    checks: [
      {
        kind: 'ban',
        globs: ['scripts/**/*.mjs'],
        stripComments: true,
        patterns: [
          { pattern: STRIPPER_NAME, message: 'defines its own comment stripper — import stripComments from ' + SOURCE_TEXT_HOME },
          { pattern: STRIPPER_REGEX, message: 'carries a block-comment regex — import stripComments from ' + SOURCE_TEXT_HOME },
        ],
        allow: [
          { path: SOURCE_TEXT_HOME, why: 'the one implementation' },
          { path: SELF_REL, why: 'the scanner skips its own pattern literals (the same exemption the retired probe took)' },
        ],
        selfTest: [
          { path: 'scripts/fake-probe.mjs', text: 'const withoutComments = (text) => text', red: true },
          { path: 'scripts/consumer.mjs', text: "import { stripComments } from './lib-source-text.mjs'", red: false },
          { path: SOURCE_TEXT_HOME, text: 'export function stripComments(text) { return text }', red: false },
        ],
      },
      { kind: 'mustContain', file: SOURCE_TEXT_HOME, pattern: /export function stripComments/, message: SOURCE_TEXT_HOME + ': does not export stripComments' },
      {
        kind: 'mustCount',
        globs: ['scripts/**/*.mjs'],
        exclude: [SELF_REL],
        stripComments: true,
        text: "from './lib-source-text.mjs'",
        min: 1,
        message: 'no probe imports ' + SOURCE_TEXT_HOME + ' — the single source is not wired',
      },
      { kind: 'selfProof', pattern: STRIPPER_NAME, sample: STRIPPER_SAMPLE, message: 'self-proof FAILED: the name net no longer matches its own sample' },
    ],
  },
  {
    id: 'atomic-write-single-source',
    former: 'verify-atomic-write-single-source.mjs',
    note: 'B3: zero private atomic writers — renameSync( together with a .tmp staging name is a second writer, wherever it appears',
    checks: [
      {
        kind: 'cooccur',
        globs: ['evolution-*/src/**/*.ts'],
        stripComments: true,
        tokens: ['renameSync(', '.tmp'],
        message: 'carries a private atomic-write sequence — delegate to platform writeFileAtomic',
        vacuum: 'red',
        selfTest: [
          { path: 'evolution-state-json/src/index.ts', text: "renameSync(staging, target)\nconst staging = target + '.tmp'", red: true },
          { path: 'evolution-state-json/src/index.ts', text: "// renameSync is mentioned here\n// only in prose .tmp", red: false },
        ],
      },
    ],
  },
  {
    id: 'composer-single-source',
    former: 'verify-composer-single-source.mjs',
    note: 'G2-S2/G2-S6: the preset composer has ONE implementation (core composition/composer.ts); the installer imports the BUILT core lib, the generated twin/generator stay retired, and restricted presets are runtime-only',
    checks: [
      {
        kind: 'mustNotExist',
        files: ['scripts/lib-preset-composition.mjs', 'scripts/gen-composer-port.mjs'],
        message: 'exists but the composer has one implementation (delete the generated twin/generator)',
      },
      { kind: 'mustExist', files: ['scripts/install-layered.mjs'], message: 'missing scripts/install-layered.mjs' },
      {
        kind: 'mustContain',
        file: 'scripts/install-layered.mjs',
        text: 'evolution-core/lib/composition/index.js',
        message: 'install-layered.mjs does not import the built core composer (expected evolution-core/lib/composition/index.js)',
      },
      {
        kind: 'mustNotContain',
        file: 'scripts/install-layered.mjs',
        text: "from './lib-preset-composition.mjs'",
        message: 'install-layered.mjs imports the retired generated twin',
      },
      {
        kind: 'mustNotContain',
        file: 'scripts/install-layered.mjs',
        pattern: /export function injectToolSkillCap/,
        message: 'install-layered.mjs regrew a local injectToolSkillCap (the cap injection belongs to the core composer)',
      },
      {
        kind: 'mustDeclareDependency',
        bundles: ['evolution-all', 'evolution-host', 'evolution-agent-preset'],
        dependency: '@deepseek-ai/dsh-evolution-core',
        message: 'does not declare @deepseek-ai/dsh-evolution-core (the restrictor row must be resolvable)',
      },
      {
        kind: 'ban',
        globs: ['**/*.yml', '**/*.yaml'],
        exclude: ['**/lib/**'],
        patterns: RESTRICTED_PRESET_IDS.map((id) => ({
          pattern: new RegExp(id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
          message: 'carries the restricted preset id ' + id + ' (runtime delivery is the only source)',
        })),
      },
    ],
  },
  {
    id: 'subagent-single-source',
    former: 'verify-subagent-single-source.mjs',
    note: 'G3-S6: ONE subagent execution path (evolution-core Channel); production sources must not reach for the retired API, and startActivation has one owner/adapter',
    checks: [
      {
        kind: 'ban',
        globs: ['**/src/**/*'],
        extensions: ['.ts', '.mts', '.cts', '.mjs', '.js'],
        exclude: ['**/lib/**', '**/dist/**', '**/tests/**', 'scripts/**', 'test-support/**'],
        perLine: true,
        skipLineComments: true,
        patterns: SUBAGENT_FORBIDDEN.map(([pattern, rule]) => ({
          pattern,
          message: rule,
          allowPaths: rule.startsWith('legacy subagents.start') ? [SUBAGENT_KERNEL, SUBAGENT_ADAPTER] : [],
        })).concat([{
          pattern: /startActivation/,
          message: 'startActivation outside the subagent owner/adapter',
          allowPaths: [SUBAGENT_OWNER, SUBAGENT_ADAPTER, SUBAGENT_KERNEL],
        }]),
        vacuum: 'cannot-decide',
        selfTest: [
          { path: 'evolution-review/src/index.ts', text: 'const run = subagents.start({ agent: id })', red: true },
          { path: SUBAGENT_KERNEL, text: 'subagents.start(payload)', red: false },
          { path: 'evolution-review/src/index.ts', text: 'const got = await ctx.startActivation({ id })', red: true },
        ],
      },
      { kind: 'mustExist', files: [SUBAGENT_OWNER], message: 'channel owner file is missing' },
    ],
  },
  {
    id: 'store-single-source',
    former: 'verify-store-single-source.mjs',
    note: 'DCR-85: only the store kernel and the state migration layer may name the store-v2 head/commit/object paths — any other package is a second medium',
    checks: [
      {
        kind: 'ban',
        globs: ['*/src/**/*.ts'],
        exclude: ['**/tests/**', '**/dist/**'],
        patterns: ['store-v2', 'head.json', 'commits/', 'objects/'].map((token) => ({
          pattern: new RegExp(token.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')),
          message: 'names the store-v2 medium (' + token + ') outside the kernel/migration',
          allowPathPrefixes: STORE_ALLOWED,
        })),
        vacuum: 'red',
        selfTest: [
          { path: 'evolution-merge/src/fake.ts', text: 'names store-v2 head.json', red: true },
          { path: 'evolution-core/src/store/kernel.ts', text: 'names store-v2 head.json', red: false },
        ],
      },
    ],
  },
]

// ── the generic engine ───────────────────────────────────────────────────────────────────────
const toPosix = (path) => path.split('\\').join('/')
const escapeSegment = (segment) => segment.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')
function globMatches(pattern, rel, patternParts = pattern.split('/'), relParts = rel.split('/'), pi = 0, ri = 0) {
  if (pi === patternParts.length) return ri === relParts.length
  if (patternParts[pi] === '**') {
    if (globMatches(pattern, rel, patternParts, relParts, pi + 1, ri)) return true
    return ri < relParts.length && globMatches(pattern, rel, patternParts, relParts, pi, ri + 1)
  }
  if (ri >= relParts.length) return false
  if (!new RegExp('^' + escapeSegment(patternParts[pi]) + '$').test(relParts[ri])) return false
  return globMatches(pattern, rel, patternParts, relParts, pi + 1, ri + 1)
}
const matchesAny = (patterns, rel) => (patterns ?? []).some((pattern) => globMatches(pattern, rel))

/** One walk of the packages root; rules filter it with globs/excludes. node_modules and dot dirs never judge. */
function collectFiles(dir, out = []) {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name.startsWith('.')) continue
      collectFiles(join(dir, entry.name), out)
    } else if (entry.isFile()) out.push(join(dir, entry.name))
  }
  return out
}
const ALL_FILES = collectFiles(root)

/** The files a check judges, as root-relative, slash-separated paths. */
function filesFor(check) {
  const extensions = check.extensions
  const out = []
  for (const file of ALL_FILES) {
    const rel = toPosix(relative(root, file))
    if (extensions !== undefined && !extensions.some((ext) => rel.endsWith(ext))) continue
    if (!matchesAny(check.globs, rel)) continue
    if (matchesAny(check.exclude, rel)) continue
    out.push(rel)
  }
  return out
}

/**
 * The ONE detector: does one file violate one ban/cooccur check? Shared by the real scan and
 * `--self-test`, so a synthetic sample cannot disagree with what the tree scan does.
 * @returns [{ line?: number, message: string }]
 */
function inspect(check, rel, raw) {
  const hits = []
  if (check.allow !== undefined && check.allow.some((entry) => entry.path === rel)) return hits
  const text = check.stripComments === true ? stripComments(raw) : raw
  if (check.kind === 'cooccur') {
    if (check.tokens.every((token) => text.includes(token))) hits.push({ message: check.message })
    return hits
  }
  const lines = check.perLine === true ? raw.split(/\r?\n/) : [text]
  for (const pattern of check.patterns) {
    if (pattern.allowPaths !== undefined && pattern.allowPaths.includes(rel)) continue
    if (pattern.allowGenerated !== undefined && raw.startsWith(pattern.allowGenerated.header) && raw.includes(pattern.allowGenerated.mentions)) continue
    if (pattern.allowPathPrefixes !== undefined && pattern.allowPathPrefixes.some((prefix) => rel.startsWith(prefix))) continue
    if (check.perLine === true) {
      for (const [index, line] of lines.entries()) {
        if (check.skipLineComments === true) {
          const trimmed = line.trim()
          if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue
        }
        if (pattern.pattern.test(line)) { hits.push({ line: index + 1, message: pattern.message }) }
      }
    } else if (pattern.pattern.test(lines[0])) {
      hits.push({ message: pattern.message })
    }
  }
  return hits
}

function readRel(rel) {
  try { return readFileSync(join(root, rel), 'utf8') } catch { return null }
}

const violations = []   // red: exit 1
const cannotDecide = [] // not a pass: exit 2
const stats = []

function runCheck(rule, check) {
  if (check.kind === 'selfProof') {
    if (!check.pattern.test(check.sample)) violations.push({ rule: rule.id, file: '(self-proof)', message: check.message })
    return { scanned: 0 }
  }
  if (check.kind === 'mustExist' || check.kind === 'mustNotExist') {
    for (const rel of check.files) {
      const present = existsSync(join(root, rel))
      if (check.kind === 'mustExist' && !present) violations.push({ rule: rule.id, file: rel, message: check.message ?? 'missing ' + rel })
      if (check.kind === 'mustNotExist' && present) violations.push({ rule: rule.id, file: rel, message: check.message ?? rel + ' must not exist' })
    }
    return { scanned: check.files.length }
  }
  if (check.kind === 'mustContain' || check.kind === 'mustNotContain') {
    const raw = readRel(check.file)
    if (raw === null) { violations.push({ rule: rule.id, file: check.file, message: check.message ?? 'missing ' + check.file }); return { scanned: 1 } }
    const found = check.pattern !== undefined ? check.pattern.test(raw) : raw.includes(check.text)
    if (check.kind === 'mustContain' && !found) violations.push({ rule: rule.id, file: check.file, message: check.message })
    if (check.kind === 'mustNotContain' && found) violations.push({ rule: rule.id, file: check.file, message: check.message })
    return { scanned: 1 }
  }
  if (check.kind === 'mustDeclareDependency') {
    for (const bundle of check.bundles) {
      const rel = bundle + '/package.json'
      const raw = readRel(rel)
      if (raw === null) { violations.push({ rule: rule.id, file: rel, message: 'missing bundle manifest ' + rel }); continue }
      let declared = []
      try { declared = Object.keys(JSON.parse(raw).dependencies ?? {}) } catch { violations.push({ rule: rule.id, file: rel, message: rel + ': cannot parse (' + raw.length + ' bytes)' }); continue }
      if (!declared.includes(check.dependency)) violations.push({ rule: rule.id, file: rel, message: bundle + ' ' + check.message })
    }
    return { scanned: check.bundles.length }
  }
  if (check.kind === 'mustCount') {
    const files = filesFor(check)
    const count = files.filter((rel) => {
      const raw = readRel(rel)
      if (raw === null) return false
      return (check.stripComments === true ? stripComments(raw) : raw).includes(check.text)
    }).length
    if (count < check.min) violations.push({ rule: rule.id, file: '(count)', message: check.message + ' (found ' + count + ')' })
    return { scanned: files.length }
  }
  // ban / cooccur: the scanning kinds
  const files = filesFor(check)
  for (const rel of files) {
    const raw = readRel(rel)
    if (raw === null) { violations.push({ rule: rule.id, file: rel, message: 'unreadable (' + rel + ')' }); continue }
    for (const hit of inspect(check, rel, raw)) {
      violations.push({ rule: rule.id, file: rel, ...(hit.line === undefined ? {} : { line: hit.line }), message: hit.message })
    }
  }
  if (files.length === 0) {
    const message = 'a vacuum pass is not a pass — no source file matched ' + JSON.stringify(check.globs ?? [])
    if (check.vacuum === 'cannot-decide') cannotDecide.push({ rule: rule.id, message })
    else if (check.vacuum === 'red') violations.push({ rule: rule.id, file: '(vacuum)', message })
  }
  return { scanned: files.length }
}

function runSelfTest(rule) {
  let failed = 0
  let cases = 0
  for (const check of rule.checks) {
    for (const sample of check.selfTest ?? []) {
      cases += 1
      const detected = inspect(check, sample.path, sample.text).length > 0
      if (detected !== sample.red) {
        failed += 1
        console.error('  FAIL  ' + rule.id + ': ' + sample.path + ' expected ' + (sample.red ? 'red' : 'green') + ', got ' + (detected ? 'red' : 'green'))
      }
    }
  }
  return { failed, cases }
}

// ── main ────────────────────────────────────────────────────────────────────────────────────
const selected = rules.filter((rule) => ONLY === undefined || rule.id === ONLY)
if (selected.length === 0) {
  console.error('verify-single-source: --only ' + JSON.stringify(ONLY) + ' matches no rule (known: ' + rules.map((rule) => rule.id).join(', ') + ')')
  process.exit(2)
}

if (SELF_TEST) {
  let failed = 0
  let cases = 0
  for (const rule of selected) {
    const result = runSelfTest(rule)
    failed += result.failed
    cases += result.cases
    console.log('  ' + (result.failed === 0 ? 'ok   ' : 'FAIL ') + rule.id + ' — ' + result.cases + ' synthetic sample(s)')
  }
  if (failed > 0) {
    console.error('verify-single-source --self-test: ' + failed + ' sample(s) did not bite (a net that cannot fire is not a gate)')
    process.exit(1)
  }
  console.log('verify-single-source --self-test: OK — ' + cases + ' synthetic sample(s) over ' + selected.length + ' rule(s); every declared net turns red / stays green as declared')
  process.exit(0)
}

for (const rule of selected) {
  const counters = []
  for (const check of rule.checks) {
    const result = runCheck(rule, check)
    if (result.scanned > 0) counters.push(check.kind + ':' + result.scanned)
  }
  stats.push({ id: rule.id, counters })
}

const red = violations.length
const undecided = cannotDecide.length
if (JSON_OUT) {
  console.log(JSON.stringify({ ok: red === 0 && undecided === 0, rules: selected.map((rule) => ({ id: rule.id, former: rule.former, checks: rule.checks.length })), stats, violations, cannotDecide }, null, 2))
} else {
  for (const entry of stats) {
    console.log('  ' + entry.id + ': ' + entry.counters.join(' '))
  }
  for (const item of violations) console.error('verify-single-source: ' + item.rule + ': ' + item.file + (item.line === undefined ? '' : ':' + item.line) + ' ' + item.message)
  for (const item of cannotDecide) console.error('verify-single-source: ' + item.rule + ': CANNOT DECIDE — ' + item.message)
}
if (red > 0) {
  console.error('verify-single-source: ' + red + ' violation(s) over ' + selected.length + ' rule(s)')
  process.exit(1)
}
if (undecided > 0) {
  console.error('verify-single-source: ' + undecided + ' rule(s) could not decide')
  process.exit(2)
}
console.log('verify-single-source: OK — ' + selected.length + ' rule(s) judged (' + stats.map((entry) => entry.id).join(', ') + ')')
