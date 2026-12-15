/**
 * Markdown document-body scanning: fences, H2 sections, body hooks (28 §1.1, §3.1).
 *
 * One canonical length-aware fence scanner (old `markdown-lines.ts`), one H2 scan
 * (old `document-body.ts`), and one hook/keep scan (old `citations.ts:396-420`):
 * restructure, extract, citation resolution and pointer checks all ask these
 * functions, so a fence or heading can never be classified two different ways.
 */

const LF = '\n'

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
    inside.push(true)
  }
  return { marker, inside }
}

/** Mark which physical lines are fence markers or inside a fenced block. */
export function fencedLineMask(lines: readonly string[]): boolean[] {
  const scan = scanFences(lines)
  return scan.marker.map((isMarker, index) => isMarker || scan.inside[index] === true)
}

/**
 * The one H2 heading normalizer: a caller may copy `## Alpha` or `Alpha`; both name
 * the same section.
 * @param raw - a heading as written, with or without leading `#` marks.
 * @returns the bare title.
 */
export function normalizeHeading(raw: string): string {
  return raw.trim().replace(/^#+\s*/, '').trim()
}

/** One H2 section of a body: title, line span [start, end) and same-title occurrence count. */
export interface H2Section {
  readonly title: string
  readonly start: number
  readonly end: number
  count: number
}

/**
 * The H2 sections of a body, in document order. H2 is the section boundary (a
 * section spans to the next H2 or EOF); headings inside fenced blocks are ignored.
 * @param body - markdown after the frontmatter block.
 * @returns one row per H2 heading, with `count` filled in a second pass.
 */
export function h2Sections(body: string): H2Section[] {
  const lines = body.split(LF)
  const fenced = fencedLineMask(lines)
  const rows: H2Section[] = []
  for (let i = 0; i < lines.length; i += 1) {
    if (fenced[i] === true) continue
    const match = /^#{2}\s+(.+?)\s*$/.exec(lines[i] ?? '')
    if (match === null) continue
    const title = normalizeHeading(match[1] ?? '')
    let end = lines.length
    for (let j = i + 1; j < lines.length; j += 1) {
      if (fenced[j] === true) continue
      if (/^#{2}\s/.test(lines[j] ?? '')) {
        end = j
        break
      }
    }
    rows.push({ title, start: i, end, count: 0 })
  }
  for (const row of rows) row.count = rows.filter((other) => other.title === row.title).length
  return rows
}

/** The sanctioned body hook: a list item whose payload is exactly one support-file path. */
export const HOOK_LINE_RE = /^- [^\n]{1,60} → ((?:references|templates|scripts|assets)\/[a-z0-9][a-z0-9._/-]*)$/

/** The retirement escape hatch: a standalone comment naming the support file and the reason. */
export const KEEP_LINE_RE = /^<!--\s*keep:\s*((?:references|templates|scripts|assets)\/[a-z0-9][a-z0-9._/-]*)\s+(\S[^>]*?)\s*-->$/

/** Result of one hook scan over a body. */
export interface BodyHookScan {
  /** Targets named by a sanctioned hook line, in file order, deduplicated. */
  readonly targets: readonly string[]
  /** Target -> the reason its `keep` marker records. */
  readonly kept: ReadonlyMap<string, string>
}

/**
 * Scan a body for sanctioned hooks and `keep` markers. Hook-shaped lines inside a
 * fenced block are sample text, not pointers.
 * @param content - the SKILL.md body (frontmatter included or not; no fence state carries across a block).
 * @returns hook targets plus the `keep` reasons keyed by target.
 */
export function scanBodyHooks(content: string): BodyHookScan {
  const targets: string[] = []
  const seen = new Set<string>()
  const kept = new Map<string, string>()
  const lines = content.split(LF)
  const fences = scanFences(lines)
  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? ''
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (fences.marker[index] === true || fences.inside[index] === true) continue
    const keep = KEEP_LINE_RE.exec(line)
    if (keep?.[1] !== undefined) {
      kept.set(keep[1], (keep[2] ?? '').trim())
      continue
    }
    const target = HOOK_LINE_RE.exec(line)?.[1]
    if (target === undefined || seen.has(target)) continue
    seen.add(target)
    targets.push(target)
  }
  return { targets, kept }
}
