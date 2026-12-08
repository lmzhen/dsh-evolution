/**
 * Skill action staging and byte-level approval preview (T1-09 split).
 *
 * These helpers answer "what would the replay store"; they share the core
 * projectors with the write path so a preview cannot advertise different bytes.
 * The plugin factory keeps the ctx-bound execution path (`executeCore`) and
 * imports these helpers from here.
 *
 * SYS-G9-PENDING / SYS-G6-PLAN: EVERY mutating action stages a complete
 * `SkillWritePlan` — content writes, restructure, delete (`archive` op) and
 * extract (`extract` op). The preview validates that plan's per-target `expect`
 * and projects the plan's bytes; it never re-plans against the current body.
 * Records written before the plan channel are read through ONE sunset migration
 * ({@link migrateLegacyPlan}) that converts the old
 * `staged_from_sha256`/`staged_tree_sha256`/`staged_extract_plan` fields into the
 * same plan form; after that, the fields are not read anywhere else.
 */
import { contentHash, fuzzyPatch, isPresent, isUnknown } from '@deepseek-ai/dsh-evolution-core'
import {
  newSkillLibrary,
  normalizeFrontmatter,
  projectSectionEdit,
  skillBodyTarget,
  skillSupportTarget,
  expandSkillWritePlan,
  archivePlanOf,
  extractPlanOf,
  type ExtractSupportMove,
  type RestructurePlan,
  type SkillWriteOp,
  type SkillWritePlan,
  type WriteOrigin,
} from '@deepseek-ai/dsh-evolution-core/skills'
import { buildExtractPlanFromLibrary, projectExtractBodies, type SkillPlan } from '@deepseek-ai/dsh-evolution-core/extract'
import { skillTreeDigest } from '@deepseek-ai/dsh-evolution-core/skills'
import type { PreviewAnswer } from '@deepseek-ai/dsh-evolution-approval'

/** The library surface the preview/migration reads (moved with the helpers). */
export type PreviewLibrary = Pick<ReturnType<typeof newSkillLibrary>, 'root' | 'read' | 'model' | 'readSupportFile' | 'readSkillProbe' | 'readSupportFileProbe' | 'listSupportFiles'>

/** The model-facing write arguments (the tool schema's shape). */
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
  /** Apply a persisted extract proposal by id. */
  proposal_id?: string
}

/**
 * SUNSET (SYS-G9-PENDING): the three freshness fields staged records used before
 * the plan channel. They are read ONLY by {@link migrateLegacyPlan}, to replay a
 * record that was staged by an older build; new records never carry them (the
 * staged record's complete `plan` is the only authority). The migration is
 * one-shot per retained record and this interface can be deleted once no host
 * keeps pre-0.66 pending records.
 */
export interface LegacyStagedFields {
  /** Stage-time body hash of the target skill (`'absent'` means no file). */
  staged_from_sha256?: string
  /** Whole-skill tree digest for the old plan-less delete/extract replay. */
  staged_tree_sha256?: string
  /** The stored extract plan the old replay executed. */
  staged_extract_plan?: SkillPlan
}

/** One staged/model operation: the model shape plus the sunset legacy fields. */
export type StagedOperation = SkillWriteArgs & LegacyStagedFields

/** The wrapper a pending record's args carries: the operation plus the plan its replay runs. */
export interface StagedSkillWriteArgs {
  readonly operation?: StagedOperation
  readonly plan?: SkillWritePlan
  readonly origin?: WriteOrigin
  readonly libraryOrigin?: WriteOrigin
}

export function isContentWriteAction(action: unknown): boolean {
  return action === 'create' || action === 'update' || action === 'patch' || action === 'write_file' || action === 'remove_file'
}

/**
 * The ONE op a content action names, from its stored arguments and the bytes
 * it expects to find. Both plan sources share it: a staged record (its anchor
 * becomes the expect) and the plan-less explicit path (its pre-read does).
 * @param operation - the staged/model write arguments.
 * @param expect - the target's expected content version.
 * @param origin - the library write face (decides the create's managed marker).
 * @returns the op, or undefined when the arguments cannot name one.
 */
