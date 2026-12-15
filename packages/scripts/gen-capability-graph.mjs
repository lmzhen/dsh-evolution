#!/usr/bin/env node
/**
 * G1a capability graph generator (C1 seed).
 *
 * Reads one capability.ts per package (entries keyed by bundle row), the
 * platform .d.ts service/event declarations, and bundle-rows.json, then
 * validates the row-level graph and emits capability-graph.json.
 *
 * Pure Node: no TypeScript compiler, no mirror dependencies.
 *
 * Usage:
 *   node packages/scripts/gen-capability-graph.mjs [packagesRoot] [--check|--self-test]
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MIRROR_LAYOUT, PACKAGES_ROOT, resolveOverlay } from './lib-env.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const DEFAULT_ROOT = join(HERE, '..')
const root = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : DEFAULT_ROOT
const check = process.argv.includes('--check')
const selfTest = process.argv.includes('--self-test')
const writeInject = process.argv.includes('--write-inject')
if (writeInject && !check) {
  console.error('gen-capability-graph: --write-inject is retired; inject stays inline in the entry source and --check validates it')
  process.exit(2)
}
const injectPackages = (process.argv.find(arg => arg.startsWith('--inject-packages='))?.slice('--inject-packages='.length) ?? '').split(',').map(value => value.trim()).filter(Boolean)
const localOverlay = MIRROR_LAYOUT ? null : resolve(PACKAGES_ROOT, '..')
const platformRoot = process.env.CGR_PLATFORM_ROOT ?? localOverlay ?? resolveOverlay()
if (platformRoot === null || !existsSync(join(platformRoot, 'packages', 'core', 'tools'))) {
  console.error('gen-capability-graph: cannot resolve a platform overlay (need <root>/packages/core/tools); set CGR_PLATFORM_ROOT or EVOLUTION_OVERLAY_ROOT')
  process.exit(2)
}
const graphPath = join(HERE, 'capability-graph.json')

const POLICIES = new Set(['required', 'optional-degraded', 'advisory', 'domain-error'])
const EVENT_MODES = new Set(['emit', 'waterfall', 'serial', 'parallel', 'bail'])
const SEVERITIES = new Set(['info', 'warning', 'security'])
const ENTRY_KEYS = new Set(['requires', 'optional', 'provides', 'consumes', 'emits', 'clientSeats', 'plugins'])
const INTERNAL_EVENTS = new Set(['internal/config'])
const VALIDATION_GAPS = [
  {
    id: 'G5-EVIDENCE-GATES',
    owner: 'G6',
    expiry: '0.69.0',
    reason: 'tag job now binds measured receipt/readings via verify-tag-evidence; the final tag commit host readings and receipt artifacts are not produced yet.',
  },
]
const GAP_META = {
  configForms: { classification: 'C3 presentation / client seam', owner: 'G4' },
  'remote.credentials': { classification: 'C3 presentation / client seam', owner: 'G4' },
  evolutionLlm: { classification: 'C1 optional declaration gap (lazy child)', owner: 'G4' },
  evolutionMerge: { classification: 'C1 optional declaration gap (dynamic adapter)', owner: 'G4' },
  evolutionProjections: { classification: 'C1 child provider now declared; presentation gap', owner: 'G4' },
  pluginInventory: { classification: 'C3 presentation / platform port', owner: 'G4' },
  credentials: { classification: 'only-in-capabilities; C3 report decides inclusion', owner: 'G4' },
  evolutionActivationReady: { classification: 'only-in-capabilities; C3 report decides inclusion', owner: 'G4' },
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'lib' || entry.name === 'dist') continue
    const p = join(dir, entry.name)
    if (entry.isDirectory()) walk(p, out)
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) out.push(p)
  }
  return out
}

function packageDirs() {
  return readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith('evolution-'))
    .map(entry => ({ dir: entry.name, path: join(root, entry.name) }))
    .filter(entry => existsSync(join(entry.path, 'package.json')))
}

function readCapability(file) {
  const text = readFileSync(file, 'utf8')
  const match = /export\s+default\s*([\s\S]*?)\s*(?:as\s+const|satisfies[\s\S]*?)?$/.exec(text)
  if (match === null) throw new Error(file + ': no export default')
  let body = match[1].trim()
  body = body.replace(/\s+as\s+const\s*$/, '').replace(/\s+satisfies[\s\S]*$/, '')
  const value = new Function('return (' + body + ')')()
  return value
}

function interfaceBodies(text, name) {
  const bodies = []
  let pos = text.indexOf("declare module '@deepseek-ai/cordis'")
  if (pos < 0) return bodies
  while (true) {
    const at = text.indexOf('interface ' + name, pos)
    if (at < 0) break
    const open = text.indexOf('{', at)
    if (open < 0) break
    let depth = 0
    let close = -1
    for (let i = open; i < text.length; i += 1) {
      if (text[i] === '{') depth += 1
      else if (text[i] === '}') { depth -= 1; if (depth === 0) { close = i; break } }
    }
    if (close < 0) break
    bodies.push(text.slice(open + 1, close))
    pos = close + 1
  }
  return bodies
}
function topLevelKeys(body) {
  const keys = []
  let depth = 0
  let paren = 0
  let bracket = 0
  for (const rawLine of body.split(/\r?\n/)) {
    // Inline block comments before a key (single-line Context augmentations).
    const line = rawLine.replace(/\/\*[\s\S]*?\*\//g, ' ')
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('*') || trimmed.startsWith('//')) continue
    if (depth === 0 && paren === 0 && bracket === 0) {
      const match = /^['"]?([A-Za-z_$][\w$/-]*)['"]?\s*(?::|\()/.exec(trimmed)
      if (match) keys.push(match[1])
    }
    for (const char of line) {
      if (char === '{') depth += 1
      else if (char === '}') depth -= 1
      else if (char === '(') paren += 1
      else if (char === ')') paren -= 1
      else if (char === '[') bracket += 1
      else if (char === ']') bracket -= 1
    }
  }
  return keys
}
function walkSources(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.release-staging' || entry.name === 'evolution' || entry.name === 'lib' || entry.name === 'dist' || entry.name === 'tests') continue
    const p = join(dir, entry.name)
    // A symlink may point at a FILE (the CI overlay links packages/CLAUDE.md);
    // recursing into every symlink turned that file into an ENOTDIR scandir.
    if (entry.isDirectory() || (entry.isSymbolicLink() && statSync(p).isDirectory())) walkSources(p, out)
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts') && p.split('\\').join('/').includes('/src/')) out.push(p)
  }
  return out
}
function walkDts(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.release-staging' || entry.name === 'evolution') continue
    const p = join(dir, entry.name)
    if (entry.isDirectory() || (entry.isSymbolicLink() && statSync(p).isDirectory())) walkDts(p, out)
    else if (entry.name.endsWith('.d.ts') && p.split('\\').join('/').includes('/lib/types/')) out.push(p)
  }
  return out
}
function platformFacts() {
  const services = new Set()
  const events = new Set()
  const eventModes = new Map()
  for (const rootDir of [join(platformRoot, 'packages'), join(platformRoot, 'vendor')]) {
    // Source-only facts: a fresh CI checkout has no platform lib/types, and the
    // source declaration is the same authored contract. Built d.ts would make the
    // graph differ between local and CI for the same platform line.
    const files = walkSources(rootDir)
    for (const file of files) {
      const text = readFileSync(file, 'utf8')
      for (const body of interfaceBodies(text, 'Context')) for (const key of topLevelKeys(body)) services.add(key)
      // Dynamic Service registrations (e.g. host plugin-inventory) are reachable
      // through ctx.get but never appear on the Context interface.
      for (const match of text.matchAll(/super\(\s*ctx\s*,\s*'([^']+)'/g)) services.add(match[1])
      for (const body of interfaceBodies(text, 'Events')) {
        for (const key of topLevelKeys(body)) events.add(key)
        let depth = 0
        let pending = null
        for (const line of body.split(/\r?\n/)) {
          const trimmed = line.trim()
          const modeMatch = /@mode\s+(emit|waterfall|serial|parallel|bail)/.exec(trimmed)
          if (modeMatch) pending = modeMatch[1]
          if (depth === 0) {
            const keyMatch = /^['"]?([A-Za-z][\w/-]*)['"]?\s*\(/.exec(trimmed) ?? /^['"]?([A-Za-z][\w/-]*)['"]?\s*:/.exec(trimmed)
            if (keyMatch) { eventModes.set(keyMatch[1], pending ?? 'emit'); pending = null }
          }
          for (const char of line) { if (char === '{') depth += 1; else if (char === '}') depth -= 1 }
        }
      }
    }
  }
  for (const key of [...eventModes.keys()]) if (!events.has(key)) eventModes.delete(key)
  return { services, events, eventModes }
}

function rowName(row) {
  return (row.body || []).join('\n').match(/name:\s*'([^']+)'/)?.[1] ?? null
}
function splitRowName(name) {
  const at = name.indexOf('/', '@deepseek-ai/'.length)
  if (at < 0) return { packageName: name, subpath: '.' }
  return { packageName: name.slice(0, at), subpath: name.slice(at + 1) }
}
function sourceFor(pkgDir, manifest, subpath) {
  const key = subpath === '.' ? '.' : './' + subpath.replace(/^\.\//, '')
  const entry = (manifest.exports ?? {})[key]
  if (entry === undefined) return null
  const types = typeof entry === 'string' ? entry : entry.types
  if (typeof types !== 'string') return null
  const normalized = types.replace(/^\.\//, '')
  const marker = 'lib/types/'
  if (!normalized.startsWith(marker)) return null
  const rest = normalized.slice(marker.length).replace(/\.d\.ts$/, '.ts')
  return [
    join(pkgDir, 'src', rest),
    join(pkgDir, 'src', rest.replace(/\.ts$/, '/index.ts')),
  ].find(candidate => existsSync(candidate)) ?? null
}
function resolveRelative(from, specifier) {
  if (!specifier.startsWith('.')) return null
  const base = join(dirname(from), specifier)
  return [base, base + '.ts', join(base, 'index.ts')].find(candidate => existsSync(candidate) && statSync(candidate).isFile()) ?? null
}
function scanEntry(file) {
  const files = []
  const queue = [file]
  while (queue.length > 0) {
    const current = queue.pop()
    if (files.includes(current)) continue
    files.push(current)
    const text = readFileSync(current, 'utf8')
    for (const match of text.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
      const next = resolveRelative(current, match[1])
      if (next !== null) queue.push(next)
    }
    for (const match of text.matchAll(/import\s+['"](\.[^'"]+)['"]/g)) {
      const next = resolveRelative(current, match[1])
      if (next !== null) queue.push(next)
    }
  }
  const inject = []
  const staticInject = []
  const provides = []
  const entryProvides = []
  const gets = []
  const subscriptions = []
  const subscriptionModes = new Map()
  const emissions = []
  const scoped = []
  for (const current of files) {
    const text = readFileSync(current, 'utf8')
    const isEntry = current === file
    if (isEntry) for (const match of text.matchAll(/export\s+const\s+inject(?:\s*:\s*[^=]+)?\s*=\s*\[([^\]]*)\]/g)) {
      for (const name of match[1].matchAll(/['"]([^'"]+)['"]/g)) if (!inject.includes(name[1])) inject.push(name[1])
    }
    if (isEntry) for (const match of text.matchAll(/static\s+inject(?:\s*:\s*[^=]+)?\s*=\s*\[([^\]]*)\]/g)) {
      for (const name of match[1].matchAll(/['"]([^'"]+)['"]/g)) { if (!staticInject.includes(name[1])) staticInject.push(name[1]); if (!inject.includes(name[1])) inject.push(name[1]) }
    }
    if (isEntry) for (const match of text.matchAll(/import\s*\{\s*inject\s+as\s+(\w+)\s*\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const generated = resolveRelative(current, match[2])
      if (generated !== null && new RegExp('static\\s+inject\\s*=\\s*' + match[1]).test(text)) {
        const generatedText = readFileSync(generated, 'utf8')
        for (const arrayMatch of generatedText.matchAll(/export\s+const\s+inject\s*=\s*\[([^\]]*)\]/g)) {
          for (const name of arrayMatch[1].matchAll(/['"]([^'"]+)['"]/g)) { if (!inject.includes(name[1])) inject.push(name[1]); if (!staticInject.includes(name[1])) staticInject.push(name[1]) }
        }
      }
    }
    if (isEntry) for (const match of text.matchAll(/export\s*\{\s*inject\s*\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const generated = resolveRelative(current, match[1])
      if (generated !== null) {
        const generatedText = readFileSync(generated, 'utf8')
        for (const arrayMatch of generatedText.matchAll(/export\s+const\s+inject\s*=\s*\[([^\]]*)\]/g)) {
          for (const name of arrayMatch[1].matchAll(/['"]([^'"]+)['"]/g)) if (!inject.includes(name[1])) inject.push(name[1])
        }
      }
    }
    for (const match of text.matchAll(/ctx\.provide\??\.?\s*\(\s*['"]([^'"]+)['"]/g)) { provides.push(match[1]); if (isEntry) entryProvides.push(match[1]) }
    for (const match of text.matchAll(/super\(\s*ctx\s*,\s*['"]([^'"]+)['"]\s*\)/g)) { provides.push(match[1]); if (isEntry) entryProvides.push(match[1]) }
    for (const match of text.matchAll(/(?:\.inject\?\.\()\s*\[([^\]]*)\]/g)) {
      for (const dep of match[1].matchAll(/['"]([^'"]+)['"]/g)) scoped.push(dep[1])
    }
    for (const match of text.matchAll(/ctx\.inject\(\s*\[([^\]]*)\]/g)) {
      for (const dep of match[1].matchAll(/['"]([^'"]+)['"]/g)) scoped.push(dep[1])
    }
    for (const match of text.matchAll(/\b(?:ctx|host|scope|ioCtx|approvalCtx)\??\.get\??\.?\s*\(\s*['"]([^'"]+)['"]/g)) gets.push(match[1])
    // The platform access helper is the C2 spelling of the same optional probe.
    for (const match of text.matchAll(/optionalPort(?:From)?\([^,]+,\s*['"]([^'"]+)['"]/g)) gets.push(match[1])
    for (const match of text.matchAll(/\.(?:on|once)\s*\(\s*['"]([^'"]+\/[^'"]+)['"]/g)) subscriptions.push(match[1])
    for (const match of text.matchAll(/\bonEvent\([^,]+,\s*['"]([^'"]+\/[^'"]+)['"]/g)) subscriptions.push(match[1])
    for (const match of text.matchAll(/\bonEvent\([^,]+,\s*['"]([^'"]+\/[^'"]+)['"]\s*,\s*['"]([^'"]+)['"]/g)) subscriptionModes.set(match[1], match[2])
    for (const match of text.matchAll(/\.emit\s*\(\s*['"]([^'"]+\/[^'"]+)['"]/g)) emissions.push(match[1])
    for (const match of text.matchAll(/emitEvolution\s*\(\s*[^,]+,\s*['"]([^'"]+\/[^'"]+)['"]/g)) emissions.push(match[1])
  }
  return { inject, staticInject, provides: [...new Set(provides)], entryProvides: [...new Set(entryProvides)], subscriptions: [...new Set(subscriptions)], subscriptionModes: [...subscriptionModes], emissions: [...new Set(emissions)], scoped: [...new Set(scoped)], gets: [...new Set(gets)] }
}

function validateSpec(pkg, spec, errors) {
  if (typeof spec !== 'object' || spec === null) { errors.push(pkg + ': capability is not an object'); return }
  if (typeof spec.name !== 'string' || spec.name.length === 0) errors.push(pkg + ': name missing')
  if (typeof spec.entries !== 'object' || spec.entries === null) { errors.push(pkg + ': entries missing'); return }
  if (spec.clientEntries !== undefined) {
    if (typeof spec.clientEntries !== 'object' || spec.clientEntries === null) errors.push(pkg + ': clientEntries must be an object')
    else for (const [rel, entry] of Object.entries(spec.clientEntries)) {
      if (typeof entry !== 'object' || entry === null) { errors.push(pkg + ': client entry ' + rel + ' is not an object'); continue }
      for (const key of Object.keys(entry)) if (!['requires', 'seats', 'optional'].includes(key)) errors.push(pkg + ': client entry ' + rel + ' unknown key ' + key)
      for (const key of ['requires', 'seats']) {
        if (!Array.isArray(entry[key]) || entry[key].some(item => typeof item !== 'string')) errors.push(pkg + ': client entry ' + rel + ' ' + key + ' must be string[]')
        if (new Set(entry[key]).size !== entry[key].length) errors.push(pkg + ': client entry ' + rel + ' ' + key + ' has duplicates')
      }
      if (entry.optional !== undefined) {
        if (typeof entry.optional !== 'object' || entry.optional === null) errors.push(pkg + ': client entry ' + rel + ' optional must be an object')
        else for (const [name, policy] of Object.entries(entry.optional)) {
          if (typeof policy !== 'object' || policy === null || !POLICIES.has(policy.policy) || policy.policy === 'required') errors.push(pkg + ': client optional ' + name + ' invalid policy')
          if (typeof policy.reason !== 'string' || policy.reason === '') errors.push(pkg + ': client optional ' + name + ' reason missing')
          if (!SEVERITIES.has(policy.severity)) errors.push(pkg + ': client optional ' + name + ' invalid severity')
        }
      }
    }
  }
  for (const [id, entry] of Object.entries(spec.entries)) {
    if (typeof entry !== 'object' || entry === null) { errors.push(pkg + ': entry ' + id + ' is not an object'); continue }
    for (const key of Object.keys(entry)) if (!ENTRY_KEYS.has(key)) errors.push(pkg + ': entry ' + id + ' unknown key ' + key)
    for (const key of ['requires', 'provides', 'emits', 'clientSeats']) {
      if (!Array.isArray(entry[key]) || entry[key].some(item => typeof item !== 'string')) errors.push(pkg + ': entry ' + id + ' ' + key + ' must be string[]')
      if (new Set(entry[key]).size !== entry[key].length) errors.push(pkg + ': entry ' + id + ' ' + key + ' has duplicates')
    }
    if (typeof entry.optional !== 'object' || entry.optional === null) errors.push(pkg + ': entry ' + id + ' optional missing')
    else for (const [name, policy] of Object.entries(entry.optional)) {
      if (typeof policy !== 'object' || policy === null) { errors.push(pkg + ': optional ' + name + ' is not an object'); continue }
      if (!POLICIES.has(policy.policy) || policy.policy === 'required') errors.push(pkg + ': optional ' + name + ' invalid policy')
      if (typeof policy.reason !== 'string' || policy.reason.length === 0) errors.push(pkg + ': optional ' + name + ' reason missing')
      if (!SEVERITIES.has(policy.severity)) errors.push(pkg + ': optional ' + name + ' invalid severity')
    }
    if (entry.plugins !== undefined) {
      if (typeof entry.plugins !== 'object' || entry.plugins === null) errors.push(pkg + ': entry ' + id + ' plugins must be an object')
      else for (const [name, plugin] of Object.entries(entry.plugins)) {
        if (typeof plugin !== 'object' || plugin === null) { errors.push(pkg + ': nested plugin ' + name + ' is not an object'); continue }
        for (const key of Object.keys(plugin)) if (key !== 'requires') errors.push(pkg + ': nested plugin ' + name + ' unknown key ' + key)
        if (!Array.isArray(plugin.requires) || plugin.requires.some(item => typeof item !== 'string')) errors.push(pkg + ': nested plugin ' + name + ' requires must be string[]')
      }
    }
    if (typeof entry.consumes !== 'object' || entry.consumes === null) errors.push(pkg + ': entry ' + id + ' consumes missing')
    else for (const [name, policy] of Object.entries(entry.consumes)) {
      if (!EVENT_MODES.has(policy.mode) || !POLICIES.has(policy.policy)) errors.push(pkg + ': consumes ' + name + ' mode/policy invalid')
    }
  }
}

if (selfTest) {
  const errors = []
  validateSpec('fixture', { name: 'x', entries: { e: { requires: ['a'], optional: {}, provides: [], consumes: {}, emits: [], clientSeats: [] } } }, errors)
  if (errors.length !== 0) { console.error('self-test valid fixture failed', errors); process.exit(1) }
  const bad = []
  validateSpec('fixture', { name: 'x', entries: { e: { requires: ['a'], optional: { fs: { policy: 'optional-degraded', reason: 'x', severity: 'info' } }, provides: [], consumes: {}, emits: [], clientSeats: [] } } }, bad)
  if (bad.length !== 0) { console.error('self-test allowed valid optional', bad); process.exit(1) }
  const missingPolicy = []
  validateSpec('fixture', { name: 'x', entries: { e: { requires: [], optional: { fs: { reason: 'x', severity: 'info' } }, provides: [], consumes: {}, emits: [], clientSeats: [] } } }, missingPolicy)
  if (missingPolicy.length === 0) { console.error('self-test missed missing policy'); process.exit(1) }
  const eventKeys = topLevelKeys("'approval/request'(this: void, req: unknown, next: () => void): void\n'x': string")
  if (eventKeys.includes('req') || eventKeys.includes('next') || eventKeys.includes('this')) { console.error('self-test: event params leaked into keys', eventKeys); process.exit(1) }
  const inlineKeys = topLevelKeys('/** doc */ contextMenus: MenuService')
  if (!inlineKeys.includes('contextMenus')) { console.error('self-test: inline block comment dropped key', inlineKeys); process.exit(1) }
  // A file symlink (the CI overlay links packages/CLAUDE.md) must not be walked
  // as a directory; walkSources skips it instead of an ENOTDIR scandir.
  const symlinkDir = mkdtempSync(join(tmpdir(), 'cgr-symlink-'))
  try {
    const target = join(symlinkDir, 'README.md')
    const link = join(symlinkDir, 'packages')
    writeFileSync(target, 'x')
    mkdirSync(link)
    try {
      symlinkSync(target, join(link, 'CLAUDE.md'))
      const found = walkSources(link)
      if (found.length !== 0) { console.error('self-test: file symlink was walked as a source'); process.exit(1) }
    } catch (error) {
      if (error?.code !== 'EPERM' && error?.code !== 'EACCES') throw error
    }
  } finally {
    rmSync(symlinkDir, { recursive: true, force: true })
  }
  // Checked-in negative fixtures: a fake event/provider/scoped injection in source
  // must be visible to scanEntry, so a capability that omits it cannot pass by silence.
  const fixtureDir = mkdtempSync(join(tmpdir(), 'cgr-negative-'))
  try {
    const fixture = join(fixtureDir, 'x.ts')
    writeFileSync(fixture, "export const inject = ['tools']\nctx.on('fake/event', () => {})\nctx.provide('ghost', {})\nctx.inject(['scoped'], () => {})")
    const actual = scanEntry(fixture)
    if (!actual.inject.includes('tools')) { console.error('self-test: missed declared inject'); process.exit(1) }
    if (!actual.subscriptions.includes('fake/event')) { console.error('self-test: missed fake event'); process.exit(1) }
    if (!actual.provides.includes('ghost')) { console.error('self-test: missed fake provider'); process.exit(1) }
    if (!actual.scoped.includes('scoped')) { console.error('self-test: missed scoped inject'); process.exit(1) }
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true })
  }
  console.log('gen-capability-graph --self-test: OK')
  process.exit(0)
}

