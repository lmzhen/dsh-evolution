/**
 * Plan-level write types for the single skill-write provider.
 *
 * This is NOT a second low-level intent layer: `skill-write-intent.ts` owns
 * create/replace/edit decisions and `unit-kernel.ts` owns the transaction.
 * A plan is the domain-level unit the tool, approval and system writers share;
 * `SkillLibrary.apply(plan)` maps each op to the existing mutators/intent.
 *
 * SYS-G9-PENDING / SYS-G6-PLAN: every mutating action — including `delete` and
 * `extract` — is expressible as ONE plan. A staged approval record therefore
 * carries a complete plan, and replay never re-derives freshness from separate
 * `staged_from_sha256` / `staged_tree_sha256` / `staged_extract_plan` fields.
 *
 * @module @deepseek-ai/dsh-evolution-core/skill-write-plan
 */
import { skillBodyTarget, skillSupportTarget, type SkillTarget } from './skill-observation.ts'
import type { SkillSectionEdit, WriteOrigin } from './skill-store.ts'
import { contentHash } from './mutations.ts'

/** What the writer observed for one target before planning the write. */
export type SkillWriteExpect =
  | { readonly kind: 'absent' }
  | { readonly kind: 'present'; readonly version: string }

/** One support-file move of an extract: bytes and the CAS baseline on both ends. */
export interface ExtractSupportMove {
  /** Source-relative support path; null for an EXTERNAL file that is copied but not removed. */
  readonly from: string | null
  /** Target-relative support path. */
  readonly to: string
  /** The bytes that move (or are copied). */
  readonly content: string
  /** Source file bytes at staging (CAS for the remove), null when `from` is null. */
  readonly sourceBefore: string | null
  /** Target file bytes at staging, null when it did not exist. */
  readonly targetBefore: string | null
}

/** One domain write in a plan. */
export type SkillWriteOp =
  | {
    readonly kind: 'createSkill'
    readonly skill: string
    readonly content: string
    readonly managed?: boolean
    /** Absence is the create's CAS; preview uses it to detect a target that appeared after staging. */
    readonly expect?: { readonly kind: 'absent' }
  }
  | {
    readonly kind: 'write'
    readonly target: SkillTarget
    readonly content: string
    readonly expect: SkillWriteExpect
    /** false keeps update semantics: a missing target is NOT_FOUND, never a create. */
    readonly create?: boolean
  }
  | {
    readonly kind: 'patch'
    readonly target: SkillTarget
    readonly oldString: string
    readonly newString: string
    readonly replaceAll: boolean
    readonly expect: SkillWriteExpect
  }
  | {
    readonly kind: 'patchSection'
    readonly target: SkillTarget
    readonly section: SkillSectionEdit
    readonly expect: SkillWriteExpect
  }
  | {
    readonly kind: 'remove'
    readonly target: SkillTarget
    readonly expect: SkillWriteExpect
    readonly unitId?: string
  }
  | {
    /**
     * Archive (the `delete` action): the skill directory moves to `.archive` as
     * one unit. Archive is not expressible as file writes (it moves the directory,
     * records usage state and audits one verb), so it is an op of its own; it is
     * only valid as a SINGLE-op plan.
     */
    readonly kind: 'archive'
    readonly skill: string
    /** Body bytes observed at staging. */
    readonly expect?: { readonly kind: 'present'; readonly version: string }
    /** Whole-skill tree digest observed at staging (covers support files). */
    readonly treeDigest?: string
    readonly absorbedInto?: string
    readonly reason?: string
    readonly allowBundled?: boolean
  }
  | {
    /**
     * Extract (the `extract` action): a section set moves from `source` into
     * `target`, atomically. The op carries the staged projections and every
     * touched file's CAS baseline, so lowering it yields ordinary write/remove
     * ops — one plan channel, no second replay branch.
     */
    readonly kind: 'extract'
    readonly source: string
    readonly target: string
    /** Body bytes observed at staging for both skills. */
    readonly expect: { readonly source: string; readonly target: string }
    readonly sourceAfter: string
    readonly targetAfter: string
    readonly support?: readonly ExtractSupportMove[]
  }

/** The complete write a caller intends to commit. */
export interface SkillWritePlan {
  readonly origin: WriteOrigin
  readonly ops: readonly SkillWriteOp[]
  readonly summary?: string
  readonly stagedAt?: string
  /**
   * Audit/event verb for the shared commit, when it differs from the per-op mutator
   * verb (`update` / `write_file`). A restructure is many file writes but ONE
   * operator-visible action: the history ledger must keep saying `restructure`, or
   * the plan-ized replay silently re-labels every structural write as an update.
   */
  readonly auditAction?: string
  /**
   * Host-authored change summary for the audit ledger when the caller supplied no
   * model summary (`summary` is the MODEL channel and its source is recorded as
   * model; a host fallback must not masquerade as one).
   */
  readonly hostSummary?: string
}

/** One target's committed result; bytes/version are filled by the provider. */
export interface SkillWriteOutcome {
  readonly op: SkillWriteOp
  readonly target: SkillTarget
  readonly before?: string | null
  readonly after?: string | null
  readonly version?: string
  readonly noop?: boolean
}

/** Result of one plan. H1 wrappers leave `outcomes` empty until the provider fills it. */
export interface SkillWriteResult {
  readonly ok: boolean
  readonly message: string
  readonly outcomes: readonly SkillWriteOutcome[]
  readonly warnings?: readonly string[]
  /** Frontmatter keys the write normalized for catalog-loadable YAML. */
  readonly normalizedFrontmatterFields?: readonly string[]
  readonly path?: string
  /** The provider refused because an expected version/absence no longer held. */
  readonly stale?: true
  /** Machine refusal code from the mutator; never inferred from the message. */
  readonly code?: string
  readonly noop?: boolean
}

