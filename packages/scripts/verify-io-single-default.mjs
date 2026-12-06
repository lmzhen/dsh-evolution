#!/usr/bin/env node
// B3 (2026-11-30 supersede): the family has one default IO provider.
// - io-node owns the default (family home is outside the platform fs sandbox).
// - io-platform is an optional provider and must not declare a second default.
// - io-node is a published bundle row; the retired family atomicWriteFiles writer must not come back.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import { stripComments } from './lib-source-text.mjs'

const root = process.argv[2] ?? 'packages'
const failures = []
const read = (rel) => {
  try { return readFileSync(join(root, rel), 'utf8') } catch { return null }
}

const ioNode = read('evolution-core/src/io-node.ts')
if (ioNode === null) failures.push('io-node.ts is missing')
else if (!ioNode.includes('{ default: true }')) failures.push('io-node must declare the one default provider')

const ioPlatform = read('evolution-core/src/io-platform.ts')
// io-platform was retired in 0.66; if a branch reintroduces it, it still must not declare a default.
if (ioPlatform !== null && ioPlatform.includes('{ default: true }')) failures.push('io-platform must not declare a second default')

const bundleRows = read('scripts/bundle-rows.json')
if (bundleRows === null) failures.push('bundle-rows.json is missing')
else if (!bundleRows.includes('evolution-io-node')) failures.push('bundle-rows must mount evolution-io-node (the default provider)')

const io = read('evolution-core/src/io.ts')
if (io !== null && io.includes('atomicWriteFiles')) failures.push('family atomicWriteFiles is back in io.ts')
const commands = read('evolution-commands/src/index.ts')
if (commands !== null && commands.includes('atomicWriteFiles')) failures.push('atomicWriteFiles is re-exported by commands')

const layers = JSON.parse(readFileSync(join(root, 'evolution-core', 'layers.json'), 'utf8')).layers
const layerOf = (rel) => layers.find(layer => layer.match.some(pattern => new RegExp(pattern).test(rel)))
const coreSrc = join(root, 'evolution-core', 'src')
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) { walk(path); continue }
    if (!entry.name.endsWith('.ts')) continue
    const rel = path.slice(coreSrc.length + 1).replaceAll('\\', '/')
    const text = stripComments(readFileSync(path, 'utf8'))
    const sourceLayer = layerOf(rel)
    if (sourceLayer !== undefined) {
      for (const match of text.matchAll(/import\s+(type\s+)?[^;\n]*?from\s+'(\.[^']+)'/g)) {
        if (match[1] !== undefined) continue
        const target = normalize(join(dirname(rel), match[2])).replaceAll('\\', '/')
        const targetLayer = layerOf(target)
        if (targetLayer !== undefined && sourceLayer.rank < targetLayer.rank) failures.push(rel + ' imports higher layer ' + targetLayer.name + ' (' + target + ')')
      }
    }
    if (rel.startsWith('concurrency/') || rel === 'io-platform.ts' || rel === 'authority.ts') continue
    if (/withFileLock\s*\(/.test(text)) failures.push(rel + ' calls withFileLock outside concurrency/io-platform/authority')
  }
}
try { walk(coreSrc) } catch { failures.push('evolution-core/src is unreadable') }

if (existsSync(join(root, 'evolution-merge-ui', 'src', 'client', 'fallbacks.ts'))) failures.push('merge UI still carries a static fallback table')

const hardcodedBaseline = read('scripts/hardcoded-copy-baseline.json')
const allowedCopy = hardcodedBaseline === null ? new Set() : new Set(JSON.parse(hardcodedBaseline).strings)
const scanHardcoded = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'generated' || entry.name === 'locale' || entry.name === 'tests' || entry.name === 'node_modules') continue
      scanHardcoded(path)
      continue
    }
    if (!/\.(ts|tsx)$/.test(entry.name)) continue
    const text = stripComments(readFileSync(path, 'utf8'))
    if (/^export const (zh|en|ja) = dictionaries/m.test(text)) failures.push('locale shortcut constant at ' + path.slice(root.length + 1))
    for (const match of text.matchAll(/(['"`])((?:\\\\.|(?!\\1).)*)\\1/g)) {
      if (/[\u4e00-\u9fff]/.test(match[2]) && !allowedCopy.has(match[2])) failures.push('new hard-coded human copy: ' + path.slice(root.length + 1) + ' -> ' + match[2].slice(0, 60))
    }
  }
}
for (const entry of readdirSync(root, { withFileTypes: true })) {
  if (!entry.isDirectory() || !entry.name.startsWith('evolution-')) continue
  const src = join(root, entry.name, 'src')
  if (existsSync(src)) scanHardcoded(src)
}

const barrelBaseline = read('scripts/root-barrel-baseline.json')
const barrelIndex = read('evolution-core/src/index.ts')
if (barrelBaseline === null || barrelIndex === null) failures.push('root barrel baseline or index is missing')
else {
  const allowed = new Set(JSON.parse(barrelBaseline).exports)
  for (const line of barrelIndex.split('\n').filter(line => /^export\s/.test(line))) {
    if (!allowed.has(line)) failures.push('root barrel adds export without baseline removal: ' + line)
  }
}

if (failures.length > 0) {
  console.error('verify-io-single-default: FAIL')
  for (const failure of failures) console.error('  - ' + failure)
  process.exit(1)
}
console.log('verify-io-single-default: OK')
