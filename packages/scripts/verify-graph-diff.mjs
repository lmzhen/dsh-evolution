#!/usr/bin/env node
/**
 * C4 graph diff + ADR-lite trigger.
 *
 * Compares the current C1 capability graph with a base git revision. Any
 * capability/event/policy edge change must be accompanied by a decisions/*.md
 * entry (one page: context, choice, boundary, rollback). This replaces the
 * "remember to re-audit" process with a mechanical diff.
 *
 * usage: verify-graph-diff.mjs <base-rev> [--json]
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const root = join(HERE, '..', '..')
const base = process.argv[2]
if (base === undefined) {
  console.error('verify-graph-diff: usage: <base-rev> [--json]')
  process.exit(2)
}
const relGraph = 'packages/scripts/capability-graph.json'
const currentPath = join(root, relGraph)
if (!existsSync(currentPath)) { console.error('verify-graph-diff: missing ' + currentPath); process.exit(2) }
let baseGraph
let baseHasGraph = true
try {
  baseGraph = JSON.parse(execFileSync('git', ['show', base + ':' + relGraph], { cwd: root, encoding: 'utf8' }))
} catch (error) {
  // A base before C1 has no graph; treat it as an empty edge set and let the
  // decisions requirement prove the introduction was recorded.
  baseHasGraph = false
  baseGraph = { packages: [] }
  console.error('verify-graph-diff: no capability graph at ' + base + '; comparing against an empty graph')
}
const current = JSON.parse(readFileSync(currentPath, 'utf8'))
const edgeSet = (graph) => {
  const set = new Set()
  for (const pkg of graph.packages ?? []) {
    for (const [rowId, entry] of Object.entries(pkg.entries ?? {})) {
      const row = pkg.dir + '/' + rowId
      for (const service of entry.requires ?? []) set.add('requires:' + row + ':' + service)
      for (const [service, policy] of Object.entries(entry.optional ?? {})) set.add('optional:' + row + ':' + service + ':' + policy.policy)
      for (const service of entry.provides ?? []) set.add('provides:' + row + ':' + service)
      for (const [event, contract] of Object.entries(entry.consumes ?? {})) set.add('consumes:' + row + ':' + event + ':' + contract.mode + ':' + contract.policy)
      for (const event of entry.emits ?? []) set.add('emits:' + row + ':' + event)
    }
    for (const [entryId, entry] of Object.entries(pkg.clientEntries ?? {})) {
      for (const seat of entry.requires ?? []) set.add('seat:' + pkg.dir + '/' + entryId + ':' + seat)
      for (const seat of Object.keys(entry.optional ?? {})) set.add('seat-optional:' + pkg.dir + '/' + entryId + ':' + seat)
    }
  }
  return set
}
const before = edgeSet(baseGraph)
const after = edgeSet(current)
const added = [...after].filter(edge => !before.has(edge)).sort()
const removed = [...before].filter(edge => !after.has(edge)).sort()
const decisionsDir = join(root, 'decisions')
const decisions = existsSync(decisionsDir) ? readdirSync(decisionsDir).filter(name => name.endsWith('.md')).sort() : []
// A pre-existing ADR file does not cover a NEW edge change: require a decision
// file added or modified between the base revision and HEAD, with real content.
let changedDecisions = []
try {
  changedDecisions = execFileSync('git', ['diff', '--name-only', base, '--', 'decisions'], { cwd: root, encoding: 'utf8' })
    .split(/\r?\n/).filter(name => name.endsWith('.md'))
} catch { changedDecisions = [] }
const substantial = changedDecisions.filter(name => {
  try { return readFileSync(join(root, name), 'utf8').trim().length >= 200 } catch { return false }
})
const changed = added.length + removed.length > 0
const json = process.argv.includes('--json')
if (json) console.log(JSON.stringify({ base, added, removed, decisions, changedDecisions, substantial, changed }, null, 2))
else {
  console.log('verify-graph-diff: base ' + base + ' → HEAD, ' + added.length + ' added / ' + removed.length + ' removed edge(s)')
  for (const edge of added) console.log('  + ' + edge)
  for (const edge of removed) console.log('  - ' + edge)
  console.log('  decisions: ' + (decisions.length === 0 ? 'none' : decisions.join(', ')))
}
if (changed && substantial.length === 0) {
  console.error('verify-graph-diff: capability edges changed but no decisions/*.md was added or modified since ' + base + ' (a pre-existing ADR does not cover a new change)')
  process.exit(1)
}
