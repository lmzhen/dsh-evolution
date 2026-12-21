#!/usr/bin/env node
/**
 * build-lib — build the Evolution 1.0 family (3 packages) in the overlay: gen -> tsc -b -> tsdown -> client.
 *
 * The overlay is the ONLY place the project references resolve (the flat family repo carries no platform
 * tree and no tsdown). Build it with ci-overlay.mjs first:
 *   node packages/scripts/ci-overlay.mjs --upstream <upstream-checkout>
 *   node <overlay>/packages/evolution/scripts/build-lib.mjs [--root <overlay>] [--force]
 *
 * Steps:
 *   1. gen.mjs — 24 locale + 2 bundle patches + gen-registry (always before tsc/tsdown);
 *   2. tsc -b — the three package projects (evolution with its platform references, all/host empty shells);
 *   3. tsdown — per package, entries derived from package.json exports (skip non-code + ./client);
 *   4. build-client.mjs — wraps the single client entry into lib/client.js.
 * A fresh `lib/` per package is created (R-81: no stale hash chunks between local and CI builds);
 * `--force` (or EVOLUTION_BUILD_FORCE=1) passes `--force` to tsc -b.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))

/** Resolve the overlay root; the flat family tree is not buildable (same contract as 19 §2.1). */
function resolveRoots() {
  const argv = process.argv.slice(2)
  const index = argv.indexOf('--root')
  const explicit = index >= 0 ? argv[index + 1] : undefined
  if (explicit !== undefined && !explicit.startsWith('--')) {
    const root = resolve(explicit)
    return { root, force: argv.includes('--force') }
  }
  const overlayRoot = resolve(HERE, '..', '..', '..')
  if (existsSync(join(overlayRoot, 'packages', 'evolution', 'evolution', 'package.json')) && existsSync(join(overlayRoot, 'node_modules'))) {
    return { root: overlayRoot, force: argv.includes('--force') }
  }
  console.error('build-lib: this is a flat family tree; build-lib runs in the overlay only.')
  console.error('  node packages/scripts/ci-overlay.mjs --upstream <upstream-checkout>')
  console.error('  node <overlay>/packages/evolution/scripts/build-lib.mjs --root <overlay>')
  process.exit(1)
}

const { root: repoRoot, force } = resolveRoots()
const familyRoot = join(repoRoot, 'packages', 'evolution')
const tsc = join(repoRoot, 'node_modules', 'typescript', 'lib', 'tsc.js')
const tsdown = join(repoRoot, 'node_modules', 'tsdown', 'dist', 'run.mjs')
const clientBuilder = join(familyRoot, 'scripts', 'build-client.mjs')

function run(label, script, args, cwd) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) {
    console.error(`build-lib: ${label} failed with exit ${String(result.status)}`)
    process.exit(result.status ?? 1)
  }
}

for (const [label, file] of [['typescript', tsc], ['tsdown', tsdown], ['build-client', clientBuilder]]) {
  if (!existsSync(file)) {
    console.error(`build-lib: ${label} missing at ${file}`)
    process.exit(1)
  }
}

const packages = readdirSync(familyRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(familyRoot, entry.name, 'package.json')))
  .map((entry) => entry.name)
  .filter((name) => JSON.parse(readFileSync(join(familyRoot, name, 'package.json'), 'utf8')).private !== true)
  .sort()
if (packages.length !== 3 || !['evolution', 'evolution-all', 'evolution-host'].every((name) => packages.includes(name))) {
  console.error(`build-lib: expected the 3 family packages (evolution, evolution-all, evolution-host); found [${packages.join(', ')}]`)
  process.exit(1)
}

// 1) gen (single entry; locale + 2 patches + registry)
console.log('build-lib: gen')
run('gen', join(familyRoot, 'scripts', 'gen.mjs'), ['--family', familyRoot], repoRoot)

// 2) clean lib/ + tsbuildinfo, then tsc -b the three projects
for (const name of packages) {
  const pkgDir = join(familyRoot, name)
  rmSync(join(pkgDir, 'lib'), { recursive: true, force: true })
  rmSync(join(pkgDir, 'tsconfig.tsbuildinfo'), { force: true })
}
const projects = packages.map((name) => join(familyRoot, name, 'tsconfig.json'))
console.log(`build-lib: tsc -b ${packages.join(' ')}${force || process.env.EVOLUTION_BUILD_FORCE === '1' ? ' --force' : ''}`)
run('tsc -b', tsc, ['-b', ...projects, ...(force || process.env.EVOLUTION_BUILD_FORCE === '1' ? ['--force'] : [])], repoRoot)

// 3) tsdown per package, entries derived from package.json exports (skip non-code + ./client)
const TSDOWN_CONFIG = [
  "import { existsSync, readFileSync } from 'node:fs'",
  "import { defineConfig } from 'tsdown'",
  'function entriesFromExports() {',
  '  const pkg = JSON.parse(readFileSync("package.json", "utf8"))',
  '  const entry = {}',
  '  const skipped = []',
  '  for (const [key, value] of Object.entries(pkg.exports ?? {})) {',
  '    if (key === "./package.json" || key === "./client") continue',
  '    if (key !== "." && !key.startsWith("./")) continue',
  '    const types = value && typeof value === "object" ? value.types : undefined',
  '    if (typeof types !== "string" || !types.endsWith(".d.ts")) continue',
  '    const name = types.replace("./lib/types/", "").replace(/\\.d\\.ts$/, "")',
  '    const input = "./lib/types/" + name + ".js"',
  '    if (!existsSync(input)) { skipped.push(key + " -> " + input); continue }',
  '    entry[name] = input',
  '  }',
  '  for (const item of skipped) console.warn("tsdown: skip " + item + " (not built yet)")',
  '  return entry',
  '}',
  'export default defineConfig(() => ({',
  '  workspace: false,',
  '  cwd: process.cwd(),',
  '  entry: entriesFromExports(),',
  "  outDir: 'lib',",
  "  format: ['esm'],",
  "  platform: 'node',",
  "  target: 'es2024',",
  '  fixedExtension: false,',
  '  dts: false,',
  '  external: [/^@deepseek-ai\\//, /^yaml$/, /^minisearch$/],',
  '  clean: false,',
  '}))',
  '',
].join('\n')

for (const name of packages) {
  const cwd = join(familyRoot, name)
  const config = join(cwd, '.tsdown.build.tmp.mjs')
  writeFileSync(config, TSDOWN_CONFIG, 'utf8')
  try {
    console.log(`build-lib: tsdown ${name}`)
    run(`tsdown ${name}`, tsdown, ['--config', '.tsdown.build.tmp.mjs'], cwd)
  } finally {
    rmSync(config, { force: true })
  }
}

// 4) browser half (single client; build-client discovers dsh.client packages)
console.log('build-lib: build-client')
run('build-client', clientBuilder, ['--root', repoRoot], repoRoot)

const produced = packages.map((name) => {
  const lib = join(familyRoot, name, 'lib')
  const files = existsSync(lib) ? readdirSync(lib).filter((f) => f.endsWith('.js')).length : 0
  return `${name}:${files}.js`
})
console.log(`build-lib: OK — ${produced.join(' ')}`)
