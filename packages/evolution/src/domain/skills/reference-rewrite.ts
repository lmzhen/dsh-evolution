/**
 * Reference re-homing and the ONE full-line citation rewrite (28 §3.2; old
 * `reference-rewrite.ts` with CS-03/04/15 fixes).
 *
 * A plan records, per line, every reference whose target changes, plus the exact
 * line text it was computed against. Applying a plan rewrites EVERY occurrence of
 * the recorded token on that line (old `indexOf` first-occurrence is gone: CS-03)
 * and fails with a typed `STALE` when the line moved or changed. Pure: no IO.
 */
import { EvolutionError } from '../../shared/errors.ts'
import { indexReferences, relativeCitationPath, type CitationReport } from './reference-index.ts'
import { validateSupportPath } from './skill-identity.ts'

/** One re-homed support file: source-relative path -> target-relative path. */
export interface ReferenceMove {
  /** Path inside the skill the body comes FROM. */
  from: string
  /** Path inside the skill the body moves TO. */
  to: string
}

/** One reference the plan rewrites, in body line order. */
export interface ReferenceRewriteEdit {
  /** 1-based line in the body being moved. */
  line: number
  /** The resolved target before the move. */
  from: string
  /** The resolved target after the move. */
  to: string
  /** The exact original line (position alone is not identity). */
  lineText?: string | undefined
  /** The verbatim token as it appears in the body (`raw`), so a rewrite replaces exactly what is there and leaves a trailing `#fragment` in place. */
  raw: string
}

/** What one consolidation plan does to one body's references. */
export interface ReferenceRewritePlan {
  /** References whose target changes (a re-homed file). */
  edits: readonly ReferenceRewriteEdit[]
  /** Cited files the moves give no destination: applying this plan would dangle. */
  unresolved: readonly string[]
  /** Targets still absent from the target file list after the moves. */
  residualDangling: readonly string[]
  /** The moves the body actually NEEDS: a support file the body never cites stays with the archived package. */
  moves: readonly ReferenceMove[]
}

/** Result of re-homing planning: needed moves, colliding paths, and unsafe destinations (refused, never emitted as orphans). */
export interface RehomingPlan {
  moves: ReferenceMove[]
  collisions: string[]
  /** Source or destination paths that are not legal support paths (traversal/reserved name); callers must refuse the plan. */
  unsafe: string[]
}

/**
 * Plan re-homed support paths. A path the target does not occupy moves as itself;
 * on a COLLISION it becomes `<dir>/<source>-<name>` (then `-2-`, `-3-`, ...). Any
 * destination that would not pass `validateSupportPath` (traversal, reserved device
 * name, outside SUPPORT_DIRS) is reported in `unsafe` instead of being emitted.
 * @param sourceFiles - the moving skill's support files.
 * @param targetFiles - the destination skill's support files.
 * @param sourceName - the moving skill's name, used as the collision prefix.
 * @returns the moves, the collided paths and unsafe destinations.
 */
export function planRehoming(
  sourceFiles: readonly string[],
  targetFiles: readonly string[],
  sourceName: string,
): RehomingPlan {
  const taken = new Set(targetFiles)
  const collisions: string[] = []
  const unsafe: string[] = []
  const moves: ReferenceMove[] = []
  for (const path of sourceFiles) {
    if (validateSupportPath(path) !== null) {
      unsafe.push(path)
      continue
    }
    if (!taken.has(path)) {
      moves.push({ from: path, to: path })
      continue
    }
    collisions.push(path)
    const cut = path.lastIndexOf('/')
    const dir = cut < 0 ? '' : path.slice(0, cut + 1)
    const name = path.slice(cut + 1)
    let candidate = `${dir}${sourceName}-${name}`
    let counter = 2
    while (taken.has(candidate)) {
      candidate = `${dir}${sourceName}-${counter}-${name}`
      counter += 1
    }
    const issue = validateSupportPath(candidate)
    if (issue !== null) {
      unsafe.push(candidate)
      continue
    }
    taken.add(candidate)
    moves.push({ from: path, to: candidate })
  }
  return { moves, collisions, unsafe }
}

