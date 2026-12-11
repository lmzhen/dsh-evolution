#!/usr/bin/env node
/**
 * C4 tag-time evidence binding (G6 review P0).
 *
 * The evidence must be measured at a commit that exists BEFORE the tag, so a
 * receipt/readings file cannot name the tag's own tree (a content-addressed
 * fixed point is impossible). This script binds the tag to the measured commit
 * instead:
 *
 *   - tag is peeled to its commit (`tag^{commit}`);
 *   - receipt.tree and every reading.commit must equal the measured commit;
 *   - the measured commit must be an ancestor of the tag;
 *   - the only family-path differences between measured and tag are the
 *     evidence files themselves.
 *
 * usage: verify-tag-evidence.mjs --tag vX --receipt <json> --readings <json> --dist <dir> --out <json> [--repo-root <dir>]
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const argv = process.argv.slice(2)
const value = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
const tag = value('--tag')
const receiptPath = value('--receipt')
const readingsPath = value('--readings')
const dist = value('--dist')
const out = value('--out')
const repoRoot = value('--repo-root')
if (tag === undefined || receiptPath === undefined || readingsPath === undefined || dist === undefined || out === undefined) {
  console.error('verify-tag-evidence: usage: --tag <v...> --receipt <json> --readings <json> --dist <dir> --out <json>')
  process.exit(2)
}
const root = repoRoot === undefined ? join(dirname(fileURLToPath(import.meta.url)), '..', '..') : resolve(repoRoot)
const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const tagCommit = git(['rev-parse', '--verify', tag + '^{commit}'])
for (const [label, file] of [['receipt', receiptPath], ['readings', readingsPath]]) {
  if (!existsSync(resolve(file))) { console.error('verify-tag-evidence: missing ' + label + ' ' + resolve(file) + ' (cannot decide)'); process.exit(2) }
}
let receipt
let readings
try { receipt = JSON.parse(readFileSync(resolve(receiptPath), 'utf8')) } catch (error) { console.error('verify-tag-evidence: unreadable receipt (' + String(error) + ')'); process.exit(2) }
try { readings = JSON.parse(readFileSync(resolve(readingsPath), 'utf8')) } catch (error) { console.error('verify-tag-evidence: unreadable readings (' + String(error) + ')'); process.exit(2) }
const measured = typeof receipt.tree === 'string' ? git(['rev-parse', '--verify', receipt.tree + '^{commit}']) : ''
const problems = []
if (measured === '') problems.push('receipt.tree is not a resolvable commit')
if (receipt.verdict !== 'pass') problems.push('review verdict is ' + String(receipt.verdict) + ', not pass')
if (typeof receipt.tag === 'string' && receipt.tag !== tag) problems.push('receipt.tag (' + receipt.tag + ') != ' + tag)
const open = (Array.isArray(receipt.findings) ? receipt.findings : []).filter(item => item?.severity === 'P0' || item?.severity === 'P1')
if (!Array.isArray(receipt.findings)) problems.push('receipt.findings must be an array')
if (open.length > 0) problems.push('pass receipt carries open P0/P1: ' + open.map(item => item.id ?? item.severity).join(', '))
if (measured !== '' && tagCommit !== '') {
  try { git(['merge-base', '--is-ancestor', measured, tagCommit]) } catch { problems.push('measured commit ' + measured.slice(0, 12) + ' is not an ancestor of the tag commit') }
  // Evidence files may differ only in themselves; family sources must be identical.
  const changed = git(['diff', '--name-only', measured, tagCommit, '--', 'packages/evolution-*', 'packages/scripts', 'package.json', 'platform-line.json']).split(/\r?\n/).filter(Boolean)
  const allowed = new Set(['packages/scripts/review-receipt.json', 'packages/scripts/host-readings.json', 'packages/scripts/release-evidence-rehearsal.json'])
  for (const file of changed) if (!allowed.has(file)) problems.push('family source changed between the measured commit and the tag: ' + file)
}
const distDir = resolve(dist)
if (!existsSync(distDir)) problems.push('missing dist ' + distDir)
const distShas = new Set()
if (existsSync(distDir)) {
  for (const name of readdirSync(distDir).filter(entry => entry.endsWith('.tgz')).sort()) {
    distShas.add(createHash('sha256').update(readFileSync(join(distDir, name))).digest('hex'))
  }
  if (distShas.size === 0) problems.push('no .tgz under ' + distDir)
}
const spikes = Array.isArray(readings.spikes) ? readings.spikes : []
const wanted = new Set(['S1', 'S2', 'S3', 'S4'])
for (const spike of spikes) {
  wanted.delete(spike?.spike)
  if (spike?.verdict !== 'pass') problems.push(spike?.spike + ': verdict is not pass')
  if (spike?.commit !== measured) problems.push(spike?.spike + ': commit does not equal the measured commit')
  if (!distShas.has(spike?.artifactSha256)) problems.push(spike?.spike + ': artifactSha256 is not one of the packed dist tarballs')
  if (typeof spike?.familyVersion !== 'string' || spike.familyVersion === '') problems.push(spike?.spike + ': familyVersion missing')
  else if (spike.familyVersion !== tag.replace(/^v/, '')) problems.push(spike?.spike + ': familyVersion ' + spike.familyVersion + ' != release ' + tag.replace(/^v/, ''))
}
for (const missing of wanted) problems.push('missing spike ' + missing)
if (problems.length > 0) {
  console.error('verify-tag-evidence: ' + problems.length + ' problem(s)')
  for (const problem of problems) console.error('  - ' + problem)
  process.exit(1)
}
writeFileSync(resolve(out), JSON.stringify({ schemaVersion: 1, tag, tagCommit, measured, spikes: spikes.length, receipt: resolve(receiptPath), readings: resolve(readingsPath), dist: [...distShas] }, null, 2) + '\n')
console.log('verify-tag-evidence: OK (' + tag + ' -> ' + tagCommit.slice(0, 12) + ', measured ' + measured.slice(0, 12) + ', 4 spikes)')