// Services that never cross a package boundary; the doctor report omits them.
const INTERNAL_ONLY_SERVICES = new Set(['credentials', 'evolutionActivationReady', 'evolutionStateStorage'])
function derivedServiceTable() {
  const host = new Set()
  const client = new Set()
  for (const pkg of packageEntries) {
    const spec = specs.get(pkg.dir)
    if (spec === undefined) continue
    for (const entry of Object.values(spec.entries)) {
      for (const name of [...entry.requires, ...Object.keys(entry.optional), ...entry.provides]) {
        if (!INTERNAL_ONLY_SERVICES.has(name)) host.add(name)
      }
    }
    for (const entry of Object.values(spec.clientEntries ?? {})) {
      for (const name of Object.keys(entry.optional ?? {})) client.add(name)
    }
  }
  return { host: [...host].sort(), client: [...client].sort() }
}
const packageEntries = packageDirs()
const bundle = JSON.parse(readFileSync(join(HERE, 'bundle-rows.json'), 'utf8')).rows
const rows = Object.values(bundle).map(row => ({ id: row.id, name: rowName(row) })).filter(row => row.name !== null)
const platform = platformFacts()
const REQUIRED_PLATFORM_SERVICES = ['tools', 'agents', 'commands', 'skills', 'settings']
const missingPlatform = REQUIRED_PLATFORM_SERVICES.filter(name => !platform.services.has(name))
if (platform.services.size < 50 || missingPlatform.length > 0) {
  console.error('gen-capability-graph: platform facts resolved only ' + platform.services.size + ' services; the checkout has neither built .d.ts nor readable source declarations — refusing to judge; missing ' + missingPlatform.join(', '))
  process.exit(2)
}
const errors = []
const specs = new Map()
for (const pkg of packageEntries) {
  const capPath = join(pkg.path, 'capability.ts')
  if (!existsSync(capPath)) { errors.push(pkg.dir + ': missing capability.ts'); continue }
  const spec = readCapability(capPath)
  specs.set(pkg.dir, spec)
  validateSpec(pkg.dir, spec, errors)
}

