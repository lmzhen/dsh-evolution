#!/usr/bin/env node
/**
 * C4 executable release-evidence binder.
 *
 * Binds the packed dist to an exact git tag/commit and a host S1-S4 reading.
 * It never invents readings: without --host-readings it exits 2 (cannot decide),
 * and every spike must carry the tag's commit and the family version.
 *
 * usage: evidence.mjs --dist <dir> --version <v> --commit <sha> --tag <v...> --out <json>
 *        [--host-readings <json>]
 */
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const argv = process.argv.slice(2)
const value = (name) => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : undefined }
const dist = value('--dist')
const version = (value('--version') ?? '').replace(/^v/, '')
const commit = value('--commit')
const tag = value('--tag')
const out = value('--out')
if (dist === undefined || version === '' || commit === undefined || tag === undefined || out === undefined) {
  console.error('evidence: usage: --dist <dir> --version <v> --commit <sha> --tag <v...> --out <json> [--host-readings <json>]')
  process.exit(2)
}
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const tagTree = execFileSync('git', ['rev-parse', '--verify', tag + '^{commit}'], { cwd: root, encoding: 'utf8' }).trim()
if (commit !== tagTree) {
  console.error('evidence: --commit (' + commit + ') != ' + tag + '^{} (' + tagTree + ')')
  process.exit(1)
}
const distDir = resolve(dist)
if (!existsSync(distDir)) { console.error('evidence: missing dist ' + distDir + ' (cannot decide)'); process.exit(2) }
const tarballs = readdirSync(distDir).filter(name => name.endsWith('.tgz')).sort()
if (tarballs.length === 0) { console.error('evidence: no .tgz under ' + distDir + ' (cannot decide)'); process.exit(2) }
const distFiles = tarballs.map(name => {
  const bytes = readFileSync(join(distDir, name))
  return { name, bytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') }
})
const readingsPath = value('--host-readings')
if (readingsPath === undefined) {
  console.error('evidence: --host-readings is required; the binder does not invent S1-S4 (cannot decide)')
  process.exit(2)
}
let readings
try { readings = JSON.parse(readFileSync(resolve(readingsPath), 'utf8')) } catch (error) {
  console.error('evidence: unreadable host readings (' + (error instanceof Error ? error.message : String(error)) + ') (cannot decide)')
  process.exit(2)
}
const spikes = Array.isArray(readings.spikes) ? readings.spikes : []
const wanted = new Set(['S1', 'S2', 'S3', 'S4'])
const problems = []
for (const spike of spikes) {
  wanted.delete(spike?.spike)
  if (spike?.verdict !== 'pass') problems.push(spike?.spike + ': verdict is not pass')
  if (spike?.commit !== commit) problems.push(spike?.spike + ': commit does not equal the tag tree')
  if (spike?.familyVersion !== version) problems.push(spike?.spike + ': familyVersion does not equal ' + version)
  if (spike?.artifactSha256 !== distFiles[0].sha256) problems.push(spike?.spike + ': artifactSha256 does not match the packed dist')
}
for (const missing of wanted) problems.push('missing spike ' + missing)
if (problems.length > 0) {
  console.error('evidence: ' + problems.length + ' problem(s)')
  for (const problem of problems) console.error('  - ' + problem)
  process.exit(1)
}
const evidence = {
  schemaVersion: 1,
  version,
  commit,
  tag,
  generatedAt: new Date().toISOString(),
  dist: { files: distFiles },
  spikes,
}
writeFileSync(resolve(out), JSON.stringify(evidence, null, 2) + '\n')
console.log('evidence: wrote ' + resolve(out) + ' (' + distFiles.length + ' tarball(s), 4 spikes, tag ' + tag + ')')
