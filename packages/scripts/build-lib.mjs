#!/usr/bin/env node
/**
 * Build the evolution package family without the monorepo-wide tsdown run.
 *
 * The root tsdown config treats the private @deepseek-ai/dsh-root workspace
 * package as a build target and fails on its missing entry points. This
 * script builds only the evolution-family packages, resolving the local
 * package tree from this script's own layout:
 *   node packages/scripts/build-lib.mjs
 *
 * R-02: this script is only runnable where the project references resolve —
 * the upstream OVERLAY / dev tree (mirror packages merged into an upstream
 * checkout, or an upstream dev checkout). The flat public mirror is the
 * publish carrier only: its tsconfigs reference ../../../vendor/cordis paths
 * that do not exist in the flat layout, so running this script there fails
 * with ENOENT by design (see README G5.5).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const evolutionRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const repoRoot = resolve(evolutionRoot, '../..')
const tsc = join(repoRoot, 'node_modules', 'typescript', 'lib', 'tsc.js')
const tsdown = join(repoRoot, 'node_modules', 'tsdown', 'dist', 'run.mjs')
const config = join(evolutionRoot, 'tsdown.package.config.ts')

const packages = readdirSync(evolutionRoot, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && existsSync(join(evolutionRoot, entry.name, 'package.json')))
  // 23-04: private workspace packages (the shared test fixtures) are consumed as SOURCE through the
  // test bed aliases — they have no tsconfig project and no runtime entry to build.
  .filter(entry => JSON.parse(readFileSync(join(evolutionRoot, entry.name, 'package.json'), 'utf8')).private !== true)
  .map(entry => entry.name)
  .sort()

function run(command, args, cwd) {
  const result = spawnSync(process.execPath, [command, ...args], { cwd, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

// R-81: tsdown keeps hash-named chunks from a previous build in outDir, so a rebuild could silently
// retain a stale chunk that imports a dependency the source no longer uses (observed during the
// v0.27.0 include decoupling: two old `ensure-<hash>.js` chunks kept importing the platform include
// package after the source stopped). A fresh CI checkout has no such chunks, so the local build must
// start from the same clean state or local and CI artifacts diverge.
for (const name of packages) rmSync(join(evolutionRoot, name, 'lib'), { recursive: true, force: true })

// The engine's hand-maintained lib/index.d.ts is an INPUT to evolution-merge's typecheck. Build it
// before tsc; the old order deleted it, ran tsc (TS2307), and only then recreated it.
if (packages.includes('evolution-merge-engine')) {
  run(join(evolutionRoot, 'evolution-merge-engine', 'scripts', 'build.mjs'), [], join(evolutionRoot, 'evolution-merge-engine'))
}

const projects = packages.map(name => join(evolutionRoot, name, 'tsconfig.json'))
// W10 M5: a fresh CI checkout has no tsbuildinfo, so --force only re-does work there. Local stale
// caches are the reason the flag existed; EVOLUTION_BUILD_FORCE=1 keeps that escape hatch.
run(tsc, process.env.EVOLUTION_BUILD_FORCE === '1' ? ['-b', ...projects, '--force'] : ['-b', ...projects], repoRoot)
for (const name of packages) {
  console.log(`build: ${name}`)
  if (name === 'evolution-merge-engine') continue
  run(tsdown, ['--config', config], join(evolutionRoot, name))
}
// G4/S4.4: the BROWSER halves. A package declaring `dsh.client` ships a loader
// artifact (`lib/client.js`) that the host build above never produces: without
// this step a release would publish a missing or stale bundle while every host
// artifact stayed current. build-client.mjs discovers those packages itself and
// is a no-op when none declares `dsh.client`.
const clientBuild = join(evolutionRoot, 'scripts', 'build-client.mjs')
if (!existsSync(clientBuild)) throw new Error('build-lib: build-client.mjs is missing — refusing to skip the browser-half build silently')
run(clientBuild, [], repoRoot)
