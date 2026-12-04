/**
 * Model-facing skill_manage tool over ctx.evolutionIo + ctx.skillUsage.
 *
 * Mutations pass through the evolution approval seam when it is mounted;
 * approved/staged background writes are replayed by the registered runner.
 * On LIVE skills, archive is the maximum destructive action and every
 * curator mutation is snapshot-reversible. Two retention hard-deletes exist
 * by design, both mtime-gated and logged: expired ARCHIVES are pruned after
 * 365 days (skill-store `pruneExpiredArchives`), and pre-run snapshots are
 * capped at the newest 5 — restore-ability holds inside those windows.
 *
 * 0.3.18 (E-70) — pin/unpin are deliberately OUTSIDE the approval seam:
 * pinning only lifts/restores the curator-lifecycle freeze and is fully
 * reversible by the same tool; routing it through `policy:'ask'` would let a
 * staged-then-stale request hold the library in a pinned state invisibly.
 * The tradeoff (no approval on a lifecycle-flag flip) is accepted and
 * documented in the README Safety model section.
 * @module @deepseek-ai/dsh-tool-skill-manage
 */

import { platformEvents, settingsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { Context, Fiber, Volatile } from '@deepseek-ai/cordis'
import { currentReviewContext, skillWriteGateContext, protectedSkillNamesOf, authorityFrom, compareTextBudget, measureUnit, TEXT_BUDGETS } from '@deepseek-ai/dsh-evolution-core'
import { effectiveSessionPolicy, type ApprovalLike, type PreviewAnswer, type WritePreview } from '@deepseek-ai/dsh-evolution-approval'
import z from '@deepseek-ai/schemastery'
import type { SystemPromptPort } from '@deepseek-ai/dsh-evolution-platform/contract'
import { registerEvolutionTool, skillsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import { defineTool } from '@deepseek-ai/dsh-evolution-platform/values'
import type { Agent } from '@deepseek-ai/dsh-evolution-platform/contract'
import type {} from '@deepseek-ai/dsh-evolution-core/io-registry'
import { clampOnce, liveBool, unwrapLive, contentHash, evolutionIoAdapter, DEFAULT_ARCHIVE_RETENTION_POLICY, DEFAULT_CITATION_POLICY, DEFAULT_REFERENCE_REWRITE_POLICY, DEFAULT_SKILL_LIMITS, DEFAULT_SKILL_VERSION_KEEP, DEFAULT_SUPPORT_FILE_CHAR_POLICY, paramRowId, policyStageLimits, userSetKeys, type PolicyStageFields, DSH_AUTHORING_STANDARDS, callingScope, isPresent, isUnknown, probePresent, probeUnknown, type Probe, SKILLS_GUIDANCE, SKILLS_GUIDANCE_SECTION_ORDER, computeDedupGroups, nearDuplicateSummaries, type SkillLimits } from '@deepseek-ai/dsh-evolution-core'
import { DEFAULT_SKILL_WRITE_SUMMARY_CHARS, newSkillLibrary, normalizeChangeSummary, resolveExecOrigins, sessionReadSkillNames, sessionReadSupportFiles, authoringFeedback, parseFrontmatter, projectRestructureMarkdown, projectSectionEdit, type ChangeSummary, type SkillActionResult, type SkillRestructureMove, type WriteOrigin } from '@deepseek-ai/dsh-evolution-core/skills'
import { installSkillObservationListener } from './skill-observations.ts'
import { SkillObservationStore, SkillWriteService, skillBodyTarget, skillSupportTarget, type SkillWritePlan, type SkillWritePlanResult, type SkillWriteServiceResult } from '@deepseek-ai/dsh-evolution-core/skills'
import { fuzzyPatch } from '@deepseek-ai/dsh-evolution-core'
import { anchorVerdict, normalizeFrontmatter } from '@deepseek-ai/dsh-evolution-core/skills'
import { createSubagentChannel } from '@deepseek-ai/dsh-evolution-core'
import { buildExtractPlanFromLibrary, ownerDecisionText, EXTRACT_PROMPT_V1, ownerCandidatesFromSummaries, projectExtractBodies, proposalFromPlan, readProposalReport, writeProposalReport, type ExtractPlanLibrary, type ExtractPartRequest, type SkillPlan } from '@deepseek-ai/dsh-evolution-core/extract'
import type { CitationPolicy, EvolutionIoLike, LiveValue, SupportFileCharPolicy } from '@deepseek-ai/dsh-evolution-core'
import type { WriteAnchor } from '@deepseek-ai/dsh-evolution-core/skills'
import type { SkillSummary } from '@deepseek-ai/dsh-evolution-platform/contract'
import type {} from '@deepseek-ai/dsh-evolution-skill-discovery/usage'
import { DEFAULT_WRITE_CONFIRM_MODE, DEFAULT_WRITE_CONFIRM_TIMEOUT_SECONDS, runWriteGates, type WriteConfirmMode, type WriteConfirmRequest } from '@deepseek-ai/dsh-evolution-core'
import { commitSkillAction, isReadOnlySkillAction, skillActionOf } from './skill-actions.ts'
/** F-2: the read-only criterion is the action table's mutates flag. */
const isReadOnlyAction = isReadOnlySkillAction

/**
 * Every skill directory one action may WRITE. The cross-source gate and the
 * approval tree summary used to inspect only `name`; an extract writes its
 * owner (`to_skill`), which can be a different skill (T1-04).
 */
export function skillWriteRoots(action: unknown, args: Record<string, unknown>): string[] {
  const roots = new Set<string>()
  if (typeof args.name === 'string' && args.name.trim() !== '') roots.add(args.name.trim())
  if (action === 'extract' && Array.isArray(args.extract)) {
    for (const entry of args.extract) {
      if (typeof entry !== 'object' || entry === null) continue
      const toSkill = (entry as { to_skill?: unknown }).to_skill
      if (typeof toSkill === 'string' && toSkill.trim() !== '') roots.add(toSkill.trim())
    }
  }
  return [...roots]
}

export const name = 'tool-skill-manage'
/**
 * `evolutionMutationAuthority` is deliberately NOT injected. Cordis inject names are
 * REQUIRED dependencies: `Fiber._refresh()` keeps the epoch INACTIVE while one is
 * missing, so the whole row — and therefore `skill_manage` — would disappear from any
 * composition that mounts this row without the authority. The library resolves the
 * lock and the home fence at write time instead (see `newSkillLibrary`), which heals a
 * late `provide` without turning the authority into a mount-time prerequisite.
 * `evolutionActivationReady` IS required (R-P1-1): the skill library and its
 * usage/suppressed sidecar medium are built in apply, so this row must wait for
 * the store row to finish promoting a staged v2 migration first.
 */
export const inject = ['tools', 'skillUsage', 'evolutionIo', 'evolutionActivationReady']

/** 0.3.18 (E-70): review output lists at most this many near-duplicate groups
 * (a cap, not a per-group limit) — the one named bound for the slice below. */
const MAX_DEDUP_GROUPS_IN_REVIEW = 3

/** B4 (design §4.3): the prompt variable that carries the protected-skill list into the guidance
 * section. Names must match the platform's `[a-z][a-z0-9_]*` reference syntax. */
const PROTECTED_SKILLS_VARIABLE = 'evolution_skill_guard'

/** Names shown inline before the line collapses to a count — the guidance is in EVERY request, so
 * the line is bounded even when the policy protects a long list. */
const PROTECTED_SKILLS_INLINE_MAX = 12

/** The guidance section's text: `SKILLS_GUIDANCE` followed by the variable reference. Composed HERE
 * rather than inside the core constant, because the review prompts share that constant and no
 * variable is registered for them. */
const GUIDANCE_WITH_GUARD = `${SKILLS_GUIDANCE}{{${PROTECTED_SKILLS_VARIABLE}}}`

export interface Config {
  /** Skill tree root; empty uses $DSH_HOME/skills. Align with skill-usage/catalog rows. */
  root?: string
  maxSkillNameLength?: Volatile<number>
  maxDescriptionLength?: Volatile<number>
  /** Read cap for SKILL.md writes — the CANONICAL registry id (G1) and a LIVE row
   * field; G0/S0.3: the removed live-row alias `maxSkillContentChars` is migration
   * input only. No schema default: the alias carries it, and a default on the
   * canonical key would fill it and make the alias unreachable. */
  skillContentChars?: Volatile<number | undefined>
  /** Refuse a move that would leave a dangling reference, or verify it — the
   * CANONICAL registry id (G1). The user layer sits above the policy stages,
   * which sit above this row. */
  citationPolicy?: Volatile<CitationPolicy | undefined>
  /** Warn about an oversize support file, or refuse the write — the CANONICAL
   * registry id (G1). */
  supportFileCharPolicy?: Volatile<SupportFileCharPolicy | undefined>
  maxSkillFileBytes?: Volatile<number>
  /** When true, create/update refuse a description over the 60-char authoring bar (default: advisory feedback only). */
  descriptionStrict?: Volatile<boolean>
  /** V10-03 (P2-18): threat-scan exemption labels forwarded to the skill
   * write path (core `ScanOptions.excludeLabels`). Default empty — the
   * strict ANY-hit-blocks behavior is unchanged; deployments opt in per
   * label for known false-positive content. */
  threatExemptLabels?: string[]
  /** OPT-19 (2026-09, plan D3): when true, a write whose name the platform
   * catalog resolves to a NON-family source (project/custom sources outrank
   * the family tree) is REFUSED instead of warned about. Default false —
   * warn only, keeping the family tree an autonomous evolution zone. */
  strictCrossSource?: Volatile<boolean>
  /** Content versions retained per skill (skill-history.ts). E2: a deployment value on this row,
   * like the four caps above — the settings layer deliberately has no card for it (retention is
   * storage policy, not an authoring knob). */
  skillVersionKeep?: number
  /** Hard cap for the one-line change summary; E2 internal (restart-only), no settings card. */
  skillWriteSummaryChars?: number
  /** What the ONE confirmation before a create or a bare delete does (registry `skillWriteConfirm`).
   * Default `auto`: an unattended run must not park a tool call on a question nobody will answer. */
  skillWriteConfirm?: Volatile<WriteConfirmMode>
  /** Seconds a `timeout`-mode prompt waits for an answer before the write is cancelled. */
  skillWriteConfirmTimeoutSeconds?: Volatile<number>
}

// G1: the ten E3 keys carry `.volatile()`, so the platform hands the plugin a stable
// reference it updates in place and the settings surface edits them live. The schema
// keeps NO annotation: a volatile field's output is a reference, which the annotated
// `z<Config>` reading cannot express (TS2375).
export const Config = z.object({
  root: z.string().default(''),
  // 0.3.18 (S4.6, T-13): lower bound 1 — a 0/negative limit rejected every
  // write with a meaningless message instead of failing at configuration time.
  maxSkillNameLength: z.number().min(1).default(DEFAULT_SKILL_LIMITS.maxNameLength).volatile(),
  maxDescriptionLength: z.number().min(1).default(DEFAULT_SKILL_LIMITS.maxDescriptionLength).volatile(),
  // G1: the canonical registry id, merged into the row Config. No .default():
  // rowSettings applies the factory default when the row carries no value.
  skillContentChars: z.number().min(1).volatile(),
  citationPolicy: z.union([z.const('verify'), z.const('refuse')]).volatile(),
  supportFileCharPolicy: z.union([z.const('report'), z.const('enforce')]).volatile(),
  maxSkillFileBytes: z.number().min(1).default(DEFAULT_SKILL_LIMITS.maxSkillFileBytes).volatile(),
  descriptionStrict: z.boolean().default(false).volatile(),
  // V10-03 (P2-18): default empty — the strict ANY-hit-blocks threat scan is
  // unchanged unless a deployment explicitly opts labels in.
  threatExemptLabels: z.array(z.string()).default([]),
  // OPT-19 (plan D3): default warn-only on cross-source same-name writes.
  strictCrossSource: z.boolean().default(false).volatile(),
  // skill-history.ts: how many content versions each skill keeps. E2 (restart-only):
  // storage policy, not an authoring knob — it stays out of the live set on purpose.
  // Lower bound 1 — the history trim would otherwise drop the version it just recorded.
  skillVersionKeep: z.number().min(1).default(DEFAULT_SKILL_LIMITS.versionKeep ?? DEFAULT_SKILL_VERSION_KEEP),
  // E2 internal: a one-line summary is a model-output bound, not a user authoring knob.
  skillWriteSummaryChars: z.number().min(1).default(DEFAULT_SKILL_WRITE_SUMMARY_CHARS),
  // The write-admission confirmation (0.12.0). The DEFAULT is `auto`: a background pass, a
  // scheduled review or a headless session has nobody to answer a question, and a tool call parked
  // on one blocks the run. `ask` restores the wait-forever behaviour; `timeout` asks and cancels.
  skillWriteConfirm: z.union([z.const('auto'), z.const('ask'), z.const('timeout')]).default(DEFAULT_WRITE_CONFIRM_MODE).volatile(),
  skillWriteConfirmTimeoutSeconds: z.number().min(1).default(DEFAULT_WRITE_CONFIRM_TIMEOUT_SECONDS).volatile(),
})

/** Write behaviour a user may change (G3/S3.4). Field names are the CANONICAL
 * parameter ids from the registry. The four caps are TIGHTEN-ONLY: the settings
 * `validate` hook refuses a value above what the deployment allocated, because
 * raising them would let one user widen a shared library's write budget. */
export interface SkillSettings {
  /** Character cap on a SKILL.md body. */
  skillContentChars: number
  /** Byte cap on one support file. */
  maxSkillFileBytes: number
  /** Character cap on a skill name. */
  maxSkillNameLength: number
  /** Character cap on a skill description. */
  maxDescriptionLength: number
  /** Refuse a description over the authoring bar instead of advising. */
  descriptionStrict: boolean
  /** Refuse writes whose catalog entry resolves outside the family. */
  strictCrossSource: boolean
  /** Refuse a move that would leave a dangling reference, or verify it. */
  citationPolicy: CitationPolicy
  /** Warn about an oversize support file, or refuse the write. */
  supportFileCharPolicy: SupportFileCharPolicy
  /** What the confirmation before a create or a bare delete does (0.12.0). */
  skillWriteConfirm: WriteConfirmMode
  /** Seconds a `timeout`-mode confirmation waits before the write is cancelled. */
  skillWriteConfirmTimeoutSeconds: number
}

/** The four caps a user may only tighten, in schema order (the sentry reads it). */
export const SKILL_SETTINGS_CAPS = ['skillContentChars', 'maxSkillFileBytes', 'maxSkillNameLength', 'maxDescriptionLength'] as const

/**
 * Refuse a candidate config whose cap sits ABOVE the value in effect.
 * Windows have no single-field bound the schema could express, and a user who
 * widened one would spend a budget the deployment set for the whole library. The
 * platform runs this rule through the config waterfall on every candidate BEFORE it
 * is written (config-editor/src/index.ts:103), so a widening write is refused
 * instead of stored, and the ceiling is the value in effect at that moment.
 * @param candidate - the caps of the candidate config; an absent key is unconstrained.
 * @param ceilings - the caps in effect before the write.
 * @throws when a candidate cap exceeds its ceiling.
 */
export function validateSkillSettings(
  candidate: Partial<Pick<SkillSettings, (typeof SKILL_SETTINGS_CAPS)[number]>>,
  ceilings: Pick<SkillSettings, (typeof SKILL_SETTINGS_CAPS)[number]>,
): void {
  for (const key of SKILL_SETTINGS_CAPS) {
    const next = candidate[key]
    if (next !== undefined && next > ceilings[key]) {
      throw new Error(`${key} may only be tightened: ${next} exceeds the deployment value ${ceilings[key]}`)
    }
  }
}

// 0.3.19 (W1.2): ApprovalLike is imported from evolution-approval (the one
// authoritative consumer shape) instead of this local view. 0.3.23 (G4.8,
// F-341): effectiveSessionPolicy is imported there too — the local copy is gone.

/**
 * The library surface the preview reads. The write path owns the rest (locks, gates, audit), and none
 * of it runs here: a preview reads the CURRENT bytes and computes what the replay would store.
 */
type PreviewLibrary = Pick<ReturnType<typeof newSkillLibrary>, 'root' | 'read' | 'model' | 'readSupportFile' | 'readSkillProbe' | 'readSupportFileProbe' | 'listSupportFiles'>

async function proposeExtractWithAgent(
  ctx: Context,
  parent: Agent | undefined,
  library: ExtractPlanLibrary,
  source: string,
): Promise<{ ok: true; proposal: string } | { ok: false; message: string }> {
  if (parent === undefined) return { ok: false, message: 'extract agent 不可用：当前调用没有 agent 上下文。' }
  const body = await library.read(source)
  if (body === null) return { ok: false, message: '技能「' + source + '」不存在。' }
  const summaries = await library.model.list({ withContent: true, withFrontmatter: true })
  const lookup = ownerCandidatesFromSummaries(source, summaries)
  const support = await library.listSupportFiles(source)
  const input = JSON.stringify({
    source,
    body,
    support: isPresent(support) ? support.value : null,
    candidates: lookup.candidates.map(candidate => ({ name: candidate.name, description: candidate.description, whenToUse: candidate.whenToUse ?? null, headings: candidate.headings })),
    excluded: lookup.excluded,
  })
  const outcome = await createSubagentChannel(ctx).run({
    parent,
    label: 'dsh-evolution-extract',
    kind: 'maintainer',
    allow: ['skill'],
    promptText: EXTRACT_PROMPT_V1 + '\n\nEXTRACT INPUT\n' + input,
    timeoutMs: 120_000,
    outputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['outcome', 'reason'],
      properties: {
        outcome: { type: 'string', enum: ['keep', 'extract', 'mixed', 'owner-gap'] },
        target: { type: 'string' },
        neededOwner: { type: 'string' },
        reason: { type: 'string' },
        parts: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['heading'], properties: { heading: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' } } } },
      },
    },
  })
  if (outcome.kind !== 'ok') return { ok: false, message: 'extract agent 不可用：' + ('reason' in outcome ? outcome.reason : outcome.kind) }
  return { ok: true, proposal: JSON.stringify(outcome.structured) }
}

/** Render agent/structured proposals as outcome lines instead of opaque JSON. */
function formatProposal(raw: string): string {
  try {
    const value = JSON.parse(raw) as { outcome?: unknown; target?: unknown; neededOwner?: unknown; reason?: unknown; parts?: unknown }
    const parts = Array.isArray(value.parts)
      ? value.parts.map(part => part !== null && typeof part === 'object' && 'heading' in part ? String((part as { heading: unknown }).heading) : '').filter(Boolean)
      : []
    return [
      'outcome: ' + String(value.outcome ?? 'unknown'),
      'target: ' + String(value.target ?? '—'),
      'neededOwner: ' + String(value.neededOwner ?? '—'),
      'parts: ' + (parts.length === 0 ? '—' : parts.join(', ')),
      ...(typeof value.reason === 'string' && value.reason !== '' ? ['reason: ' + value.reason] : []),
    ].join('\n')
  } catch { return raw }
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
function isContentWriteAction(action: unknown): boolean {
  return action === 'create' || action === 'update' || action === 'patch' || action === 'write_file' || action === 'remove_file'
}

function stagedAnchorOf(operation: SkillWriteArgs): { kind: 'absent' } | { kind: 'present'; version: string } | undefined {
  const raw = operation.staged_from_sha256
  if (raw === undefined || raw === '') return undefined
  return raw === 'absent' ? { kind: 'absent' } : { kind: 'present', version: raw }
}

function planFromStaged(operation: SkillWriteArgs, origin: WriteOrigin): SkillWritePlan | undefined {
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
function stagedApprovalArgs(operation: SkillWriteArgs, libraryOrigin: WriteOrigin, reviewOrigin: WriteOrigin): { operation: SkillWriteArgs; plan?: SkillWritePlan; origin: WriteOrigin; libraryOrigin: WriteOrigin } {
  const plan = planFromStaged(operation, libraryOrigin)
  return { operation, ...(plan === undefined ? {} : { plan }), origin: reviewOrigin, libraryOrigin }
}

async function stagedTreeDigest(library: PreviewLibrary, names: readonly string[]): Promise<string | undefined> {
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

async function previewSkillWrite(library: PreviewLibrary, args: unknown): Promise<PreviewAnswer> {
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

interface SkillWriteArgs {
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
 * The ONE "will this call write?" predicate. The approval seam, the
 * lifecycle mutating flag and the rejection classifier all read it; a
 * proposal-only call (extract dry_run or the empty-extract child proposal)
 * must neither stage nor enter the write lifecycle.
 */
export function skillWriteWillMutate(args: SkillWriteArgs): boolean {
  if (isReadOnlyAction(args.action)) return false
  if (args.action === 'extract') {
    if (args.dry_run === true) return false
    if (args.proposal_id !== undefined && args.proposal_id !== '') return true
    if (!Array.isArray(args.extract) || args.extract.length === 0) return false
  }
  return true
}

/**
 * The execution context this tool reads, as a minimal structural view of the platform's
 * `ToolRunContext` (extra fields are ignored).
 *
 * `readEvents()` is the FAMILY's structural log view (core `EvolutionSessionLogView`, A69) and is
 * what the read-before-write gate folds; a platform `Session` does not carry it and takes the
 * projection path instead, while a session object that exposes neither is "not readable", never
 * "nothing was read".
 */
interface SkillToolExec {
  agent?: {
    session?: {
      id: string
      header: { origin?: string }
      readEvents?: () => Iterable<{ type: string; data?: unknown }>
    }
  }
  /** The call's cancellation, forwarded to the confirmation prompt so a cancelled call cannot leave
   * a question waiting for an answer nobody will give. */
  signal?: AbortSignal
}

/** One abort signal that carries BOTH cancellations: the call's own (the operator cancelled the
 * turn) and the gate's deadline (`skillWriteConfirm: 'timeout'`). `undefined` when neither exists —
 * the platform's `ask()` then waits without a signal, which is the `ask` mode.
 * @param call - this call's cancellation signal, when the exec context carries one.
 * @param deadline - the gate's own deadline signal, when the mode imposes one.
 * @returns the request field to spread, or undefined when neither signal exists.
 */
function combinedSignal(call: AbortSignal | undefined, deadline: AbortSignal | undefined): { signal?: AbortSignal } | undefined {
  if (call === undefined) return deadline === undefined ? undefined : { signal: deadline }
  if (deadline === undefined) return { signal: call }
  return { signal: AbortSignal.any([call, deadline]) }
}

/** The ports the confirm gate reads; both are OPTIONAL seams on evolutionPlatform. */
interface ConfirmPorts {
  readonly agents?: AgentsLike
  readonly userQuestions?: UserQuestionsLike
}

interface ConfirmPlatform {
  readonly ports?: ConfirmPorts
}

interface ConfirmProbeContext {
  get(name: 'evolutionPlatform'): ConfirmPlatform | undefined
}

/** The platform's agent registry, as far as this tool reads it. */
interface AgentsLike {
  /** @returns the live agent whose shared agent/session id this is, if any. */
  get(id: string): unknown
}

/** The platform's question service, as far as this tool reads it. */
interface UserQuestionsLike {
  /** @returns the operator's answers, one per question. */
  ask(request: ConfirmAskRequest): Promise<{ answers: readonly { id: string; selected: readonly string[] }[] }>
}

/** One `ask()` request: the question, the agent it is routed through, and the call's cancellation. */
interface ConfirmAskRequest {
  questions: Array<{ id: string; header?: string; question: string; options?: Array<{ label: string }> }>
  agent?: unknown
  signal?: AbortSignal
}

/** The platform error code a question-service failure carries, when it carries one. */
function questionErrorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null | undefined)?.code
  return typeof code === 'string' ? code : undefined
}

/** The message of a caught platform error, for the one warning a degraded gate emits. */
function reasonOfError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The registry's live root agent for this call's session, or `undefined`.
 *
 * The registry keys agents by their shared agent/session id (platform `agent`), and the
 * platform's `ask()` accepts only an agent that is BOTH its exact live instance and not a
 * subagent — that check is `user-questions`'s `assertLiveRoot`: it compares
 * `agents.get(id)` identity and rejects `session.header.origin === 'subagent'`. Delegated
 * agents have no independent human, so the caller proceeds unconfirmed instead of blocking a
 * question on an agent no human is watching.
 * @param probe - the context, read through the optional-service probe.
 * @param exec - this call's execution context.
 * @returns the live root agent, when this session has one.
 */
function liveRootAgentOf(probe: ConfirmProbeContext, exec: SkillToolExec): unknown {
  const agents = probe.get('evolutionPlatform')?.ports?.agents
  const sessionId = exec.agent?.session?.id
  if (agents === undefined || typeof sessionId !== 'string') return undefined
  const candidate = agents.get(sessionId) as { session?: { header?: { origin?: string } } } | undefined
  return candidate !== undefined && candidate.session?.header?.origin !== 'subagent' ? candidate : undefined
}

/** The one thing the operator's answer decides: was the confirm label selected? */
function confirmedBy(
  answer: { answers: readonly { id: string; selected: readonly string[] }[] },
  questionId: string,
  confirmLabel: string,
): boolean {
  const selected = answer.answers.find(entry => entry.id === questionId)?.selected ?? []
  return selected.includes(confirmLabel)
}

export function apply(ctx: Context, rawConfig: Config = {}): void {

  // G1: suppress the platform's auto-generated settings page for this row (the
  // family renders its own card from the registry). Probed, not assumed: a host
  // without the capability still loads.
  ctx.inject(['settings'], (injected) => {
    const settings = settingsPort(injected)
    if (settings?.configure === undefined) return
    // v46 S1.12b (finding 6-1): the owner argument is what the platform looks the presentation up by.
    // Omitting it registers the suppression on the settings service's own fiber, so a row that
    // re-mounts keeps a dead key and the auto form can return (platform precedent:
    // settings.configure({ auto: false }, plugin.fiber) — settings/src/index.ts:266).
    const disposer = settings.configure({ auto: false }, ctx.fiber)
    if (typeof disposer === 'function') ctx.effect(() => disposer as () => void, 'tool-skill-manage: settings presentation')
  })
  // Hermes SKILLS_GUIDANCE parity: when the system-prompt service is mounted,
  // register the skills guidance section exactly when THIS tool mounts (i.e.
  // when `skill_manage` is actually available to the model — the DSH analogue
  // of Hermes' `if "skill_manage" in agent.valid_tool_names` condition).
  // systemPrompt is an OPTIONAL service (a host without it must still boot),
  // so it is read via the soft `ctx.get` probe — unlike `approval`, a hard
  // dependency declared in `inject`. The two styles are deliberate per
  // dependency strength (M-7).
  // P2-13 (v16): the REAL upstream type (family-completes the v15 batch —
  // tool-memory was migrated, this call site was missed).
  const systemPrompt = (ctx.get('evolutionPlatform') as {
    ports?: { systemPrompt?: SystemPromptPort }
  } | undefined)?.ports?.systemPrompt
  if (systemPrompt) {
    // B4 (design §4.3): the protected-skill list is deployment state that changes without a reload,
    // so it rides a prompt VARIABLE instead of baked section text. ONE effect registers the variable
    // and the section together: the platform throws on a section that references a prompt variable
    // that was never registered (system-prompt's own `{{name}}` validation), so a window holding only
    // one of the two would fail every request assembled during it. The section is disposed first,
    // the variable last.
    ctx.effect(() => {
      const disposeVariable = systemPrompt.variable(PROTECTED_SKILLS_VARIABLE, () => protectedSkillsLine())
      const disposeSection = systemPrompt.section({
        name: 'evolution-skills-guidance',
        order: SKILLS_GUIDANCE_SECTION_ORDER,
        text: GUIDANCE_WITH_GUARD,
      })
      return () => {
        disposeSection()
        disposeVariable()
      }
    }, 'tool-skill-manage.skills-guidance')
  }
  /** The policy snapshot's protected list, or `undefined` when the row is not mounted — read by
   * the write gates at BOTH points, through the one unknown-boundary helper above. */
  /**
   * The protected-skill line appended to the skills guidance (B4, design §4.3).
   *
   * The list is otherwise visible only to the REVIEW prompts, so the tool-path model could learn a
   * name was protected only by having a write refused — this line is what lets it avoid the call.
   * It returns `''` — never `undefined`, which the platform refuses to render — when no policy
   * row is mounted or nothing is protected, and the empty value leaves the section byte-identical
   * to the guidance alone, so the guidance's prefix-cache stability is untouched.
   * @returns the line including the newline that joins it to the guidance.
   */
  const protectedSkillsLine = (): string => {
    try {
      const names = protectedSkillNamesOf(ctx.get('evolutionPolicy')) ?? []
      if (names.length === 0) return ''
      const shown = names.slice(0, PROTECTED_SKILLS_INLINE_MAX)
      const rest = names.length - shown.length
      return `\nProtected skills (do not edit): ${shown.join(', ')}${rest > 0 ? `, and ${rest} more` : ''}`
    } catch {
      // The provider runs INSIDE prompt assembly: a throw here would fail every request of the
      // deployment, so an unreadable policy costs this line and never the prompt.
      return ''
    }
  }
  // A gate that degrades (the session log is not readable in this composition) warns ONCE: the
  // condition belongs to the deployment, not to the write.
  let writeGateWarned = false
  const warnWriteGateOnce = (message: string): void => {
    if (writeGateWarned) return
    writeGateWarned = true
    ctx.logger.warn(message)
  }
  // ③ (design §4.1): the tool path's ONE human confirmation point. Both platform seams it needs
  // are OPTIONAL (a headless deployment mounts neither), so both are soft-probed and EVERY failure
  // path PROCEEDS: the gate is UX, and the operator's own session stays the authority that asked for
  // the write. The warning latches once per process — the condition belongs to the deployment.
  const probe = ctx as unknown as ConfirmProbeContext
  let confirmWarned = false
  const confirmUnavailable = (reason: string): true => {
    if (!confirmWarned) {
      confirmWarned = true
      ctx.logger.warn(`skill_manage: the confirmation prompt could not be shown (${reason}) — the write proceeds unconfirmed.`)
    }
    return true
  }
  // A DISMISSED prompt is not consent. The platform uses `ASK_ABORTED` for
  // "aborted before anyone answered", `ASK_CANCELLED` for the operator closing
  // the card, and `ASK_TIMED_OUT` for the deadline. All three mean the human
  // did not say yes; they refuse the write like a declined prompt (E-317).
  // Every other failure stays fail-open because it means "no prompt could be
  // shown", not "the human walked away".
  const isDismissed = (error: unknown): boolean => {
    const code = questionErrorCode(error)
    return code === 'ASK_ABORTED' || code === 'ASK_CANCELLED' || code === 'ASK_TIMED_OUT'
  }
  const confirmSkillWrite = async (request: WriteConfirmRequest, exec: SkillToolExec): Promise<boolean> => {
    const questions = probe.get('evolutionPlatform')?.ports?.userQuestions
    if (questions === undefined) return confirmUnavailable('no user-questions service is mounted')
    const ask = (agent: unknown) => questions.ask({
      questions: [{
        id: request.question.id,
        header: request.question.header,
        question: request.question.question,
        options: request.question.options.map(option => ({ label: option.label })),
      }],
      agent,
      ...(combinedSignal(exec.signal, request.signal) ?? {}),
    })
    // The platform validates that the supplied agent IS the registry's exact live root, while this
    // tool's exec contract declares agent and session structurally — a wrapper that forwarded a copy
    // is rejected as CALLER_NOT_LIVE. Re-resolve through the registry for that one code only (the
    // session id is the id the registry keys agents with); every other failure proceeds.
    const declared = exec.agent
    if (declared !== undefined) {
      try {
        return confirmedBy(await ask(declared), request.question.id, request.confirmLabel)
      } catch (error) {
        if (isDismissed(error)) return false
        if (questionErrorCode(error) !== 'CALLER_NOT_LIVE') return confirmUnavailable(reasonOfError(error))
      }
    }
    const located = liveRootAgentOf(probe, exec)
    if (located === undefined) return confirmUnavailable('the calling session has no live root agent')
    try {
      return confirmedBy(await ask(located), request.question.id, request.confirmLabel)
    } catch (error) {
      return isDismissed(error) ? false : confirmUnavailable(reasonOfError(error))
    }
  }
  const io = evolutionIoAdapter(() => ctx.evolutionIo.provider())
  // V6-06 (0.3.35): the numeric limits go through a clamp so a 0/negative/NaN/±Infinity
  // value falls back to the package default instead of silently disabling the limit
  // (`limit > NaN` is always false). The schema `.min(1)` rejects 0/negative at load;
  // this clamp also covers NaN/±Infinity. G1 §8.3: the read happens at USE time, so the
  // correction warns once per KEY per mount instead of once at assembly.
  const clampedKeys = new Set<string>()
  const limit = (name: string, value: LiveValue<number>, fallback: number): number =>
    clampOnce(clampedKeys, (message) => { ctx.logger.warn(message) }, `tool-skill-manage: ${name}`, value, fallback, 1)
  /**
   * This row's write knobs as they stand RIGHT NOW (G1 §8.3) — the base layer of the
   * precedence chain. The ten E3 keys are live references the platform updates in
   * place. Every numeric field is clamped (V6-06).
   * @returns the row layer of the write settings.
   */
  const rowSettings = (): SkillSettings => ({
    skillContentChars: limit('skillContentChars', unwrapLive(rawConfig.skillContentChars), DEFAULT_SKILL_LIMITS.maxSkillContentChars),
    maxSkillFileBytes: limit('maxSkillFileBytes', rawConfig.maxSkillFileBytes, DEFAULT_SKILL_LIMITS.maxSkillFileBytes),
    maxSkillNameLength: limit('maxSkillNameLength', rawConfig.maxSkillNameLength, DEFAULT_SKILL_LIMITS.maxNameLength),
    maxDescriptionLength: limit('maxDescriptionLength', rawConfig.maxDescriptionLength, DEFAULT_SKILL_LIMITS.maxDescriptionLength),
    descriptionStrict: liveBool(rawConfig.descriptionStrict),
    strictCrossSource: liveBool(rawConfig.strictCrossSource),
    citationPolicy: unwrapLive(rawConfig.citationPolicy) ?? DEFAULT_CITATION_POLICY,
    supportFileCharPolicy: unwrapLive(rawConfig.supportFileCharPolicy) ?? DEFAULT_SUPPORT_FILE_CHAR_POLICY,
    skillWriteConfirm: unwrapLive(rawConfig.skillWriteConfirm) ?? DEFAULT_WRITE_CONFIRM_MODE,
    skillWriteConfirmTimeoutSeconds: limit('skillWriteConfirmTimeoutSeconds', rawConfig.skillWriteConfirmTimeoutSeconds, DEFAULT_WRITE_CONFIRM_TIMEOUT_SECONDS),
  })
  // S2.9 (T3-10): the settings user-layer KEY read is ONE core function (`userSetKeys`); this row
  // only names its own namespace. The review, curator and skill rows call the same reader.
  /**
   * G3/S3.4 + G1: the USER layer sits above the deployment carriers. `settings()` is
   * the one reader of this group's knobs — a key the user set (whose value arrived
   * through the row's live field), then the policy STAGES, then this row. Consumers
   * read it at USE time, so a committed change takes effect at the NEXT write with no
   * restart.
   * @returns the resolved write settings.
   */
  const settings = (): SkillSettings => {
    const row = rowSettings()
    const stages = policyStageLimits((ctx.get('evolutionPolicy') as { get?(): PolicyStageFields } | undefined)?.get?.())
    const userSet = userSetKeys(ctx, paramRowId('tool-skill-manage'))
    // Only these two knobs have a policy stage; the rest end at the row.
    return {
      ...row,
      citationPolicy: userSet.has('citationPolicy') ? row.citationPolicy : (stages.citationPolicy ?? row.citationPolicy),
      supportFileCharPolicy: userSet.has('supportFileCharPolicy') ? row.supportFileCharPolicy : (stages.supportFileCharPolicy ?? row.supportFileCharPolicy),
    }
  }
  // G3/S3.4 + G1: the library reads `this.limits.<field>` at EVERY use site, so the
  // object it was handed is the live surface — a resolved change REWRITES it instead
  // of rebuilding the library (a rebuild would drop the in-process serial chain and
  // re-copy the threat allowlist). `applyLimits()` is the ONE materialization step:
  // it runs at mount and at the top of every tool call (G1 §8.3 — read at use time,
  // no watcher). V10-03 (P2-18): the threat-exemption allowlist goes to the library
  // as its own option (→ core `ScanOptions.excludeLabels`); absent config stays `[]`.
  // Named at the call site: the construction guard reads `limits:` as the explicit
  // decision (a shorthand property reads as 'took the defaults').
  const libraryLimits: SkillLimits = {
    maxNameLength: DEFAULT_SKILL_LIMITS.maxNameLength,
    maxDescriptionLength: DEFAULT_SKILL_LIMITS.maxDescriptionLength,
    maxSkillContentChars: DEFAULT_SKILL_LIMITS.maxSkillContentChars,
    maxSkillFileBytes: DEFAULT_SKILL_LIMITS.maxSkillFileBytes,
    referenceRewrite: DEFAULT_REFERENCE_REWRITE_POLICY,
    archiveRetention: DEFAULT_ARCHIVE_RETENTION_POLICY,
    supportFileCharPolicy: DEFAULT_SUPPORT_FILE_CHAR_POLICY,
    // skill-history.ts (batch A): the same clamp covers 0/negative/NaN. E2 — the
    // steady value, not a per-call one.
    versionKeep: limit('skillVersionKeep', rawConfig.skillVersionKeep, DEFAULT_SKILL_LIMITS.versionKeep ?? DEFAULT_SKILL_VERSION_KEEP),
  }
  const library = newSkillLibrary({ authority: authorityFrom({ origin: 'foreground' }), config: rawConfig, io, limits: libraryLimits, ctx, threatExemptLabels: rawConfig.threatExemptLabels })
  // Phase C.4: one observation store and one write authority for this plugin.
  const skillObservations = new SkillObservationStore()
  installSkillObservationListener(ctx, library.root, skillObservations)
  const skillWriteService = new SkillWriteService(library, skillObservations)
  void library.recoverOnBoot().catch(error => {
    ctx.logger.warn('skill_manage: boot unit recovery failed: ' + (error instanceof Error ? error.message : String(error)))
  })
  /** Write the CURRENT resolved settings into the library's live limits object. */
  const applyLimits = (): void => {
    const resolved = settings()
    // Read the deployment carriers at apply time too: a policy edit lands on the
    // next write without a restart, exactly like a user-layer edit does.
    const stages = policyStageLimits((ctx.get('evolutionPolicy') as { get?(): PolicyStageFields } | undefined)?.get?.())
    Object.assign(libraryLimits, {
      maxNameLength: resolved.maxSkillNameLength,
      maxDescriptionLength: resolved.maxDescriptionLength,
      maxSkillContentChars: resolved.skillContentChars,
      maxSkillFileBytes: resolved.maxSkillFileBytes,
      citationPolicy: resolved.citationPolicy,
      // These two stages have no consumer in THIS package's write path (the merge
      // and the archive prune live in evolution-curator and the rollback path), so
      // they stay on the deployment policy — the registry declares them E2 for
      // exactly that reason. Only the two the owner's writes actually read are
      // user-writable.
      referenceRewrite: stages.referenceRewrite ?? DEFAULT_REFERENCE_REWRITE_POLICY,
      archiveRetention: stages.archiveRetention ?? DEFAULT_ARCHIVE_RETENTION_POLICY,
      supportFileCharPolicy: resolved.supportFileCharPolicy,
    })
  }
  // G1 §0.3 + §8.5 step 4: the tighten-only rule the old settings `validate` hook
  // enforced now rides the platform's config waterfall. The platform runs this hook on
  // every candidate BEFORE it is written (config-editor/src/index.ts:103), so a
  // widening write is refused instead of stored; the ceiling is the value in effect at
  // that moment (this row, user layer included) — the deployment's allocation, as long
  // as no widening write ever landed. The fiber guard keeps a child fiber's candidate
  // out of this row's decision (precedent: packages/llm/llm-pi-ai/src/index.ts:172-181).
  platformEvents(ctx).on('internal/config', (fiber: Fiber, next: () => unknown) => {
    const value = next()
    if (fiber !== ctx.fiber) return value
    const ceilings = rowSettings()
    validateSkillSettings(value as Partial<Pick<SkillSettings, (typeof SKILL_SETTINGS_CAPS)[number]>>, {
      skillContentChars: ceilings.skillContentChars,
      maxSkillFileBytes: ceilings.maxSkillFileBytes,
      maxSkillNameLength: ceilings.maxSkillNameLength,
      maxDescriptionLength: ceilings.maxDescriptionLength,
    })
    return value
  })
  applyLimits()
  // OPT-19 (plan D3) + v39 scope correction: a scope-less `skills.list()` reads
  // the GLOBAL layer only, so a PRESET-mounted catalog (the family's own provider
  // is a preset row) is invisible here and the guard used to no-op silently —
  // fail-open even under `strictCrossSource`. An empty or failed view is UNKNOWN,
  // not "no winner": the caller reports it, and strict mode refuses rather than
  // pretending the check ran. A non-empty view without the name stays a pass (the
  // family skill is simply not published yet).
  let crossSourceViewWarned = false
  // S1-B2: the cross-source gate as ONE function both entry points read. It
  // used to run only on the tool path, so the approval REPLAY runner
  // (approve → run('skill', …)) executed a staged write without re-checking —
  // a target claimed by a higher-priority source between staging and approve
  // still landed on the family copy under strictCrossSource. Returns the
  // refusal message, or null to proceed (warn-only latching preserved).
  // S2-O1: the refusal tail is phase-aware — staging advice speaks to the
  // writer (fix the view / drop the flag), replay advice speaks to the
  // approver (reject the record; the family copy must not take the write).
  const crossSourceRefusal = async (rawName: unknown, phase: 'stage' | 'replay' = 'stage'): Promise<{ refusal: string | null; view: readonly SkillSummary[] | null }> => {
    const replay = phase === 'replay'
    if (typeof rawName !== 'string' || rawName === '') return { refusal: null, view: null }
    const probe = await catalogWinner(rawName)
    if (isUnknown(probe)) {
      // v39: the check could not run — say so instead of pretending it passed.
      if (settings().strictCrossSource) {
        return {
          refusal: replay
            ? `Refused: the cross-source check could not be performed — ${probe.reason}. Reject this staged write, fix the catalog view, and re-stage "${rawName}".`
            : `Refused: the cross-source check could not be performed — ${probe.reason}. Fix the catalog view (or drop strictCrossSource) before writing "${rawName}".`,
          // An unreadable view is NOT an empty one: no observation to reuse either.
          view: null,
        }
      }
      if (!crossSourceViewWarned) {
        crossSourceViewWarned = true
        ctx.logger.warn(`skill_manage: cross-source check skipped for this session — ${probe.reason}`)
      }
      return { refusal: null, view: null }
    }
    // The gate only ever answers `present` or `unknown`; an `absent` probe carries no observation,
    // so it takes the same branch as an unreadable view.
    if (!isPresent(probe)) return { refusal: null, view: null }
    const { view, winner } = probe.value
    if (winner !== undefined && winner.provider !== 'dsh-evolution') {
      const message = `skill "${rawName}" resolves to a higher-priority "${winner.source}" skill (provider "${winner.provider}"); this write lands on the family copy, which the catalog does NOT serve — edit the "${winner.source}" copy or rename.`
      if (settings().strictCrossSource) return { refusal: `Refused: ${message}`, view }
      ctx.logger.warn(`skill_manage: ${message}`)
    }
    // T2-05/A20: the same listing that answered the cross-source question is handed back to the caller,
    // so an operation that needs "what exists right now" (the create-time duplicate hint) does not pay a
    // second whole-tree pass.
    return { refusal: null, view }
  }
  // `Probe` (v41 phase-1 follow-up) replaces the { winner, unverifiable } PAIR:
  // that shape allowed the illegal combination (a winner AND an unverifiable
  // reason), so "the check could not run" and "there is no winner" were only
  // told apart by convention. The union makes the third state representable
  // and the illegal one unrepresentable.
  const catalogWinner = async (name: string): Promise<Probe<{ winner: SkillSummary | undefined; view: readonly SkillSummary[] }>> => {
    const catalog = skillsPort(ctx)
    if (catalog === undefined) return probeUnknown('the skills service is not mounted')
    // V41 scope alignment: the family's own catalog provider is a PRESET row, so
    // a scope-less list() reads the global layer alone (the platform documents
    // exactly that: skill/skill/src/index.ts:113-120) and this guard would call a
    // healthy tree "empty". `callingScope` is the single verdict on whose scope
    // we ask in; an undefined scope stays an EXPLICIT global-layer read.
    const scope = callingScope(ctx)
    try {
      const summaries = await catalog.list(scope === undefined ? undefined : { scope })
      // An EMPTY but readable view is a fact (this scope has no skills), not an
      // unverifiable check. Treating it as unknown made strictCrossSource reject the
      // first create forever. A failed/absent catalog still returns unknown below.
      if (summaries.length === 0) return probePresent({ winner: undefined, view: [] })
      return probePresent({ winner: summaries.find(summary => summary.name === name), view: summaries })
    } catch (error) {
      return probeUnknown(`the catalog lookup failed (${error instanceof Error ? error.message : String(error)})`)
    }
  }

  /** Convert a SkillWriteService result to the tool's legacy action result. */
  function toActionResult(result: SkillWriteServiceResult): SkillActionResult {
    return result.ok
      ? { ok: true, message: result.message, ...(result.noop === true ? { noop: true } : {}), ...(result.path === undefined ? {} : { path: result.path }), ...(result.normalizedFrontmatterFields === undefined ? {} : { normalizedFrontmatterFields: [...result.normalizedFrontmatterFields] }) }
      : { ok: false, message: result.code === undefined ? result.message : result.code + ': ' + result.message }
  }

  /** Carry the model's summary onto a plan; the provider writes it to history/audit. */
  async function withPlanSummary(planned: Promise<SkillWritePlanResult>, summary: string | undefined): Promise<SkillWritePlanResult> {
    const result = await planned
    return result.ok && summary !== undefined && summary !== ''
      ? { ...result, plan: { ...result.plan, summary } }
      : result
  }

  /** Apply one planned write through the single provider. */
  async function applyPlanned(planned: Promise<SkillWritePlanResult>, owner: object | undefined): Promise<SkillActionResult> {
    const plan = await planned
    if (!plan.ok) return { ok: false, message: plan.code + ': ' + plan.message }
    return toActionResult(await skillWriteService.apply(plan.plan, owner))
  }

  /** Apply an explicit-anchor plan without an observation (approval replay/direct path). */
  async function applyExplicitPlan(plan: SkillWritePlan, owner?: object): Promise<SkillActionResult> {
    return toActionResult(await skillWriteService.apply(plan, owner))
  }

  /** Current bytes of one target, for the non-observation explicit path only. */
  async function explainCurrent(target: ReturnType<typeof skillBodyTarget>): Promise<{ kind: 'absent' } | { kind: 'present'; version: string }> {
    const current = target.relPath === '' ? await library.read(target.skill) : await library.readSupportFile(target.skill, target.relPath)
    return current === null ? { kind: 'absent' } : { kind: 'present', version: contentHash(current) }
  }

  function expectFromAnchor(anchor: WriteAnchor): { kind: 'absent' } | { kind: 'present'; version: string } {
    return 'absent' in anchor ? { kind: 'absent' } : { kind: 'present', version: anchor.sha256 }
  }

  /** Build an explicit target with canonical identity. */
  async function explicitTarget(name: string, filePath: string): Promise<ReturnType<typeof skillBodyTarget>> {
    return await library.identify(filePath === '' ? skillBodyTarget(name) : skillSupportTarget(name, filePath))
  }

  async function executeCore(
    args: SkillWriteArgs,
    origin: WriteOrigin = 'foreground',
    /** T2-05/A20: the whole-tree observation the cross-source gate already made for THIS operation
     * (undefined when the gate did not run or its view was empty/unreadable). */
    crossSourceView?: readonly SkillSummary[],
    /** Exact reading session for observation-based writes; undefined on approval replay. */
    owner?: object,
    /** True only for the approval runner replaying a stored record. Model tool calls
     * must never supply `staged_extract_plan` / other runner-only fields themselves. */
    replayed = false,
  ): Promise<{ ok: boolean; message: string; skills: string[]; proposal?: string }> {
    // T2-09/A24: re-materialize the write caps HERE, not only at the tool entry. The approve path
    // (registerRunner) calls this function directly, so a deployment that TIGHTENED skillContentChars /
    // maxSkillFileBytes while the record sat pending used to replay the write under the old, wider caps —
    // the same "re-judge at the bytes" rule the protected-name gate already follows at this point
    // (write-gates re-reads the protected-name list here; the caps were the half that stayed stale). One definition
    // (applyLimits), two timings: the tool entry needs fresh caps for its admission pre-checks, the
    // execution point needs them for whatever actually commits.
    applyLimits()
    const action = args.action
    const name = args.name ?? ''
    const actionMeta = skillActionOf(action)
    let change: ChangeSummary | undefined
    if (args.summary !== undefined) {
      const summaryChars = limit('skillWriteSummaryChars', rawConfig.skillWriteSummaryChars, DEFAULT_SKILL_WRITE_SUMMARY_CHARS)
      const normalized = normalizeChangeSummary(args.summary, summaryChars)
      if (!normalized.ok) {
        const reason = normalized.reason === 'length'
          ? `摘要为 ${normalized.length} 个字符，超过上限 ${summaryChars}。`
          : normalized.reason === 'multiline' ? '摘要必须是单行。' : '摘要不能为空。'
        return { ok: false, message: reason, skills: [] }
      }
      change = { text: normalized.text, source: 'model' }
    }
    if (actionMeta?.needsName === true && name === '') {
      return { ok: false, message: `动作「${action}」需要 name。`, skills: [] }
    }
    if (action === 'extract' && origin === 'background_review') {
      return { ok: false, message: '背景审查不能执行 extract：review 只提议；提取必须由显式前台工具/命令执行。', skills: [] }
    }
    if (action === 'patch' && change === undefined) {
      return { ok: false, message: '插件升级后，动作「patch」必须提供 summary（一句变更原因）。\n这是升级前的暂存记录，之后的「patch」会带有 summary。', skills: [] }
    }
    // Model-origin structural writes must explain themselves; foreground/human
    // writes keep the host fallback so the CLI and UI are never blocked.
    const structural = action === 'restructure' || action === 'extract' || action === 'delete'
    if (structural && origin !== 'foreground' && change === undefined) {
      return { ok: false, message: `动作「${action}」的后台写入必须提供 summary（一句变更原因）。`, skills: [] }
    }
    if (action === 'review') {
      // v31 TSM-05: the tree scan fails loud on a transient read error
      // (REG-01 posture) — the tool surface owes the model a structured
      // refusal, not a raw errno throw.
      try {
        return { ok: true, message: await buildSkillReviewText(), skills: [] }
      } catch (error) {
        return { ok: false, message: `skill_manage review：技能目录树扫描失败（${error instanceof Error ? error.message : String(error)}）。`, skills: [] }
      }
    }
    if (action === 'list') {
      try {
        const list = await library.list()
        const names = list.map(s => s.name)
        return { ok: true, message: names.length === 0 ? '没有找到技能。' : `已列出 ${names.length} 个技能：${names.join('、')}`, skills: names }
      } catch (error) {
        return { ok: false, message: `skill_manage list：技能目录树扫描失败（${error instanceof Error ? error.message : String(error)}）。`, skills: [] }
      }
    }
    if (action === 'feedback') {
      const service = ctx.get('evolutionFeedback') as { record?: (target: string, rating: 'negative', note?: string, kind?: 'skill') => void } | undefined
      if (service?.record === undefined) return { ok: false, message: '反馈服务未挂载，未记录。', skills: [] }
      // The old `rating` field is intentionally gone. The platform parameter schema is
      // implicit-open, so an old prompt could still pass it; refuse instead of silently recording
      // a positive request as a negative report.
      if ((args as { rating?: unknown }).rating !== undefined) {
        return { ok: false, message: 'rating 已移除：feedback 只记录负向报错，不支持正反馈。', skills: [] }
      }
      const note = typeof args.note === 'string' ? args.note.trim() : ''
      const noteLength = compareTextBudget(note, TEXT_BUDGETS.feedbackNote).value
      if (noteLength > TEXT_BUDGETS.feedbackNote.limit) return { ok: false, message: `报错说明为 ${noteLength} 个字符，超过 ${TEXT_BUDGETS.feedbackNote.limit} 上限。`, skills: [] }
      service.record(name, 'negative', note === '' ? args.problem : note, 'skill')
      return { ok: true, message: `已记录对「${name}」的报错反馈。`, skills: [] }
    }
    // The write-admission sequence, EXECUTION point (design §3): the gates whose verdict can
    // change between admission and execution run here, at the bytes. The replay channel enters
    // HERE with STORED arguments and no schema in front of it, so the scalar shape and the
    // required arguments must be decided again; the policy's protected list is re-read because a
    // record accepted under an older policy must not land on a skill the CURRENT policy protects
    // (v30 REV-02). The admission-only gates (read-before-write) stay at the tool path: their
    // verdict belongs to the writing session, which a replayed record does not have.
    const refusal = await runWriteGates(skillWriteGateContext({
      policy: ctx.get('evolutionPolicy'),
      confirm: undefined,
      readNames: undefined,
      warn: warnWriteGateOnce,
    }, { point: 'execution', args, origin }))
    if (refusal !== null) {
      return { ok: false, message: refusal, skills: [] }
    }
    let feedbackLines: string[] = []
    // v23 (AP-3) / v30 REV-03 → v35 C9: the stage-time anchor is no longer
    // compared here on a lock-free read — SkillLibrary verifies it against the
    // bytes it reads INSIDE the write's own lock, so a concurrent writer landing
    // between staging and commit is refused instead of overwritten and the replay
    // saves the extra read. The refusal wording stays THIS function's: the library
    // reports { stale, anchor } and leaves the phrasing to the caller.
    const stagedAnchor: WriteAnchor | undefined =
      typeof args.staged_from_sha256 === 'string' && args.staged_from_sha256 !== ''
        ? args.staged_from_sha256 === 'absent' ? { absent: true } : { sha256: args.staged_from_sha256 }
        : undefined
    if (typeof args.staged_tree_sha256 === 'string' && (action === 'delete' || action === 'restructure' || action === 'extract') && typeof args.name === 'string' && args.name !== '') {
      const names = [args.name]
      if (action === 'extract' && Array.isArray(args.extract)) {
        for (const item of args.extract) if (typeof item?.to_skill === 'string' && item.to_skill !== '') names.push(item.to_skill)
      }
      if (action === 'extract' && args.staged_extract_plan !== undefined) {
        names.push(args.staged_extract_plan.source, args.staged_extract_plan.target.name)
      }
      const current = await stagedTreeDigest(library, names)
      if (current !== args.staged_tree_sha256) {
        return { ok: false, message: 'SKILL_STALE_VERSION: 结构写入的输入树在这次暂存之后发生了变化，批准会执行另一份字节；请重新预览并暂存。', skills: [] }
      }
    }
    if (owner !== undefined && stagedAnchor === undefined
      && (action === 'update' || action === 'patch' || action === 'write_file' || action === 'remove_file')) {
      const protection = await library.writeProtection(name, origin)
      if (protection !== null) return { ok: false, message: `技能「${name}」受保护（${protection}）。`, skills: [] }
    }
    // H5b: legacy `skill` tool reads are bridged into observations at READ time
    // by installSkillObservationListener's session/event listener. No write-time
    // seed remains here; an unobserved write is refused by the service.
    // P0 authoring feedback: every create/update reports the description
    // against the 60-char authoring bar; the strict mode refuses a violation
    // up front (default off — advisory only, matching the platform limit).
    let candidateDescription = ''
    if ((action === 'create' || action === 'update') && args.content) {
      const parsed = parseFrontmatter(args.content)
      if (parsed) {
        const feedback = authoringFeedback(parsed.frontmatter)
        candidateDescription = parsed.frontmatter.description ?? ''
        feedbackLines = feedback.lines
        if (settings().descriptionStrict && feedback.over60) {
          return { ok: false, message: `作者检查：description 为 ${feedback.descriptionChars}/60 个字符，超过严格上限；请压到 60 以内，或设置 descriptionStrict=false。`, skills: [] }
        }
      }
    }
    let result
    let proposal: string | undefined
    const summary = typeof args.summary === 'string' ? args.summary : undefined
  const simpleActions: Record<string, () => Promise<SkillActionResult>> = {
      create: async () => {
        feedbackLines.push(...await duplicateHintLines(name, candidateDescription, crossSourceView))
        const planned = await withPlanSummary(skillWriteService.planCreate(owner ?? {}, name, args.content ?? '', origin, origin !== 'foreground'), summary)
        if (!planned.ok) return { ok: false, message: planned.code + ': ' + planned.message, skills: [] }
        return toActionResult(await skillWriteService.apply(planned.plan, owner))
      },
        update: async () => {
          if (owner !== undefined && stagedAnchor === undefined) {
            return await applyPlanned(withPlanSummary(skillWriteService.planUpdate(owner, name, args.content ?? '', origin), summary), owner)
          }
          const target = await explicitTarget(name, '')
          const expect = stagedAnchor === undefined ? await explainCurrent(target) : expectFromAnchor(stagedAnchor)
          return await applyExplicitPlan({
            origin,
            ...(summary === undefined ? {} : { summary }),
            ops: [{ kind: 'write', target, content: args.content ?? '', expect, ...expect.kind === 'absent' ? { create: false } : {} }],
          }, owner)
        },
      patch: async () => {
        const section = args.section
        let sectionEdit: { heading: string; content: string; start?: string; end?: string } | undefined
        if (section !== undefined) {
          if (typeof section.heading !== 'string' || typeof section.content !== 'string') {
            return { ok: false, message: 'patch.section 需要 heading 与 content。' }
          }
          sectionEdit = {
            heading: section.heading,
            content: section.content,
            ...typeof section.start === 'string' ? { start: section.start } : {},
            ...typeof section.end === 'string' ? { end: section.end } : {},
          }
        }
        if (owner !== undefined && stagedAnchor === undefined) {
          return await applyPlanned(withPlanSummary(skillWriteService.planPatch(owner, name, {
            ...args.old_string === undefined ? {} : { oldString: args.old_string },
            ...args.new_string === undefined ? {} : { newString: args.new_string },
            replaceAll: args.replace_all === true,
            ...args.file_path === undefined ? {} : { filePath: args.file_path },
            ...(sectionEdit === undefined ? {} : { section: sectionEdit }),
          }, origin), summary), owner)
        }
        const target = await explicitTarget(name, sectionEdit === undefined ? args.file_path ?? '' : '')
        const expect = stagedAnchor === undefined ? await explainCurrent(target) : expectFromAnchor(stagedAnchor)
        return await applyExplicitPlan({
          origin,
          ...(summary === undefined ? {} : { summary }),
          ops: [sectionEdit === undefined
            ? { kind: 'patch', target, oldString: args.old_string ?? '', newString: args.new_string ?? '', replaceAll: args.replace_all === true, expect }
            : { kind: 'patchSection', target, section: sectionEdit, expect }],
        }, owner)
      },
      delete: () => library.archive(name, args.absorbed_into ? { absorbedInto: args.absorbed_into } : {}, undefined, change),
      write_file: async () => {
        if (owner !== undefined && stagedAnchor === undefined) {
          return await applyPlanned(withPlanSummary(skillWriteService.planWriteSupport(owner, name, args.file_path ?? '', args.file_content ?? '', origin), summary), owner)
        }
        const target = await explicitTarget(name, args.file_path ?? '')
        const expect = stagedAnchor === undefined ? await explainCurrent(target) : expectFromAnchor(stagedAnchor)
        return await applyExplicitPlan({ origin, ...(summary === undefined ? {} : { summary }), ops: [{ kind: 'write', target, content: args.file_content ?? '', expect }] }, owner)
      },
      remove_file: async () => {
        if (owner !== undefined && stagedAnchor === undefined) {
          return await applyPlanned(withPlanSummary(skillWriteService.planRemoveSupport(owner, name, args.file_path ?? '', origin), summary), owner)
        }
        const target = await explicitTarget(name, args.file_path ?? '')
        const expect = stagedAnchor === undefined ? await explainCurrent(target) : expectFromAnchor(stagedAnchor)
        return await applyExplicitPlan({ origin, ...(summary === undefined ? {} : { summary }), ops: [{ kind: 'remove', target, expect }] }, owner)
      },
      pin: () => library.setPinned(name, true, origin),
      unpin: () => library.setPinned(name, false, origin),
      restructure: async () => {
        const moves = Array.isArray(args.restructure) ? args.restructure : []
        if (moves.some((move) => {
          const raw: unknown = move
          return raw === null || typeof raw !== 'object'
        })) {
          return { ok: false, message: 'restructure 的每一项都必须是带 heading 与 to_file 的对象。' }
        }
        return library.restructure(name, moves.map(move => ({
          heading: typeof move.heading === 'string' ? move.heading : '',
          ...(typeof move.start === 'string' ? { start: move.start } : {}),
          ...(typeof move.end === 'string' ? { end: move.end } : {}),
          toFile: typeof move.to_file === 'string' ? move.to_file : '',
        })), origin, change)
      },
      extract: async () => {
        if (args.staged_extract_plan !== undefined) {
          return { ok: false, message: 'staged_extract_plan 只接受已批准记录的回放，不能由模型直传。', skills: [] }
        }
        let result: SkillActionResult | undefined

      let source = typeof args.name === 'string' ? args.name : ''
      let items: ExtractPartRequest[] = Array.isArray(args.extract) ? args.extract as ExtractPartRequest[] : []
      let outcome = args.outcome
      let ownerCovers = args.owner_covers
      if (args.proposal_id !== undefined && args.proposal_id !== '') {
        const registry = ctx.get('evolutionIo') as { provider(name?: string): EvolutionIoLike } | undefined
        const io = registry?.provider()
        if (io === undefined) { result = { ok: false, message: 'proposal_id 需要 evolutionIo 提供者。' }; }
        else {
          const report = await readProposalReport(io, args.proposal_id)
          if (report === null) result = { ok: false, message: '找不到 extract proposal：' + args.proposal_id }
          else if (report.outcome === 'keep') result = { ok: false, message: '该 proposal 的结论是 keep，没有可应用提取。' }
          else if (report.outcome === 'owner-gap' || report.owner.mode !== 'covered' || report.owner.name === undefined) result = { ok: false, message: '该 proposal 未覆盖 owner（owner-gap），不能应用。' }
          else {
            source = report.source
            outcome = report.outcome === 'extract' || report.outcome === 'mixed' ? report.outcome : undefined
            ownerCovers = undefined
            items = report.parts.map(part => ({ heading: part.heading, ...(part.anchor.start === undefined ? {} : { start: part.anchor.start }), ...(part.anchor.end === undefined ? {} : { end: part.anchor.end }), to_skill: report.owner.name! }))
          }
        }
      }
      const storedPlan = args.dry_run === true ? undefined : args.staged_extract_plan
      if (storedPlan !== undefined && !replayed) {
        return { ok: false, message: 'staged_extract_plan 只接受已批准记录的回放，不能由模型直传。', skills: [] }
      }
      const built = storedPlan !== undefined && typeof storedPlan === 'object' && typeof (storedPlan as { source?: unknown }).source === 'string'
        ? { ok: true as const, plan: storedPlan, candidates: [] as Array<never>, warnings: (storedPlan as unknown as SkillPlan).warnings }
        : result === undefined
          ? await buildExtractPlanFromLibrary(library, {
            source,
            items,
            ...(outcome === undefined ? {} : { outcome }),
            ...(ownerCovers === undefined ? {} : { ownerCovers }),
          })
          : { ok: false as const, message: result.message }
      if (!built.ok) {
        result = { ok: false, message: built.message }
      } else {
        const plan: SkillPlan = built.plan
        proposal = JSON.stringify(proposalFromPlan(plan, { runId: 'tool-' + Date.now().toString(36) }))
        const ownerText = ownerDecisionText(plan.owner)
        const decisionLine = `提取判定：outcome=${plan.outcome}；target=${plan.target.name}；owner=${ownerText}`
        const candidateLines = built.candidates.slice(0, 8).map(candidate => '- ' + candidate.name + '：' + candidate.description + (candidate.whenToUse === undefined ? '' : '；whenToUse: ' + candidate.whenToUse) + (candidate.headings.length === 0 ? '' : '；headings: ' + candidate.headings.join(' / ')))
        result = args.dry_run === true
          ? { ok: true, message: '提取计划（未写入）：' + plan.parts.map(part => '## ' + part.heading).join(', ') + ' -> ' + plan.target.name + '\n' + decisionLine + (candidateLines.length === 0 ? '' : '\n候选 owner：\n' + candidateLines.join('\n')) }
          : await library.extract(plan, origin, change)
        if (result.ok && built.warnings !== undefined && built.warnings.length > 0) {
          result = { ...result, message: result.message + '\n' + built.warnings.join('\n') }
        }
        if (args.dry_run === true) {
          try {
            const registry = ctx.get('evolutionIo') as { provider(name?: string): EvolutionIoLike } | undefined
            const io = registry?.provider()
            if (io !== undefined) await writeProposalReport(io, proposalFromPlan(plan, { runId: 'tool-' + Date.now().toString(36) }))
          } catch { /* best-effort proposal report */ }
        }
        if (result.ok) result = { ...result, message: result.message + '\n' + decisionLine }
      }

        return result ?? { ok: false, message: 'extract did not produce a result' }
      },
    }
    if (action !== undefined && Object.prototype.hasOwnProperty.call(simpleActions, action)) result = await commitSkillAction(simpleActions[action]!)

    else result = { ok: false, message: `未知动作「${action}」。` }

    // v35 C9: the library refused because the anchor did not hold — report it in
    // this channel's staged wording (which kinds of drift exist is the tool's
    // vocabulary, not the library's).
    if (result.stale === true) {
      const supportAction = action === 'write_file' || action === 'remove_file'
      return {
        ok: false,
        message: 'SKILL_STALE_VERSION: ' + (supportAction
          ? `技能「${name}」的支撑文件「${args.file_path ?? ''}」在这次写入暂存之后发生了变化（或其状态无法验证）。`
          : `技能「${name}」在这次写入暂存之后发生了变化（内容${result.anchor === 'missing' ? '已不存在' : '哈希不匹配'}）。`),
        skills: [],
      }
    }
    if (result.ok) {
      if (name !== undefined && name !== '' && (action === 'create' || action === 'update' || action === 'patch')) {
        const body = action === 'create' ? (args.content ?? null) : await library.read(name)
        const bodyTokens = body === null ? null : measureUnit(body, 'tokens')
        if (bodyTokens !== null && bodyTokens > TEXT_BUDGETS.bodySoft.limit) {
          feedbackLines.push(`正文约 ${bodyTokens} tokens，超过 ${TEXT_BUDGETS.bodySoft.limit} tokens 软线；保持不改是合法的。`)
        }
      }
      // 0.3.11: the write point auto-quoted unquoted YAML-unsafe frontmatter
      // values (catalog-loadability) — surface it so the model can learn.
      if (result.normalizedFrontmatterFields && result.normalizedFrontmatterFields.length > 0) {
        feedbackLines.push(`frontmatter auto-quoted (YAML compatibility): ${result.normalizedFrontmatterFields.join(', ')}`)
      }
      // Lifecycle scope: curator only manages usage records created by the
      // background review pipeline. Keep the native runner aligned with the
      // legacy facade here, or review-created skills silently escape the
      // stale/archive lifecycle. Read-only actions (list/review) must
      // never bump counters or emit mutation events.
      const mutating = skillWriteWillMutate(args)
      // Any non-foreground writer (review channel OR delegated subagent) is an
      // agent-authored skill and must enter the lifecycle as such.
      // P2-28: the skill bytes are ALREADY durable here. Usage bookkeeping is
      // audit metadata; a failure must not turn a landed write into a retry that
      // reports "already exists". Warn and keep the write result authoritative.
      try {
        if (name && action === 'create') {
          // Authorship, not a content patch (rc.44 M3-3.3): the record must
          // EXIST from birth (created_at anchors now, quality surfaces read it)
          // but patch_count stays 0. Agent-authored creations additionally mark
          // created_by so the curator owns them. 0.3.18 (E-70): both in one
          // atomic transact — no null window between ensure and mark.
          await ctx.skillUsage.ensureRecordCreated(name, origin !== 'foreground')
        }
        if (name && action === 'delete') await ctx.skillUsage.markArchived(name)
        // Create is authorship, not a content patch (rc.44 M3-3.3): it must not
        // inflate patch_count (and through it the mutation-maturity factor).
        // 0.3.18 (E-68): a no-op patch (old===new) must not count either.
        else if (name && mutating && action !== 'create' && result.noop !== true) await ctx.skillUsage.record(name, 'patch')
      } catch (error) {
        ctx.logger.warn('evolution skill_manage: usage bookkeeping failed after the write landed: ' + (error instanceof Error ? error.message : String(error)))
      }
      // The mutation event is emitted by SkillLibrary itself (decision C):
      // every write path — tool, curator, graph, restore — now covers the
      // catalog invalidation from a single sink.
    }
    return {
      ok: result.ok,
      message: result.ok && feedbackLines.length > 0
        ? `${result.message}\n\nAuthoring check:\n${feedbackLines.map(line => `- ${line}`).join('\n')}`
        : result.message,
      skills: [],
      ...(proposal === undefined ? {} : { proposal }),
    }
  }

  /** Batch C (2026-09-27, design §3C-2): the create-time near-duplicate hint — one
   * line naming the existing skill(s) this candidate is about to near-copy, over
   * core's `summary` projection (name + description). Three properties are the
   * design's, not stylistic choices:
   *
   *   - It adds NO whole-tree pass of its own. `existing` is the listing the cross-source gate ALREADY
   *     read for this operation (T2-05/A20); only when there is none (the gate did not run, or its view
   *     was empty/unreadable) does the hint list the tree itself. The earlier wording claimed the listing
   *     "reads each SKILL.md anyway", which held only when nothing else in the operation had read the
   *     tree — on the create path the gate reads it first, so the hint WAS the second pass.
   *   - It is a HINT: the write proceeds either way (G4 — create's foreground
   *     behavior is unchanged). The model gets the news, not a refusal.
   *   - A failed listing degrades to a NAMED line, never to silence: "nothing
   *     similar was checked" and "nothing similar exists" must not look alike
   *     (the PLAN-R2 P2-5 posture the review path already takes).
   *
   * The level and the math live in core (`nearDuplicateSummaries`,
   * `SUMMARY_DUPLICATE_HINT_THRESHOLD`) — this function owns the wording only. */
  async function duplicateHintLines(name: string, description: string, existing?: readonly SkillSummary[]): Promise<string[]> {
    let matches: ReturnType<typeof nearDuplicateSummaries>
    try {
      matches = nearDuplicateSummaries({ candidate: { name, description }, existing: existing ?? await library.list() })
    } catch (error) {
      return [`Duplicate check skipped: the skill listing failed (${error instanceof Error ? error.message : String(error)}).`]
    }
    if (matches.length === 0) return []
    const named = matches.map(match => `${match.name} (${match.score.toFixed(2)})`).join(', ')
    return [`Near-duplicate of existing skill(s): ${named} — prefer patch/update on that skill over adding a near-copy.`]
  }

  async function buildSkillReviewText(): Promise<string> {
    const list = await library.list()
    const report = await ctx.skillUsage.report()
    // P1-1 (v15): the warn surface reads the UNION of the curator six-factor
    // pair and the feedback pair (field ownership on `UsageRecord` in core) —
    // negative feedback lands in feedback_warn and must show up here.
    const warnedFlag = (name: string): boolean => {
      const record = report.get(name)
      return record?.quality_warn === true || record?.feedback_warn === true
    }
    const lines = list.map((summary) => {
      const record = report.get(summary.name)
      // P3 (v16): the ⚠ marker reads the union flag directly — a skill warned
      // ONLY by feedback (curator not yet run, no quality_score) lands in the
      // aggregate "Warning skills" line and must carry the ⚠ too.
      const warned = warnedFlag(summary.name)
      const quality = record?.quality_score !== undefined
        ? ` quality:${record.quality_score.toFixed(2)}${warned ? '⚠' : ''}`
        : warned
          ? ' quality:⚠'
          : ''
      // A1-17 (v18): a failed marker probe is shown as `protection:unknown`
      // rather than omitted — the model must not read a listing as unprotected.
      const protection = summary.protectionUnknown ? ' [protection:unknown]' : summary.protectedBy ? ` [${summary.protectedBy}]` : ''
      return `- ${summary.name} | ${record?.state ?? 'active'} | use:${record?.use_count ?? 0} view:${record?.view_count ?? 0} patch:${record?.patch_count ?? 0}${quality}${protection}`
    })
    // v29 TSM-02: the read fan-out is bounded and per-read caught — the exact
    // INS-04 hardening `/graph` already has. Unbounded `Promise.all` over the
    // whole library hit EMFILE on large trees, and ONE unreadable SKILL.md
    // (read() re-throws everything but EISDIR) killed the whole `review`
    // action; an unreadable skill now contributes no content (no dedup edges).
    // PLAN-R2 P2-5 (2026-09-16): "no content" means ABSENT from the grouping
    // input, not an empty string — `body ?? ''` handed two read failures (or
    // two 0-byte SKILL.md files, which read() returns as successful '') to
    // computeDedupGroups, whose exact normalized-hash bucketing merged them
    // into a fake near-duplicate group that invites merging skills whose
    // bodies nobody has seen (the /graph INS-04 posture: unreadable skills
    // are counted, never given content). A null body (caught error, missing
    // file, or a tree-sourced name the library refuses to read) and a
    // whitespace-only body are excluded here and counted for the review note
    // below; computeDedupGroups itself is untouched.
    const contents = new Map<string, string>()
    let excludedBodies = 0
    let unreadableBodies = 0
    for (let offset = 0; offset < list.length; offset += 16) {
      await Promise.all(list.slice(offset, offset + 16).map(async (summary) => {
        // G0/0.7 (S4-01 sweep): an UNREADABLE skill is not an empty one. The swallow folded both into
        // `null`, so a transient read failure inflated the "excluded: empty body" count and silently
        // removed that skill from the dedup input. The three-state read keeps them apart: unknown skips
        // the skill and is counted on its own line, absent/present keep the old meaning.
        const probe = await library.readSkillProbe(summary.name)
        if (isUnknown(probe)) {
          unreadableBodies += 1
          return
        }
        const body = isPresent(probe) ? probe.value : ''
        if (body.trim() === '') {
          excludedBodies += 1
          return
        }
        contents.set(summary.name, body)
      }))
    }
    // PLAN-R2 P2-8 (2026-09-16): the scan is budget-bounded; a truncated sweep
    // renders an explicit note instead of reading as a clean pass.
    const dedup = computeDedupGroups({ contents })
    const groups = dedup.groups
    // Body size is a review signal: the same per-skill read that feeds dedup
    // also says which bodies are oversize, so the model can offload whole
    // sections instead of guessing. Bodies that were unreadable/empty keep the
    // old line (no fabricated 0).
    const sizedLines = lines.map((line, index) => {
      const body = contents.get(list[index]?.name ?? '')
      if (body === undefined) return line
      const oversize = measureUnit(body, 'tokens') >= TEXT_BUDGETS.bodySoft.limit ? ' [oversize]' : ''
      return `${line} chars:${body.length}${oversize}`
    })
    const oversizeNames = list
      .filter(summary => measureUnit(contents.get(summary.name) ?? '', 'tokens') >= TEXT_BUDGETS.bodySoft.limit)
      .map(summary => summary.name)
    const oversizeLine = oversizeNames.length === 0
      ? ''
      : `\nOversize skills (${oversizeNames.length}): ${oversizeNames.join(', ')} — offload whole sections to references/ before adding more body.`
    const dedupLines = groups.slice(0, MAX_DEDUP_GROUPS_IN_REVIEW).map(group => `- ${group.join(' ~ ')}`)
    if (dedup.truncated) dedupLines.push(`- note: dedup scan truncated at the pair-comparison budget (${groups.length} group(s) so far); groups may be incomplete`)
    // PLAN-R2 P2-5 (2026-09-16): say so when bodies were left out of the
    // grouping — a short group list must not read as "nothing similar was
    // checked". Same leading-newline style as warningLine; spliced in only
    // when non-empty so the no-exclusion output stays byte-identical.
    // G0/0.7 (S4-01 sweep): the message used to say "unreadable/empty" over ONE counter, which is how a
    // transient read failure read as an empty body. The two causes are reported apart now; both lines stay
    // empty when both counters are zero, so the no-exclusion output remains byte-identical.
    const excludedLine = excludedBodies === 0
      ? ''
      : `\n${excludedBodies} skill bodies were empty and excluded from dedup grouping.`
    const unreadableLine = unreadableBodies === 0
      ? ''
      : `\n${unreadableBodies} skills could not be read and were skipped in dedup grouping - fix readability and re-run the review.`
    const warned = list
      .filter(summary => warnedFlag(summary.name))
      .map(summary => summary.name)
    // Aggregate quality guidance: one line for the whole library instead of
    // per-turn injection — the 60-char catalog contract and prefix-cache
    // stability of the per-turn prompt stay untouched.
    const warningLine = warned.length === 0
      ? ''
      : `\nWarning skills (${warned.length}): ${warned.join(', ')} — low quality; consider consolidating them before authoring new skills.`
    const header = list.length === 0
      ? 'No skills yet. Create one with action=create, or it is safe to author a new class-level umbrella.'
      : `Skills: ${list.length} total. Below each name: state, use/view/patch counts, quality (0-1, ⚠ = low), protection, and body chars when readable ([oversize] = at or over the health soft line).${groups.length > 0 ? `\n\nNear-duplicate groups (${groups.length}):` : ''}`
    return [header, '', ...sizedLines, ...dedupLines, ...(excludedBodies > 0 ? [excludedLine] : []), ...(unreadableBodies > 0 ? [unreadableLine] : []), warningLine, oversizeLine].join('\n')
  }

  registerEvolutionTool(ctx, defineTool({
    name: 'skill_manage',
    description:
      'Manage reusable skills. review returns the library review text (state/usage/quality per skill); list returns names only; create/update take full SKILL.md content; patch applies old_string -> new_string; delete archives to .archive (absorbed_into names an umbrella skill); write_file/remove_file add or remove one support file under references/ or scripts/; pin protects a skill from deletion, background review, and the lifecycle (pin/unpin are never allowed from a background review — foreground and delegated subagents may). '
      // V27 G5.1 (v27 T-2): the two fields the model could not discover —
      // `file_path` picks WHICH file a patch/write_file/remove_file targets
      // (absent = SKILL.md), and `replace_all` decides first-occurrence-only
      // versus every occurrence. Both are real behavior; a description that
      // omits them left the model guessing.
      + 'Per-action arguments: patch needs name + old_string + new_string and patches SKILL.md unless file_path names a support file (e.g. "references/topic.md"); patch replaces the FIRST occurrence only unless replace_all=true, and the result message reports how many anchors the file carried. patch also accepts section: {heading, start?, end?, content} to replace one H2 section content (or an exact sub-block) in place without resending the old text; the heading line is kept for a whole-section edit. write_file needs name + file_path + file_content; remove_file needs name + file_path; create/update need name + content; delete needs name. A rejected patch names the reason and the remedy (missing anchor, stale snapshot, frontmatter that cannot be auto-quoted, byte/char limit). '
      + 'Protected bundled/hub skills reject any mutation; pinned skills reject deletion and are read-only to the background review.'
      + 'feedback records a negative report for a loaded skill; it may include note (max 20 Unicode characters). '
      + 'Prefer patching an umbrella over creating narrow skills. '
      + 'restructure moves entire body sections (by their exact "## heading" line, or an optional start/end sub-block, via restructure: [{heading, start?, end?, to_file: "references/<topic>.md"}]) into a references/ file and replaces each with a pointer line — the skill name and directory never change. '
      + 'extract moves a reusable part (exact heading, optional start/end sub-block) into an existing class-level owner: extract: [{heading, start?, end?, to_skill}]. One target per call; an empty extract list returns the child-agent proposal (outcome/target/neededOwner/parts) without writing; supply extract items to apply, and use owner_covers only as an explicit override; owner-gap is reported, never auto-created.'
      + 'Created/edited SKILL.md MUST start with YAML frontmatter (a name/description block), or creation is rejected. ' + DSH_AUTHORING_STANDARDS,
    parameters: {
      action: { type: 'string', required: true, enum: ['review', 'list', 'create', 'update', 'patch', 'delete', 'write_file', 'remove_file', 'restructure', 'extract', 'feedback', 'pin', 'unpin'] },
      name: { type: 'string' },
      content: { type: 'string' },
      old_string: { type: 'string' },
      new_string: { type: 'string' },
      replace_all: { type: 'boolean' },
      file_path: { type: 'string' },
      file_content: { type: 'string' },
      absorbed_into: { type: 'string' },
      summary: { type: 'string', description: 'One-line change summary for the skill history. Required for every model patch and for restructure/extract/delete in model-origin writes; max 50 Unicode characters by default, over-limit is rejected with the current limit.' },
      problem: { type: 'string', enum: ['wrong', 'outdated', 'incomplete', 'unsafe'], description: 'feedback only: why the loaded skill did not help.' },
      note: { type: 'string', description: 'feedback only: optional short explanation for the negative report; max 20 Unicode characters (runtime-enforced).' },
      section: { type: 'object', additionalProperties: false, properties: { heading: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, content: { type: 'string' } } },
      restructure: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { heading: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, to_file: { type: 'string' } } } },
      extract: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { heading: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, to_skill: { type: 'string' }, to_heading: { type: 'string' } } } },
      outcome: { type: 'string', enum: ['extract', 'mixed'] },
      owner_covers: { type: 'boolean' },
      dry_run: { type: 'boolean' },
      proposal_id: { type: 'string' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean', required: true },
          message: { type: 'string', required: true },
          skills: { type: 'array', required: true, items: { type: 'string' } },
          pending_id: { type: 'string' },
          proposal: { type: 'string' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `${value.ok ? 'OK' : 'Error'}: ${value.message}` + (value.proposal === undefined ? '' : '\n\n' + formatProposal(value.proposal)) }],
    },
    isConcurrencySafe: () => false,
    // F-06: `session` is optional in the exec contract too — the
    // defensive chaining below is only honest if the type says so.
    async execute(args: SkillWriteArgs, exec: SkillToolExec) {
      if (args.action === 'extract' && args.staged_extract_plan !== undefined) {
        return { ok: false, message: 'staged_extract_plan 只接受已批准记录的回放，不能由模型直传。', skills: [] }
      }
      // G1 §8.3: the resolved write settings are materialized for the LIBRARY here, at
      // the one entry every mutation goes through — a committed settings or policy
      // edit takes effect at the next call, with no restart and no watcher.
      applyLimits()
      // Single-source origin table (rc.44 M2-2.3): the APPROVAL surface treats
      // every delegated subagent as the review channel, while the LIBRARY
      // surface keeps the Hermes distinction - a delegated subagent write is
      // agent-authored ('subagent', pinned guard does not block it) and only
      // the review fork is 'background_review'.
      // F-06: the optional chain previously protected only one level
      // (`exec.agent?.session.header.origin`) — an execution without a session
      // object would TypeError here. Full-depth chaining matches the exec
      // contract (agent and session are both optional); same fix as tool-memory.
      // OPT-01 (2026-09, against platform 0.1.5-rc.2): ToolRuntime passes a
      // DEEP-FROZEN args object to execute (core/tools `deepFreeze` on the
      // execution context), so the stage anchor is built into a SHALLOW COPY
      // instead of being assigned onto `args` — the in-place write threw
      // `TypeError: ... not extensible` on EVERY real dispatch of
      // update/edit/write_file/remove_file (the plain-harness tests passed
      // because they mount no approval service and skip the block entirely).
      // The copy feeds BOTH the staged record and the direct executeCore call,
      // so the direct path keeps the same lock-verified staleness guard it had
      // while the tag lived on `args`. Declared unconditionally: create/delete
      // (and approval-less compositions) pass `args` through untouched.
      let operation: SkillWriteArgs = args
      // S2.2 (v37): the 'inject' review prompt runs in the PARENT session, whose
      // header carries no origin — the family mark (core review-channel.ts) is
      // what identifies the review's own writes there, resolving to the same
      // origins the subagent executor uses. Unmarked sessions are unchanged.
      // S1-B1: resolution moved into core's resolveExecOrigins (one table both
      // write tools read); behavior here is unchanged.
      const origins = resolveExecOrigins(exec)
      const reviewOrigin = origins.approval
      const libraryOrigin: WriteOrigin = origins.library
      const sessionPolicy = effectiveSessionPolicy(ctx, exec.agent?.session)
      /** The approval seam this write would go through (T2-10/A25: the gate decision below reads it). */
      const approvalSeam = ctx.get('evolutionApproval') as ApprovalLike | undefined
      // OPT-19 (2026-09, plan D3): the library is pinned to the family root,
      // but the platform catalog may resolve the SAME name to a higher-rank
      // source (project-dsh / project-agents / custom all outrank the family
      // tree) — the model then edits bytes the catalog never serves, and both
      // sides report success. Compare against the catalog's winning summary
      // and warn (or refuse under `strictCrossSource`). The catalog service
      // is soft-probed: a host without ctx.skills, a missing name (family
      // skill not yet published) or a discovery failure writes family-local
      // exactly as before.
      // T2-05/A20: per-CALL (never closure state — a view from an earlier call must not be reused).
      let crossSourceView: readonly SkillSummary[] | null = null
      const writeRoots = isReadOnlyAction(args.action) ? [] : skillWriteRoots(args.action, args as unknown as Record<string, unknown>)
      for (const root of writeRoots) {
        // S1-B2: the shared gate (same body the replay runner runs); T1-04:
        // every root the action writes, not only `name` (extract writes to_skill).
        const gate = await crossSourceRefusal(root)
        if (gate.refusal !== null) return { ok: false, message: gate.refusal, skills: [] }
        crossSourceView = gate.view ?? crossSourceView
      }
      // The write-admission sequence, ADMISSION point (design §3). It runs BEFORE the approval
      // seam, so a write that is refused is never staged: on an approval-enabled deployment a
      // guaranteed refusal (patch without new_string, an unread target, a protected name) used to
      // be staged, spend a human approval, and only then fail inside executeCore — wasted operator
      // attention for a refusal the tool already knew (PLAN-R2 P2-7 closed the missing-argument
      // half of that class; the shared table now carries the rest). The execution point re-runs
      // the gates a replay can still fail, with the SAME table, so the two cannot diverge.
      const writeReadNames = (() => {
        const run = currentReviewContext()?.reads
        if (run === undefined) return sessionReadSkillNames(ctx, exec.agent?.session)
        const merged = new Set<string>()
        sessionReadSkillNames(ctx, exec.agent?.session)?.forEach(name => merged.add(name))
        run.forEach(name => merged.add(name))
        return merged
      })()
      const writeReadSupportFiles = sessionReadSupportFiles(ctx, exec.agent?.session, { root: library.root })
      const refusal = await runWriteGates({
        point: 'admission',
        args,
        origin: libraryOrigin,
        protectedNames: protectedSkillNamesOf(ctx.get('evolutionPolicy')),
        readNames: writeReadNames,
        readSupportFiles: writeReadSupportFiles,
        confirm: async request => confirmSkillWrite(request, exec),
        // Read at the WRITE, not at apply: a settings edit lands on the next write with no restart.
        //
        // T2-10/A25: ONE human gate per write. With `skillWriteConfirm: 'ask'|'timeout'` the
        // confirmation fired first and the approval seam then staged the SAME foreground write, so one
        // create produced two cards in a row. The seam is the stronger gate (it holds the bytes until a
        // decision and replays them), so the confirmation is skipped exactly when the seam will stage
        // this write: seam mounted, enabled, and either the write is background-origin (always staged)
        // or the deployment stages foreground writes. A session whose approval policy is 'never' has
        // opted out of interrupts altogether — the seam allows the write outright there, which is the
        // operator's own instruction rather than two gates collapsing into none.
        confirmMode: (approvalSeam !== undefined
          && approvalSeam.isEnabled !== false
          && sessionPolicy !== 'never'
          && (libraryOrigin === 'background_review' || approvalSeam.stageForeground !== false))
          ? 'auto'
          : settings().skillWriteConfirm,
        confirmTimeoutSeconds: settings().skillWriteConfirmTimeoutSeconds,
        // The card says what the target IS, not only its name: a create already holds the body it is
        // about to write, a delete can read the one it is about to archive. Lazy, so a write nobody
        // is asked about pays nothing for it.
        describeTarget: async () => {
          const versions = typeof args.name === 'string' && args.name !== ''
            ? (await library.listVersions(args.name).catch(() => [])).length
            : 0
          const body = typeof args.content === 'string' && args.content !== ''
            ? args.content
            // G0/0.7 (S4-01 sweep): three-state read - an unreadable target answers undefined (no description),
            // which is what the swallow did; a missing one answers null. Same meaning, named.
            : typeof args.name === 'string' && args.name !== '' ? await (async () => { const p = await library.readSkillProbe(String(args.name)); return isPresent(p) ? p.value : null })() : null
          const frontmatter = body === null ? null : parseFrontmatter(body)?.frontmatter ?? null
          const parsedDescription = frontmatter === null ? undefined : frontmatter.description
          const description = typeof parsedDescription === 'string' ? parsedDescription : ''
          return {
            ...description === '' ? {} : { description },
            ...versions === 0 ? {} : { versions },
          }
        },
        warn: warnWriteGateOnce,
      })
      if (refusal !== null) {
        return { ok: false, message: refusal, skills: [] }
      }
      const approval = approvalSeam
      if (approval && skillWriteWillMutate(args)) {
        // v23 (AP-3): full-content updates carry the stage-time content hash so
        // the replay (executeCore staleness guard) can refuse a stale overwrite.
        // A missing current skill stays unhashed — the replay surfaces "not
        // found" naturally.
        // P1-13 (v37): the 'absent' sentinel covers a target that does not exist
        // YET — same as the support-file anchor below. Unanchored staging let a
        // foreground create between staging and approval be overwritten silently.
        if (args.action === 'update' && typeof args.name === 'string' && args.name !== '') {
          // P2-04 (round-2 audit): an UNREADABLE target now anchors as
          // 'absent' (fail-closed, the same posture as the /graph staging)
          // instead of staying unanchored — an unanchored staging let a
          // concurrent change between staging and approval be overwritten
          // silently. A truly absent target anchors 'absent' identically.
          // S4-01 (G0/0.7): P2-04 chose "unreadable anchors as absent" over "unanchored" - a binary
          // choice that never considered the third option: REFUSE the staging. The library rethrows
          // anything but ENOENT/EISDIR by contract, so an unreadable 技能 now refuses instead of
          // claiming it does not exist.
          let stageCurrent: string | null
          try {
            stageCurrent = await library.read(args.name)
          } catch (error) {
            // no-base-to-string: `code` is unknown, and String(unknown) prints [object Object] for a
            // non-primitive - the refusal message would then carry a placeholder instead of the errno.
            const rawCode = (error as { code?: unknown } | undefined)?.code
            const code = typeof rawCode === 'string' ? rawCode : 'IO 失败'
            return { ok: false, message: '目标当前读不到（' + code + '），无法核验暂存锚点 —— 先修好可读性再批准', skills: [] }
          }
          operation = { ...args, staged_from_sha256: stageCurrent === null ? 'absent' : contentHash(stageCurrent) }
        }
        // v30 REV-03: the anchor extends to support-file writes/removes —
        // the staged sha covers the file's current bytes, or the sentinel
        // 'absent' when the file does not exist yet (create-on-write), and
        // likewise when the target is unreadable (P2-04: fail-closed, the
        // same posture as the skill anchor above).
        // A patch is staged with the target bytes too: approving it after the target
        // changed must replay against the bytes the operator saw, not against whatever
        // the file became. The content hash is the same staged_from_sha256 anchor the
        // update path uses; SkillLibrary.patch verifies it inside the write lock.
        if (args.action === 'patch' && typeof args.name === 'string' && args.name !== '') {
          const sectionPatch = args.section !== undefined && args.section !== null
          const patchFile = !sectionPatch && typeof args.file_path === 'string' ? args.file_path : ''
          let stageCurrent: string | null
          try {
            if (patchFile === '') {
              stageCurrent = await library.read(args.name)
            } else {
              const probe = await library.readSupportFileProbe(args.name, patchFile)
              if (isUnknown(probe)) return { ok: false, message: '目标当前读不到（' + probe.reason + '），无法核验暂存锚点 —— 先修好可读性再批准', skills: [] }
              stageCurrent = isPresent(probe) ? probe.value : null
            }
          } catch (error) {
            const rawCode = (error as { code?: unknown } | undefined)?.code
            const code = typeof rawCode === 'string' ? rawCode : 'IO 失败'
            return { ok: false, message: '目标当前读不到（' + code + '），无法核验暂存锚点 —— 先修好可读性再批准', skills: [] }
          }
          operation = { ...args, staged_from_sha256: stageCurrent === null ? 'absent' : contentHash(stageCurrent) }
        }
        if ((args.action === 'write_file' || args.action === 'remove_file') && typeof args.name === 'string' && args.name !== '' && typeof args.file_path === 'string' && args.file_path !== '') {
          // S4-01 (G0/0.7): the same three-state read as the preview above - P2-04 had chosen
          // "unreadable anchors as absent" over "unanchored" without considering REFUSE; the library
          // names the third state now, so this site reads it instead of re-deriving it from a throw.
          const supportProbe = await library.readSupportFileProbe(args.name, args.file_path)
          if (isUnknown(supportProbe)) {
            return { ok: false, message: '目标当前读不到（' + supportProbe.reason + '），无法核验暂存锚点 —— 先修好可读性再批准', skills: [] }
          }
          const stageFile: string | null = isPresent(supportProbe) ? supportProbe.value : null
          operation = { ...args, staged_from_sha256: stageFile === null ? 'absent' : contentHash(stageFile) }
        }
        if ((args.action === 'delete' || args.action === 'restructure' || args.action === 'extract') && typeof args.name === 'string' && args.name !== '') {
          const names = [args.name]
          if (args.action === 'extract' && Array.isArray(args.extract)) {
            for (const item of args.extract) if (typeof item?.to_skill === 'string' && item.to_skill !== '') names.push(item.to_skill)
          }
          let stagedExtractPlan: SkillPlan | undefined
          if (args.action === 'extract') {
            const built = await buildExtractPlanFromLibrary(library, {
              source: typeof args.name === 'string' ? args.name : '',
              items: Array.isArray(args.extract) ? args.extract : [],
              ...(args.outcome === undefined ? {} : { outcome: args.outcome }),
              ...(args.owner_covers === undefined ? {} : { ownerCovers: args.owner_covers }),
            })
            if (!built.ok) return { ok: false, message: built.message, skills: [] }
            stagedExtractPlan = built.plan
            names.push(built.plan.source, built.plan.target.name)
          }
          const digest = await stagedTreeDigest(library, names)
          if (digest === undefined) return { ok: false, message: '目标当前读不到，无法绑定结构写入的暂存树 —— 先修好可读性再批准', skills: [] }
          operation = { ...operation, staged_tree_sha256: digest, ...(stagedExtractPlan === undefined ? {} : { staged_extract_plan: stagedExtractPlan }) }
        }
        const decision = await approval.request({
          kind: 'skill',
          summary: `skill ${args.action ?? '?'} ${args.name ?? ''}`.trim(),
          // M-2 (v3 audit): staged args carry BOTH surfaces — the approval
          // origin (review channel for any subagent) AND the library origin
          // (a delegated subagent stays 'subagent'), so replay preserves the
          // pinned-guard distinction instead of folding subagent to review.
          // One constructor for the staged record: the plan is derived ONCE
          // from the same operation the approval replay will receive (S5-9).
          args: stagedApprovalArgs(operation, libraryOrigin, reviewOrigin),
          origin: reviewOrigin,
          // 0.3.20 (N-1): session id rides along so the approval service can
          // derive the platform override (see tool-memory for the rationale).
          // F-06: full-depth optional chaining (see above).
          ...exec.agent?.session?.id ? { sessionId: exec.agent.session.id } : {},
          // V6-27 (0.3.40): the platform overrideOf resolves the policy from the
          // session's log view — the session OBJECT, not the id, is what it can probe.
          // F-06: full-depth optional chaining (see above).
          ...exec.agent?.session ? { session: exec.agent.session } : {},
          ...sessionPolicy !== undefined ? { sessionPolicy } : {},
        })
        if (decision.action === 'staged') {
          // 0.3.18 (E-70): no `pending_id ?? ''` — an absent id must stay absent.
          return {
            ok: true,
            // The id belongs in the WORDS too: the transcript is where an operator (and the model)
            // reads the result, and "staged" without a handle cannot be acted on.
            message: decision.pendingId === undefined
              ? decision.message
              : decision.message + ' (staged id: ' + decision.pendingId + ' — /evolution pending lists it)',
            skills: [],
            ...decision.pendingId !== undefined ? { pending_id: decision.pendingId } : {},
          }
        }
      }
      if (operation.action === 'extract' && (operation.extract === undefined || operation.extract.length === 0)) {
        const source = typeof operation.name === 'string' ? operation.name.trim() : ''
        if (source === '') return { ok: false, message: 'extract agent 需要 name。', skills: [] }
        const proposed = await proposeExtractWithAgent(ctx, exec.agent as unknown as Agent | undefined, library, source)
        return proposed.ok
          ? { ok: true, message: '提取提议（未写入；确认后按 extract items 提交）。', skills: [], proposal: proposed.proposal }
          : { ok: false, message: proposed.message, skills: [] }
      }
      return await executeCore(operation, libraryOrigin, crossSourceView ?? undefined, exec.agent?.session)
    },
  }))

  /** The execution-point gates a stored plan must still pass at approve time. */
  async function replayExecutionRefusal(args: SkillWriteArgs, origin: WriteOrigin): Promise<string | null> {
    const refusal = await runWriteGates(skillWriteGateContext({
      policy: ctx.get('evolutionPolicy'),
      confirm: undefined,
      readNames: undefined,
      warn: warnWriteGateOnce,
    }, { point: 'execution', args, origin }))
    if (refusal !== null) return refusal
    if (args.action === 'patch' && args.summary === undefined) {
      return '插件升级后，动作「patch」必须提供 summary（一句变更原因）。\n这是升级前的暂存记录，之后的「patch」会带有 summary。'
    }
    if ((args.action === 'create' || args.action === 'update') && args.content !== undefined) {
      const parsed = parseFrontmatter(args.content)
      if (parsed !== null) {
        const feedback = authoringFeedback(parsed.frontmatter)
        if (settings().descriptionStrict && feedback.over60) {
          return `作者检查：description 为 ${feedback.descriptionChars}/60 个字符，超过严格上限；请压到 60 以内，或设置 descriptionStrict=false。`
        }
      }
    }
    return null
  }

  ctx.inject(['evolutionApproval'], (approvalCtx) => {
    const approval = (approvalCtx as unknown as { evolutionApproval: ApprovalLike }).evolutionApproval
    const preview: WritePreview = async args => await previewSkillWrite(library, args)
    const dispose = approval.registerRunner('skill', (args, replayContext) => {
      const wrapped = (args ?? {}) as { operation?: SkillWriteArgs; plan?: SkillWritePlan; origin?: 'foreground' | 'background_review'; libraryOrigin?: 'foreground' | 'subagent' | 'background_review' }
      const operation = wrapped.operation ?? {}
      const replayPlan = wrapped.plan
      // A1-01: a legacy/graph staging may carry the operation and its anchor
      // but not the serialized plan. The plan is derivable from the anchored
      // operation by the SAME builder the tool uses at staging time; absence
      // of the stored plan is not an absent identity. Unanchored legacy
      // content writes still fail closed.
      const derivedPlan = replayPlan === undefined && stagedAnchorOf(operation) !== undefined
        ? planFromStaged(operation, wrapped.libraryOrigin ?? wrapped.origin ?? 'background_review')
        : undefined
      const effectivePlan = replayPlan ?? derivedPlan
      if (effectivePlan === undefined && replayContext?.replayed === true && isContentWriteAction(operation.action)) {
        return Promise.resolve({ ok: false, message: '旧的暂存技能写入没有 plan/intent，已拒绝无 anchor 回放；请重新发起这次写入。', skills: [] })
      }
      const replay = (gateView?: readonly SkillSummary[]): Promise<SkillActionResult> => effectivePlan === undefined
        ? executeCore(operation, wrapped.libraryOrigin ?? wrapped.origin ?? 'background_review', gateView, undefined, true)
        : (async () => {
          const refusal = await replayExecutionRefusal(operation, effectivePlan.origin)
          if (refusal !== null) return { ok: false, message: refusal, skills: [] }
          applyLimits()
          const result = await skillWriteService.apply(effectivePlan)
          return {
            ok: result.ok,
            message: result.ok || result.code === undefined ? result.message : result.code + ': ' + result.message,
            skills: [],
          }
        })()
      // S1-B2: the replay re-runs the cross-source gate the tool path ran at
      // staging time — the catalog ranking may have changed while the write
      // sat pending. Same action exemptions as the tool path.
      const replayAction = operation.action
      if (!isReadOnlyAction(replayAction)) {
        return (async () => {
          let replayView: readonly SkillSummary[] | undefined
          for (const root of skillWriteRoots(replayAction, operation as unknown as Record<string, unknown>)) {
            const gate = await crossSourceRefusal(root, 'replay')
            if (gate.refusal !== null) return { ok: false, message: `${gate.refusal}（在批准时重新检查：该写入暂存期间目录排名发生了变化）`, skills: [] }
            replayView = gate.view ?? replayView
          }
          // The replay reuses the gate's own observation too (A20): the re-checked write pays one pass.
          return await replay(replayView)
        })()
      }
      return replay()
    }, preview)
    approvalCtx.effect(() => dispose, 'tool-skill-manage.approval-runner')
  })
}


