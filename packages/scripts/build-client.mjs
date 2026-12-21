#!/usr/bin/env node
/**
 * build-client — build the family's browser half (single client: @deepseek-ai/dsh-evolution).
 *
 * A client half ships as the client module system's lazy CJS factory:
 *   window.__ModuleLoader__.load({ id, factory: (require) => { ... return module.exports } })
 * The platform's own tsdown preset is not published for packages outside its repository, so this script
 * asks tsdown for a plain CommonJS body and wraps it itself. Everything outside the package stays
 * external and resolves through the `require` the loader injects: the platform module baseline
 * (react/react-dom, @deepseek-ai/*, zod, @tanstack/*) is never bundled.
 *
 * Runnable only in the overlay (project references + tsdown live there), like build-lib.mjs.
 * Usage: node packages/scripts/build-client.mjs [--root <overlay-root>] [package ...]
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))

/** Resolve the overlay (upstream) root and the family package root; flat trees are refused. */
function resolveRoots() {
  const argv = process.argv.slice(2)
  const index = argv.indexOf('--root')
  const explicit = index >= 0 ? argv[index + 1] : undefined
  if (explicit !== undefined && !explicit.startsWith('--')) {
    const root = resolve(explicit)
    return { root, familyRoot: join(root, 'packages', 'evolution'), args: argv.filter((a, i) => a !== '--root' && i !== index + 1) }
  }
  const overlayRoot = resolve(HERE, '..', '..', '..')
  if (existsSync(join(overlayRoot, 'packages', 'evolution', 'evolution', 'package.json')) && existsSync(join(overlayRoot, 'node_modules', 'tsdown'))) {
    return { root: overlayRoot, familyRoot: join(overlayRoot, 'packages', 'evolution'), args: argv }
  }
  console.error('build-client: this is a flat family tree; build-client runs in the overlay only (same as build-lib).')
  console.error('  node packages/scripts/ci-overlay.mjs --upstream <upstream-checkout>')
  console.error('  node <overlay>/packages/evolution/scripts/build-client.mjs --root <overlay>')
  process.exit(1)
}

const { root, familyRoot, args } = resolveRoots()
const tsdown = join(root, 'node_modules', 'tsdown', 'dist', 'run.mjs')
if (!existsSync(tsdown)) {
  console.error(`build-client: tsdown not found at ${tsdown} — run \`pnpm install\` in the overlay root first`)
  process.exit(1)
}

/** Packages that declare a browser half, in directory order. */
function clientPackages() {
  const requested = args.filter((a) => !a.startsWith('--'))
  return readdirSync(familyRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => requested.length === 0 || requested.includes(name))
    .filter((name) => {
      const manifest = join(familyRoot, name, 'package.json')
      if (!existsSync(manifest)) return false
      let parsed
      try { parsed = JSON.parse(readFileSync(manifest, 'utf8')) } catch { return false }
      return parsed.dsh?.client !== undefined && existsSync(join(familyRoot, name, 'src', 'client', 'index.ts'))
    })
    .sort()
}

/** Wrap one CommonJS body into the loader's factory artifact. */
function artifact(id, body) {
  const indented = body.split(/\r?\n/).map((line) => (line === '' ? '' : `\t\t${line}`)).join('\n')
  return [
    'window.__ModuleLoader__.load({',
    `\tid: ${JSON.stringify(id)},`,
    '\tfactory: (require) => {',
    '\t\tvar module = { exports: {} };',
    '\t\tvar exports = module.exports;',
    '\t\tvar __dshClientRequire = require;',
    '\t\tvoid __dshClientRequire;',
    indented,
    '\t\treturn module.exports;',
    '\t}',
    '});',
    '',
  ].join('\n')
}

/**
 * The tsdown config for one client entry. Plain ESM object, no tsdown import needed (it is a config file
 * consumed by the tsdown CLI). External = platform module baseline + React + zod/tanstack; package-internal
 * imports (`../shared/...`) are bundled into the one body.
 */
const CLIENT_CONFIG = [
  'export default {',
  '  workspace: false,',
  "  entry: ['src/client/index.ts'],",
  "  outDir: '.client-build',",
  "  format: ['cjs'],",
  "  platform: 'browser',",
  "  target: 'es2022',",
  '  dts: false,',
  '  clean: true,',
  '  external: [/^react($|\\/)/, /^react-dom($|\\/)/, /^@deepseek-ai\\//, /^zod($|\\/)/, /^@tanstack\\//],',
  "  outputOptions: { entryFileNames: 'client.body.js' },",
  '}',
  '',
].join('\n')

const packages = clientPackages()
if (packages.length === 0) {
  console.log('build-client: no package declares dsh.client')
  process.exit(0)
}
for (const name of packages) {
  const cwd = join(familyRoot, name)
  const manifest = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
  const staging = join(cwd, '.client-build')
  const config = join(cwd, 'tsdown.client.tmp.mjs')
  writeFileSync(config, CLIENT_CONFIG, 'utf8')
  try {
    console.log(`client build: ${name}`)
    const result = spawnSync(process.execPath, [tsdown, '--config', 'tsdown.client.tmp.mjs'], { cwd, stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
    const body = readFileSync(join(staging, 'client.body.js'), 'utf8')
    mkdirSync(join(cwd, 'lib'), { recursive: true })
    rmSync(join(cwd, 'lib', 'client'), { recursive: true, force: true })
    writeFileSync(join(cwd, 'lib', 'client.js'), artifact(manifest.name, body), 'utf8')
    console.log(`client build: wrote ${name}/lib/client.js (id ${manifest.name}, ${Buffer.byteLength(body, 'utf8')} B body)`)
  } finally {
    rmSync(staging, { recursive: true, force: true })
    rmSync(config, { force: true })
  }
}
