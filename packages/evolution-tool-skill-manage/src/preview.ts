/**
 * Skill action staging anchors and byte-level approval preview (T1-09 split).
 *
 * These helpers answer "what would the replay store"; they share the core
 * projectors with the write path so a preview cannot advertise different bytes.
 * The plugin factory keeps the ctx-bound execution path (`executeCore`) and
 * imports these anchors/preview from here.
 *
 * 0.65 (issue #29): a staged record carries the SAME `SkillWritePlan` its replay
 * executes. `previewSkillWrite` therefore validates that plan's per-target
 * `expect` and projects the plan's bytes — it never re-plans against the current
 * body (the pre-fix restructure preview did exactly that and could show a diff for
 * a record approval would refuse). The only operations without a `SkillWritePlan`
 * are delete/extract (they own archive/extract plan shapes on the write path);
 * their previews read the stored operation directly.
 */
import { contentHash, fuzzyPatch, isPresent, isUnknown } from '@deepseek-ai/dsh-evolution-core'
import {
  newSkillLibrary,
  normalizeFrontmatter,
  projectSectionEdit,
  skillBodyTarget,
  skillSupportTarget,
  type RestructurePlan,
  type SkillWriteOp,
  type SkillWritePlan,
  type WriteOrigin,
} from '@deepseek-ai/dsh-evolution-core/skills'
import { buildExtractPlanFromLibrary, projectExtractBodies, type SkillPlan } from '@deepseek-ai/dsh-evolution-core/extract'
import { skillTreeDigest } from '@deepseek-ai/dsh-evolution-core/skills'
import type { PreviewAnswer } from '@deepseek-ai/dsh-evolution-approval'

/** The library surface the preview reads (moved with the preview helpers). */
export type PreviewLibrary = Pick<ReturnType<typeof newSkillLibrary>, 'root' | 'read' | 'model' | 'readSupportFile' | 'readSkillProbe' | 'readSupportFileProbe' | 'listSupportFiles'>

export interface SkillWriteArgs {
  action?: string
  name?: string
  content?: string
  old_string?: string
  new_string?: string
  replace_all?: boolean
  file_path?: string
  file_content?: string
  absorbed_into?: string
  /** One-line user-facing change summary; host generates one when omitted. */
  summary?: string
  /** feedback: why the loaded skill did not help. */
  problem?: 'wrong' | 'outdated' | 'incomplete' | 'unsafe'
  /** feedback: optional short explanation for the negative report; max 20 code points. */
  note?: string
  /** restructure: body sections (by heading; the `## ` prefix is optional) moved to references/ (008 batch B). */
  restructure?: Array<{ heading?: string; start?: string; end?: string; to_file?: string }>
  /** patch: replace one H2 section's content (or an exact sub-block) in place. */
  section?: { heading?: string; start?: string; end?: string; content?: string }
  /** extract: parts moved to an existing class-level owner. */
  extract?: Array<{ heading?: string; start?: string; end?: string; to_skill?: string; to_heading?: string }>
  /** Semantic outcome supplied by the caller; omitted falls back to explicit-section shape. */
  outcome?: 'extract' | 'mixed'
  /** Semantic owner coverage supplied by the caller; false means this target must not be written. */
  owner_covers?: boolean
  /** extract plan only; no write. */
  /** Apply a persisted extract proposal by id. */
  proposal_id?: string
  /**
   * v23 (AP-3): stage-time content hash of the target skill.
   *
   * The approval flow's authoritative form is the plan: `stagedApprovalArgs`
   * derives it from this anchor and the stored content (`planFromStaged`), and
   * the replay/preview execute THAT plan. The field is still stored because the
   * learning-graph staging path (`evolution-activity`) builds the record itself
   * with an anchored operation only; keeping the anchor lets one derivation serve
   * both producers.
   *
   * EXIT CONDITION: when the learning-graph path stores `plan` directly (or a
   * shared staging builder it calls does), delete this field together with
   * `planFromStaged`/`stagedAnchorOf` — the record's plan becomes the only form.
   */
  staged_from_sha256?: string
  /**
   * Tree digest of the skills a NON-PLAN structural action reads.
   *
   * EXIT CONDITION (long-term plan-ization): delete and extract still own their
   * own plan shapes on the write path (archive / cross-skill ExtractPlan), so the
   * approval flow binds their input tree instead of a SkillWritePlan. The moment
   * `SkillWritePlan` grows an archive op and extract stages a whole-skill plan,
   * this field and `stagedTreeDigest` are deleted together with their replay check
   * — restructure is already off it and must not be re-added.
   */
  staged_tree_sha256?: string
  /** Legacy extract plan: the deletion-free move plan the operator previewed. */
  staged_extract_plan?: SkillPlan
}

