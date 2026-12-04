#!/usr/bin/env node
/**
 * Generate packages/PARAMETERS.md from the parameter registry (G1/S1.2).
 *
 * The registry is the single source; this document is a build product, so a
 * hand edit is drift by definition and verify-param-registry.mjs reports it.
 * Deterministic: the same registry always renders the same bytes, which is what
 * makes '--check' a useful gate.
 *
 * Usage: node gen-param-docs.mjs <evolution-root> [--check]
 *   --check  verify the document is current instead of writing it
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { parseCli } from './lib-cli.mjs'
import { docsPath, readRegistry, registryViolations, renderParamDocs } from './lib-param-registry.mjs'

const cli = parseCli({
  name: 'gen-param-docs',
  usage: 'gen-param-docs.mjs <evolution-root> [--check]',
  flags: { '--check': 'boolean' },
  root: { default: 'packages' },
})
const root = cli.root
const check = cli.flags.check

let registry
try {
  registry = readRegistry(root)
} catch (error) {
  console.error('gen-param-docs: cannot read the registry under ' + root + ' — ' + String(error.message))
  process.exit(2)
}
const violations = registryViolations(registry, root)
const document = renderParamDocs(registry, violations)
const target = docsPath(root)
const previous = existsSync(target) ? readFileSync(target, 'utf8') : null
const summary = registry.entries.length + ' entries, ' + violations.notes.length + ' canonical id(s) pending'

if (previous === document) {
  console.log('gen-param-docs: up to date — ' + summary)
  process.exit(0)
}
if (check) {
  console.error('gen-param-docs: STALE — ' + target + ' differs from the registry (' + summary + '); rerun without --check')
  process.exit(1)
}
mkdirSync(dirname(target), { recursive: true })
writeFileSync(target, document, 'utf8')
console.log('gen-param-docs: wrote ' + target + ' (' + summary + ')')
