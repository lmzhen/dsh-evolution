/**
 * SYS-G8-PRECHECK (P1-11): the ONE approve-row precheck.
 *
 * The approve command used to run this decision table inline in the command
 * runtime after TWO full ledger reads, and the approve body then loaded the
 * ledger a THIRD time. The table is pure over one row snapshot + the live card
 * list, so it lives here: the runtime passes the single snapshot down, the pure
 * function names the verdict, and the runtime performs only the durable side
 * effect the verdict requires (drop the source-gone row, stamp the pending
 * expiry) before failing. The CAS is untouched: `approvePending` still
 * re-reads and version-checks inside its transaction, so a snapshot that went
 * stale between the precheck and the transition loses there.
 *
 * The order, failure codes, messages, hints and run ids are the exact strings
 * the inline table produced (command-errors/runtime-guards pin them).
 */
import type { MergeRow } from './contracts.ts'
import { busyTarget } from './contracts.ts'
import type { SkillCard } from './skill-card.ts'
import { revisionMismatch, sourceRevisionOf, targetRevisionOf, sourceRevisionRefOf, targetRevisionRefOf, supportDigestOf } from './revision.ts'

export interface ApprovePrecheckFailure {
  /** What the runtime must DO before reporting: drop the row, stamp expiry, or just refuse. */
  readonly verdict: 'source-gone' | 'expire' | 'refuse'
  readonly code: string
  readonly message: string
  readonly hint: string
  readonly runId?: string | undefined
  /** Present for `verdict: 'expire'`. */
  readonly expire?: 'target-taken' | 'source-changed'
  /** Present for `verdict: 'source-gone'`. */
  readonly missingSource?: string
}

export type ApprovePrecheck = { readonly ok: true } | { readonly ok: false; readonly failure: ApprovePrecheckFailure }

export interface ApprovePrecheckInput {
  /** The one ledger snapshot the caller read; never re-read here. */
  readonly rows: readonly MergeRow[]
  /** The pending row handed to approve (stagingRef may be enriched by the caller). */
  readonly candidate: MergeRow
  /** Live library cards — the only other input. */
  readonly cards: readonly SkillCard[]
}

export function precheckApproveRow(input: ApprovePrecheckInput): ApprovePrecheck {
  const { candidate, cards } = input
  const decision = candidate.decision
  // Callers only enter the table for a pending row carrying a decision; a
  // candidate without one is refused by the approve body's own validation.
  if (candidate.state !== 'pending' || decision === undefined) return { ok: true }
  const target = decision.target
  // NFR-04: a second approve for the same target waits for the holder.
  const busy = busyTarget(input.rows, target, candidate.id)
  if (busy !== undefined) {
    return refuse('merge-target-busy', '目标 ' + target + ' 正被 ' + busy.id + ' 占用，串行等待', '等待占用行结算，或 /evolution merge discard ' + busy.id, busy.runId)
  }
  const targetCardNow = cards.find(card => card.name === target)
  if (targetCardNow !== undefined && (targetCardNow.protectionUnknown === true || targetCardNow.protectedBy != null)) {
    return refuse('target-protected', '目标技能「' + target + '」在决策后变为受保护，拒绝提交', '解除保护或改选其它目标', candidate.runId)
  }
  const missingSource = [candidate.a, candidate.b].find(name => !cards.some(card => card.name === name && card.managed === true))
  if (missingSource !== undefined) {
    return {
      ok: false,
      failure: {
        verdict: 'source-gone', code: 'source-gone',
        message: missingSource + ' 已不在 family-managed 技能库，已从 active 队列清除',
        hint: '重新 pair 该技能对；剩余行用 /evolution merge discard ' + candidate.id,
        ...(candidate.runId === undefined ? {} : { runId: candidate.runId }),
        missingSource,
      },
    }
  }
  // P1-06: the five revision/expire blocks are ONE ordered table. Every entry
  // keeps its original trigger, expire reason, failure code and text; the first
  // hit still wins and the caller's CAS is still inside expirePendingRow.
  const sourceExpected = decision.sourceRevisionRef
  const targetExpected = decision.targetRevisionRef
  const revisionChecks: readonly { readonly stale: boolean; readonly expire: 'target-taken' | 'source-changed'; readonly message: string }[] = [
    { stale: revisionMismatch(targetExpected, targetRevisionRefOf(cards, decision.target)) !== null, expire: 'target-taken', message: '目标 ' + decision.target + ' 在决策后已被占用' },
    { stale: decision.supportDigest !== undefined && decision.supportDigest !== supportDigestOf(cards, [decision.target, candidate.a, candidate.b]), expire: 'source-changed', message: '源技能内容在决策后变化，拒绝照跑' },
    { stale: revisionMismatch(sourceExpected, sourceRevisionRefOf(cards, candidate.a, candidate.b)) !== null, expire: 'source-changed', message: '源技能参考在决策后变化，拒绝照跑' },
    ...(() => {
      const currentRevision = sourceRevisionOf(cards, candidate.a, candidate.b)
      const currentTargetRevision = targetRevisionOf(cards, decision.target)
      return [
        { stale: candidate.sourceRevision !== undefined && currentRevision !== undefined && currentRevision !== candidate.sourceRevision, expire: 'source-changed' as const, message: '源技能内容在决策后变化，拒绝照跑' },
        { stale: candidate.targetRevision !== undefined && currentTargetRevision !== undefined && currentTargetRevision !== candidate.targetRevision, expire: 'target-taken' as const, message: '目标 ' + decision.target + ' 在决策后变化，拒绝照跑' },
      ]
    })(),
    { stale: decision.mode === 'merge-into-existing' && !cards.some(card => card.name === decision.target), expire: 'target-taken', message: '目标 ' + decision.target + ' 已不存在，行保留 pending --expired' },
  ]
  for (const check of revisionChecks) {
    if (!check.stale) continue
    return {
      ok: false,
      failure: {
        verdict: 'expire', code: check.expire, message: check.message,
        hint: '重新 pair，或 /evolution merge discard ' + candidate.id,
        ...(candidate.runId === undefined ? {} : { runId: candidate.runId }),
        expire: check.expire,
      },
    }
  }
  if (decision.mode !== 'create-umbrella') {
    const targetCard = cards.find(card => card.name === decision.target)
    if (targetCard !== undefined && targetCard.managed !== true) {
      return refuse('target-not-managed', 'target 不是 family-managed：' + decision.target, '重新 pair 并选一个 managed 目标', candidate.runId)
    }
    if (targetCard !== undefined && (targetCard.protectionUnknown === true || targetCard.protectedBy != null)) {
      return refuse('target-protected', 'target 受保护：' + decision.target, '解除保护或改选其它目标', candidate.runId)
    }
  }
  return { ok: true }
}

function refuse(code: string, message: string, hint: string, runId?: string): ApprovePrecheck {
  return { ok: false, failure: { verdict: 'refuse', code, message, hint, ...(runId === undefined ? {} : { runId }) } }
}
