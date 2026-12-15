/**
 * Plan-building primitives shared by the G1b write services (28 §1.3/§3.3/§4/§5):
 * the write-origin vocabulary, skill/memory event shapes, content-addressed
 * preview diffs, the archived-marker sidecar name and `makePlan` (which runs the
 * kernel's structural plan validator before a plan ever reaches `home.apply`).
 *
 * Pure data: no IO and no policy — `write-policy.ts` owns validation.
 */
import { sha256Hex } from '../../shared/content.ts'
import { EvolutionError } from '../../shared/errors.ts'
import {
  validatePlanShape,
  type Actor,
  type ContentOp,
  type EventDraft,
  type FileDiff,
  type InputRef,
  type TxPlan,
} from '../../kernel/plan.ts'
import { mergeInputs } from '../policy/read-ledger.ts'
import { isMarkerName } from './skill-identity.ts'
import { graphemeCount, truncateGraphemes } from '../text-metrics.ts'

/** Origins a domain write plan may carry in `plan.meta.origin` (28 §4.2/§5.2). */
export const WRITE_ORIGINS = ['foreground', 'subagent', 'background_review', 'command', 'user', 'system'] as const
export type WriteOrigin = (typeof WRITE_ORIGINS)[number]

export function isWriteOrigin(value: unknown): value is WriteOrigin {
  return typeof value === 'string' && (WRITE_ORIGINS as readonly string[]).includes(value)
}

/** Foreground = operator or the primary session (28 §5.1); `subagent` is deliberately NOT foreground. */
export function isForegroundOrigin(origin: WriteOrigin): boolean {
  return origin === 'foreground' || origin === 'command' || origin === 'user'
}

export function isBackgroundReviewOrigin(origin: WriteOrigin): boolean {
  return origin === 'background_review'
}

/** Agent-authored creates carry the `.hermes-managed` lifecycle marker (28 §4.2; old `createCore`). */
export function isAgentAuthoredOrigin(origin: WriteOrigin): boolean {
  return origin === 'subagent' || origin === 'background_review'
}

const ALLOWED_ORIGINS: Readonly<Record<string, readonly WriteOrigin[]>> = {
  model: ['foreground', 'subagent', 'background_review'],
  user: ['foreground', 'command', 'user'],
  system: ['system'],
}

/**
 * Validate `meta.origin` against the actor class: a model actor can never claim a
 * command/user/system origin (that would silently lift foreground-only rules);
 * migration/external actors do not write content through domain plans.
 * @param actor - plan actor.
 * @param origin - raw `plan.meta.origin`.
 * @returns the validated origin.
 */
export function assertWriteOrigin(actor: Actor, origin: unknown): WriteOrigin {
  if (!isWriteOrigin(origin)) throw new EvolutionError('PLAN_INVALID', { reason: 'origin-invalid', origin: typeof origin === 'string' ? origin : null })
  const cls = actor.type === 'session' || actor.type === 'agent' ? 'model' : actor.type === 'user' ? 'user' : actor.type === 'system' ? 'system' : 'other'
  const allowed = ALLOWED_ORIGINS[cls] ?? []
  if (!allowed.includes(origin)) throw new EvolutionError('PLAN_INVALID', { reason: 'origin-actor-mismatch', origin, actorType: actor.type })
  return origin
}

/**
 * Archived marker sidecar inside the archive directory.
 *
 * 28 §4.4 wants markers archived as `archive/<dir>/.pinned` etc., but the kernel's
 * `parseLogicalPath` rejects marker names under `archive/` (`marker-name-misplaced`;
 * see `_lab/evolution-1.0/g1b-write/notes.md`). The marker set is therefore stored
 * in this one legal archive metadata file (one marker name per line) and rebuilt
 * into `markers/<id>/<name>` on restore; archive state never leaks into live
 * protection.
 */
export const ARCHIVE_MARKERS_FILE = '.archive-markers'

/** Deterministic `.archive-markers` content: sorted marker names, one per line, trailing newline; empty = no file. */
export function archiveMarkersContent(markers: readonly string[]): string {
  const unique = [...new Set(markers.filter((m) => isMarkerName(m)))].sort()
  return unique.length === 0 ? '' : unique.join('\n') + '\n'
}

/** Parse `.archive-markers` text; unknown/duplicate lines are ignored (only real marker names survive). */
export function parseArchiveMarkers(text: string | null | undefined): string[] {
  if (typeof text !== 'string' || text === '') return []
  const out: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const name = raw.trim()
    if (name === '' || !isMarkerName(name) || out.includes(name)) continue
    out.push(name)
  }
  return out.sort()
}

