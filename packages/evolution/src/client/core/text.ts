/** Grapheme utilities matching backend domain/text-metrics (Intl.Segmenter; code-point fallback). */
const segmenter: { segment(input: string): Iterable<{ segment: string }> } | undefined =
  typeof Intl !== 'undefined' && typeof (Intl as { Segmenter?: unknown }).Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : undefined

export function graphemeParts(text: string): string[] {
  if (segmenter === undefined) return Array.from(text)
  const out: string[] = []
  for (const part of segmenter.segment(text)) out.push(part.segment)
  return out
}
export function graphemeCount(text: string): number {
  return graphemeParts(text).length
}
export function truncateGraphemes(text: string, max: number, suffix = '…'): { readonly text: string; readonly truncated: boolean; readonly shown: number; readonly total: number } {
  const parts = graphemeParts(text)
  if (parts.length <= max) return { text, truncated: false, shown: parts.length, total: parts.length }
  return { text: parts.slice(0, max).join('') + suffix, truncated: true, shown: max, total: parts.length }
}
