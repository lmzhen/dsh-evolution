/** Fenced-code awareness shared by every H2 scanner (C8-04). */
export const FENCE_LINE_RE = /^\s*(`{3,}|~{3,})/

/**
 * Mark which physical lines are fence markers or inside a fenced block.
 * @param lines - body split on LF; a trailing CR is tolerated.
 * @returns one boolean per line; true means "do not treat this as Markdown prose".
 */
export function fencedLineMask(lines: readonly string[]): boolean[] {
  let marker: string | null = null
  return lines.map((raw) => {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    const match = FENCE_LINE_RE.exec(line)
    if (match !== null) {
      const kind = (match[1] ?? '`').slice(0, 1)
      if (marker === null) marker = kind
      else if (marker === kind) marker = null
      return true
    }
    return marker !== null
  })
}