/** `skill.changed` event; the payload shape every skill write path uses for audit/history. */
export function skillChanged(
  action: 'created' | 'updated' | 'archived' | 'restored',
  skillId: string,
  path: string,
  hash?: string | undefined,
): EventDraft {
  return {
    type: 'skill.changed',
    payload: { action, skillId, path, ...(hash === undefined ? {} : { hash }) },
  }
}

/** `memory.changed` event (memory.write kind; `hash` is the new file hash, null for undo deletes). */
export function memoryChanged(
  action: 'created' | 'updated' | 'undo',
  target: string,
  path: string,
  hash: string | null,
  entryCount?: number | undefined,
): EventDraft {
  return {
    type: 'memory.changed',
    payload: { action, target, path, hash, ...(entryCount === undefined ? {} : { entryCount }) },
  }
}

/** Minimal content side for a preview diff; `text: null` means binary. */
export interface DiffSide {
  hash: string
  text: string | null
}

/** Build one preview `FileDiff` from content-addressed sides (no IO). */
export function contentDiff(path: string, before: DiffSide | null, after: DiffSide | null): FileDiff {
  if (after !== null) {
    return {
      path,
      kind: before === null ? 'added' : 'modified',
      ...(before === null
        ? {}
        : { beforeHash: before.hash, ...(before.text === null ? { binary: true } : { beforeText: before.text }) }),
      afterHash: after.hash,
      ...(after.text === null ? { binary: true } : { afterText: after.text }),
    }
  }
  return {
    path,
    kind: 'deleted',
    ...(before === null
      ? {}
      : { beforeHash: before.hash, ...(before.text === null ? { binary: true } : { beforeText: before.text }) }),
  }
}

/** All plan inputs a builder supplies; `makePlan` dedupes via `mergeInputs`. */
export interface PlanSpec {
  kind: string
  actor: Actor
  origin: WriteOrigin
  title: string
  rationale: string
  baseRevision: number
  inputs: InputRef[]
  ops: ContentOp[]
  events: EventDraft[]
  preview: FileDiff[]
  summary: string
  requiresApproval: boolean
  pendingOnly?: boolean | undefined
  reasons?: readonly string[] | undefined
  meta?: Record<string, unknown> | undefined
}

/**
 * Assemble a `TxPlan`: `meta.origin` is the single origin channel, inputs are
 * merged/deduped, and the kernel structural validator runs immediately so a
 * builder bug fails before `home.apply`/`home.propose` is ever attempted.
 * @param spec - plan parts from a service builder.
 * @returns the normalized plan.
 */
export function makePlan(spec: PlanSpec): TxPlan {
  const meta: Record<string, unknown> = { ...(spec.meta ?? {}), origin: spec.origin }
  return validatePlanShape({
    kind: spec.kind,
    actor: spec.actor,
    title: spec.title,
    rationale: spec.rationale,
    baseRevision: spec.baseRevision,
    inputs: mergeInputs(spec.inputs),
    ops: spec.ops,
    events: spec.events,
    preview: { files: spec.preview },
    policy: {
      requiresApproval: spec.requiresApproval,
      pendingOnly: spec.pendingOnly === true,
      ...(spec.reasons === undefined ? {} : { reasons: [...spec.reasons] }),
    },
    meta,
    summary: spec.summary,
  })
}

/** Content hash of a written text (helper for builders that inline a write op). */
export function hashOfText(text: string): string {
  return sha256Hex(text)
}

/** Built-plan result: either a plan to apply/propose, or an explicit no-op (no tx is written). */
export type PlanBuild =
  | { plan: TxPlan; message: string; noop?: undefined; extra?: Record<string, unknown> | undefined }
  | { noop: true; message: string; plan?: undefined; extra?: Record<string, unknown> | undefined }

/**
 * Clip a host/fallback summary to the single-line grapheme budget (`skillWriteSummaryChars`).
 * Model-supplied summaries are validated strictly by the service; this only keeps
 * deterministic fallbacks (and archive reasons) inside the plan-summary budget.
 */
export function clipSummary(text: string, limit: number): string {
  const flat = text.replace(/[\r\n]+/g, ' ').trim()
  if (flat === '') return ''
  return graphemeCount(flat) <= limit ? flat : truncateGraphemes(flat, limit)
}
