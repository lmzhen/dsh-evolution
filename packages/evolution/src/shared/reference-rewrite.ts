/** Positional citation rewrites: only classified citation spans are replaced; equal-raw URLs/prose are untouched. */
import { EvolutionError } from './error.ts'
import { indexReferences, relativeCitationPath, scanFences, scanLineOccurrences, type ReferenceRewriteEdit } from './references.ts'

export function applyReferenceRewrite(content: string, edits: readonly ReferenceRewriteEdit[]): string {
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
    const replacements = scanLineOccurrences(original, 'root', '', emptyFiles, fences.inside[index] === true)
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

/** Rewrite every root-view citation so it resolves from `file`. */
export function rewriteCitationsToFile(content: string, file: string): string {
  const report = indexReferences({ content, file: 'SKILL.md', files: [] })
  if (!report.refs.some((ref) => ref.kind === 'citation' && ref.target !== null)) return content
  const lines = content.split('\n')
  const emptyFiles = new Set<string>()
  for (let index = 0; index < lines.length; index++) {
    const original = lines[index]!
    const occurrences = scanLineOccurrences(original, 'root', '', emptyFiles, false)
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