/**
 * Plan the reference rewrites for one body moving into another root.
 * @param input - body, moving skill's file list, re-homing moves, destination file list.
 * @returns edits (one per line per target; apply rewrites every occurrence), unresolved cited files, residual dangling targets, needed moves.
 */
export function planReferenceRewrite(input: {
  content: string
  files: readonly string[]
  moves: readonly ReferenceMove[]
  targetFiles: readonly string[]
}): ReferenceRewritePlan {
  const report = indexReferences({ content: input.content, file: 'SKILL.md', files: input.files })
  const lines = input.content.split('\n')
  const byFrom = new Map(input.moves.map((move) => [move.from, move.to]))
  const available = new Set(input.targetFiles)
  const edits: ReferenceRewriteEdit[] = []
  const unresolved: string[] = []
  const residual = new Set<string>()
  const used = new Set<string>()
  for (const ref of report.refs) {
    if (ref.kind !== 'citation' || ref.target === null) continue
    const move = byFrom.get(ref.target)
    const to = move ?? ref.target
    if (move !== undefined) {
      used.add(ref.target)
      if (move !== ref.target) edits.push({ line: ref.line, from: ref.target, to: move, raw: ref.raw, lineText: lines[ref.line - 1] ?? '' })
    } else if (!report.dangling.some((entry) => entry.target === ref.target)) {
      unresolved.push(ref.target)
    }
    if (!available.has(to)) residual.add(to)
  }
  return {
    edits,
    unresolved: [...new Set(unresolved)],
    residualDangling: [...residual],
    moves: input.moves.filter((move) => used.has(move.from)),
  }
}

/**
 * Apply a plan's edits to the body. Line-wise and literal: on line N every
 * occurrence of each recorded token becomes its destination (CS-03 fix: the old
 * first-occurrence rule left the second reference pointing at the old target).
 * `lineText` is checked first: a missing line or different text is a typed
 * `STALE` (`reason: 'rewrite-line-changed' | 'rewrite-line-missing'`), never a
 * positional blind edit. Regex metacharacters in a token are inert (split/join).
 * @param content - the body the plan was computed against.
 * @param edits - the plan's edits.
 * @returns the rewritten body (identical to the input when there is nothing to do).
 */
export function applyReferenceRewrite(content: string, edits: readonly ReferenceRewriteEdit[]): string {
  if (edits.length === 0) return content
  const byLine = new Map<number, ReferenceRewriteEdit[]>()
  for (const edit of edits) {
    const list = byLine.get(edit.line)
    if (list === undefined) byLine.set(edit.line, [edit])
    else list.push(edit)
  }
  const lines = content.split('\n')
  for (const [lineNo, lineEdits] of byLine) {
    const index = lineNo - 1
    const original = lines[index]
    if (original === undefined) {
      throw new EvolutionError('STALE', { reason: 'rewrite-line-missing', line: lineNo })
    }
    const expected = lineEdits.find((edit) => edit.lineText !== undefined)?.lineText
    if (expected !== undefined && original !== expected) {
      throw new EvolutionError('STALE', { reason: 'rewrite-line-changed', line: lineNo })
    }
    let next = original
    for (const edit of lineEdits) next = next.split(edit.raw).join(edit.to)
    lines[index] = next
  }
  return lines.join('\n')
}

function countOccurrences(haystack: string, needle: string): number {
  if (needle.length === 0) return 0
  let count = 0
  let at = 0
  for (;;) {
    const found = haystack.indexOf(needle, at)
    if (found < 0) break
    count += 1
    at = found + needle.length
  }
  return count
}

/** One old token still present after a rewrite. */
export interface OldTokenResidue {
  readonly line: number
  readonly raw: string
}

export type OldTokenCheck =
  | { ok: true }
  | { ok: false; code: 'old-token-remaining'; remaining: readonly OldTokenResidue[] }

