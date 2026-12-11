#!/usr/bin/env node
/**
 * C4 review receipt validator.
 *
 * A review is evidence only when it names the exact tag tree:
 *   { tree, tag, verdict: 'pass'|'conditional'|'fail', findings: [{severity:'P0'|'P1'|'P2', ...}] }
 * This script resolves the tag with git and refuses a receipt whose tree does
 * not equal tag^{}. A pass receipt with an open P0/P1 finding is a contradiction.
 *
 * usage: verify-review-receipt.mjs <review.json> [--tag <v...>] [--commit <sha>]
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const root = join(HERE, '..', '..')
const argv = process.argv.slice(2)
const value = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
const file = argv.find((arg, index) => !arg.startsWith('--') && argv[index - 1] !== '--tag' && argv[index - 1] !== '--commit')
if (file === undefined) { console.error('verify-review-receipt: usage: <review.json> [--tag <v...>] [--commit <sha>]'); process.exit(2) }
const receiptPath = file.startsWith('/') || /^[A-Za-z]:/.test(file) ? file : join(process.cwd(), file)
if (!existsSync(receiptPath)) { console.error('verify-review-receipt: no receipt at ' + receiptPath); process.exit(2) }
let receipt
try { receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) } catch (error) {
  console.error('verify-review-receipt: unreadable receipt (' + (error instanceof Error ? error.message : String(error)) + ')')
  process.exit(2)
}
const tag = value('--tag') ?? receipt.tag
if (typeof tag !== 'string' || tag === '') { console.error('verify-review-receipt: receipt has no tag'); process.exit(2) }
let tagTree
try { tagTree = execFileSync('git', ['rev-parse', '--verify', tag + '^{commit}'], { cwd: root, encoding: 'utf8' }).trim() } catch (error) {
  console.error('verify-review-receipt: cannot resolve tag ' + tag + ' (' + (error instanceof Error ? error.message : String(error)) + ') (cannot decide)')
  process.exit(2)
}
const commit = value('--commit') ?? receipt.tree
if (typeof commit !== 'string' || commit === '') { console.error('verify-review-receipt: receipt has no tree'); process.exit(2) }
const problems = []
if (tagTree !== commit) problems.push('receipt.tree (' + commit + ') != ' + tag + '^{} (' + tagTree + ')')
if (!['pass', 'conditional', 'fail'].includes(receipt.verdict)) problems.push('receipt.verdict must be pass/conditional/fail')
const findings = Array.isArray(receipt.findings) ? receipt.findings : null
if (findings === null) problems.push('receipt.findings must be an array')
else {
  const open = findings.filter(finding => finding?.severity === 'P0' || finding?.severity === 'P1')
  // The release gate only accepts a clean pass: conditional/fail are records, not
  // permission to publish, and no verdict may carry open P0/P1.
  if (receipt.verdict !== 'pass') problems.push('receipt verdict is ' + String(receipt.verdict) + ', not pass')
  if (open.length > 0) problems.push('receipt carries open P0/P1 finding(s): ' + open.map(f => f.id ?? f.severity).join(', '))
}
if (problems.length > 0) {
  console.error('verify-review-receipt: ' + problems.length + ' problem(s)')
  for (const problem of problems) console.error('  - ' + problem)
  process.exit(1)
}
console.log('verify-review-receipt: OK (' + tag + ' = ' + tagTree.slice(0, 12) + ', verdict=' + receipt.verdict + ', findings=' + findings.length + ')')
