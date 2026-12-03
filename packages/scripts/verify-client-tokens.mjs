#!/usr/bin/env node
/**
 * Check the family's client scale: the source is well formed, and the client kit copy matches it (G2/G1).
 *
 * A generated file that nobody compares is a copy, not a source. This is the gate step that makes
 * `client-tokens.json` the one home of the scale: it re-renders the module and compares bytes with the
 * copy inside each browser half, so editing a generated `tokens.ts` by hand - or forgetting to
 * regenerate after a source edit - fails the client-tokens gate with the exact file named.
 *
 * The shape rules exist for the guard that follows it (N25/N27 in verify-arch-guards): a value here
 * must be a plain CSS token - no semicolon, brace, quote or newline - because the rendered file puts it
 * inside a single-quoted literal and inside a declaration block.
 *
 * Usage: node verify-client-tokens.mjs <evolution-root> [--strict]
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readTokens, renderModule } from './gen-client-tokens.mjs'
import { clientHalfDirs } from './lib-family-packages.mjs'

/** The nine groups the scale is made of, in the order the source declares them. */
const GROUPS = ['type', 'space', 'radius', 'hairline', 'measure', 'leading', 'tone', 'focus', 'cap', 'accent', 'warn']

/** A custom property that belongs to this scale. */
const NAME = /^--evo-[a-z]+-[a-z0-9]+$/

/** Shapes a value may take: whitespace-separated lengths, `var(...)` and `calc(...)` are all allowed. */
const FORBIDDEN = /[;{}'"\n\\]/

/** A reference to the scale from a package's own sources. */
const REFERENCE = /var\((--evo-[a-z0-9-]+)\)/g

/**
 * Every `.ts` file of one browser half, except the generated copy itself (which declares the names).
 * @param pkgDir - the package directory.
 * @returns the file paths, in directory order.
 */
function clientSources(pkgDir) {
  const out = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = dir + '/' + entry.name
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.ts') && entry.name !== 'tokens.ts') out.push(full)
    }
  }
  if (existsSync(pkgDir + '/src/client')) walk(pkgDir + '/src/client')
  if (existsSync(pkgDir + '/src/panels')) walk(pkgDir + '/src/panels')
  return out
}

/** Every TS source under one shared directory (the client kit carries browser code but no `dsh.client`). */
function sourcesUnder(dir) {
  const out = []
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = current + '/' + entry.name
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.ts') && entry.name !== 'tokens.ts') out.push(full)
    }
  }
  if (existsSync(dir)) walk(dir)
  return out
}

const argv = process.argv.slice(2)
const rootArg = argv.find(arg => !arg.startsWith('--'))
const root = resolve(rootArg ?? 'packages')
const strict = argv.includes('--strict')
const unknown = argv.filter(arg => arg.startsWith('--') && arg !== '--strict')
if (unknown.length > 0) {
  console.error('verify-client-tokens: unknown flag ' + unknown.join(', ') + ' - usage: node verify-client-tokens.mjs <evolution-root> [--strict]')
  process.exit(2)
}

const problems = []
// v46 S2.3 (finding T7-08): the browser halves come from the ONE rule (manifest `dsh.client`),
// not from a hand-copied list. A declaration without a client entry is a promise the build would
// silently skip (build-client.mjs requires both halves of the pair), so the agreement between
// the two is checked here, and an empty discovery is a failure rather than a quiet pass.
const discovered = clientHalfDirs(root)
for (const entry of discovered.unreadable) problems.push('manifest unreadable — a browser half may be hidden: ' + entry)
const targets = discovered.dirs
if (targets.length === 0) {
  console.error('verify-client-tokens: no package under ' + root + ' declares dsh.client — the browser halves cannot be discovered')
  process.exit(1)
}
for (const pkg of targets) {
  if (!existsSync(join(root, pkg, 'src', 'client', 'index.ts'))) {
    problems.push(pkg + ': declares dsh.client but carries no src/client/index.ts — the platform would mount a loader for a package with no browser half')
  }
}
const { groups, flat } = readTokens()

const declared = Object.keys(groups)
for (const group of GROUPS) {
  if (!declared.includes(group)) problems.push('client-tokens.json: group ' + group + ' is missing')
}
for (const group of declared) {
  if (!GROUPS.includes(group)) problems.push('client-tokens.json: group ' + group + ' is not one of the declared groups')
  const entries = Object.keys(groups[group] ?? {})
  if (entries.length === 0) problems.push('client-tokens.json: group ' + group + ' is empty')
}
const seen = new Set()
for (const [name, value] of flat) {
  if (!NAME.test(name)) problems.push('client-tokens.json: ' + name + ' is not a --evo-* property name')
  if (seen.has(name)) problems.push('client-tokens.json: ' + name + ' is declared twice')
  seen.add(name)
  if (String(value).trim() === '') problems.push('client-tokens.json: ' + name + ' has no value')
  if (FORBIDDEN.test(String(value))) problems.push('client-tokens.json: ' + name + ' carries a forbidden character: ' + value)
}

const wanted = renderModule()
const tokenFile = join(root, 'evolution-client-kit', 'src', 'tokens.ts')
let tokenCopy = null
try { tokenCopy = readFileSync(tokenFile, 'utf8') } catch { tokenCopy = null }
if (tokenCopy === null) problems.push(tokenFile + ' is missing - run node packages/scripts/gen-client-tokens.mjs ' + (rootArg ?? 'packages'))
else if (tokenCopy !== wanted) problems.push(tokenFile + ' does not match client-tokens.json - regenerate with node packages/scripts/gen-client-tokens.mjs ' + (rootArg ?? 'packages'))
for (const pkg of targets) {
  const stale = join(root, pkg, 'src', 'client', 'tokens.ts')
  if (existsSync(stale)) problems.push(stale + ' is a second copy; the client kit owns the scale')
}

// A reference that the scale does not declare is a silent bug: the browser drops the declaration and
// the rule falls back to its initial value, which is how the aside column lost its width once already.
const declaredNames = new Set(flat.map(pair => pair[0]))
const referenced = new Set()
const scanSets = new Map()
for (const pkg of targets) scanSets.set(pkg, clientSources(join(root, pkg)))
// The shared client kit has no `dsh.client` manifest, but its presentation
// sources emit CSS that reads the scale; skipping them let a bad token reference
// in the kit pass (SC1c-10).
scanSets.set('evolution-client-kit', sourcesUnder(join(root, 'evolution-client-kit', 'src')))
for (const [scope, files] of scanSets) {
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(REFERENCE)) {
      referenced.add(match[1])
      if (!declaredNames.has(match[1])) problems.push(file + ' reads ' + match[1] + ', which client-tokens.json does not declare (scope ' + scope + ')')
    }
  }
}

if (problems.length > 0) {
  for (const problem of problems) console.error('verify-client-tokens: ' + problem)
  console.error('verify-client-tokens: ' + problems.length + ' problem(s)')
  process.exit(1)
}
console.log('verify-client-tokens: ok (' + GROUPS.length + ' groups, ' + flat.length + ' properties, '
  + referenced.size + ' referenced, kit copy present)')
if (strict) {
  const unused = [...declaredNames].filter(name => !referenced.has(name))
  // The scale is a contract, not a wish list: a declared token nobody reads is either a
  // leftover (delete it) or a promise the browser halves never took (use it). Warn mode
  // reports it; --strict fails, the way every other guard in the family does.
  if (unused.length > 0) {
    console.error('verify-client-tokens: strict — ' + unused.length + ' declared token(s) nobody references: ' + unused.join(', '))
    process.exit(1)
  }
  console.log('verify-client-tokens: strict pass')
}
