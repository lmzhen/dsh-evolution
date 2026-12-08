/**
 * Test-only writer for the LEGACY durable commit receipt
 * (`merge/receipts/<parent>/<leaf>.json`).
 *
 * Production has no such writer since DCR-36 batch A: the unit store (evidence +
 * unit receipt + journal) is the single durable owner and `commit-receipt.ts`
 * only derives the read view. This module survives so fixtures can build a real
 * old home (sunset 0.67) and so the derivation can be compared byte-for-byte with
 * the bytes the old producer wrote. The body is the old `writeCommitReceipt`,
 * kept verbatim (including the `parentRunId` stamp the old writer always added).
 */
import { join } from 'node:path'
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import type { CommitReceipt } from '../../src/commit-receipt.ts'

export function durableReceiptDir(home: string, parentRunId: string): string {
  return join(home, 'merge', 'receipts', parentRunId)
}

export function durableReceiptPath(home: string, parentRunId: string, stageKey: string): string {
  const leaf = stageKey.split('/').pop() ?? stageKey
  return join(durableReceiptDir(home, parentRunId), leaf + '.json')
}

/** The old durable receipt write. Fixtures/legacy homes only — never production. */
export async function writeCommitReceipt(io: EvolutionIoLike, home: string, receipt: CommitReceipt): Promise<string> {
  const parent = receipt.parentRunId ?? receipt.runId.split('/pairs/')[0] ?? receipt.runId
  // One durable file per unit: two pairs of the same run/target must not overwrite each other.
  const leaf = (receipt.runId + '-' + receipt.unitId).replace(/[^A-Za-z0-9._-]+/g, '-')
  const path = durableReceiptPath(home, parent, leaf)
  await io.writeText(path, JSON.stringify({ ...receipt, parentRunId: parent }, null, 2) + '\n')
  return path
}