const packageByName = new Map(packageEntries.map(entry => [JSON.parse(readFileSync(join(entry.path, 'package.json'), 'utf8')).name, entry]))
const declaredProviders = new Set()
for (const spec of specs.values()) for (const entry of Object.values(spec.entries)) for (const name of entry.provides) declaredProviders.add(name)
const rowByPackage = new Map()
const providerOwners = new Map()
const rowRecords = []
for (const row of rows) {
  const { packageName, subpath } = splitRowName(row.name)
  const pkg = packageByName.get(packageName)
  if (pkg === undefined) { errors.push(row.id + ': package not found ' + packageName); continue }
  const spec = specs.get(pkg.dir)
  if (spec === undefined) continue
  if (!(row.id in spec.entries)) { errors.push(pkg.dir + ': row ' + row.id + ' has no capability entry'); continue }
  rowByPackage.set(pkg.dir, [...(rowByPackage.get(pkg.dir) ?? []), row.id])
  const entry = spec.entries[row.id]
  const manifest = JSON.parse(readFileSync(join(pkg.path, 'package.json'), 'utf8'))
  const source = sourceFor(pkg.path, manifest, subpath)
  if (source === null) { errors.push(row.id + ': no source entry for ' + subpath); continue }
  const actual = scanEntry(source)
  rowRecords.push({ pkg, row, entry, source, actual })
  if (JSON.stringify([...entry.requires].sort()) !== JSON.stringify([...actual.inject].sort())) {
    errors.push(pkg.dir + '/' + row.id + ': declared inject ' + JSON.stringify(entry.requires) + ' != source ' + JSON.stringify(actual.inject))
  }
  for (const dep of actual.gets) {
    if (entry.provides.includes(dep)) continue
    if (!entry.requires.includes(dep) && !(dep in entry.optional)) errors.push(pkg.dir + '/' + row.id + ': source probes ' + dep + ' but capability does not declare it')
  }
  for (const dep of actual.scoped) {
    if (!entry.requires.includes(dep) && !(dep in entry.optional)) errors.push(pkg.dir + '/' + row.id + ': ctx.inject dependency ' + dep + ' is neither requires nor optional')
  }
  for (const [name, plugin] of Object.entries(entry.plugins ?? {})) {
    const at = readFileSync(source, 'utf8').indexOf("name: '" + name + "'")
    if (at < 0) { errors.push(pkg.dir + '/' + row.id + ': nested plugin ' + name + ' not found in source'); continue }
    const tail = readFileSync(source, 'utf8').slice(at, at + 600)
    const deps = tail.match(/inject:\s*\[([^\]]*)\]/)
    const actualDeps = deps === null ? [] : [...deps[1].matchAll(/['"]([^'"]+)['"]/g)].map(match => match[1])
    if (JSON.stringify([...plugin.requires].sort()) !== JSON.stringify([...actualDeps].sort())) errors.push(pkg.dir + '/' + row.id + ': nested plugin ' + name + ' requires ' + JSON.stringify(plugin.requires) + ' != source ' + JSON.stringify(actualDeps))
  }
  for (const name of Object.keys(entry.consumes)) if (!actual.subscriptions.includes(name)) errors.push(pkg.dir + '/' + row.id + ': declared consume ' + name + ' has no subscription in source')
  for (const name of entry.emits) if (!actual.emissions.includes(name)) errors.push(pkg.dir + '/' + row.id + ': declared emit ' + name + ' has no emission in source')
  for (const name of actual.subscriptions) if (!(name in entry.consumes)) errors.push(pkg.dir + '/' + row.id + ': source subscribes ' + name + ' but capability does not declare it')
  for (const [name, mode] of actual.subscriptionModes) {
    const declared = entry.consumes[name]
    if (declared !== undefined && declared.mode !== mode) errors.push(pkg.dir + '/' + row.id + ': onEvent mode ' + mode + ' for ' + name + ' disagrees with capability mode ' + declared.mode)
  }
  for (const name of actual.emissions) if (!entry.emits.includes(name)) errors.push(pkg.dir + '/' + row.id + ': source emits ' + name + ' but capability does not declare it')
  // Child classes reached through relative imports are real providers too: the
  // row-level `provides` must declare them, else a new super(ctx,'name') child
  // silently misses the generated service table and doctor.
  for (const name of actual.provides) {
    if (entry.provides.includes(name)) continue
    // A companion/child implementation of a service another row already declares is allowed;
    // a CHILD provider that no capability declares anywhere is the ghost this check exists for.
    if (declaredProviders.has(name)) continue
    errors.push(pkg.dir + '/' + row.id + ': source provides ' + name + ' but no capability declares it')
  }
  for (const name of entry.provides) {
    if (!actual.provides.includes(name)) errors.push(pkg.dir + '/' + row.id + ': declares provide ' + name + ' but source does not')
    if (providerOwners.has(name)) errors.push('duplicate provider ' + name + ': ' + providerOwners.get(name) + ' and ' + row.id)
    providerOwners.set(name, row.id)
  }
}
for (const pkg of packageEntries) {
  const spec = specs.get(pkg.dir)
  if (spec === undefined) continue
  const declaredRows = Object.keys(spec.entries).sort()
  const expectedRows = [...(rowByPackage.get(pkg.dir) ?? [])].sort()
  if (JSON.stringify(declaredRows) !== JSON.stringify(expectedRows)) errors.push(pkg.dir + ': entries ' + JSON.stringify(declaredRows) + ' != rows ' + JSON.stringify(expectedRows))
}
const providers = new Set([...platform.services, ...providerOwners.keys()])
for (const pkg of packageEntries) {
  const spec = specs.get(pkg.dir)
  if (spec?.clientEntries === undefined) continue
  for (const [rel, entry] of Object.entries(spec.clientEntries)) {
    const file = join(pkg.path, rel)
    if (!existsSync(file)) { errors.push(pkg.dir + ': client entry file missing ' + rel); continue }
    const actual = scanEntry(file)
    if (JSON.stringify([...entry.requires].sort()) !== JSON.stringify([...actual.inject].sort())) {
      errors.push(pkg.dir + '/' + rel + ': client inject ' + JSON.stringify(entry.requires) + ' != source ' + JSON.stringify(actual.inject))
    }
    for (const dep of actual.scoped) {
      if (!entry.requires.includes(dep) && !(dep in (entry.optional ?? {}))) errors.push(pkg.dir + '/' + rel + ': client ctx.inject dependency ' + dep + ' is neither requires nor optional')
    }
  }
}
const familyEvents = new Set()
for (const pkg of packageEntries) {
  const spec = specs.get(pkg.dir)
  if (spec === undefined) continue
  for (const entry of Object.values(spec.entries)) {
    for (const name of entry.emits) familyEvents.add(name)
    for (const name of Object.keys(entry.consumes)) familyEvents.add(name)
  }
}
const knownEvents = new Set([...platform.events, ...familyEvents, ...INTERNAL_EVENTS])
for (const [pkg, spec] of specs) {
  for (const [id, entry] of Object.entries(spec.entries)) {
    for (const name of entry.requires) if (!providers.has(name)) errors.push(pkg + '/' + id + ': requires unknown provider ' + name)
    for (const [name, policy] of Object.entries(entry.optional)) {
      if (!providers.has(name)) errors.push(pkg + '/' + id + ': optional unknown provider ' + name)
      if (policy.policy === 'required') errors.push(pkg + '/' + id + ': optional ' + name + ' uses required policy')
    }
    for (const name of Object.keys(entry.consumes)) {
      if (!knownEvents.has(name)) errors.push(pkg + '/' + id + ': unknown consumed event ' + name)
      const platformMode = platform.eventModes.get(name)
      if (platformMode !== undefined && entry.consumes[name].mode !== platformMode) errors.push(pkg + '/' + id + ': event ' + name + ' mode ' + entry.consumes[name].mode + ' != platform ' + platformMode)
    }
    for (const name of entry.emits) if (!knownEvents.has(name)) errors.push(pkg + '/' + id + ': unknown emitted event ' + name)
  }
}

