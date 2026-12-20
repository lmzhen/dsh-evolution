/**
 * Pure consolidate plan for the umbrella/consolidate flow (28 §3.5; old
 * `skill-store.ts:2649-2888` split into one pure planner; CS-03/15 fixed).
 *
 * Append mode appends each source body to the umbrella (re-homing cited support
 * files when `referenceRewrite='apply'`); reference mode demotes a source into
 * `references/<source>.md` and appends a same-EOL pointer block. Every source is
 * archived with absorbed-into metadata fixed at plan time (the single TxPlan that
 * executes this is the service's job — no archive-then-rollback dance here).
 */
import { appendMarkdownBlock, appendPointerBlocks, pointerBlockLines, parseSkillDoc, renderSkillDoc, validateSkillFrontmatter } from './skill-doc.ts'
import { scanSupportRefs } from '../../shared/references.ts'
import { applyReferenceRewrite, assertNoOldToken, describeReferenceRewrite } from './reference-rewrite.ts'
import { planReferenceRewrite, planRehoming, type ReferenceMove } from '../../shared/references.ts'
import { rewriteCitationsToFile } from '../../shared/reference-rewrite.ts'
import { archiveDirectoryFor, isSkillName, supportListing, validateSupportPath } from './skill-identity.ts'

export type ConsolidateMode = 'append' | 'reference'

/** Reference rewrite policy: `off` keeps the old refusal, `plan` (default) reports the plan and refuses, `apply` executes. */
export type ReferenceRewritePolicy = 'off' | 'plan' | 'apply'

export interface ConsolidateTargetInput {
  name: string
  /** Target SKILL.md bytes at plan time. */
  markdown: string
  /** Target support listing entries (one-level); null = unreadable (fail-closed). */
  listing: readonly string[] | null
  /** Plan-time target support bytes keyed by support path; null = known absent. */
  support?: Readonly<Record<string, string | null>> | undefined
}

export interface ConsolidateSourceInput {
  name: string
  /** Source SKILL.md bytes at plan time. */
  markdown: string
  /** Source support listing entries (one-level); null = unreadable (fail-closed). */
  listing: readonly string[] | null
  /** Plan-time source support bytes keyed by support path; required for every re-homed file. */
  support?: Readonly<Record<string, string>> | undefined
}

export interface PlanConsolidateInput {
  target: ConsolidateTargetInput
  sources: readonly ConsolidateSourceInput[]
  mode: ConsolidateMode
  /** Default `plan`. */
  referenceRewrite?: ReferenceRewritePolicy | undefined
  /** Fixed ISO timestamp for consolidation comments/archive metadata (plan-time constant). */
  at: string
  /** Archive directory names already taken (collision avoidance); chosen names are fixed in the plan. */
  takenArchiveDirs?: readonly string[] | undefined
}

/** One target support write (new or appended), with its plan-time CAS baseline. */
export interface ConsolidateFileWrite {
  rel: string
  content: string
  current: string | null
}

/** One source to archive with absorbed-into metadata fixed at plan time. */
export interface ConsolidateArchive {
  source: string
  archiveDir: string
  absorbedInto: string
  /** `.archive-name` content. */
  archiveName: string
  /** `.archive-reason` content. */
  archiveReason: string
  /**
   * Logical source paths implied by the plan inputs: `SKILL.md` plus the listed
   * support files. The archive service still reads live DB paths (markers and
   * nested support entries included) when it builds the ops.
   */
  paths: readonly string[]
}

/** Audit/preview summary of one source's rewrite plan. */
export interface ConsolidateRewriteSummary {
  source: string
  moves: readonly ReferenceMove[]
  edits: number
  unresolved: readonly string[]
  residualDangling: readonly string[]
  description: string
}

export interface ConsolidatePlan {
  target: string
  sources: readonly string[]
  mode: ConsolidateMode
  referenceRewrite: ReferenceRewritePolicy
  /** New full target SKILL.md (BOM repaired, target `nl` kept, validated). */
  targetMarkdown: string
  /** Target support writes in write order (re-homed support, then demoted reference docs). */
  files: readonly ConsolidateFileWrite[]
  /** Pointer blocks appended in reference mode. */
  pointerBlocks: readonly (readonly string[])[]
  rewrites: readonly ConsolidateRewriteSummary[]
  archives: readonly ConsolidateArchive[]
  warnings: readonly string[]
}