/** The wrapper a pending record's args carries: the operation plus the plan its replay runs. */
export interface StagedSkillWriteArgs {
  readonly operation?: SkillWriteArgs
  readonly plan?: SkillWritePlan
  readonly origin?: WriteOrigin
  readonly libraryOrigin?: WriteOrigin
}

export function isContentWriteAction(action: unknown): boolean {
  return action === 'create' || action === 'update' || action === 'patch' || action === 'write_file' || action === 'remove_file'
}

export function stagedAnchorOf(operation: SkillWriteArgs): { kind: 'absent' } | { kind: 'present'; version: string } | undefined {
  const raw = operation.staged_from_sha256
  if (raw === undefined || raw === '') return undefined
  return raw === 'absent' ? { kind: 'absent' } : { kind: 'present', version: raw }
}

/**
 * The plan a content operation names: its bytes + the stage-time anchor.
 *
 * This is an ATTRIBUTE READ, not a planner: the content and the expected version
 * are both stored on the operation, so the plan's identity does not depend on the
 * current tree. Restructure cannot be derived this way (its planned bytes are the
 * projection) and MUST carry `args.plan`.
 * @param operation - the staged skill operation.
 * @param origin - the library write face the plan replays as.
 * @returns the plan, or undefined when the operation is not plan-derivable.
 */
export function planFromStaged(operation: SkillWriteArgs, origin: WriteOrigin): SkillWritePlan | undefined {
  const name = typeof operation.name === 'string' ? operation.name.trim() : ''
  if (name === '') return undefined
  const anchor = stagedAnchorOf(operation)
  const summary = typeof operation.summary === 'string' ? operation.summary : undefined
  if (operation.action === 'create') {
    return { origin, ...(summary === undefined ? {} : { summary }), ops: [{ kind: 'createSkill', skill: name, content: operation.content ?? '', expect: { kind: 'absent' }, ...(origin === 'foreground' ? {} : { managed: true }) }] }
  }
  if (operation.action === 'update') {
    if (anchor === undefined) return undefined
    return { origin, ...(summary === undefined ? {} : { summary }), ops: [{ kind: 'write', target: skillBodyTarget(name), content: operation.content ?? '', expect: anchor, ...anchor.kind === 'absent' ? { create: false } : {} }] }
  }
  if (operation.action === 'patch') {
    if (anchor === undefined) return undefined
    const section = operation.section
    if (section !== undefined && section !== null) {
      if (typeof section.heading !== 'string' || typeof section.content !== 'string') return undefined
      return { origin, ...(summary === undefined ? {} : { summary }), ops: [{ kind: 'patchSection', target: skillBodyTarget(name), section: { heading: section.heading, content: section.content, ...typeof section.start === 'string' ? { start: section.start } : {}, ...typeof section.end === 'string' ? { end: section.end } : {} }, expect: anchor }] }
    }
    const filePath = typeof operation.file_path === 'string' ? operation.file_path : ''
    const target = filePath === '' ? skillBodyTarget(name) : skillSupportTarget(name, filePath)
    return { origin, ...(summary === undefined ? {} : { summary }), ops: [{ kind: 'patch', target, oldString: operation.old_string ?? '', newString: operation.new_string ?? '', replaceAll: operation.replace_all === true, expect: anchor }] }
  }
  if (operation.action === 'write_file' && typeof operation.file_path === 'string' && operation.file_path !== '') {
    if (anchor === undefined) return undefined
    return { origin, ...(summary === undefined ? {} : { summary }), ops: [{ kind: 'write', target: skillSupportTarget(name, operation.file_path), content: operation.file_content ?? '', expect: anchor }] }
  }
  if (operation.action === 'remove_file' && typeof operation.file_path === 'string' && operation.file_path !== '') {
    if (anchor === undefined) return undefined
    return { origin, ...(summary === undefined ? {} : { summary }), ops: [{ kind: 'remove', target: skillSupportTarget(name, operation.file_path), expect: anchor }] }
  }
  return undefined
}

