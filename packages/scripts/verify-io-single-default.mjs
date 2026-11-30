#!/usr/bin/env node
// B3: the family has one default IO provider and one atomic-write story.
// - io-platform owns the default; io-node must not declare one.
// - io-node is not a published bundle row.
// - the retired family atomicWriteFiles writer must not come back.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2] ?? 'packages'
const failures = []
const read = (rel) => {
  try { return readFileSync(join(root, rel), 'utf8') } catch { return null }
}

const ioNode = read('evolution-core/src/io-node.ts')
if (ioNode === null) failures.push('io-node.ts is missing')
else if (ioNode.includes('{ default: true }')) failures.push('io-node still declares { default: true }')

const ioPlatform = read('evolution-core/src/io-platform.ts')
if (ioPlatform === null) failures.push('io-platform.ts is missing')
else if (!ioPlatform.includes('{ default: true }')) failures.push('io-platform lost its { default: true }')

const bundleRows = read('scripts/bundle-rows.json')
if (bundleRows === null) failures.push('bundle-rows.json is missing')
else if (bundleRows.includes('evolution-io-node')) failures.push('bundle-rows still mounts evolution-io-node')

const io = read('evolution-core/src/io.ts')
if (io !== null && io.includes('atomicWriteFiles')) failures.push('family atomicWriteFiles is back in io.ts')
const commands = read('evolution-commands/src/index.ts')
if (commands !== null && commands.includes('atomicWriteFiles')) failures.push('atomicWriteFiles is re-exported by commands')

if (failures.length > 0) {
  console.error('verify-io-single-default: FAIL')
  for (const failure of failures) console.error('  - ' + failure)
  process.exit(1)
}
console.log('verify-io-single-default: OK')
