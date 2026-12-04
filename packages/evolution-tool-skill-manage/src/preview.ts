/**
 * Skill action staging anchors and byte-level approval preview (T1-09 split).
 *
 * These helpers answer "what would the replay store"; they share the core
 * projectors with the write path so a preview cannot advertise different bytes.
 * The plugin factory keeps the ctx-bound execution path (`executeCore`) and
 * imports these anchors/preview from here.
 */
import { contentHash, fuzzyPatch, isPresent, isUnknown } from '@deepseek-ai/dsh-evolution-core'
import {
  anchorVerdict,
  newSkillLibrary,
  normalizeFrontmatter,
  projectRestructureMarkdown,
  projectSectionEdit,
  skillBodyTarget,
  skillSupportTarget,
  type SkillRestructureMove,
  type SkillWritePlan,
  type WriteAnchor,
  type WriteOrigin,
} from '@deepseek-ai/dsh-evolution-core/skills'
import { buildExtractPlanFromLibrary, projectExtractBodies, type SkillPlan } from '@deepseek-ai/dsh-evolution-core/extract'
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
  /** restructure: body sections (by exact `## heading`) moved to references/ (008 batch B). */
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
  dry_run?: boolean
  /** Apply a persisted extract proposal by id. */
  proposal_id?: string
  /** v23 (AP-3): stage-time content hash of the target skill, attached to
   * update/edit stagings so the replay can refuse a stale full-content
   * overwrite (memory carries old_text for the same purpose). Absent on
   * legacy records and on non-staging paths — the guard is opt-in. */
  staged_from_sha256?: string
  /** B1-2: digest of the skill trees the structural action reads (delete/restructure/extract). */
  staged_tree_sha256?: string
  /** B1-2: the exact extract plan the operator previewed; replay executes this plan, not a rebuild. */
  staged_extract_plan?: SkillPlan
}


/**
 * What the staged skill write WOULD store, resolved WITHOUT writing.
 *
 * It lives here because this module owns what a skill operation MEANS: the bytes come from the same
 * helpers the write path uses (`normalizeFrontmatter`, `fuzzyPatch`, the `trimEnd() + '\n'` trailing
 * rule the library commits with), and the stage-time anchor is judged by core's own `anchorVerdict`, so
 * the preview cannot advertise bytes the approve path then refuses. Everything it cannot resolve is an
 * answer with a reason — never a guess and never a partial diff.
 * @param library - the family skill library (reads only).
 * @param args - the staged record's args: `{ operation }`.
 * @returns the before/after pair, or why there is none to show.
 */
export function isContentWriteAction(action: unknown): boolean {
  return action === 'create' || action === 'update' || action === 'patch' || action === 'write_file' || action === 'remove_file'
}

export function stagedAnchorOf(operation: SkillWriteArgs): { kind: 'absent' } | { kind: 'present'; version: string } | undefined {
  const raw = operation.staged_from_sha256
  if (raw === undefined || raw === '') return undefined
  return raw === 'absent' ? { kind: 'absent' } : { kind: 'present', version: raw }
}