/**
 * Turn a restructure projection into the ONE plan its approval replay executes.
 *
 * Every destination becomes a write op with its own `expect` (the plan-time bytes
 * or absence), and the body op carries `contentHash(plan.source)` — the exact input
 * the projection read. Per-target expects replace the old whole-tree digest: a
 * sibling write that does not touch a target this plan writes leaves the record
 * approvable, which is the issue #29 2b recovery the tree digest denied.
 * @param name - the skill name.
 * @param plan - the library's restructure projection.
 * @param origin - the library write face.
 * @param summary - the model/host change summary, when the caller supplied one.
 * @returns the plan the pending record stores.
 */
export function planFromRestructure(name: string, plan: RestructurePlan, origin: WriteOrigin, summary?: string): SkillWritePlan {
  const ops: SkillWriteOp[] = [
    { kind: 'write', target: skillBodyTarget(name), content: plan.markdown, expect: { kind: 'present', version: contentHash(plan.source) } },
    ...plan.files.map(file => ({
      kind: 'write' as const,
      target: skillSupportTarget(name, file.rel),
      content: file.content,
      expect: file.current === null ? { kind: 'absent' as const } : { kind: 'present' as const, version: contentHash(file.current) },
    })),
  ]
  return {
    origin,
    ops,
    auditAction: 'restructure',
    ...summary === undefined || summary === '' ? {} : { summary },
    hostSummary: `moved ${plan.sections.length} section(s): ${plan.files.map(file => file.rel).join(', ')}`,
  }
}

/** The one staged approval record: operation + its derived plan + both origins. */
export function stagedApprovalArgs(operation: SkillWriteArgs, libraryOrigin: WriteOrigin, reviewOrigin: WriteOrigin, plan?: SkillWritePlan): { operation: SkillWriteArgs; plan?: SkillWritePlan; origin: WriteOrigin; libraryOrigin: WriteOrigin } {
  const effective = plan ?? planFromStaged(operation, libraryOrigin)
  return { operation, ...(effective === undefined ? {} : { plan: effective }), origin: reviewOrigin, libraryOrigin }
}

/**
 * The plan one staged record replays: the stored plan when the fixture carries
 * one, otherwise the plan the operation itself names (legacy content records and
 * the learning-graph staging path, which stores an anchored operation only).
 * @param args - one pending record's args.
 * @returns the plan, or undefined when this action has no SkillWritePlan.
 */
export function stagedPlanOf(args: unknown): SkillWritePlan | undefined {
  const wrapped = (args ?? {}) as StagedSkillWriteArgs
  if (wrapped.plan !== undefined) {
    // A forged/corrupted record can carry a plan-shaped object with no op list;
    // treating it as "no plan" routes to the structured refusal instead of a
    // TypeError inside the preview/replay.
    return Array.isArray((wrapped.plan as { ops?: unknown }).ops) ? wrapped.plan : undefined
  }
  const operation = wrapped.operation
  if (operation === undefined) return undefined
  return planFromStaged(operation, wrapped.libraryOrigin ?? wrapped.origin ?? 'background_review')
}