export function opFromOperation(operation: SkillWriteArgs, expect: { kind: 'absent' } | { kind: 'present'; version: string }, origin?: WriteOrigin): SkillWriteOp | undefined {
  const name = typeof operation.name === 'string' ? operation.name.trim() : ''
  if (name === '') return undefined
  if (operation.action === 'create') {
    return { kind: 'createSkill', skill: name, content: operation.content ?? '', expect: { kind: 'absent' }, ...(origin === undefined || origin === 'foreground' ? {} : { managed: true }) }
  }
  if (operation.action === 'update') {
    return { kind: 'write', target: skillBodyTarget(name), content: operation.content ?? '', expect, ...expect.kind === 'absent' ? { create: false } : {} }
  }
  if (operation.action === 'patch') {
    const section = operation.section
    if (section !== undefined && section !== null) {
      if (typeof section.heading !== 'string' || typeof section.content !== 'string') return undefined
      return { kind: 'patchSection', target: skillBodyTarget(name), section: { heading: section.heading, content: section.content, ...typeof section.start === 'string' ? { start: section.start } : {}, ...typeof section.end === 'string' ? { end: section.end } : {} }, expect }
    }
    const filePath = typeof operation.file_path === 'string' ? operation.file_path : ''
    const target = filePath === '' ? skillBodyTarget(name) : skillSupportTarget(name, filePath)
    return { kind: 'patch', target, oldString: operation.old_string ?? '', newString: operation.new_string ?? '', replaceAll: operation.replace_all === true, expect }
  }
  if (operation.action === 'write_file' && typeof operation.file_path === 'string' && operation.file_path !== '') {
    return { kind: 'write', target: skillSupportTarget(name, operation.file_path), content: operation.file_content ?? '', expect }
  }
  if (operation.action === 'remove_file' && typeof operation.file_path === 'string' && operation.file_path !== '') {
    return { kind: 'remove', target: skillSupportTarget(name, operation.file_path), expect }
  }
  return undefined
}

/**
 * The ONE explicit-plan constructor for the no-observation path (the tool's
 * session-less fallback): the same op builder the staged plan uses, with the
 * caller's already-read expectation.
 * @param operation - the stored/model write arguments.
 * @param origin - the library write face.
 * @param expect - the target's expected content version.
 * @param summary - the change summary to record.
 * @returns the single-op plan, or undefined when the arguments cannot name one.
 */
