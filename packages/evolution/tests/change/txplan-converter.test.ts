import assert from 'node:assert/strict'
import test from 'node:test'
import { txPlanBlobs, txPlanToChangeSet } from '../../src/change/legacy-txplan.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import type { TxPlan } from '../../src/kernel/plan.ts'

const text = '# Memory\n\nhello\n'
const hash = sha256Hex(text)
const plan: TxPlan = {
  kind: 'memory.write', actor: { type: 'system' }, title: 'memory write', rationale: 'batch', baseRevision: 3,
  inputs: [{ resource: 'memory:MEMORY.md', hash: null, paths: ['memory/MEMORY.md'] }],
  ops: [
    { op: 'write', path: 'memory/MEMORY.md', pathKind: 'memory', content: { hash, kind: 'memory', text }, expectedBefore: null },
    { op: 'delete', path: 'memory/OLD.md', pathKind: 'memory', expectedBefore: 'a'.repeat(64) },
  ],
  events: [], preview: { files: [] }, policy: { requiresApproval: false },
}

test('txPlan conversion maps write/delete and extracts content blobs', () => {
  assert.deepEqual(txPlanToChangeSet(plan), {
    base: 3, intent: 'memory.write',
    changes: [{ op: 'put', path: 'memory/MEMORY.md', blob: hash }, { op: 'delete', path: 'memory/OLD.md' }],
    summary: 'memory write', reason: 'batch',
  })
  assert.deepEqual(txPlanBlobs(plan), [{ blob: hash, bytes: new Uint8Array(Buffer.from(text, 'utf8')) }])
})
