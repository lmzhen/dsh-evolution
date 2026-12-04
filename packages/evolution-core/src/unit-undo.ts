/**
 * Cross-skill unit undo executor.
 *
 * One unit is a full state transition over every path it touched. The planner gives
 * each path its BEFORE and AFTER state; the executor accepts the undo only when the
 * WHOLE observed snapshot equals one side:
 *
 *   - all AFTER  → apply the inverse transition (one batched write unit);
 *   - all BEFORE → the undo already landed: idempotent success, zero writes;
 *   - anything else → zero-write refusal.
 *
 * Comparing the whole snapshot (never a path in isolation) is what makes a missing
 * path safe to classify: it is either the recorded AFTER/BEFORE state or external
 * drift. The inverse writes are handed to the sink as ONE batch so the caller can
 * commit them in one UnitKernel transaction.
 */
import { contentHash } from './mutations.ts'
import type { SkillActionResult } from './skill-store.ts'
import type { UnitUndoOp, UnitUndoPlan } from './unit-undo-plan.ts'

/** One path's observed bytes, keeping unreadable distinct from missing. */
export type UnitUndoObservation =
  | { readonly kind: 'present'; readonly bytes: string }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unknown'; readonly reason: string }

/** One inverse write the executor asks the sink to commit atomically with the rest. */
export interface UnitUndoWrite {
  readonly skill: string
  /** '' means SKILL.md; otherwise a support path relative to the skill directory. */
  readonly path: string
  /** null means remove; otherwise the bytes to write. */
  readonly bytes: string | null
  readonly expect: { readonly kind: 'present'; readonly version: string } | { readonly kind: 'absent' }
}

export interface UnitUndoSink {
  /** Read one path with the three-state discipline: present / absent / unknown. */
  readObservation(skill: string, path: string): Promise<UnitUndoObservation>
  /** Read one blob by hash; null means the blob is gone. */
  readBlob(hash: string): Promise<string | null>
  /** Optional archived-member probe; without it the restore itself is the first proof. */
  hasArchived?(skill: string): Promise<boolean>
  restoreFromArchive(skill: string): Promise<SkillActionResult>
  archive(skill: string, reason: string): Promise<SkillActionResult>
  /** Commit ALL inverse path writes as one unit (or none). */
  applyWrites(writes: readonly UnitUndoWrite[]): Promise<SkillActionResult>
}

export interface UnitUndoExecution {
  readonly ok: boolean
  readonly message: string
  readonly reverted: readonly string[]
}

function labelOf(op: Pick<UnitUndoOp, 'skill' | 'path'>): string {
  return op.skill + '/' + (op.path === '' ? 'SKILL.md' : op.path)
}

function matches(observation: UnitUndoObservation, expected: UnitUndoOp['after']): boolean {
  return expected.kind === 'absent'
    ? observation.kind === 'absent'
    : observation.kind === 'present' && contentHash(observation.bytes) === expected.hash
}

function describe(observation: UnitUndoObservation): string {
  if (observation.kind === 'absent') return 'absent'
  if (observation.kind === 'unknown') return 'unreadable(' + observation.reason + ')'
  return 'present#' + contentHash(observation.bytes).slice(0, 8)
}

