#!/usr/bin/env node
/**
 * B0 baseline: derive the family capability matrix from package manifests,
 * source/test counts and the generated bundle roster. The output is a
 * machine-readable snapshot; capability ownership/status stays human-reviewed
 * in family-capability-matrix.md until the B0 review marks it.
 *
 * Usage:
 *   node packages/scripts/family-capability-matrix.mjs [--write]
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const packagesRoot = join(root, 'packages')
const output = join(root, 'docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/family-capability-matrix.json')
const FAMILY_NAMES = new Set([
  'evolution-activity', 'evolution-agent', 'evolution-all', 'evolution-approval',
  'evolution-client-kit', 'evolution-commands', 'evolution-core', 'evolution-curator',
  'evolution-host', 'evolution-maintenance', 'evolution-merge', 'evolution-merge-engine',
  'evolution-merge-ui', 'evolution-platform', 'evolution-review', 'evolution-skill-discovery',
  'evolution-skill-health', 'evolution-ui', 'memory', 'tool-skill-manage',
])

function filesUnder(dir, predicate) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(path, predicate) : (predicate(path) ? [path] : [])
  })
}

function lineCount(paths) {
  return paths.reduce((sum, path) => sum + readFileSync(path, 'utf8').split('\n').length - 1, 0)
}

function rowForms() {
  const roster = JSON.parse(readFileSync(join(packagesRoot, 'scripts/bundle-rows.json'), 'utf8'))
  const forms = new Map()
  const rows = []
  for (const row of roster.rows) {
    const text = row.body.join('\n')
    const specs = [...text.matchAll(/name:\s*'([^']+)'/g)].map(match => match[1])
    const matched = []
    for (const name of FAMILY_NAMES) {
      const manifest = JSON.parse(readFileSync(join(packagesRoot, name, 'package.json'), 'utf8'))
      if (!specs.some(spec => spec === manifest.name || spec.startsWith(manifest.name + '/'))) continue
      const set = forms.get(name) ?? new Set()
      for (const form of row.forms) set.add(form)
      forms.set(name, set)
      matched.push(name)
    }
    rows.push({ id: row.id, group: row.group, forms: row.forms, packages: matched })
  }
  return { forms: Object.fromEntries([...forms].map(([name, set]) => [name, [...set].sort()])), rows }
}

const roster = rowForms()
const forms = roster.forms
const matrix = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  baseline: {
    repositoryVersion: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version,
    platformLine: JSON.parse(readFileSync(join(root, 'platform-line.json'), 'utf8')).version,
    packageCount: FAMILY_NAMES.size,
  },
  bundleRows: roster.rows,
  packages: [],
}

for (const name of [...FAMILY_NAMES].sort()) {
  const packageDir = join(packagesRoot, name)
  const manifestPath = join(packageDir, 'package.json')
  if (!existsSync(manifestPath)) continue
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const source = filesUnder(join(packageDir, 'src'), path => path.endsWith('.ts') || path.endsWith('.tsx'))
  const tests = filesUnder(join(packageDir, 'tests'), path => path.endsWith('.spec.ts') || path.endsWith('.spec.tsx'))
  matrix.packages.push({
    dir: name,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    installForms: forms[name] ?? [],
    bundleRows: roster.rows.filter(row => row.packages.includes(name)).map(row => ({ id: row.id, forms: row.forms })),
    dsh: Object.keys(manifest.dsh ?? {}).sort(),
    exports: Object.keys(manifest.exports ?? {}).sort(),
    source: { files: source.length, lines: lineCount(source) },
    tests: { files: tests.length, lines: lineCount(tests) },
  })
}

const text = JSON.stringify(matrix, null, 2) + '\n'
if (process.argv.includes('--write')) {
  writeFileSync(output, text)
  console.log(`wrote ${output}`)
} else {
  process.stdout.write(text)
}
