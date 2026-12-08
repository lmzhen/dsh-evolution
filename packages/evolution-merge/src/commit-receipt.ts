/**
 * Commit receipt: the DERIVED read view of "this unit committed" (DCR-36 batch A).
 *
 * Durable owner: core's unit store — unit evidence + unit receipt + unit journal
 * (`evolution-core/src/unit-storage.ts`, `unit-journal.ts`). This module owns no
 * writer: it projects the same `CommitReceipt` shape this package used to persist
 * per unit under `merge/receipts/<parent>/<leaf>.json`, so a crash between the
 * unit write and a receipt write no longer has a half-written receipt window
 * (there is nothing left to write).
 *
 * Legacy homes (no unit index) are still readable: the old `merge/receipts/**`
 * directory is scanned read-only and a per-unit fallback fills units the unit
 * index does not know (a mixed home keeps its pre-upgrade undo history). When
 * both sources know one unit, the unit facts win. SUNSET 0.67: delete
 * `readLegacyReceipts` and `commitReceiptPath` (DCR-36 §1①).
 *
 * Field mapping (unit fact -> CommitReceipt):
 * - runId/parentRunId: unit receipt/journal/evidence `runId` — the canonical run
 *   id. The legacy per-stage `runId` (`<run>/pairs/<hash>`) was a staging address
 *   with no durable owner; consumers already compare `parentRunId ?? runId`.
 * - unitId/target/pairKey/archived/evidenceSha256/at: unit receipt when present.
 * - create/sources/validationPlan/at: unit evidence (`target.created`,
 *   `sources[].name/archived`, `validationPlan`).
 * - pairKey fallback: the plan's own formula over the evidence (same function the
 *   writer used: create-umbrella keys the two sources, every other merge keys
 *   target + first source).
 * - `degraded` is not durable in the unit store and is omitted (no consumer
 *   reads it from disk; the commit result still carries it in memory).
 */
import { join } from 'node:path'
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import {
  readUnitEvidence,
  readUnitIndex,
  readUnitJournal,
  readUnitReceipt,
  type UnitEvidenceRecord,
  type UnitIndexEntry,
} from '@deepseek-ai/dsh-evolution-core/write'
import { stagingRoot } from './staging.ts'
import { pairKey, type MergeValidationPlanRef } from './contracts.ts'
import { evidenceSha256 as unitEvidenceDigest } from './domain/evidence-hash.ts'

export interface CommitReceipt {
  readonly runId: string
  readonly parentRunId?: string
  readonly unitId: string
  readonly evidenceSha256?: string
  readonly validationPlan?: MergeValidationPlanRef
  readonly target: string
  readonly create: boolean
  readonly sources: readonly string[]
  readonly pairKey?: string
  readonly degraded?: boolean
  readonly archived: readonly string[]
  readonly at: number
}

/** Legacy per-run first write (`<run>/commit.json`), read-only since G8/P1-12. SUNSET 0.67. */
export function commitReceiptPath(home: string, runId: string): string {
  return join(stagingRoot(home, runId), 'commit.json')
}

/** The legacy durable directory whose receipts are the fallback source. SUNSET 0.67. */
function legacyReceiptRoot(home: string): string {
  return join(home, 'merge', 'receipts')
}

function parseReceipt(raw: string | null): CommitReceipt | null {
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as Partial<CommitReceipt>
    if (typeof parsed.runId !== 'string' || typeof parsed.unitId !== 'string' || typeof parsed.target !== 'string'
      || typeof parsed.create !== 'boolean' || !Array.isArray(parsed.sources) || !Array.isArray(parsed.archived) || typeof parsed.at !== 'number') {
      return null
    }
    return parsed as CommitReceipt
  } catch { return null }
}

/** The old writer's file-name formula; kept as the read-order key so derived and legacy order agree. */
function receiptOrderKey(receipt: CommitReceipt): string {
  const parent = receipt.parentRunId ?? receipt.runId
  const leaf = (receipt.runId + '-' + receipt.unitId).replace(/[^A-Za-z0-9._-]+/g, '-')
  return parent + '\u0000' + leaf
}

/**
 * The pair key the plan carried, from the evidence alone.
 * Mirrors `pairKeyOfPlan` in commit-execute: create-umbrella keys the two
 * participating sources, every other merge keys target + first source. Recovery
 * uses it to keep the pair identity after the ledger row is gone (the unit
 * receipt may predate a roll-forward settlement, but the evidence always exists).
 */
export function pairKeyOfEvidence(evidence: UnitEvidenceRecord, target: string): string | undefined {
  const sources = evidence.sources.map(source => source.name)
  const first = sources[0]
  if (first === undefined) return undefined
  const second = sources[1]
  return evidence.target.created && second !== undefined ? pairKey(first, second) : pairKey(target, first)
}

/**
 * Project one committed unit into the old receipt shape.
 * Returns null for a unit that is not a durable commit (no evidence yet, evidence
 * not `complete`, or a journal that says the unit failed/rolled back).
 */