export async function stagedTreeDigest(library: PreviewLibrary, names: readonly string[]): Promise<string | undefined> {
  return await skillTreeDigest(library, names)
}


/** Three-state comparison of the staged tree digest: one rule for preview and replay. */
export async function stagedTreeState(library: PreviewLibrary, names: readonly string[], expected: string): Promise<'match' | 'stale' | 'unreadable'> {
  const current = await stagedTreeDigest(library, names)
  if (current === undefined) return 'unreadable'
  return current === expected ? 'match' : 'stale'
}
/** A plan op's target as (skill, support path, display path). */
function opTargetOf(op: SkillWriteOp): { name: string; rel: string; path: string } {
  if (op.kind === 'createSkill') return { name: op.skill, rel: '', path: 'SKILL.md' }
  const rel = op.target.relPath
  return { name: op.target.skill, rel, path: rel === '' ? 'SKILL.md' : rel }
}

/** A plan op's expected content version. `createSkill` defaults to absence when an older plan carries none. */
function opExpectOf(op: SkillWriteOp): { kind: 'absent' } | { kind: 'present'; version: string } | undefined {
  return op.kind === 'createSkill' ? (op.expect ?? { kind: 'absent' }) : op.expect
}

/**
 * Whether the plan's expected version still holds for one target.
 * @param expect - the plan's expectation.
 * @param current - the bytes on disk now (`null` = absent).
 * @returns true when the replay's CAS would pass.
 */
function expectHolds(expect: { kind: 'absent' } | { kind: 'present'; version: string }, current: string | null): boolean {
  return expect.kind === 'absent' ? current === null : current !== null && contentHash(current) === expect.version
}

/**
 * The bytes the write path commits for a body.
 *
 * T2-04/A19: only SKILL.md goes through the frontmatter pass; a support file
 * commits verbatim + the trailing-newline rule. Mirrors the same rule the plan
 * replay's mutators apply, so the preview cannot advertise another byte.
 * @param content - the plan's content.
 * @param body - true when the target is SKILL.md.
 * @returns the projected answer or the refusal reason.
 */
function bodyOnDisk(path: string, before: string | null, content: string, body: boolean): PreviewAnswer {
  if (!body) return { available: true, path, before, after: content }
  const norm = normalizeFrontmatter(content)
  if (norm.issues.length > 0) return { available: false, reason: 'frontmatter 无法自动修复：' + norm.issues.join('; ') }
  return { available: true, path, before, after: (norm.changed ? norm.content : content).trimEnd() + '\n' }
}

/** Project one plan op onto the bytes its replay would store (assumes `current` matches `expect`). */
function projectOp(op: SkillWriteOp, current: string | null, path: string, body: boolean): PreviewAnswer {
  switch (op.kind) {
    case 'createSkill':
      return bodyOnDisk(path, current, op.content, true)
    case 'write':
      return bodyOnDisk(path, current, op.content, body)
    case 'patch': {
      if (current === null) return { available: false, reason: '该技能没有可修补的正文' }
      const patched = fuzzyPatch(current, op.oldString, op.newString, op.replaceAll)
      if (patched === null) return { available: false, reason: '暂存的旧文本不在当前正文里 —— 批准它会被拒绝' }
      // The patch mutator normalizes SKILL.md's frontmatter and commits trimEnd + '\n'.
      if (body) {
        const norm = normalizeFrontmatter(patched)
        if (norm.issues.length > 0) return { available: false, reason: 'frontmatter 无法自动修复：' + norm.issues.join('; ') }
        return { available: true, path, before: current, after: (norm.changed ? norm.content : patched).trimEnd() + '\n' }
      }
      return { available: true, path, before: current, after: patched.trimEnd() + '\n' }
    }
    case 'patchSection': {
      if (current === null) return { available: false, reason: '该技能没有可修补的正文' }
      const projected = projectSectionEdit(current, op.section)
      if (!projected.ok) return { available: false, reason: projected.message }
      const norm = normalizeFrontmatter(projected.markdown)
      if (norm.issues.length > 0) return { available: false, reason: 'frontmatter 无法自动修复：' + norm.issues.join('; ') }
      return { available: true, path, before: current, after: (norm.changed ? norm.content : projected.markdown).trimEnd() + '\n' }
    }
    case 'remove':
      if (current === null) return { available: false, reason: '该支撑文件不存在，无法移除' }
      return { available: true, path, before: current, after: null }
  }
}

