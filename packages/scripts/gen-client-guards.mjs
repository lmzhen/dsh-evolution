#!/usr/bin/env node
/**
 * G7.1 (audit A8): the plain-object predicate reaches the CLIENT halves through a generated copy.
 *
 * The client bundles cannot import core — packages/scripts/build-client.mjs:77 externalizes every
 * @deepseek-ai/* specifier — so a shared pure function has to be SOURCED from the host module and
 * emitted into each half. This is that emitter: evolution-core/src/guards.ts is the one author, and
 * the two client copies are derived from it. --check fails on a hand edit.
 *
 * Usage: node packages/scripts/gen-client-guards.mjs <evolution-root> [--check]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseCli } from './lib-cli.mjs'

const cli = parseCli({
  name: 'gen-client-guards',
  usage: 'gen-client-guards.mjs <evolution-root> [--check]',
  flags: { '--check': 'boolean' },
  root: { default: 'packages' },
})
const root = cli.root
const check = cli.flags.check

const SOURCE = join(root, 'evolution-core/src/guards.ts')
const TARGETS = [
  join(root, 'evolution-ui/src/panels/settings/guards.ts'),
  join(root, 'evolution-ui/src/panels/history/client/guards.ts'),
]
const NL = String.fromCharCode(10)
const source = readFileSync(SOURCE, 'utf8')
const stripped = source
  .replace(/^\/\*\*[\s\S]*?\*\//, '')
  .replace(/^import .*$/gm, '')
  .trim()
const body = [
  '// GENERATED FILE -- do not edit. Source: evolution-core/src/guards.ts',
  '// Regenerate with: node packages/scripts/gen-client-guards.mjs <evolution-root>',
  '// (G7.1/A8: the client bundles externalize @deepseek-ai/*, so the shared predicate is EMITTED here.)',
  '',
  stripped,
  '',
].join(NL)

let stale = 0
for (const target of TARGETS) {
  let current = null
  try { current = readFileSync(target, 'utf8') } catch { current = null }
  if (check) {
    if (current !== body) { console.error('gen-client-guards: ' + target + ' is STALE (rerun without --check)'); stale += 1 }
    continue
  }
  writeFileSync(target, body)
  console.log('gen-client-guards: wrote ' + target)
}
if (check) {
  if (stale > 0) process.exit(1)
  console.log('gen-client-guards: OK — ' + TARGETS.length + ' client copies match ' + SOURCE)
}