async function projectUnit(io: EvolutionIoLike, home: string, entry: UnitIndexEntry): Promise<CommitReceipt | null> {
  const evidence = await readUnitEvidence(io, home, entry.unitId)
  if (evidence === null || evidence.state !== 'complete') return null
  const [receipt, journal] = await Promise.all([
    readUnitReceipt(io, home, entry.unitId),
    readUnitJournal(io, home, entry.unitId),
  ])
  if (journal !== null && (journal.phase === 'failed' || journal.phase === 'rolled-back')) return null
  const target = receipt?.target ?? journal?.target ?? evidence.sources[0]?.absorbedInto
  if (target === undefined) return null
  const runId = receipt?.runId ?? journal?.runId ?? evidence.runId
  const derivedPairKey = receipt?.pairKey ?? pairKeyOfEvidence(evidence, target)
  const sha = receipt?.evidenceSha256 ?? unitEvidenceDigest(evidence)
  const validationPlan = evidence.validationPlan
  const projected: CommitReceipt = {
    runId,
    evidenceSha256: sha,
    ...(validationPlan === undefined ? {} : { validationPlan }),
    unitId: evidence.unitId,
    target,
    create: evidence.target.created,
    sources: evidence.sources.map(source => source.name),
    ...(derivedPairKey === undefined ? {} : { pairKey: derivedPairKey }),
    archived: evidence.sources.filter(source => source.archived).map(source => source.name),
    at: receipt?.at ?? evidence.at,
    // The old durable writer always stamped the parent run (equal to runId for a
    // root run); the canonical run id IS that parent, so keep the field present.
    parentRunId: runId,
  }
  return projected
}

/** Scan the legacy `merge/receipts/**` directory (read-only). SUNSET 0.67. */
async function readLegacyReceipts(io: EvolutionIoLike, home: string): Promise<CommitReceipt[]> {
  const root = legacyReceiptRoot(home)
  const out: CommitReceipt[] = []
  let runs: string[]
  try { runs = await io.list(root) } catch { return out }
  for (const run of runs.sort()) {
    const dir = join(root, run)
    let files: string[]
    try { files = await io.list(dir) } catch { continue }
    for (const file of files.sort()) {
      if (!file.endsWith('.json')) continue
      const receipt = parseReceipt(await io.readText(join(dir, file)))
      if (receipt !== null) out.push(receipt)
    }
  }
  return out
}

/**
 * Every committed unit as a `CommitReceipt`.
 *
 * Source priority: unit index (derived) > legacy files. A unit the legacy
 * directory knows but the unit index does not (a pre-upgrade commit in a mixed
 * home) is still returned, so old homes keep undo/history. A corrupt or missing
 * unit index falls back to the legacy scan.
 *
 * Order: the legacy directory scan order re-derived from the receipt identity
 * (`parent dir`, then the old file-name formula), so a fixture reads identically
 * from either source.
 */
export async function readCommitReceipts(io: EvolutionIoLike, home: string): Promise<readonly CommitReceipt[]> {
  let entries: UnitIndexEntry[] = []
  // An unreadable index is not an empty one, but it must not take the legacy
  // fallback down with it: the next commit rebuilds the index (upsert).
  try { entries = await readUnitIndex(io, home) } catch { entries = [] }
  const derived: CommitReceipt[] = []
  for (const entry of entries) {
    const receipt = await projectUnit(io, home, entry)
    if (receipt !== null) derived.push(receipt)
  }
  if (entries.length === 0) return (await readLegacyReceipts(io, home)).sort((a, b) => receiptOrderKey(a) < receiptOrderKey(b) ? -1 : 1)
  const byUnit = new Map<string, CommitReceipt>()
  for (const receipt of await readLegacyReceipts(io, home)) byUnit.set(receipt.unitId, receipt)
  for (const receipt of derived) byUnit.set(receipt.unitId, receipt)
  return [...byUnit.values()].sort((a, b) => receiptOrderKey(a) < receiptOrderKey(b) ? -1 : 1)
}

/**
 * One receipt for a run (canonical run id or, for legacy files, the per-run
 * directory/stage address), optionally narrowed to a target.
 */
export async function readCommitReceipt(io: EvolutionIoLike, home: string, runId: string, target?: string): Promise<CommitReceipt | null> {
  let entries: UnitIndexEntry[] = []
  try { entries = await readUnitIndex(io, home) } catch { entries = [] }
  for (const entry of entries) {
    // The unit index keys by the canonical run id (== the receipt's parentRunId).
    if (entry.runId !== runId) continue
    const receipt = await projectUnit(io, home, entry)
    if (receipt !== null && (target === undefined || receipt.target === target)) return receipt
  }
  const direct = parseReceipt(await io.readText(commitReceiptPath(home, runId)))
  if (direct !== null && (target === undefined || direct.target === target)) return direct
  for (const receipt of await readLegacyReceipts(io, home)) {
    if ((receipt.runId === runId || receipt.parentRunId === runId) && (target === undefined || receipt.target === target)) return receipt
  }
  return null
}