/**
 * The target an op writes, for outcome reporting.
 * @param op - any plan op.
 * @returns the body target for whole-skill ops, the file target otherwise.
 */
export function planTargetOf(op: SkillWriteOp): SkillTarget {
  if (op.kind === 'createSkill' || op.kind === 'archive') return skillBodyTarget(op.skill)
  if (op.kind === 'extract') return skillBodyTarget(op.source)
  return op.target
}

/**
 * Build the ONE archive plan (`delete`).
 * @param input - the skill, its staged expectations and archive options.
 * @returns the single-op plan.
 */
export function archivePlanOf(input: {
  readonly origin: WriteOrigin
  readonly skill: string
  readonly expect?: { readonly kind: 'present'; readonly version: string } | undefined
  readonly treeDigest?: string | undefined
  readonly absorbedInto?: string | undefined
  readonly reason?: string | undefined
  readonly allowBundled?: boolean | undefined
  readonly summary?: string | undefined
  readonly stagedAt?: string | undefined
}): SkillWritePlan {
  return {
    origin: input.origin,
    ...(input.summary === undefined ? {} : { summary: input.summary }),
    ...(input.stagedAt === undefined ? {} : { stagedAt: input.stagedAt }),
    ops: [{
      kind: 'archive',
      skill: input.skill,
      ...(input.expect === undefined ? {} : { expect: input.expect }),
      ...(input.treeDigest === undefined ? {} : { treeDigest: input.treeDigest }),
      ...(input.absorbedInto === undefined ? {} : { absorbedInto: input.absorbedInto }),
      ...(input.reason === undefined ? {} : { reason: input.reason }),
      ...(input.allowBundled === undefined ? {} : { allowBundled: input.allowBundled }),
    }],
  }
}

/**
 * Build the ONE extract plan.
 * @param input - both skills' staged bodies/expectations and the support moves.
 * @returns the single-op plan.
 */
export function extractPlanOf(input: {
  readonly origin: WriteOrigin
  readonly source: string
  readonly target: string
  readonly expect: { readonly source: string; readonly target: string }
  readonly sourceAfter: string
  readonly targetAfter: string
  readonly support?: readonly ExtractSupportMove[] | undefined
  readonly summary?: string | undefined
  readonly stagedAt?: string | undefined
}): SkillWritePlan {
  return {
    origin: input.origin,
    ...(input.summary === undefined ? {} : { summary: input.summary }),
    ...(input.stagedAt === undefined ? {} : { stagedAt: input.stagedAt }),
    ops: [{
      kind: 'extract',
      source: input.source,
      target: input.target,
      expect: input.expect,
      sourceAfter: input.sourceAfter,
      targetAfter: input.targetAfter,
      ...(input.support === undefined ? {} : { support: input.support }),
    }],
  }
}

/** The op kind that is applied as one dedicated mutator, not as file writes. */
export type StandalonePlanOp = Extract<SkillWriteOp, { kind: 'archive' }>

/** Whether an op is applied through its own mutator instead of lowered file writes. */
export function isStandaloneOp(op: SkillWriteOp): op is StandalonePlanOp {
  return op.kind === 'archive'
}

/**
 * Lower an extract op into ordinary write/remove ops carrying the same bytes and
 * CAS baselines. Order mirrors the historical extract adapter (support writes,
 * target body, source support removals, source body); the unit commits atomically,
 * so the order only matters for same-target duplicate detection.
 * @param op - the extract op.
 * @returns the lowered ops.
 */
export function lowerExtractOp(op: Extract<SkillWriteOp, { kind: 'extract' }>): SkillWriteOp[] {
  const ops: SkillWriteOp[] = []
  // Source body first: the preview's primary card is the skill the operator
  // invoked the action on (the commit order is atomic, so listing order is only
  // the preview's).
  ops.push({ kind: 'write', target: skillBodyTarget(op.source), content: op.sourceAfter, expect: { kind: 'present', version: op.expect.source } })
  ops.push({ kind: 'write', target: skillBodyTarget(op.target), content: op.targetAfter, expect: { kind: 'present', version: op.expect.target } })
  for (const move of op.support ?? []) {
    ops.push({
      kind: 'write',
      target: skillSupportTarget(op.target, move.to),
      content: move.content,
      expect: move.targetBefore === null ? { kind: 'absent' } : { kind: 'present', version: contentHash(move.targetBefore) },
    })
  }
  for (const move of op.support ?? []) {
    if (move.from === null || move.sourceBefore === null) continue
    ops.push({ kind: 'remove', target: skillSupportTarget(op.source, move.from), expect: { kind: 'present', version: contentHash(move.sourceBefore) } })
  }
  return ops
}

/**
 * The canonical executable form of a plan: extract ops become write/remove ops;
 * every other op (including archive) is already executable. `apply` and the
 * approval preview both consume this form, so they cannot disagree about what a
 * plan writes.
 * @param plan - the domain plan.
 * @returns the executable plan (the same object when nothing needed lowering).
 */
export function expandSkillWritePlan(plan: SkillWritePlan): SkillWritePlan {
  if (!plan.ops.some(op => op.kind === 'extract')) return plan
  const lowered: SkillWriteOp[] = []
  for (const op of plan.ops) {
    if (op.kind === 'extract') lowered.push(...lowerExtractOp(op))
    else lowered.push(op)
  }
  return {
    ...plan,
    // One extract is ONE operator-visible action: keep the extract verb on all
    // lowered writes (the ledger must not relabel them as plain updates).
    auditAction: plan.auditAction ?? 'extract',
    ops: lowered,
  }
}