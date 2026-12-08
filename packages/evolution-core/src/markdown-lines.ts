/**
 * FENCE canonical (SYS-G6-FENCE): ONE length-aware fenced-block scanner.
 *
 * Three implementations used to disagree about whether a fence line closes a
 * block: the H2 scanners here matched the CHARACTER only (so a three-backtick
 * line closed a four-backtick block), `resolveCitations` matched character AND
 * length, and `scanBodyHooks` matched the character only. The product ruling is
 * the length-aware rule (CommonMark): a closing fence must use the SAME fence
 * character and be AT LEAST as long as the opening one. Everything that needs
 * "is this line prose or sample text" now asks this module.
 *
 * @module @deepseek-ai/dsh-evolution-core/markdown-lines
 */

/** One fence run: its character and its length (` ``` ` → 3). */
export interface FenceMark {
  readonly char: string
  readonly length: number
}

export const FENCE_LINE_RE = /^\s*(`{3,}|~{3,})/

/** The fence run one physical line starts with, or null when it is not a fence line. */
export function fenceMarkOf(line: string): FenceMark | null {
  const match = FENCE_LINE_RE.exec(line.endsWith('\r') ? line.slice(0, -1) : line)
  if (match === null) return null
  const run = match[1] ?? ''
  return { char: run.slice(0, 1), length: run.length }
}

/** Per-line fence classification produced by {@link scanFences}. */
export interface FenceScan {
  /** True for every fence-marker line (open, close, or a non-closing run inside a block). */
  readonly marker: readonly boolean[]
  /** True for body lines INSIDE a fenced block (marker lines are reported by `marker`, not here). */
  readonly inside: readonly boolean[]
}

/**
 * Scan lines with the canonical rule: an opening run is closed only by the same
 * character with at least the same length; a different character or a shorter
 * run is literal content and keeps the block open.
 * @param lines - body split on LF; a trailing CR is tolerated.
 * @returns one flag per line for markers and for fenced content.
 */
export function scanFences(lines: readonly string[]): FenceScan {
  const marker: boolean[] = []
  const inside: boolean[] = []
  let open: FenceMark | null = null
  for (const raw of lines) {
    const mark = fenceMarkOf(raw)
    if (mark === null) {
      marker.push(false)
      inside.push(open !== null)
      continue
    }
    marker.push(true)
    if (open === null) {
      open = mark
      inside.push(false)
      continue
    }
    if (mark.char === open.char && mark.length >= open.length) {
      open = null
      inside.push(false)
      continue
    }
    // Not a closing run: a shorter/different run inside the block is content.
    inside.push(true)
  }
  return { marker, inside }
}

/**
 * Mark which physical lines are fence markers or inside a fenced block.
 * @param lines - body split on LF; a trailing CR is tolerated.
 * @returns one boolean per line; true means "do not treat this as Markdown prose".
 */
export function fencedLineMask(lines: readonly string[]): boolean[] {
  const scan = scanFences(lines)
  return scan.marker.map((isMarker, index) => isMarker || scan.inside[index] === true)
}