/**
 * Invariant check after applying a rewrite: on every edited line, no occurrence of
 * an old token may remain except the occurrences that the replacement targets
 * themselves legitimately contain (e.g. a self-move or a destination that embeds
 * the source name). `edits[].lineText` supplies the pre-rewrite line.
 * @param rewritten - the text produced by `applyReferenceRewrite`.
 * @param edits - the applied edits.
 * @returns ok, or the remaining old tokens per line.
 */
export function assertNoOldToken(rewritten: string, edits: readonly ReferenceRewriteEdit[]): OldTokenCheck {
  if (edits.length === 0) return { ok: true }
  const lines = rewritten.split('\n')
  const byLine = new Map<number, ReferenceRewriteEdit[]>()
  for (const edit of edits) {
    const list = byLine.get(edit.line)
    if (list === undefined) byLine.set(edit.line, [edit])
    else list.push(edit)
  }
  const remaining: OldTokenResidue[] = []
  for (const [lineNo, lineEdits] of byLine) {
    const afterLine = lines[lineNo - 1]
    const sorted = [...lineEdits].sort((a, b) => a.line - b.line || a.raw.localeCompare(b.raw))
    const seen = new Set<string>()
    for (const edit of sorted) {
      if (seen.has(edit.raw)) continue
      seen.add(edit.raw)
      if (afterLine === undefined) {
        remaining.push({ line: lineNo, raw: edit.raw })
        continue
      }
      let allowed = 0
      for (const other of sorted) {
        const introduced = countOccurrences(other.to, edit.raw)
        if (introduced === 0) continue
        const replaced = other.lineText === undefined ? countOccurrences(afterLine, other.raw) : countOccurrences(other.lineText, other.raw)
        allowed += introduced * replaced
      }
      if (countOccurrences(afterLine, edit.raw) > allowed) remaining.push({ line: lineNo, raw: edit.raw })
    }
  }
  return remaining.length === 0 ? { ok: true } : { ok: false, code: 'old-token-remaining', remaining }
}

/**
 * Rewrite every root-view citation in `content` so it resolves from `file`
 * (restructure moved-section text and consolidation demotes). Every occurrence of
 * the matched token on its line is replaced (full-line, CS-03).
 * @param content - markdown written for the skill root.
 * @param file - the skill-root-relative file the text will live in.
 * @returns the text with every citation token replaced by its file-relative form.
 */
export function rewriteCitationsToFile(content: string, file: string): string {
  const report: CitationReport = indexReferences({ content, file: 'SKILL.md', files: [] })
  const citations = report.refs.filter((ref) => ref.kind === 'citation' && ref.target !== null)
  if (citations.length === 0) return content
  const lines = content.split('\n')
  for (const ref of citations) {
    const index = ref.line - 1
    const original = lines[index]
    if (original === undefined) continue
    const next = relativeCitationPath(file, ref.target as string)
    if (next === ref.raw) continue
    lines[index] = original.split(ref.raw).join(next)
  }
  return lines.join('\n')
}

/**
 * One-line, model-facing summary of a rewrite plan for refusals/audit text.
 * @param plan - the plan to describe.
 * @returns a compact sentence naming counts, moves and residual risk.
 */
export function describeReferenceRewrite(plan: ReferenceRewritePlan): string {
  const renames = plan.moves.filter((move) => move.from !== move.to)
  const parts = [
    `re-home ${plan.moves.length} file(s)`,
    renames.length === 0 ? '' : `renamed: ${renames.map((move) => `${move.from}->${move.to}`).join(', ')}`,
    `rewrite ${plan.edits.length} reference(s)`,
    `residual dangling ${plan.residualDangling.length}`,
    plan.unresolved.length === 0 ? '' : `no destination: ${plan.unresolved.slice(0, 5).join(', ')}`,
  ].filter((part) => part.length > 0)
  return `plan: ${parts.join('; ')}`
}
