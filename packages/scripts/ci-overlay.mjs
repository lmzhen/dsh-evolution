#!/usr/bin/env node
/**
 * ci-overlay — turn the flat family checkout into the upstream overlay tree.
 *
 * ONE home for the sequence both CI lanes need: copy `packages/**` into
 * `<upstream>/packages/evolution` (the overlay layout `packages/evolution/{evolution,evolution-all,
 * evolution-host,scripts,...}`), inject the family alias block into the upstream `tsconfig.base.json`,
 * and ship `platform-line.json` to the upstream root. The flat family tree is the publish carrier; the
 * overlay is where `tsc -b`/tsdown/build-lib/verify run because the platform references only resolve there.
 *
 * Usage (from the family repository root):
 *   node packages/scripts/ci-overlay.mjs --upstream <upstream-checkout> [--family <dir>] [--no-clean]
 *
 * Flags:
 *   --upstream <dir>  the upstream checkout (target platform source; default: ./upstream)
 *   --family <dir>    the flat family package root (default: ./packages)
 *   --no-clean        keep an existing overlay instead of rebuilding it (local re-runs)
 *
 * Exits 1 on any missing input; the injector's own loud failures propagate.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const args = process.argv.slice(2)
const value = (name, fallback) => {
  const index = args.indexOf(name)
  if (index < 0) return fallback
  const next = args[index + 1]
  return next === undefined || next.startsWith('--') ? fallback : next
}
const upstream = resolve(ROOT, value('--upstream', 'upstream'))
const family = resolve(ROOT, value('--family', 'packages'))
const clean = !args.includes('--no-clean')

const fail = (message) => { console.error(`ci-overlay: ${message}`); process.exit(1) }
if (!existsSync(join(upstream, 'package.json'))) fail(`no upstream checkout at ${upstream} (expected package.json)`)
if (!existsSync(join(upstream, 'tsconfig.base.json'))) fail(`upstream checkout carries no tsconfig.base.json: ${upstream}`)
if (!existsSync(family) || !statSync(family).isDirectory()) fail(`no family package root at ${family}`)
for (const required of ['evolution', 'evolution-all', 'evolution-host', 'scripts']) {
  if (!existsSync(join(family, required, 'package.json')) && required !== 'scripts') fail(`family package missing: ${join(family, required, 'package.json')}`)
}
if (!existsSync(join(family, 'scripts', 'inject-evolution-paths.mjs'))) fail(`family scripts missing: ${join(family, 'scripts', 'inject-evolution-paths.mjs')}`)

const overlay = join(upstream, 'packages', 'evolution')
// `--upstream .` used to pass the shape checks and then delete the family's own packages/evolution while
// copying into itself. The overlay must be a sibling tree, never the repository root or inside the family.
const outsideFamily = (target) => {
  const rel = relative(family, target)
  return rel !== '' && (rel === '..' || rel.startsWith(`..${'/'}`) || rel.startsWith(`..${'\\'}`))
}
if (upstream === ROOT) fail(`--upstream must not be the family repository root: ${upstream}`)
if (!outsideFamily(overlay)) fail(`refusing to overlay into ${overlay}: it is inside the family root ${family}`)

// A clean checkout carries no build outputs; local runs can. Skip exactly what the old shell block
// deleted afterwards (package-root node_modules/lib/dist and staging residue) so the overlay equals the
// clean-clone shape without copying gigabytes of local build state.
const SKIP_AT_PACKAGE_ROOT = new Set(['node_modules', 'lib', 'dist', '.release-staging', '.release-staging.next', '.release-staging.previous', '.client-build'])
const filter = (source) => {
  if (source === family) return true
  const parts = source.slice(family.length + 1).split(/[\\/]/)
  if (parts.includes('.git')) return false
  if (parts[0] === 'node_modules' || parts[0].startsWith('.release-staging')) return false
  if (parts.length === 2 && SKIP_AT_PACKAGE_ROOT.has(parts[1])) return false
  if (parts[0] === 'scripts' && parts[1] === 'node_modules') return false
  return true
}

if (clean) rmSync(overlay, { recursive: true, force: true })
mkdirSync(overlay, { recursive: true })
cpSync(family, overlay, { recursive: true, force: true, filter })

// Keep the same hygiene for --no-clean re-runs.
for (const residue of ['node_modules', 'lib', 'dist', '.release-staging', '.release-staging.next', '.release-staging.previous']) {
  rmSync(join(overlay, residue), { recursive: true, force: true })
}

// Local re-runs: drop the family alias lines a previous injection wrote into the upstream base so the
// injector starts from the clean upstream tree (a fresh CI checkout has none). Platform entries and
// comments are untouched; the injector still fails loud if a family alias line survives this reset.
const upstreamBase = join(upstream, 'tsconfig.base.json')
const baseText = readFileSync(upstreamBase, 'utf8')
const FAMILY_ALIAS_LINE = /^\s*"(@deepseek-ai\/dsh-evolution[^"]*|@lmzhen[^"]*)"\s*:/
const baseLines = baseText.split(/\r?\n/)
const baseEol = baseText.includes('\r\n') ? '\r\n' : '\n'
const keptLines = baseLines.filter((line) => !FAMILY_ALIAS_LINE.test(line))
if (keptLines.length !== baseLines.length) writeFileSync(upstreamBase, keptLines.join(baseEol), 'utf8')

const inject = spawnSync(process.execPath, [
  join(overlay, 'scripts', 'inject-evolution-paths.mjs'),
  upstreamBase,
  join(ROOT, 'tsconfig.base.json'),
], { cwd: ROOT, stdio: 'inherit' })
if (inject.error !== undefined) fail(`inject-evolution-paths could not start: ${inject.error.message}`)
if (inject.status !== 0) fail(`inject-evolution-paths failed with exit ${String(inject.status)}`)

const platformLine = join(ROOT, 'platform-line.json')
if (!existsSync(platformLine)) fail('no platform-line.json at the repository root')
cpSync(platformLine, join(upstream, 'platform-line.json'))

const packages = readdirSync(overlay, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== 'scripts' && existsSync(join(overlay, entry.name, 'package.json')))
  .map((entry) => entry.name)
  .sort()
const aliasLines = readFileSync(join(upstream, 'tsconfig.base.json'), 'utf8').split(/\r?\n/)
  .filter((line) => /"@deepseek-ai\/dsh-evolution[^"]*"\s*:/.test(line) || /"@lmzhen\//.test(line)).length
const platformVersion = JSON.parse(readFileSync(platformLine, 'utf8')).version
console.log(`ci-overlay: overlay=${overlay} packages=${packages.join(',')} family_aliases=${aliasLines} platform_line=${platformVersion}`)
