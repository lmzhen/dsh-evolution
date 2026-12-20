/**
 * Legacy reference-rewrite API. Re-homing / plan / full-line rewrite functions
 * delegate to the E2 shared references module; old invariant/residue helpers and
 * the old describe text stay here unchanged.
 */
import type { ReferenceRewriteEdit, ReferenceRewritePlan } from '../../shared/references.ts'
import { applyReferenceRewrite as e2ApplyReferenceRewrite } from '../../shared/reference-rewrite.ts'
import { EvolutionError } from '../../shared/errors.ts'
import { EvolutionError as E2EvolutionError } from '../../shared/error.ts'

/** Old export keeps throwing the legacy EvolutionError class while delegating the rewrite. */
export function applyReferenceRewrite(content: string, edits: readonly ReferenceRewriteEdit[]): string {
  try {
    return e2ApplyReferenceRewrite(content, edits)
  } catch (error) {
    if (error instanceof E2EvolutionError) throw new EvolutionError(error.code as never, error.params)
    throw error
  }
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
