#!/usr/bin/env node
/**
 * PKG-03: the evolution tests' type gate.
 *
 * The platform type gate (tsconfig.host.json) never references the evolution
 * packages, so `tsc` on the tests used to be nobody's job. This gate runs one
 * noEmit program over every evolution src/test file and compares the diagnostics
 * against a committed baseline (a ratchet: a NEW diagnostic is red, an old one
 * may be paid down). `--write-baseline` regenerates the baseline deliberately.
 *
 * Usage: node packages/scripts/verify-evolution-types.mjs packages/evolution [--write-baseline]
 * Exit: 0 clean/ratcheted, 1 new diagnostics, 2 cannot-decide (no tsc/config).
 */
import { existsSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { parseCli } from './lib-cli.mjs'

const cli = parseCli({
  name: 'verify-evolution-types',
  usage: 'verify-evolution-types.mjs [packages/evolution] [--write-baseline]',
  flags: { '--write-baseline': 'boolean' },
  root: { default: 'packages/evolution' },
})
const ROOT = cli.root
const REPO_ROOT = ROOT.endsWith('packages') ? resolve(ROOT, '..') : resolve(ROOT, '..', '..')
const WRITE = cli.flags['write-baseline']
const BASELINE = fileURLToPath(new URL('./files/evolution-types-baseline.json', import.meta.url))

/** Locate the repo's tsc from the package root (overlay or mirror). */
function findTsc() {
  const candidates = [
    join(ROOT, '..', '..', 'node_modules', 'typescript', 'bin', 'tsc'),
    join(ROOT, '..', '..', '..', 'node_modules', 'typescript', 'bin', 'tsc'),
    join(ROOT, '..', 'node_modules', 'typescript', 'bin', 'tsc'),
  ]
  return candidates.find(candidate => existsSync(candidate))
}

function makeConfig() {
  const tmp = mkdtempSync(join(tmpdir(), 'dsh-evolution-types-'))
  const config = join(ROOT, '.tsconfig.verify-types.tmp.json')
  // The family root is either the flat mirror's `packages` or the overlay's
  // `packages/evolution`; derive the repo root from which one this is, so the
  // temp config never points at a non-existent tsconfig (TS5083 used to be
  // dropped by the line regex and print a false OK).
  const familyRoot = ROOT
  const repoRoot = familyRoot.endsWith('packages') ? resolve(familyRoot, '..') : resolve(familyRoot, '..', '..')
  const body = {
    extends: relative(ROOT, join(repoRoot, 'tsconfig.base.json')).replace(/\\/g, '/'),
    compilerOptions: {
      noEmit: true,
      composite: false,
      incremental: false,
      declaration: false,
      declarationMap: false,
      sourceMap: false,
      typeRoots: [join(REPO_ROOT, 'node_modules', '@types')],
      types: ['node'],
    },
    include: [
      'evolution-*/src/**/*.ts',
      'evolution-*/tests/**/*.ts',
      'tool-skill-manage/src/**/*.ts',
      'tool-skill-manage/tests/**/*.ts',
      'memory/src/**/*.ts',
      'memory/tests/**/*.ts',
      'test-support/**/*.ts',
    ],
  }
  writeFileSync(config, JSON.stringify(body, null, 2))
  return { tmp, config }
}

const tsc = findTsc()
if (tsc === undefined) {
  console.error('verify-evolution-types: tsc not found — the type gate cannot decide (install dependencies first)')
  process.exit(2)
}
const { tmp, config } = makeConfig()
try {
  const run = spawnSync(process.execPath, [tsc, '-p', config, '--pretty', 'false'], { encoding: 'utf8', cwd: REPO_ROOT })
  if (run.error !== undefined) {
    console.error('verify-evolution-types: tsc failed to start: ' + run.error.message)
    process.exit(2)
  }
  const raw = `${run.stdout ?? ''}\n${run.stderr ?? ''}`
  const errorLines = raw.split(/\r?\n/).filter(line => /error TS\d+:/.test(line))
  const diagnostics = raw
    .split(/\r?\n/)
    .map(line => /^(.+?)\((\d+),(\d+)\): error (TS\d+):/.exec(line))
    .filter(Boolean)
    .map(match => {
      const file = match[1].replace(/\\/g, '/')
      const repo = REPO_ROOT.replace(/\\/g, '/')
      const rel = file.startsWith(repo + '/') ? file.slice(repo.length + 1) : file
      return `${rel}(${match[2]},${match[3]}): ${match[4]}`
    })
  if (errorLines.length !== diagnostics.length) {
    console.error('verify-evolution-types: tsc reported ' + String(errorLines.length - diagnostics.length) + ' error line(s) without a file position (config/extends failure):')
    for (const line of errorLines.filter(line => !/^\(?\.?\.?\/?.+?\(\d+,\d+\): error/.test(line)).slice(0, 5)) console.error('  - ' + line)
    const tsconfig = join(REPO_ROOT, 'tsconfig.base.json')
    console.error('verify-evolution-types: cannot decide — check ' + tsconfig + ' exists and typeRoots resolve')
    process.exit(2)
  }
  const current = [...new Set(diagnostics)].sort()
  const finish = (code) => {
    rmSync(tmp, { recursive: true, force: true })
    rmSync(config, { force: true })
    process.exit(code)
  }
  if (WRITE) {
    writeFileSync(BASELINE, JSON.stringify({ generatedAt: new Date().toISOString(), diagnostics: current }, null, 2) + '\n')
    console.log(`verify-evolution-types: wrote ${current.length} diagnostic key(s) to ${relative(process.cwd(), BASELINE)}`)
    finish(0)
  }
  if (!existsSync(BASELINE)) {
    console.error('verify-evolution-types: baseline missing — run with --write-baseline once and commit the result')
    finish(2)
  }
  const baseline = new Set(JSON.parse(readFileSync(BASELINE, 'utf8')).diagnostics ?? [])
  const added = current.filter(key => !baseline.has(key))
  if (current.length === 0 && added.length === 0) {
    console.log('verify-evolution-types: OK — 0 diagnostics')
    finish(0)
  }
  if (added.length > 0) {
    console.error(`verify-evolution-types: ${added.length} NEW diagnostic(s) over the ${baseline.size}-entry baseline:`)
    for (const line of added.slice(0, 25)) console.error('  - ' + line)
    finish(1)
  }
  console.log(`verify-evolution-types: OK — ${current.length} ratcheted diagnostic(s), none new (baseline ${baseline.size})`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
  rmSync(config, { force: true })
}