export type ConsolidatePlanResult =
  | { ok: true; plan: ConsolidatePlan }
  | { ok: false; code: string; message: string; rewrites?: readonly ConsolidateRewriteSummary[] }

function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)]
}

/** Baseline for one target support write: existing listing entry needs known content (fail-closed). */
function anchorCurrent(
  rel: string,
  targetFiles: readonly string[],
  targetSupport: Readonly<Record<string, string | null>> | undefined,
): { ok: true; current: string | null } | { ok: false } {
  const provided = targetSupport !== undefined && Object.prototype.hasOwnProperty.call(targetSupport, rel) ? targetSupport[rel] : undefined
  const listed = targetFiles.includes(rel)
  if (provided === undefined) return listed ? { ok: false } : { ok: true, current: null }
  if (provided === null) return listed ? { ok: false } : { ok: true, current: null }
  return { ok: true, current: provided }
}

interface SourceRewriteContext {
  source: ConsolidateSourceInput
  sourceFiles: readonly string[]
  /** Existing target support files (for the write baseline). */
  targetFiles: readonly string[]
  /** Plan-time target support bytes keyed by path. */
  targetSupport: Readonly<Record<string, string | null>> | undefined
  /** Every target path that already exists or is reserved by this plan (existing files + demoted rels + prior writes). */
  taken: readonly string[]
  /** Target paths the plan will leave in place (existing + reserved + prior + this plan's moves). */
  available: readonly string[]
  body: string
  policy: ReferenceRewritePolicy
}

type SourceRewriteOutcome =
  | { kind: 'none'; rewritten: string }
  | { kind: 'apply'; rewritten: string; writes: ConsolidateFileWrite[]; summary: ConsolidateRewriteSummary }
  | { kind: 'refuse'; code: string; message: string; summary?: ConsolidateRewriteSummary }

/** Plan (and with policy=apply execute) the support re-homing for one source body. */
function rewriteSourceBody(ctx: SourceRewriteContext): SourceRewriteOutcome {
  if (ctx.policy === 'off') {
    return { kind: 'refuse', code: 'reference-rewrite-off', message: `合并被拒绝：来源技能「${ctx.source.name}」的正文引用了支撑文件，而 referenceRewrite=off。请改用 mode:'reference'，或直接归档整个包。` }
  }
  const rehome = planRehoming(ctx.sourceFiles, ctx.taken, ctx.source.name)
  if (rehome.unsafe.length > 0) {
    return { kind: 'refuse', code: 'rehome-target-unsafe', message: '合并被拒绝：re-home 目标不安全（' + rehome.unsafe.join(', ') + '）。' }
  }
  const available = uniqueStrings([...ctx.available, ...rehome.moves.map((move) => move.to)])
  const plan = planReferenceRewrite({ content: ctx.body, files: ctx.sourceFiles, moves: rehome.moves, targetFiles: available })
  const summary: ConsolidateRewriteSummary = {
    source: ctx.source.name,
    moves: plan.moves,
    edits: plan.edits.length,
    unresolved: plan.unresolved,
    residualDangling: plan.residualDangling,
    description: describeReferenceRewrite(plan),
  }
  if (ctx.policy === 'plan') {
    return { kind: 'refuse', code: 'reference-rewrite-plan', message: `合并被拒绝：来源技能「${ctx.source.name}」的正文引用了支撑文件（${[...plan.unresolved, ...plan.residualDangling].join(', ') || 're-home needed'}）。 ${summary.description}`, summary }
  }
  if (plan.unresolved.length > 0 || plan.residualDangling.length > 0) {
    return { kind: 'refuse', code: 'support-dangling', message: `合并被拒绝：引用改写后仍有悬空（${[...plan.unresolved, ...plan.residualDangling].join(', ')}）。 ${summary.description}`, summary }
  }
  const rewritten = applyReferenceRewrite(ctx.body, plan.edits)
  const residue = assertNoOldToken(rewritten, plan.edits)
  if (!residue.ok) {
    return { kind: 'refuse', code: 'old-token-remaining', message: `合并被拒绝：改写后仍残留旧引用（${residue.remaining.map((entry) => `L${entry.line} ${entry.raw}`).join(', ')}）。`, summary }
  }
  const writes: ConsolidateFileWrite[] = []
  for (const move of plan.moves) {
    const content = ctx.source.support?.[move.from]
    if (content === undefined) return { kind: 'refuse', code: 'support-missing', message: `合并被拒绝：无法读取 source support 文件 ${move.from}。`, summary }
    const anchor = anchorCurrent(move.to, ctx.targetFiles, ctx.targetSupport)
    if (!anchor.ok) return { kind: 'refuse', code: 'support-anchor-unknown', message: `合并被拒绝：目标支撑基线不可判定 ${move.to}。`, summary }
    writes.push({ rel: move.to, content, current: anchor.current })
  }
  return { kind: 'apply', rewritten, writes, summary }
}