/**
 * The plan-based preview: validate every target's `expect`, then show the plan's
 * before/after bytes. A failed expectation is STALE_VERSION — structured, so the
 * card can offer "re-stage" instead of showing a diff recomputed from the new
 * bytes (which is a different write than the operator staged).
 * @param library - the family skill library (reads only).
 * @param plan - the stored plan to replay.
 * @returns the projected bytes, or the structured stale/unavailable answer.
 */
export async function previewSkillPlan(library: PreviewLibrary, plan: SkillWritePlan): Promise<PreviewAnswer> {
  const projected: Array<{ path: string; filePath: string; before: string | null; after: string | null }> = []
  for (const op of plan.ops) {
    const target = opTargetOf(op)
    const probe = target.rel === ''
      ? await library.readSkillProbe(target.name)
      : await library.readSupportFileProbe(target.name, target.rel)
    if (isUnknown(probe)) {
      return { available: false, reason: '目标当前读不到（' + probe.reason + '），无法核验暂存计划 —— 先修好可读性再批准' }
    }
    const current = isPresent(probe) ? probe.value : null
    const expect = opExpectOf(op)
    if (expect !== undefined && !expectHolds(expect, current)) {
      return {
        available: false,
        code: 'STALE_VERSION',
        reason: '目标在这次写入暂存之后发生了变化 —— 批准会重放另一份字节；可以重新暂存这条记录。',
      }
    }
    const answer = projectOp(op, current, target.rel === '' ? 'SKILL.md' : target.rel, target.rel === '')
    if (!answer.available) return answer
    projected.push({
      path: target.rel === '' ? 'SKILL.md' : target.rel,
      filePath: target.rel === '' ? 'SKILL.md' : target.name + '/' + target.rel,
      before: answer.before,
      after: answer.after,
    })
  }
  const first = projected[0]
  if (first === undefined) return { available: false, reason: '这条暂存写入没有可预览的目标' }
  return {
    available: true,
    path: first.path,
    before: first.before,
    after: first.after,
    ...(projected.length > 1 ? { files: projected.slice(1).map(file => ({ path: file.filePath, before: file.before, after: file.after })) } : {}),
  }
}

