/**
 * Plan-level write types for the single skill-write provider.
 *
 * This is NOT a second low-level intent layer: `skill-write-intent.ts` owns
 * create/replace/edit decisions and `unit-kernel.ts` owns the transaction.
 * A plan is the domain-level unit the tool, approval and system writers share;
 * `SkillLibrary.apply(plan)` maps each op to the existing mutators/intent.
 *
 * @module @deepseek-ai/dsh-evolution-core/skill-write-plan
 */
import type { SkillTarget } from './skill-observation.ts'
import type { SkillSectionEdit, WriteOrigin } from './skill-store.ts'

/** What the writer observed for one target before planning the write. */
export type SkillWriteExpect =
  | { readonly kind: 'absent' }
  | { readonly kind: 'present'; readonly version: string }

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