export function planFromStaged(operation: SkillWriteArgs, origin: WriteOrigin): SkillWritePlan | undefined {
  const name = typeof operation.name === 'string' ? operation.name.trim() : ''
  if (name === '') return undefined
  const anchor = stagedAnchorOf(operation)
  const summary = typeof operation.summary === 'string' ? operation.summary : undefined
  if (operation.action === 'create') {
    return { origin, ...(summary === undefined ? {} : { summary }), ops: [{ kind: 'createSkill', skill: name, content: operation.content ?? '', ...(origin === 'foreground' ? {} : { managed: true }) }] }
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

/** The one staged approval record: operation + its derived plan + both origins. */
export function stagedApprovalArgs(operation: SkillWriteArgs, libraryOrigin: WriteOrigin, reviewOrigin: WriteOrigin): { operation: SkillWriteArgs; plan?: SkillWritePlan; origin: WriteOrigin; libraryOrigin: WriteOrigin } {
  const plan = planFromStaged(operation, libraryOrigin)
  return { operation, ...(plan === undefined ? {} : { plan }), origin: reviewOrigin, libraryOrigin }
}

export async function stagedTreeDigest(library: PreviewLibrary, names: readonly string[]): Promise<string | undefined> {
  const parts: string[] = []
  for (const name of [...new Set(names)].sort()) {
    let body: string | null
    try { body = await library.read(name) } catch { return undefined }
    parts.push('skill:' + name + ':' + (body === null ? 'absent' : contentHash(body)))
    const support = await library.listSupportFiles(name)
    if (isUnknown(support)) return undefined
    if (!isPresent(support)) continue
    for (const path of [...support.value].sort()) {
      const content = await library.readSupportFileProbe(name, path)
      if (isUnknown(content)) return undefined
      parts.push('file:' + name + '/' + path + ':' + (isPresent(content) ? contentHash(content.value) : 'absent'))
    }
  }
  return contentHash(parts.join('\n'))
}

export async function previewSkillWrite(library: PreviewLibrary, args: unknown): Promise<PreviewAnswer> {
  const wrapped = (args ?? {}) as { operation?: SkillWriteArgs }
  const operation = wrapped.operation ?? {}
  const name = typeof operation.name === 'string' ? operation.name.trim() : ''
  if (name === '') return { available: false, reason: '这条暂存写入没有指明技能' }
  const filePath = typeof operation.file_path === 'string' && operation.file_path !== '' ? operation.file_path : null
  const path = filePath ?? 'SKILL.md'
  // S4-01 (G0/0.7): built on the library OWN three-state read (readSkillProbe/readSupportFileProbe),
  // not on a local try/catch around an absorbing read. The library absorbs ENOENT/EISDIR and rethrows
  // everything else by contract, and a rethrow read as "absent" let an unverifiable target pass the
  // anchor - the downgrade the library docblock warns about. `unknown` now refuses the approval, and
  // the three states are named once in the library instead of re-derived at each call site.
  const probe = filePath === null
    ? await library.readSkillProbe(name)
    : await library.readSupportFileProbe(name, filePath)
  if (isUnknown(probe)) {
    return { available: false, reason: '目标当前读不到（' + probe.reason + '），无法核验暂存锚点 —— 先修好可读性再批准' }
  }
  const before: string | null = isPresent(probe) ? probe.value : null
  const staged = operation.staged_from_sha256
  const anchor: WriteAnchor | undefined = typeof staged === 'string' && staged !== ''
    ? staged === 'absent' ? { absent: true } : { sha256: staged }
    : undefined
  if (anchorVerdict(anchor, before) !== 'match') {
    return { available: false, reason: '目标在这次写入暂存之后发生了变化 —— 批准它会被拒绝' }
  }
  const action = typeof operation.action === 'string' ? operation.action : ''
  /**
   * The bytes the write path commits for a body.
   *
   * T2-04/A19: the library normalizes frontmatter ONLY for SKILL.md (skill-store's `target === skillMd`
   * branch); a support-file write commits the bytes with the trailing-newline rule and nothing else. The
   * preview used to run the SKILL.md pass on EVERY target, so a support file whose body opens with a
   * `---` fence (routine in reference docs) was shown with quoted YAML values — or refused outright with
   * "frontmatter cannot be auto-fixed" — while the approve path stored the untouched bytes: the operator
   * decided on a diff the write path never produces. `filePath === null` is exactly "the target is
   * SKILL.md", the same discrimination the library makes.
   */
  const bodyOnDisk = (content: string): PreviewAnswer => {
    if (filePath !== null) return { available: true, path, before, after: content.trimEnd() + '\n' }
    const norm = normalizeFrontmatter(content)
    if (norm.issues.length > 0) return { available: false, reason: 'frontmatter 无法自动修复：' + norm.issues.join('; ') }
    return { available: true, path, before, after: (norm.changed ? norm.content : content).trimEnd() + '\n' }
  }
  if (action === 'create' || action === 'update') {
    return typeof operation.content === 'string' ? bodyOnDisk(operation.content) : { available: false, reason: '"' + action + '" 没有携带内容' }
  }
  if (action === 'patch') {
    if (before === null) return { available: false, reason: '该技能没有可修补的正文' }
    const section = operation.section
    if (section !== undefined && section !== null) {
      if (typeof section.heading !== 'string' || typeof section.content !== 'string') {
        return { available: false, reason: '章节改写需要 heading 与 content，无法预览' }
      }
      const projected = projectSectionEdit(before, {
        heading: section.heading,
        content: section.content,
        ...typeof section.start === 'string' ? { start: section.start } : {},
        ...typeof section.end === 'string' ? { end: section.end } : {},
      })
      return projected.ok
        ? bodyOnDisk(projected.markdown)
        : { available: false, reason: projected.message }
    }
    const patched = fuzzyPatch(before, operation.old_string ?? '', operation.new_string ?? '', operation.replace_all === true)
    return patched === null
      ? { available: false, reason: '暂存的旧文本不在当前正文里 —— 批准它会被拒绝' }
      : bodyOnDisk(patched)
  }
  if (action === 'write_file') {
    if (typeof operation.file_content !== 'string') return { available: false, reason: '"write_file" 没有携带内容' }
    // Support files are stored byte-verbatim (no frontmatter pass, no trailing-newline rule).
    return { available: true, path, before, after: operation.file_content }
  }
  if (action === 'remove_file') {
    return before === null
      ? { available: false, reason: '该支撑文件不存在，无法移除' }
      : { available: true, path, before, after: null }
  }
  if (action === 'restructure') {
    if (before === null) return { available: false, reason: '该技能没有可重构的正文' }
    const moves: SkillRestructureMove[] = (Array.isArray(operation.restructure) ? operation.restructure : []).map(item => ({
      heading: typeof item?.heading === 'string' ? item.heading : '',
      ...(typeof item?.start === 'string' ? { start: item.start } : {}),
      ...(typeof item?.end === 'string' ? { end: item.end } : {}),
      toFile: typeof item?.to_file === 'string' ? item.to_file : '',
    }))
    const projected = projectRestructureMarkdown(before, moves)
    if (!projected.ok) return { available: false, reason: projected.message }
    const files: Array<{ path: string; before: string | null; after: string | null }> = []
    const byRel = new Map<string, string[]>()
    for (const section of projected.sections) {
      const texts = byRel.get(section.rel) ?? []
      texts.push(section.text)
      byRel.set(section.rel, texts)
    }
    for (const [rel, texts] of [...byRel.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const current = await library.readSupportFile(name, rel)
      const base = current?.trimEnd() ?? ''
      files.push({ path: name + '/' + rel, before: current, after: base === '' ? texts.join('\n\n') : base + '\n\n' + texts.join('\n\n') })
    }
    return { available: true, path: 'SKILL.md', before, after: projected.body, files }
  }
  if (action === 'delete') {
    return before === null
      ? { available: false, reason: '该技能没有可删除的正文' }
      : { available: true, path, before, after: null }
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
  return { available: false, reason: '"' + action + '" has no byte-level preview' }
}


