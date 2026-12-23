/**
 * Positional citation rewrites for markdown skill bodies. Only classified citation spans are
 * replaced; equal-raw URLs/prose/foreign tokens are untouched. The occurrence scanner is the
 * single markdown scanner owned by diagnosis/reference-citations.ts.
 */
import { indexReferences, relativeCitationPath, scanLineOccurrences, type ReferenceRewriteEdit, type ReferenceRewritePlan } from '../../diagnosis/reference-citations.ts'
import { scanFences } from '../../shared/references.ts'
import { EvolutionError } from '../../shared/errors.ts'
import { EvolutionError as E2EvolutionError } from '../../shared/error.ts'

function applyRawReferenceRewrite(content: string, edits: readonly ReferenceRewriteEdit[]): string {
  if (edits.length === 0) return content
  const byLine = new Map<number, ReferenceRewriteEdit[]>()
  for (const edit of edits) {
    const list = byLine.get(edit.line)
    if (list === undefined) byLine.set(edit.line, [edit])
    else list.push(edit)
  }
  const lines = content.split('\n')
  const fences = scanFences(lines)
  const emptyFiles = new Set<string>()
  for (const [lineNo, lineEdits] of byLine) {
    const index = lineNo - 1
    const original = lines[index]
    if (original === undefined) throw new EvolutionError('STALE', { reason: 'rewrite-line-missing', line: lineNo })
    const expected = lineEdits.find((edit) => edit.lineText !== undefined)?.lineText
    if (expected !== undefined && original !== expected) throw new EvolutionError('STALE', { reason: 'rewrite-line-changed', line: lineNo })
    const replacements = scanLineOccurrences(original, 'root', '', emptyFiles, fences.inside[index] === true, 'markdown')
      .filter((occurrence) => occurrence.kind === 'citation' && occurrence.target !== null)
      .flatMap((occurrence) => {
        const edit = lineEdits.find((candidate) => candidate.from === occurrence.target)
        return edit === undefined ? [] : [{ column: occurrence.column, endColumn: occurrence.endColumn, to: edit.to }]
      })
      .sort((left, right) => right.column - left.column)
    let next = original
    for (const replacement of replacements) next = next.slice(0, replacement.column) + replacement.to + next.slice(replacement.endColumn)
    lines[index] = next
  }
  return lines.join('\n')
}

/** Rewrite every root-view markdown citation, converting legacy error class only at the old API seam. */
export function applyReferenceRewrite(content: string, edits: readonly ReferenceRewriteEdit[]): string {
  try {
    return applyRawReferenceRewrite(content, edits)
  } catch (error) {
    if (error instanceof E2EvolutionError) throw new EvolutionError(error.code as never, error.params)
    throw error
  }
}

/** Rewrite every root-view citation so it resolves from `file` (a markdown support destination). */
export function rewriteCitationsToFile(content: string, file: string): string {
  const report = indexReferences({ content, file: 'SKILL.md', files: [] })
  if (!report.refs.some((ref) => ref.kind === 'citation' && ref.target !== null)) return content
  const lines = content.split('\n')
  const emptyFiles = new Set<string>()
  for (let index = 0; index < lines.length; index++) {
    const original = lines[index]!
    const occurrences = scanLineOccurrences(original, 'root', '', emptyFiles, false, 'markdown')
      .filter((occurrence) => occurrence.kind === 'citation' && occurrence.target !== null)
      .sort((left, right) => right.column - left.column)
    let next = original
    for (const occurrence of occurrences) {
      const replacement = relativeCitationPath(file, occurrence.target as string)
      if (replacement === occurrence.raw) continue
      next = next.slice(0, occurrence.column) + replacement + next.slice(occurrence.endColumn)
    }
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

/** Invariant check after applying a rewrite: no old token may remain except introduced destinations. */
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

/** One-line, model-facing summary of a rewrite plan for refusals/audit text. */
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
