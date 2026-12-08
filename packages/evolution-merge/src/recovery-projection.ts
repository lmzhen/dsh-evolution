/** Post-recovery projection: evidence -> report -> row remove -> stage drop -> settle/meta. */
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import type { UnitEvidenceRecord } from '@deepseek-ai/dsh-evolution-core/write'
import { readUnitReceipt } from '@deepseek-ai/dsh-evolution-core/write'
import { pairKeyOfEvidence, readCommitReceipts } from './commit-receipt.ts'
import { mergeReportPath, readMergeReport, writeMergeReport } from './report.ts'
import { pairLedger, readPairLedgerV4 } from './domain/pair-ledger.ts'
import { readAllStages, readStageTree, writeStageIndex } from './domain/stage-aggregate.ts'
import { dropStage } from './domain/stage-aggregate.ts'
import { readRunMeta, writeRunMeta } from './domain/run-coordinator.ts'
import { evidenceSha256 } from './domain/evidence-hash.ts'
import type { MergeReport } from './contracts.ts'

export interface ProjectionResult { readonly ok: boolean; readonly action: string; readonly message?: string; readonly reportPath?: string }
export async function projectRecoveredUnit(options: {
  readonly io: EvolutionIoLike
  readonly home: string
  readonly runId: string
  readonly unitId: string
  readonly evidence: UnitEvidenceRecord
  /** Authoritative identity from the unit journal; never inferred from skill bytes. */
  readonly unitTarget?: string
  readonly unitPairKey?: string
  readonly now: () => number
  /** Branch D: the unit committed, but the run was interrupted by process death. */
  readonly interrupted?: boolean
  readonly runs?: {
    settle(id: string, outcome: { state: 'succeeded' | 'failed' | 'cancelled' | 'interrupted'; resultRef?: string; failure?: string }): Promise<void>
    /** Controlled orphan upgrade: lets a committed unit turn failed(orphan) back into succeeded. */
    settleRecovered?(id: string, outcome: { state: 'succeeded' | 'failed' | 'cancelled' | 'interrupted'; resultRef?: string; failure?: string }): Promise<boolean>
  }
  readonly onPhase?: (phase: string) => void | Promise<void>
}): Promise<ProjectionResult> {
  const evidenceSha = evidenceSha256(options.evidence)
  const receipts = await readCommitReceipts(options.io, options.home)
  const receipt = receipts.find(item => item.unitId === options.unitId)
  // The unit receipt (written at commit) is the one that carries pairKey; the
  // commit receipt is written by this projection and may not exist yet.
  const unitReceipt = await readUnitReceipt(options.io, options.home, options.unitId)
  const pairKeyHint = unitReceipt?.pairKey
  let ledger: Awaited<ReturnType<typeof readPairLedgerV4>>
  try {
    ledger = await readPairLedgerV4(options.io, options.home)
  } catch (error) {
    // A broken ledger is not an empty ledger: recovering without it would
    // delete a guessed row and write a synthetic identity (P2-10).
    return { ok: false, action: 'ledger-unreadable', message: 'recovery cannot read the pair ledger: ' + (error instanceof Error ? error.message : String(error)) }
  }
  // A missing ledger is a legitimate first recovery (no rows yet); only a
  // READ failure blocks. Do not conflate absent with unreadable.
  const candidates = ledger === null ? [] : ledger.rows.filter(item => item.runId === options.runId && (item.state === 'fuse' || item.state === 'approved'))
  // M2-03: an exact pairKey on the unit receipt is authoritative. A legacy
  // receipt without pairKey may only use a UNIQUE row for the run; multiple
  // rows are ambiguous and must block instead of deleting the wrong one.
  // A receipt WITH a hint that matches no row is the same ambiguity: one
  // candidate can be adopted (older create-umbrella receipts carried
  // pairKey(target, a)), multiple candidates must block.
  if (pairKeyHint === undefined && candidates.length > 1) {
    return { ok: false, action: 'pair-ambiguous', message: 'recovery cannot identify the pair for run ' + options.runId + '; receipt has no pairKey and ' + String(candidates.length) + ' rows match' }
  }
  const exact = pairKeyHint !== undefined ? candidates.find(item => item.pairKey === pairKeyHint) : undefined
  const row = exact ?? (candidates.length === 1 ? candidates[0] : undefined)
  if (row === undefined && pairKeyHint !== undefined) {
    return { ok: false, action: 'pair-key-mismatch', message: 'recovery pairKey does not match any row for run ' + options.runId + '; refusing to settle' }
  }
  const rowTarget = row !== undefined && 'target' in row && typeof row.target === 'string' ? row.target : undefined
  const rowDecisionTarget = row !== undefined && 'decision' in row ? row.decision.target : undefined
  const target = rowTarget ?? rowDecisionTarget ?? unitReceipt?.target ?? receipt?.target ?? options.unitTarget
    ?? options.evidence.sources.find(source => source.absorbedInto !== '')?.absorbedInto
  // DCR-36 batch A: the pair identity is derivable from the committed evidence
  // itself, so a retry after the ledger row is gone (crash between row-remove and
  // stage-drop) no longer depends on a projection-written receipt.
  const pairKey = pairKeyHint ?? row?.pairKey ?? unitReceipt?.pairKey ?? receipt?.pairKey ?? options.unitPairKey
    ?? (target === undefined ? undefined : pairKeyOfEvidence(options.evidence, target)) ?? options.unitId
  if (target === undefined) {
    return { ok: false, action: 'identity-unavailable', message: 'recovery has no authoritative target for unit ' + options.unitId + '; refusing to synthesize one' }
  }
  const expectedPairKey = pairKey
  const stageEntry = (await readAllStages(options.io, options.home)).find(item => item.rowId === row?.id || item.pairKey === expectedPairKey)
  const stageRowId = row?.id ?? stageEntry?.rowId
  if (row?.state === 'approved' && stageEntry?.state === 'reserved') {
    const tree = await readStageTree(options.io, options.home, stageEntry.ref)
    if (tree.kind !== 'present') {
      await writeStageIndex(options.io, options.home, { ...stageEntry, state: 'lost' })
      return { ok: false, action: 'stage-lost', message: 'approved+reserved has no stage tree' }
    }
  }
  const evidencePlan = (options.evidence as typeof options.evidence & { validationPlan?: { readonly planVersion: 1; readonly stageDigest: string; readonly revision: string } }).validationPlan
  const validationPlan = receipt?.validationPlan ?? evidencePlan
  // DCR-36 batch A: the commit receipt is a read-time projection of the unit
  // facts, so recovery has nothing to write. The phase is kept as the idempotent
  // projection boundary a crash can be retried from (rg2c matrix).
  await options.onPhase?.('merge-receipt')
  const at = options.now()
  const recoveredPair: MergeReport['pairs'][number] = {
    id: row?.id ?? options.unitId,
    pairKey,
    a: row?.a ?? target,
    b: row?.b ?? options.evidence.sources[0]?.name ?? '',
    queue: 'fuse',
    outcome: 'merged',
    archived: options.evidence.sources.filter(source => source.archived).map(source => source.name),
    unitId: options.unitId,
    ...(validationPlan === undefined ? {} : { validationPlan }),
  }
  const recount = (pairs: readonly MergeReport['pairs'][number][]): MergeReport['totals'] => ({
    merged: pairs.filter(pair => pair.outcome === 'merged').length,
    kept: pairs.filter(pair => pair.outcome === 'kept').length,
    pending: pairs.filter(pair => pair.outcome === 'pending').length,
    failed: pairs.filter(pair => pair.outcome === 'failed').length,
  })
  let pairCount = 1
  let reportPath: string
  const existing = await readMergeReport(options.io, options.home, options.runId)
  if (existing.kind === 'present') {
    reportPath = mergeReportPath(options.home, options.runId)
    const pairs = existing.value.pairs.some(pair => pair.unitId === options.unitId)
      ? existing.value.pairs.map(pair => pair.unitId === options.unitId ? recoveredPair : pair)
      : [...existing.value.pairs, recoveredPair]
    pairCount = pairs.length
    const notes = existing.value.notes.includes('recovered from unit journal')
      ? existing.value.notes
      : [...existing.value.notes, 'recovered from unit journal']
    await writeMergeReport(options.io, options.home, {
      ...existing.value,
      scope: { ...existing.value.scope, candidatePairs: Math.max(existing.value.scope.candidatePairs, pairs.length) },
      pairs,
      totals: recount(pairs),
      notes,
    })
  }
  else {
    const report: MergeReport = {
      schemaVersion: 2, runId: options.runId, kind: 'merge', command: 'approve', startedAt: at, endedAt: at,
      stopReason: options.interrupted === true ? 'interrupted' : 'completed', approval: { platformWrite: false, mergeApproval: true },
      scope: { candidatePairs: 1, queueBefore: { verify: 0, pending: 0, fuse: 0, skipped: 0 } },
      pairs: [recoveredPair],
      totals: recount([recoveredPair]), notes: ['recovered from unit journal'],
    }
    await options.onPhase?.('report')
    try { reportPath = await writeMergeReport(options.io, options.home, report) } catch (error) { return { ok: false, action: 'report-write-failed', message: error instanceof Error ? error.message : String(error) } }
  }
  if (row !== undefined) {
    await options.onPhase?.('row-remove')
    const removed = await pairLedger(options.io, options.home).transact(tx => {
      const current = tx.rows().find(item => item.id === row.id)
      return current === undefined ? true : tx.remove(row.id, 'committed', { unitId: options.unitId, evidenceSha256: evidenceSha }, current.version).ok
    })
    if (!removed) return { ok: false, action: 'row-remove-failed' }
    await options.onPhase?.('stage-drop')
    await dropStage(options.io, options.home, row.id)
  } else if (stageRowId !== undefined) {
    await options.onPhase?.('stage-drop')
    await dropStage(options.io, options.home, stageRowId)
  }
  await options.onPhase?.('run-meta')
  const meta = await readRunMeta(options.io, options.home, options.runId)
  await writeRunMeta(options.io, options.home, { version: 1, runId: options.runId, ...(meta?.pid === undefined ? {} : { pid: meta.pid }), phase: 'settled', ...(options.interrupted === true ? { stopReason: 'interrupted' } : {}), reportRef: reportPath, pairCount, ...(meta?.parentRunId === undefined ? {} : { parentRunId: meta.parentRunId }), ...(meta?.stagingRef === undefined ? {} : { stagingRef: meta.stagingRef }), ...(meta?.pairs === undefined ? {} : { pairs: meta.pairs }), createdAt: meta?.createdAt ?? new Date(at).toISOString(), updatedAt: new Date(at).toISOString() })
  await options.onPhase?.('settle')
  if (options.runs !== undefined) {
    const outcome = { state: options.interrupted === true ? 'interrupted' as const : 'succeeded' as const, resultRef: reportPath }
    const upgraded = options.runs.settleRecovered === undefined ? false : await options.runs.settleRecovered(options.runId, outcome)
    if (!upgraded) await options.runs.settle(options.runId, outcome)
  }
  return { ok: true, action: 'projected', reportPath }
}