export function planFromOperation(
  operation: SkillWriteArgs,
  origin: WriteOrigin,
  expect: { kind: 'absent' } | { kind: 'present'; version: string },
  summary?: string,
): SkillWritePlan | undefined {
  const op = opFromOperation(operation, expect, origin)
  if (op === undefined) return undefined
  return { origin, ...(summary === undefined || summary === '' ? {} : { summary }), ops: [op] }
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

/** The one staged approval record: operation + its complete plan + both origins. */
export function stagedApprovalArgs(operation: StagedOperation, libraryOrigin: WriteOrigin, reviewOrigin: WriteOrigin, plan?: SkillWritePlan): Record<string, unknown> {
  return { operation, ...(plan === undefined ? {} : { plan }), origin: reviewOrigin, libraryOrigin }
}

/** The three-state comparison of a whole-skill tree digest (CAS for archive ops and the sunset migration). */
async function treeDigestState(library: PreviewLibrary, names: readonly string[], expected: string): Promise<'match' | 'stale' | 'unreadable'> {
  const current = await skillTreeDigest(library, names)
  if (current === undefined) return 'unreadable'
  return current === expected ? 'match' : 'stale'
}

/**
 * The ONE sunset migration from a pre-plan staged record to the plan channel.
 *
 * Older records carry an anchored operation (content), a whole-skill tree digest
 * (delete/extract) or a stored `ExtractPlan` (extract) instead of a plan. This
 * converts each into the plan form the apply path executes, using the CURRENT
 * bytes for the CAS baselines — the exact baseline the old replay compared
 * against before writing. A record whose inputs no longer match is refused as
 * stale (re-stage), never replayed against different bytes.
 *
 * EXIT: delete together with {@link LegacyStagedFields} once no pre-0.66 pending
 * record can be retained.
 * @param library - read-only skill library.
 * @param operation - the record's stored operation (legacy fields included).
 * @param origin - the library write face the record replays as.
 * @returns the migrated plan, or the structured refusal.
 */
export async function migrateLegacyPlan(library: PreviewLibrary, operation: StagedOperation, origin: WriteOrigin): Promise<{ ok: true; plan: SkillWritePlan } | { ok: false; reason: string; stale?: true }> {
  const name = typeof operation.name === 'string' ? operation.name.trim() : ''
  if (name === '') return { ok: false, reason: '这条暂存写入没有指明技能' }
  const summary = typeof operation.summary === 'string' ? operation.summary : undefined
  const action = typeof operation.action === 'string' ? operation.action : ''
  const treeState = typeof operation.staged_tree_sha256 === 'string' && operation.staged_tree_sha256 !== ''
    ? await treeDigestState(library, action === 'extract' && operation.staged_extract_plan !== undefined
      ? [operation.staged_extract_plan.source, operation.staged_extract_plan.target.name]
      : [name], operation.staged_tree_sha256)
    : undefined
  if (treeState === 'unreadable') return { ok: false, reason: '目标当前读不到，无法核验暂存版本 —— 先修好可读性再批准', stale: true }
  if (treeState === 'stale') return { ok: false, reason: '目标在这次写入暂存之后发生了变化 —— 批准会重放另一份字节；可以重新暂存这条记录。', stale: true }
  if (action === 'delete') {
    const probe = await library.readSkillProbe(name)
    if (isUnknown(probe)) return { ok: false, reason: '目标当前读不到（' + probe.reason + '），无法核验暂存锚点 —— 先修好可读性再批准', stale: true }
    const before = isPresent(probe) ? probe.value : null
    if (before === null) return { ok: false, reason: '该技能没有可删除的正文' }
    const digest = typeof operation.staged_tree_sha256 === 'string' && operation.staged_tree_sha256 !== ''
      ? operation.staged_tree_sha256
      : await skillTreeDigest(library, [name])
    return {
      ok: true,
      plan: archivePlanOf({
        origin,
        skill: name,
        expect: { kind: 'present', version: contentHash(before) },
        ...(digest === undefined ? {} : { treeDigest: digest }),
        ...(typeof operation.absorbed_into === 'string' ? { absorbedInto: operation.absorbed_into } : {}),
        ...(summary === undefined ? {} : { summary }),
      }),
    }
  }
  if (action === 'extract') {
    const built = operation.staged_extract_plan !== undefined
      ? { ok: true as const, plan: operation.staged_extract_plan }
      : await buildExtractPlanFromLibrary(library, {
        source: name,
        items: Array.isArray(operation.extract) ? operation.extract : [],
        ...(operation.outcome === undefined ? {} : { outcome: operation.outcome }),
        ...(operation.owner_covers === undefined ? {} : { ownerCovers: operation.owner_covers }),
      })
    if (!built.ok) return { ok: false, reason: built.message }
    const plan = built.plan
    const source = plan.source
    const target = plan.target.name
    const sourceBefore = await library.read(source)
    const targetBefore = await library.read(target)
    if (sourceBefore === null || targetBefore === null) return { ok: false, reason: 'source/target 在本次读取期间不可读。', stale: true }
    const projected = projectExtractBodies(plan, sourceBefore, targetBefore)
    if (!projected.ok) return { ok: false, reason: projected.message }
    const support: ExtractSupportMove[] = []
    for (const move of [...plan.support.shared, ...plan.support.exclusive]) {
      const content = await library.readSupportFile(source, move.from)
      if (content === null) return { ok: false, reason: 'support 文件不存在 ' + move.from, stale: true }
      support.push({ from: move.from, to: move.to, content, sourceBefore: content, targetBefore: await library.readSupportFile(target, move.to) })
    }
    for (const file of plan.support.external) {
      if (file.content === undefined) return { ok: false, reason: 'external support 缺少已验证的内容 ' + file.from, stale: true }
      support.push({ from: null, to: file.to, content: file.content, sourceBefore: null, targetBefore: await library.readSupportFile(target, file.to) })
    }
    return {
      ok: true,
      plan: extractPlanOf({
        origin,
        source,
        target,
        expect: { source: contentHash(sourceBefore), target: contentHash(targetBefore) },
        sourceAfter: projected.projection.sourceAfter,
        targetAfter: projected.projection.targetAfter,
        support,
        ...(summary === undefined ? {} : { summary }),
      }),
    }
  }
  if (!isContentWriteAction(action)) {
    return action === 'restructure'
      ? { ok: false, reason: '这条重构的暂存记录没有保存计划；请重新暂存后再预览，批准不会另按当前正文重算。', stale: true }
      : { ok: false, reason: '"' + action + '" has no byte-level preview' }
  }
  // Content actions: the record's stage-time body anchor IS the CAS. A record
  // staged without one is not plan-derivable (the old planFromStaged returned
  // undefined for exactly this case) — the replay must never adopt the bytes it
  // happens to read as "what the operator saw".
  const filePath = action === 'patch' && operation.section !== undefined
    ? ''
    : (typeof operation.file_path === 'string' ? operation.file_path : '')
  const rawAnchor = typeof operation.staged_from_sha256 === 'string' && operation.staged_from_sha256 !== '' ? operation.staged_from_sha256 : undefined
  if (rawAnchor === undefined) {
    // A create's expectation is ABSENCE itself; only existing-target actions
    // need an explicit stage anchor to be plan-derivable.
    if (action === 'create') {
      const plan = planFromOperation(operation, origin, { kind: 'absent' }, summary)
      return plan === undefined
        ? { ok: false, reason: '旧的暂存技能写入没有保存可回放的计划，批准不会按当前库重算；请重新暂存这条记录。' }
        : { ok: true, plan }
    }
    return { ok: false, reason: '旧的暂存技能写入没有保存可回放的计划，批准不会按当前库重算；请重新暂存这条记录。' }
  }
  const probe = filePath === ''
    ? await library.readSkillProbe(name)
    : await library.readSupportFileProbe(name, filePath)
  if (isUnknown(probe)) return { ok: false, reason: '目标当前读不到（' + probe.reason + '），无法核验暂存锚点 —— 先修好可读性再批准', stale: true }
  const current = isPresent(probe) ? probe.value : null
  const expect: { kind: 'absent' } | { kind: 'present'; version: string } = rawAnchor === 'absent'
    ? { kind: 'absent' }
    : { kind: 'present', version: rawAnchor }
  const holds = expect.kind === 'absent' ? current === null : current !== null && contentHash(current) === expect.version
  if (!holds) return { ok: false, reason: '目标在这次写入暂存之后发生了变化 —— 批准会重放另一份字节；可以重新暂存这条记录。', stale: true }
  const plan = planFromOperation(operation, origin, expect, summary)
  if (plan === undefined) return { ok: false, reason: '"' + action + '" has no byte-level preview' }
  return { ok: true, plan }
}

/**
 * The plan one staged record replays, migrating pre-plan records on the fly.
 * @param library - read-only skill library.
 * @param args - one pending record's args.
 * @returns the plan, or the structured refusal.
 */
export async function stagedPlanOf(library: PreviewLibrary, args: unknown): Promise<{ ok: true; plan: SkillWritePlan } | { ok: false; reason: string; stale?: true }> {
  const wrapped = (args ?? {}) as StagedSkillWriteArgs
  if (wrapped.plan !== undefined) {
    // A forged/corrupted record can carry a plan-shaped object with no op list;
    // treating it as "no plan" routes to the structured refusal instead of a
    // TypeError inside the preview/replay.
    if (Array.isArray((wrapped.plan as { ops?: unknown }).ops)) return { ok: true, plan: wrapped.plan }
    return { ok: false, reason: '暂存记录的计划已损坏（没有 op 列表）；请重新暂存。' }
  }
  // Two record shapes reach here: the wrapped record the tool stages, and the
  // legacy direct `run()` channel whose args ARE the operation (pre-wrapper).
  const bare = wrapped as unknown as StagedOperation
  const operation = wrapped.operation ?? (typeof bare.action === 'string' ? bare : undefined)
  if (operation === undefined) {
    return { ok: false, reason: '旧的暂存技能写入没有保存可回放的计划，批准不会按当前库重算；请重新暂存这条记录。' }
  }
  return await migrateLegacyPlan(library, operation, wrapped.libraryOrigin ?? wrapped.origin ?? 'background_review')
}

/** A plan op's target as (skill, support path, display path). */
function opTargetOf(op: SkillWriteOp): { name: string; rel: string; path: string } {
  if (op.kind === 'createSkill' || op.kind === 'archive') return { name: op.skill, rel: '', path: 'SKILL.md' }
  if (op.kind === 'extract') return { name: op.source, rel: '', path: 'SKILL.md' }
  const rel = op.target.relPath
  return { name: op.target.skill, rel, path: rel === '' ? 'SKILL.md' : rel }
}

/** The staged whole-skill digest helper shared with the staging builder. */
export async function stagedTreeDigest(library: PreviewLibrary, names: readonly string[]): Promise<string | undefined> {
  return await skillTreeDigest(library, names)
}

/** A plan op's expected content version. `createSkill` defaults to absence when an older plan carries none. */
function opExpectOf(op: SkillWriteOp): { kind: 'absent' } | { kind: 'present'; version: string } | undefined {
  if (op.kind === 'createSkill') return op.expect ?? { kind: 'absent' }
  if (op.kind === 'archive') return op.expect ?? undefined
  if (op.kind === 'extract') return undefined
  return op.expect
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
    case 'archive':
      return current === null
        ? { available: false, reason: '该技能没有可删除的正文' }
        : { available: true, path, before: current, after: null }
    case 'extract':
      return { available: false, reason: '提取计划必须先展开成文件写入才能预览' }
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
  const executable = expandSkillWritePlan(plan)
  // A multi-skill plan (extract) displays each card with its owning skill, so two
  // SKILL.md rows cannot read as the same file; a single-skill plan keeps the
  // historical bare-path presentation.
  const multiSkill = new Set(executable.ops.map(op => opTargetOf(op).name)).size > 1
  const projected: Array<{ path: string; filePath: string; before: string | null; after: string | null }> = []
  for (const op of executable.ops) {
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
    if (op.kind === 'archive' && op.treeDigest !== undefined) {
      const treeState = await treeDigestState(library, [op.skill], op.treeDigest)
      if (treeState === 'unreadable') return { available: false, reason: '目标当前读不到，无法核验暂存树 —— 先修好可读性再批准' }
      if (treeState === 'stale') {
        return { available: false, code: 'STALE_VERSION', reason: '技能支撑文件在这次暂存之后发生了变化 —— 批准会归档另一份字节；可以重新暂存这条记录。' }
      }
    }
    const answer = projectOp(op, current, target.rel === '' ? 'SKILL.md' : target.rel, target.rel === '')
    if (!answer.available) return answer
    projected.push({
      path: multiSkill ? target.name + '/' + (target.rel === '' ? 'SKILL.md' : target.rel) : (target.rel === '' ? 'SKILL.md' : target.rel),
      filePath: target.rel === '' ? (multiSkill ? target.name + '/SKILL.md' : 'SKILL.md') : target.name + '/' + target.rel,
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

/**
 * The approval preview for one staged record. A record carrying a plan previews
 * that plan; a pre-plan record is migrated first (sunset) and then previewed the
 * same way — there is no second plan-less branch.
 * @param library - read-only skill library.
 * @param args - the pending record's args.
 * @returns the projected bytes or the structured refusal.
 */
export async function previewSkillWrite(library: PreviewLibrary, args: unknown): Promise<PreviewAnswer> {
  const resolved = await stagedPlanOf(library, args)
  if (!resolved.ok) return { available: false, reason: resolved.reason, ...(resolved.stale === true ? { code: 'STALE_VERSION' } : {}) }
  return await previewSkillPlan(library, resolved.plan)
}
