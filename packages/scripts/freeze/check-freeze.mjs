#!/usr/bin/env node
// Freeze gate for the 0.70.1 user-visible shell. Fails on any byte change to a frozen asset
// unless the path is listed in an explicit DCR-approved diff file (--allowed path).
import { createHash } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(process.argv[2] ?? join(import.meta.dirname, '../../..'))
const ledgers = JSON.parse(readFileSync(join(import.meta.dirname, 'ledgers.json'), 'utf8'))
const scope = ledgers.scope
const allowed = new Set()
for (const path of ledgers.allowedPaths?.paths ?? []) allowed.add(path)
for (let i = 3; i < process.argv.length; i += 1) {
  if (process.argv[i] === '--allowed' && process.argv[i + 1]) { allowed.add(process.argv[i + 1]); i += 1 }
}
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const changed = []
const missing = []
const approved = []
let checked = 0
for (const [path, expected] of Object.entries(scope.files)) {
  checked += 1
  const full = join(root, path)
  if (!existsSync(full)) {
    if (allowed.has(path)) approved.push({ path, category: expected.category, retired: true })
    else missing.push({ path, category: expected.category })
    continue
  }
  const actual = sha256(readFileSync(full))
  if (actual !== expected.sha256) {
    if (allowed.has(path)) approved.push({ path, category: expected.category })
    else changed.push({ path, category: expected.category })
  }
}
const report = { root, version: scope.version, commit: scope.commit, checked, changed, missing, approved }
console.log(JSON.stringify(report, null, 2))
if (changed.length > 0 || missing.length > 0) process.exit(1)
