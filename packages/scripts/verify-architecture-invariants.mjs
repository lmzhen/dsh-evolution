#!/usr/bin/env node
/**
 * SC1a-08: the architecture invariants that had no executable guard.
 *
 *   1. Model/tool packages never write the family's policy/state/approval/event
 *      files: a src literal naming `evolution/(approval|policy|events)` or
 *      `pending.json` outside evolution-core is a violation.
 *   2. Shadow promotion has a registered call site: the shadow registry lives in
 *      `scripts/files/shadow-promotions.json`; an unregistered promotion site is red.
 *   3. No micro-packages: a code package with exactly one src TypeScript file is a
 *      file split wearing a package boundary. Install-target packages are allowlisted.
 *
 * Usage: node packages/scripts/verify-architecture-invariants.mjs packages [--self-test]
 * Exit: 0 clean, 1 violations, 2 cannot decide.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const SELF_TEST = args.includes('--self-test')
const ROOT = resolve(args.find(arg => !arg.startsWith('--')) ?? 'packages')

const MODEL_BOUNDARY_RE = /(^|[^-])evolution\/(?:approval|policy|events)\/|pending\.json/
const SHADOW_RE = /\b(?:promoteShadow|shadowPromotion|promote_shadow)\b/
const REGISTRY = join(HERE, 'files', 'shadow-promotions.json')
// Packages whose whole point is an install target / engine wrapper, not a code split.
const INSTALL_TARGETS = new Set(['evolution-agent', 'evolution-all', 'evolution-host', 'evolution-merge-engine'])

function stripComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function boundaryViolations(rel, text) {
  // evolution-core owns those paths; the platform route table spells the API
  // path (a route, not a file); generated route constants are downstream copies.
  if (rel.startsWith('evolution-core/src/')) return []
  if (rel === 'evolution-platform/src/http-routes.ts') return []
  if (/^\/\/ GENERATED/.test(text)) return []
  return MODEL_BOUNDARY_RE.test(stripComments(text)) ? [`${rel}: names a policy/state/approval/event path outside evolution-core (model tools must not write those files)`] : []
}

function shadowViolations(rel, text, registry) {
  return SHADOW_RE.test(stripComments(text)) && !registry.includes(rel) ? [`${rel}: shadow-promotion site is not in scripts/files/shadow-promotions.json`] : []
}

function microPackageViolations(pkg, files) {
  if (INSTALL_TARGETS.has(pkg)) return []
  return files === 1 ? [`${pkg}: code package has exactly 1 src .ts file — a file split is not a package (add it to INSTALL_TARGETS only if it is an install shape)`] : []
}

function walkTs(dir, out) {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkTs(full, out)
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(full)
  }
}

function selfTest() {
  const fails = []
  const assert = (ok, msg) => { if (!ok) fails.push(msg) }
  assert(boundaryViolations('x', "writeFile(join(home, 'evolution/approval/pending.json'), body)").length === 1, 'self-test: pending.json must red')
  assert(boundaryViolations('x', "// evolution/approval/pending.json in a comment").length === 0, 'self-test: comments are inert')
  assert(shadowViolations('x', 'promoteShadow(name)', []).length === 1, 'self-test: unregistered shadow promotion must red')
  assert(shadowViolations('x', 'promoteShadow(name)', ['x']).length === 0, 'self-test: registered site passes')
  assert(microPackageViolations('evolution-x', 1).length === 1, 'self-test: 1-file package must red')
  assert(microPackageViolations('evolution-agent', 1).length === 0, 'self-test: install target is exempt')
  if (fails.length) { console.error('SELF-TEST FAILED:\n  ' + fails.join('\n  ')); return 1 }
  console.log('SELF-TEST OK (6 checks)')
  return 0
}

if (SELF_TEST) process.exit(selfTest())

if (!existsSync(ROOT)) {
  console.error('verify-architecture-invariants: package root not found: ' + ROOT)
  process.exit(2)
}
const registry = existsSync(REGISTRY) ? JSON.parse(readFileSync(REGISTRY, 'utf8')) : []
if (!Array.isArray(registry)) {
  console.error('verify-architecture-invariants: shadow registry is not an array')
  process.exit(2)
}
const problems = []
let scanned = 0
for (const entry of readdirSync(ROOT, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue
  const pkg = entry.name
  if (!pkg.startsWith('evolution-')) continue
  const src = join(ROOT, pkg, 'src')
  if (!existsSync(src) || !statSync(src).isDirectory()) continue
  const files = []
  walkTs(src, files)
  scanned += files.length
  problems.push(...microPackageViolations(pkg, files.length))
  for (const file of files) {
    const rel = pkg + '/src/' + file.slice(src.length + 1).replace(/\\/g, '/')
    const text = readFileSync(file, 'utf8')
    problems.push(...boundaryViolations(rel, text))
    problems.push(...shadowViolations(rel, text, registry))
  }
}
if (scanned === 0) {
  console.error('verify-architecture-invariants: scanned 0 src files — a silent pass is worse than red')
  process.exit(2)
}
if (problems.length > 0) {
  console.error('verify-architecture-invariants: ' + problems.length + ' violation(s):')
  for (const problem of problems.slice(0, 30)) console.error('  - ' + problem)
  process.exit(1)
}
console.log(`verify-architecture-invariants: OK — ${scanned} source file(s), invariants #4/#5 and the model write boundary clean`)