export async function previewSkillWrite(library: PreviewLibrary, args: unknown): Promise<PreviewAnswer> {
  const wrapped = (args ?? {}) as StagedSkillWriteArgs
  const operation = wrapped.operation ?? {}
  const plan = stagedPlanOf(args)
  if (plan !== undefined) return await previewSkillPlan(library, plan)
  // The plan-less branches below are the two structural actions that still own a
  // write-path plan shape of their own (archive / ExtractPlan). See
  // `SkillWriteArgs.staged_tree_sha256` for their exit condition.
  const name = typeof operation.name === 'string' ? operation.name.trim() : ''
  if (name === '') return { available: false, reason: '这条暂存写入没有指明技能' }
  const action = typeof operation.action === 'string' ? operation.action : ''
  if (action === 'delete') {
    if (typeof operation.staged_tree_sha256 === 'string' && operation.staged_tree_sha256 !== '') {
      const treeState = await stagedTreeState(library, [name], operation.staged_tree_sha256)
      if (treeState === 'unreadable') return { available: false, reason: '目标当前读不到，无法核验暂存树 —— 先修好可读性再批准' }
      if (treeState === 'stale') {
        return { available: false, code: 'STALE_VERSION', reason: '目标树在这次暂存之后发生了变化 —— 批准会归档另一份字节；可以重新暂存这条记录。' }
      }
    }
    const probe = await library.readSkillProbe(name)
    if (isUnknown(probe)) return { available: false, reason: '目标当前读不到（' + probe.reason + '），无法核验暂存锚点 —— 先修好可读性再批准' }
    const before = isPresent(probe) ? probe.value : null
    return before === null
      ? { available: false, reason: '该技能没有可删除的正文' }
      : { available: true, path: 'SKILL.md', before, after: null }
  }
  if (action === 'extract') {
    // T1-05/B1-2: a staged record carries the exact plan the operator previewed;
    // project THAT plan instead of rebuilding one from the tree (a rebuild can
    // differ when the tree moved since staging).
    const stagedPlan = operation.staged_extract_plan
    const built = stagedPlan !== undefined
      ? { ok: true as const, plan: stagedPlan }
      : await buildExtractPlanFromLibrary(library, {
        source: typeof operation.name === 'string' ? operation.name : '',
        items: Array.isArray(operation.extract) ? operation.extract : [],
        ...(operation.outcome === undefined ? {} : { outcome: operation.outcome }),
        ...(operation.owner_covers === undefined ? {} : { ownerCovers: operation.owner_covers }),
      })
    if (!built.ok) return { available: false, reason: built.message }
    const source = built.plan.source
    const target = built.plan.target.name
    if (typeof operation.staged_tree_sha256 === 'string' && operation.staged_tree_sha256 !== '') {
      const treeState = await stagedTreeState(library, [source, target], operation.staged_tree_sha256)
      if (treeState === 'unreadable') return { available: false, reason: 'source/target 当前读不到，无法核验暂存树 —— 先修好可读性再批准' }
      if (treeState === 'stale') {
        return { available: false, code: 'STALE_VERSION', reason: 'source/target 树在这次暂存之后发生了变化 —— 批准会执行另一份字节；可以重新暂存这条记录。' }
      }
    }
    const sourceBefore = await library.read(source)
    const targetBefore = await library.read(target)
    if (sourceBefore === null || targetBefore === null) return { available: false, reason: 'source/target 在预览期间不可读。' }
    const projected = projectExtractBodies(built.plan, sourceBefore, targetBefore)
    if (!projected.ok) return { available: false, reason: projected.message }
    const files: Array<{ path: string; before: string | null; after: string | null }> = [
      { path: source + '/SKILL.md', before: sourceBefore, after: projected.projection.sourceAfter },
      { path: target + '/SKILL.md', before: targetBefore, after: projected.projection.targetAfter },
    ]
    for (const move of [...built.plan.support.shared, ...built.plan.support.exclusive]) {
      files.push({ path: target + '/' + move.to, before: await library.readSupportFile(target, move.to), after: await library.readSupportFile(source, move.from) })
    }
    for (const move of built.plan.support.exclusive) {
      files.push({ path: source + '/' + move.from, before: await library.readSupportFile(source, move.from), after: null })
    }
    return { available: true, path: source + '/SKILL.md', before: sourceBefore, after: projected.projection.sourceAfter, files }
  }
  if (action === 'restructure') {
    // A restructure staged BEFORE the plan migration (or a forged record) has no
    // planned bytes; re-planning from the current body is exactly the pre-fix bug.
    return {
      available: false,
      code: 'STALE_VERSION',
      reason: '这条重构的暂存记录没有保存计划；请重新暂存后再预览，批准不会另按当前正文重算。',
    }
  }
  // Content actions without a plan mean the record never carried an anchor.
  return { available: false, reason: '"' + action + '" has no byte-level preview' }
}