export async function executeUnitUndo(plan: UnitUndoPlan, sink: UnitUndoSink): Promise<UnitUndoExecution> {
  const refusals: string[] = [...plan.refusals]
  const mixed: string[] = []
  const beforeLabels: string[] = []
  let afterCount = 0
  let beforeCount = 0

  const observe = async (skill: string, path: string): Promise<UnitUndoObservation> => {
    try {
      return await sink.readObservation(skill, path)
    } catch (error) {
      return { kind: 'unknown', reason: error instanceof Error ? error.message : String(error) }
    }
  }

  for (const op of plan.ops) {
    const observation = await observe(op.skill, op.path)
    if (observation.kind === 'unknown') {
      refusals.push(`${labelOf(op)}（读不到：${observation.reason}）`)
      continue
    }
    if (matches(observation, op.after)) afterCount += 1
    else if (matches(observation, op.before)) {
      beforeCount += 1
      beforeLabels.push(labelOf(op))
    } else mixed.push(`${labelOf(op)}（当前 ${describe(observation)} 既不是单元后状态也不是单元前状态）`)
  }

  for (const restore of plan.restores) {
    const observation = await observe(restore.skill, '')
    if (observation.kind === 'unknown') {
      refusals.push(`${restore.skill}/SKILL.md（读不到：${observation.reason}）`)
      continue
    }
    if (observation.kind === 'present') beforeCount += 1
    else if (sink.hasArchived !== undefined && !await sink.hasArchived(restore.skill)) {
      mixed.push(`${restore.skill}（活动树与 .archive 都没有）`)
    } else {
      afterCount += 1
    }
  }

  for (const skill of plan.archiveTargets) {
    const observation = await observe(skill, '')
    if (observation.kind === 'unknown') refusals.push(`${skill}/SKILL.md（读不到：${observation.reason}）`)
    else if (observation.kind === 'present') afterCount += 1
    else beforeCount += 1
  }

  const total = plan.ops.length + plan.restores.length + plan.archiveTargets.length
  // Some paths on the AFTER side and some on the BEFORE side is exactly the mixed
  // state R2-03 refuses: never interpret it as "half done" and continue.
  if (total > 0 && afterCount !== total && beforeCount !== total) {
    mixed.push(`${beforeLabels.length === 0 ? '整组路径' : beforeLabels.join(', ')}（整组状态混合：部分路径已是单元前状态）`)
  }
  const problems = [...refusals, ...mixed]
  if (problems.length > 0) {
    return { ok: false, message: `整单元撤销未开始（零写）—— 预检未通过：${problems.join('；')}。修好后可重试。`, reverted: [] }
  }
  // The whole snapshot is already the BEFORE side: a previous run landed.
  if (total > 0 && beforeCount === total) {
    return { ok: true, message: '该单元已经处于撤销后的状态 —— 未写入任何内容。', reverted: [] }
  }

  // Apply side: resolve every inverse write first so a missing blob still writes nothing.
  const writes: UnitUndoWrite[] = []
  for (const op of plan.ops) {
    // A path whose BEFORE and AFTER hashes agree needs no write at all.
    if (op.before.kind === 'present' && op.after.kind === 'present' && op.before.hash === op.after.hash) continue
    if (op.before.kind === 'absent') {
      if (op.after.kind !== 'present') continue
      writes.push({ skill: op.skill, path: op.path, bytes: null, expect: { kind: 'present', version: op.after.hash } })
      continue
    }
    const bytes = await sink.readBlob(op.before.hash)
    if (bytes === null) {
      refusals.push(`${labelOf(op)}（单元前字节读不到：blob ${op.before.hash}）`)
      continue
    }
    writes.push({
      skill: op.skill,
      path: op.path,
      bytes,
      expect: op.after.kind === 'absent' ? { kind: 'absent' } : { kind: 'present', version: op.after.hash },
    })
  }
  if (refusals.length > 0) {
    return { ok: false, message: `整单元撤销未开始（零写）—— 预检未通过：${refusals.join('；')}。修好后可重试。`, reverted: [] }
  }

  const reverted: string[] = []
  const done = (): string => reverted.length === 0 ? '无' : reverted.join(', ')
  for (const restore of plan.restores) {
    const result = await sink.restoreFromArchive(restore.skill)
    if (!result.ok) return { ok: false, message: `恢复「${restore.skill}」失败：${result.message} —— 撤销未完成（已回退：${done()}）。`, reverted }
    reverted.push(restore.skill)
  }
  if (writes.length > 0) {
    const result = await sink.applyWrites(writes)
    if (!result.ok) return { ok: false, message: `路径写回失败：${result.message} —— 撤销未完成（已回退：${done()}）。`, reverted }
    for (const write of writes) reverted.push(write.skill + '/' + (write.path === '' ? 'SKILL.md' : write.path))
  }
  for (const skill of plan.archiveTargets) {
    const result = await sink.archive(skill, 'merge undone')
    if (!result.ok) return { ok: false, message: `归档新目标「${skill}」失败：${result.message} —— 撤销未完成（已回退：${done()}）。`, reverted }
    reverted.push(skill)
  }
  return { ok: true, message: `已按单元撤销：${reverted.join(', ')}。`, reverted }
}