/** Plan the archive of one source (paths + fixed metadata); archive directory collisions are resolved deterministically. */
function archiveFor(
  source: ConsolidateSourceInput,
  sourceFiles: readonly string[],
  targetName: string,
  at: string,
  takenArchiveDirs: readonly string[],
): ConsolidateArchive {
  const archiveDir = archiveDirectoryFor(source.name, at, takenArchiveDirs)
  return {
    source: source.name,
    archiveDir,
    absorbedInto: targetName,
    archiveName: `${source.name}\n`,
    archiveReason: `${at}: Consolidated into ${targetName}\n`,
    paths: [`skills/${source.name}/SKILL.md`, ...sourceFiles.map((rel) => `skills/${source.name}/${rel}`)],
  }
}

/** Build the rewrite context for one source: existing + reserved + prior writes are all "taken" and "available". */
function contextFor(
  source: ConsolidateSourceInput,
  sourceFiles: readonly string[],
  targetFiles: readonly string[],
  reservedRels: readonly string[],
  priorWrites: readonly string[],
  targetSupport: Readonly<Record<string, string | null>> | undefined,
  body: string,
  policy: ReferenceRewritePolicy,
): SourceRewriteContext {
  const known = [...targetFiles, ...reservedRels, ...priorWrites]
  return { source, sourceFiles, targetFiles, targetSupport, taken: known, available: known, body, policy }
}

/**
 * Build one pure consolidate plan. No IO, no writes.
 * @param input - target/source documents, support listings + baselines, mode, rewrite policy, fixed timestamp.
 * @returns the plan or a typed refusal (append/reference support rewrites refuse under policy `plan`).
 */
