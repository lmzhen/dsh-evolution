#!/usr/bin/env node
/**
 * C4 capability graph validator.
 *
 * Consumes the C1 generated graph (and bundle map); it does not parse source
 * spelling. Checks: every package has a capability contract, every required or
 * optional service has a provider (family or a platform service), the
 * package-level dependency graph is acyclic, and bundle rows point at known
 * packages. Generated freshness stays in gen-capability-graph --check.
 *
 * usage: node verify-capability-graph.mjs <root> [--check]
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2]
if (root === undefined) {
  console.error('usage: verify-capability-graph.mjs <root>')
  process.exit(2)
}
const familyRoot = existsSync(join(root, 'evolution-core')) ? root : join(root, 'packages')
const scriptsRoot = existsSync(join(root, 'scripts/capability-graph.json')) ? join(root, 'scripts') : join(root, 'packages/scripts')
const graphPath = join(scriptsRoot, 'capability-graph.json')
const mapPath = join(scriptsRoot, 'capability-bundle-map.generated.json')
if (!existsSync(graphPath)) {
  console.error('verify-capability-graph: missing ' + graphPath)
  process.exit(2)
}
const graph = JSON.parse(readFileSync(graphPath, 'utf8'))
const errors = []
const providers = new Set(graph.providers ?? [])
const platformServices = new Set(graph.platformServiceDiff?.current ?? [])
for (const pkg of graph.packages ?? []) {
  const capability = join(familyRoot, pkg.dir, 'capability.ts')
  if (!existsSync(capability)) errors.push(pkg.dir + ': package has no capability.ts')
  for (const [rowId, entry] of Object.entries(pkg.entries ?? {})) {
    for (const service of [...(entry.requires ?? []), ...Object.keys(entry.optional ?? {})]) {
      if (!providers.has(service) && !platformServices.has(service)) {
        errors.push(pkg.dir + '/' + rowId + ': service ' + service + ' has no provider (family or platform)')
      }
    }
  }
}
// Required-edge package DAG: provider package -> consumer package.
const providerPackage = new Map()
for (const pkg of graph.packages ?? []) {
  for (const entry of Object.values(pkg.entries ?? {})) {
    for (const provided of entry.provides ?? []) providerPackage.set(provided, pkg.dir)
  }
}
const edges = new Map()
for (const pkg of graph.packages ?? []) {
  const out = new Set()
  for (const entry of Object.values(pkg.entries ?? {})) {
    for (const service of entry.requires ?? []) {
      const provider = providerPackage.get(service)
      if (provider !== undefined && provider !== pkg.dir) out.add(provider)
    }
  }
  edges.set(pkg.dir, [...out])
}
const visiting = new Set()
const visited = new Set()
const walk = (node, stack) => {
  if (visiting.has(node)) { errors.push('required dependency cycle: ' + [...stack, node].join(' -> ')); return }
  if (visited.has(node)) return
  visiting.add(node)
  for (const next of edges.get(node) ?? []) walk(next, [...stack, node])
  visiting.delete(node)
  visited.add(node)
}
for (const node of edges.keys()) walk(node, [])
if (existsSync(mapPath)) {
  const map = JSON.parse(readFileSync(mapPath, 'utf8'))
  const knownPackages = new Set((graph.packages ?? []).map(pkg => pkg.dir))
  for (const row of map.rows ?? []) {
    if (row.package !== null && !knownPackages.has(row.package)) errors.push('bundle row ' + row.name + ' points at unknown package ' + row.package)
  }
}
if (errors.length > 0) {
  console.error('verify-capability-graph: ' + errors.length + ' violation(s)')
  for (const error of errors.slice(0, 40)) console.error('  - ' + error)
  process.exit(1)
}
console.log('verify-capability-graph: OK (' + (graph.packages ?? []).length + ' packages, ' + (graph.providers ?? []).length + ' providers, acyclic)')