if ([...platform.eventModes.keys()].some(name => !platform.events.has(name))) {
  console.error('gen-capability-graph: platformEventModes contains names outside the platform Events set')
  process.exit(2)
}
const graph = {
  schemaVersion: 1,
  provisional: true,
  baseline: { familyVersion: '0.69.1', familyCommit: '0.69.0-candidate', platformLine: '0.3.0-rc.2', platformServices: platform.services.size, platformEvents: platform.events.size },
  platformEventModes: Object.fromEntries([...platform.eventModes.entries()].sort()),
  platformServiceDiff: (() => {
    const derived = derivedServiceTable()
    const declaredOptional = [...new Set([...specs.values()].flatMap(spec => Object.values(spec.entries).flatMap(entry => [...Object.keys(entry.optional), ...entry.provides])))]
      .filter(name => !INTERNAL_ONLY_SERVICES.has(name))
      .sort()
    return {
      current: [...derived.host, ...derived.client],
      declaredOptional,
      onlyInCurrentTable: derived.host.filter(name => !declaredOptional.includes(name)),
      onlyInCapabilities: declaredOptional.filter(name => !derived.host.includes(name)),
    }
  })(),
  packages: packageEntries.map(pkg => ({
    dir: pkg.dir,
    name: specs.get(pkg.dir)?.name ?? pkg.dir,
    entries: specs.get(pkg.dir)?.entries ?? {},
    ...(specs.get(pkg.dir)?.clientEntries === undefined ? {} : { clientEntries: specs.get(pkg.dir).clientEntries }),
  })),
  rows,
  providers: [...providers].sort(),
  events: [...knownEvents].sort(),
}
graph.knownGaps = (() => {
  // The table is derived from C1, so a non-empty diff is a real gap to classify,
  // never something to swallow. Empty is the healthy case.
  const services = [...graph.platformServiceDiff.onlyInCurrentTable, ...graph.platformServiceDiff.onlyInCapabilities].sort()
  const items = services.map(service => ({ service, ...(GAP_META[service] ?? { classification: 'UNCLASSIFIED', owner: 'G1' }) }))
  if (items.some(item => item.classification === 'UNCLASSIFIED')) errors.push('knownGaps has an unclassified platform-service diff item')
  return items.length === 0 ? [] : [{ id: 'DCR-37', owner: 'G6', expiry: '0.69.0', scope: 'platform-services presentation table', items }]
})()
graph.validationGaps = VALIDATION_GAPS
const rendered = JSON.stringify(graph, null, 2) + '\n'
if (errors.length > 0) {
  console.error('gen-capability-graph: ' + errors.length + ' problem(s)')
  for (const error of errors.slice(0, 50)) console.error('  - ' + error)
  process.exit(1)
}
if (writeInject && !check) {
  const selected = new Set(injectPackages)
  for (const pkg of packageEntries) {
    if (!selected.has(pkg.dir.replace(/^evolution-/, ''))) continue
    for (const [rel, entry] of Object.entries(specs.get(pkg.dir)?.clientEntries ?? {})) {
      const source = join(pkg.path, rel)
      if (!existsSync(source)) continue
      const text = readFileSync(source, 'utf8')
      if (text.includes('.inject.generated.ts')) continue
      const declaration = /export\s+const\s+inject(?:\s*:\s*[^=]+)?\s*=\s*\[[^\]]*\]/
      if (!declaration.test(text)) continue
      const generatedName = source.replace(/\.ts$/, '.inject.generated.ts')
      const generated = '// GENERATED by packages/scripts/gen-capability-graph.mjs — do not edit.\n' +
        '// Source: capability.ts client entry ' + rel + ' requires.\n' +
        'export const inject = [' + entry.requires.map(name => "'" + name.replace(/'/g, "\\'") + "'").join(', ') + ']\n'
      writeFileSync(generatedName, generated)
      const specifier = './' + generatedName.slice(generatedName.lastIndexOf('\\') + 1)
      writeFileSync(source, text.replace(declaration, "export { inject } from '" + specifier + "'"))
      console.log('gen-capability-graph: adopted client inject in ' + pkg.dir + '/' + rel)
    }
  }
  for (const record of rowRecords) {
    if (!selected.has(record.pkg.dir.replace(/^evolution-/, ''))) continue
    const text = readFileSync(record.source, 'utf8')
    if (text.includes('.inject.generated.ts')) continue
    const moduleDeclaration = /export\s+const\s+inject(?:\s*:\s*[^=]+)?\s*=\s*\[[^\]]*\](?:\s+as\s+const)?/
    const staticDeclaration = /static\s+inject(?:\s*:\s*[^=]+)?\s*=\s*\[[^\]]*\]/
    const isStatic = !moduleDeclaration.test(text) && staticDeclaration.test(text)
    const declaration = isStatic ? staticDeclaration : moduleDeclaration
    if (!declaration.test(text)) continue
    const generatedName = record.source.replace(/\.ts$/, '.inject.generated.ts')
    const generated = '// GENERATED by packages/scripts/gen-capability-graph.mjs — do not edit.\n' +
      '// Source: capability.ts entry ' + record.row.id + ' requires.\n' +
      'export const inject = [' + record.actual.inject.map(name => "'" + name.replace(/'/g, "\\'") + "'").join(', ') + ']\n'
    writeFileSync(generatedName, generated)
    const specifier = './' + generatedName.slice(generatedName.lastIndexOf('\\') + 1)
    if (isStatic) {
      const withImport = "import { inject as injectGenerated } from '" + specifier + "'\n" + text
      writeFileSync(record.source, withImport.replace(staticDeclaration, 'static inject = injectGenerated'))
    } else {
      writeFileSync(record.source, text.replace(moduleDeclaration, "export { inject } from '" + specifier + "'"))
    }
    console.log('gen-capability-graph: adopted inject in ' + record.pkg.dir + '/' + record.row.id)
  }
}
const generatedOutputs = (() => {
  const eventRows = []
  const seatRows = []
  for (const pkg of graph.packages) {
    for (const [id, entry] of Object.entries(pkg.entries)) {
      eventRows.push({ package: pkg.dir, row: id, consumes: entry.consumes, emits: entry.emits })
      if (entry.clientSeats.length > 0) seatRows.push({ package: pkg.dir, entry: id, seats: entry.clientSeats })
    }
    for (const [rel, entry] of Object.entries(pkg.clientEntries ?? {})) {
      // A client entry's requires ARE the platform seats the loader injects; explicit
      // seats remain the override. optional keys are the late-bound seats.
      const seats = entry.seats.length > 0 ? entry.seats : entry.requires
      const optionalSeats = Object.keys(entry.optional ?? {})
      if (seats.length > 0 || optionalSeats.length > 0) seatRows.push({ package: pkg.dir, entry: rel, seats, optionalSeats })
    }
  }
  const bundleMap = rows.map(row => {
    const pkg = packageByName.get(splitRowName(row.name).packageName)
    return { row: row.id, name: row.name, package: pkg?.dir ?? null, subpath: splitRowName(row.name).subpath }
  })
  return {
    'capability-events.generated.json': { schemaVersion: 1, rows: eventRows, events: [...knownEvents].sort() },
    'capability-client-seats.generated.json': { schemaVersion: 1, rows: seatRows },
    'capability-bundle-map.generated.json': { schemaVersion: 1, rows: bundleMap },
  }
})()
if (check) {
  if (!existsSync(graphPath)) { console.error('gen-capability-graph: missing ' + graphPath); process.exit(1) }
  if (readFileSync(graphPath, 'utf8') !== rendered) { console.error('gen-capability-graph: capability-graph.json is stale (run without --check)'); process.exit(1) }
  for (const [name, value] of Object.entries(generatedOutputs)) {
    const path = join(HERE, name)
    if (!existsSync(path) || readFileSync(path, 'utf8') !== JSON.stringify(value, null, 2) + '\n') {
      console.error('gen-capability-graph: ' + name + ' is stale (run without --check)')
      process.exit(1)
    }
  }
  console.log('gen-capability-graph --check: OK (' + graph.packages.length + ' packages, ' + rows.length + ' rows, ' + providers.size + ' providers)')
  process.exit(0)
}
writeFileSync(graphPath, rendered)
for (const [name, value] of Object.entries(generatedOutputs)) writeFileSync(join(HERE, name), JSON.stringify(value, null, 2) + '\n')
console.log('gen-capability-graph: wrote ' + graphPath + ' (' + rows.length + ' rows, ' + providers.size + ' providers)')