export function planConsolidate(input: PlanConsolidateInput): ConsolidatePlanResult {
  const targetName = input.target.name.trim()
  if (!isSkillName(targetName)) return { ok: false, code: 'SKILL_INVALID', message: `技能名不合法：${input.target.name}` }
  const sourceNames = uniqueStrings(input.sources.map((source) => source.name.trim())).filter((name) => name !== targetName)
  if (sourceNames.length === 0) return { ok: false, code: 'consolidate-sources', message: '合并至少需要一个互不相同的来源技能。' }
  for (const name of sourceNames) {
    if (!isSkillName(name)) return { ok: false, code: 'SKILL_INVALID', message: `技能名不合法：${name}` }
  }
  const sourceByName = new Map(input.sources.map((source) => [source.name.trim(), source]))
  const orderedSources = sourceNames.map((name) => sourceByName.get(name) as ConsolidateSourceInput)
  const targetValidated = validateSkillFrontmatter(input.target.markdown, targetName)
  if (!targetValidated.ok) return { ok: false, code: targetValidated.code, message: `target 校验失败：${targetValidated.message}` }
  if (input.target.listing === null) return { ok: false, code: 'support-unknown', message: 'target 支撑文件列表不可读；拒绝在不确定的闭包上合并。' }
  for (const source of orderedSources) {
    if (source.listing === null) return { ok: false, code: 'support-unknown', message: `来源技能「${source.name}」的支撑文件列表不可读；拒绝在不确定的闭包上合并。` }
  }
  const policy = input.referenceRewrite ?? 'plan'
  const mode = input.mode
  const targetListing = supportListing(input.target.listing)
  const targetFiles = targetListing.kind === 'present' ? targetListing.files : []
  const reservedRels = mode === 'reference' ? orderedSources.map((source) => `references/${source.name}.md`) : []
  const priorWrites: string[] = []
  const files: ConsolidateFileWrite[] = []
  const rewrites: ConsolidateRewriteSummary[] = []
  const archives: ConsolidateArchive[] = []
  const parts: string[] = []
  const pointerBlocks: string[][] = []
  const takenArchiveDirs: string[] = [...(input.takenArchiveDirs ?? [])]
  for (const source of orderedSources) {
    const sourceFilesRead = supportListing(source.listing)
    const sourceFiles = sourceFilesRead.kind === 'present' ? sourceFilesRead.files : []
    const parsed = parseSkillDoc(source.markdown)
    if (parsed === null) return { ok: false, code: 'SKILL_INVALID', message: `来源技能「${source.name}」没有有效的 frontmatter/正文；拒绝合并。` }
    const rawBody = parsed.body.trim()
    const bodyRefs = scanSupportRefs(rawBody)
    const needsRewrite = mode === 'append' ? sourceFiles.length > 0 || bodyRefs.length > 0 : bodyRefs.length > 0
    const ctx = contextFor(source, sourceFiles, targetFiles, reservedRels, priorWrites, input.target.support, rawBody, policy)
    let rewrittenBody = rawBody
    if (needsRewrite) {
      const outcome = rewriteSourceBody(ctx)
      if (outcome.kind === 'refuse') {
        const summaries = outcome.summary === undefined ? [] : [outcome.summary]
        const fromEarlier = rewrites
        return { ok: false, code: outcome.code, message: outcome.message, rewrites: [...fromEarlier, ...summaries] }
      }
      if (outcome.kind === 'apply') {
        rewrittenBody = outcome.rewritten
        files.push(...outcome.writes)
        priorWrites.push(...outcome.writes.map((write) => write.rel))
        rewrites.push(outcome.summary)
      }
    }
    if (mode === 'append') {
      parts.push(`\n<!-- consolidated from ${source.name} at ${input.at} -->\n${rewrittenBody.trim()}`)
    } else {
      const demotedRel = `references/${source.name}.md`
      if (validateSupportPath(demotedRel) !== null) return { ok: false, code: 'rehome-target-unsafe', message: `合并被拒绝：降级目标不安全 ${demotedRel}。`, rewrites }
      const demotedContent = `<!-- demoted from ${source.name} at ${input.at} -->\n${rewriteCitationsToFile(rewrittenBody, demotedRel).trim()}\n`
      const anchor = anchorCurrent(demotedRel, targetFiles, input.target.support)
      if (!anchor.ok) return { ok: false, code: 'support-anchor-unknown', message: `合并被拒绝：目标支撑基线不可判定 ${demotedRel}。`, rewrites }
      files.push({ rel: demotedRel, content: appendMarkdownBlock(anchor.current?.trimEnd() ?? '', demotedContent), current: anchor.current })
      priorWrites.push(demotedRel)
      pointerBlocks.push(pointerBlockLines(demotedRel, []))
    }
    const archive = archiveFor(source, sourceFiles, targetName, input.at, takenArchiveDirs)
    takenArchiveDirs.push(archive.archiveDir)
    archives.push(archive)
  }
  const candidate = mode === 'append' ? input.target.markdown.trimEnd() + parts.join('\n') + '\n' : appendPointerBlocks(input.target.markdown, pointerBlocks)
  const validated = validateSkillFrontmatter(candidate, targetName)
  if (!validated.ok) return { ok: false, code: validated.code, message: `目标合并校验失败：${validated.message}`, rewrites }
  return {
    ok: true,
    plan: {
      target: targetName,
      sources: sourceNames,
      mode,
      referenceRewrite: policy,
      targetMarkdown: renderSkillDoc(validated.doc),
      files,
      pointerBlocks,
      rewrites,
      archives,
      warnings: [],
    },
  }
}
