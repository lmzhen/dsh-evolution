/**
 * Markdown sections, support-path identity and references for E2 skills.
 *
 * Pure, dependency-free (no Node, no YAML, no platform). One owner for:
 * - support path validation (`references|templates|scripts|assets`),
 * - fenced-code aware H2 section selection,
 * - citation scanning/resolution against a caller-provided file list,
 * - citation rewriting when text or support files move.
 */
export const SUPPORT_DIRS = ['references', 'templates', 'scripts', 'assets'] as const
/** One support path segment (file or directory) name. */
export const SUPPORT_ENTRY_NAME_RE = /^[a-z0-9][a-z0-9._-]*$/

/** A citation target's final segment must look like `name.ext` (never a bare directory). */
export const FILE_SEGMENT_RE = /^[^.].*\.[^.]+$/

/** Windows reserves these stems with ANY extension (`nul.md` hits the NUL device). */
export const WIN32_RESERVED_DEVICE_NAMES: ReadonlySet<string> = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
])

/**
 * Validate a skill-root-relative support path. No traversal, under one of
 * SUPPORT_DIRS, every segment lowercase name-shaped, no `.corrupt`/`.tmp`
 * protocol suffixes, no Windows reserved device stem. Nested paths are allowed.
 */
export function validateSupportPath(filePath: string): string | null {
  if (typeof filePath !== 'string' || filePath.length === 0) return 'file_path is required.'
  if (filePath.includes('\\')) return 'file_path must use / separators.'
  if (filePath.startsWith('/') || filePath.endsWith('/') || filePath.includes('//')) return 'file_path must be a clean relative path.'
  if (filePath.includes('..')) return 'path traversal is not allowed.'
  const parts = filePath.split('/')
  if (!(SUPPORT_DIRS as readonly string[]).includes(parts[0] ?? '')) {
    return `file_path must be under one of: ${SUPPORT_DIRS.join(', ')}.`
  }
  if (parts.length < 2) return 'file_path must name a file, not a directory.'
  for (const part of parts.slice(1)) {
    if (!SUPPORT_ENTRY_NAME_RE.test(part)) {
      return `unsupported file name "${part}": lowercase letters, digits, dot, hyphen and underscore only (start with a letter or digit).`
    }
    if (part.toLowerCase().endsWith('.corrupt') || part.toLowerCase().endsWith('.tmp')) {
      return `unsupported file name "${part}": .corrupt/.tmp suffixes are reserved.`
    }
    const stem = part.split('.')[0]?.toLowerCase() ?? ''
    if (WIN32_RESERVED_DEVICE_NAMES.has(stem)) return `unsupported file name "${part}": Windows reserved device name.`
  }
  return null
}

/** Whether a skill-root-relative path names a FILE rather than a directory. */
export function isFileShapedPath(path: string): boolean {
  return FILE_SEGMENT_RE.test(path.slice(path.lastIndexOf('/') + 1))
}

/** Whether a skill name matches the canonical id grammar. */
export const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function isSkillName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && SKILL_NAME_RE.test(value)
}

/* ------------------------------------------------------------------ */
/* Fences and H2 sections                                              */
/* ------------------------------------------------------------------ */

const LF = '\n'

export interface FenceMark {
  readonly char: string
  readonly length: number
}

export const FENCE_LINE_RE = /^\s*(`{3,}|~{3,})/

export function fenceMarkOf(line: string): FenceMark | null {
  const match = FENCE_LINE_RE.exec(line.endsWith('\r') ? line.slice(0, -1) : line)
  if (match === null) return null
  const run = match[1] ?? ''
  return { char: run.slice(0, 1), length: run.length }
}

export interface FenceScan {
  readonly marker: readonly boolean[]
  readonly inside: readonly boolean[]
}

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

export function fencedLineMask(lines: readonly string[]): boolean[] {
  const scan = scanFences(lines)
  return scan.marker.map((isMarker, index) => isMarker || scan.inside[index] === true)
}

export function normalizeHeading(raw: string): string {
  return raw.trim().replace(/^#+\s*/, '').trim()
}

export interface H2Section {
  readonly title: string
  readonly start: number
  readonly end: number
  readonly count: number
}

export function h2Sections(body: string): H2Section[] {
  const lines = body.split(LF)
  const fenced = fencedLineMask(lines)
  const rows: Array<{ title: string; start: number; end: number }> = []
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
    rows.push({ title, start: i, end })
  }
  return rows.map((row) => ({ ...row, count: rows.filter((other) => other.title === row.title).length }))
}

export interface SectionSelectionRequest {
  heading: string
  start?: string | undefined
  end?: string | undefined
}

export interface SelectedSection {
  heading: string
  /** First line of the selected block (heading line for a whole H2; first anchor line for a sub-block). */
  start: number
  /** Exclusive end line. */
  end: number
  text: string
  requestIndex: number
  anchorStart?: string | undefined
  anchorEnd?: string | undefined
}

export type SectionSelectionResult =
  | { ok: true; sections: SelectedSection[] }
  | { ok: false; code: string; message: string }

/**
 * Select whole H2 sections or exact content sub-blocks from one LF body.
 * `start`/`end` select an inclusive contiguous run of exact content lines inside
 * the heading; they cannot select the heading itself or overlap another request.
 */
export function selectSections(body: string, requests: readonly SectionSelectionRequest[]): SectionSelectionResult {
  const lines = body.split(LF)
  const sections = h2Sections(body)
  const selected: SelectedSection[] = []
  for (let requestIndex = 0; requestIndex < requests.length; requestIndex += 1) {
    const request = requests[requestIndex]
    if (request === undefined) continue
    const wanted = normalizeHeading(request.heading)
    if (wanted === '') return { ok: false, code: 'heading-required', message: 'heading must not be empty' }
    const matching = sections.filter((section) => section.title === wanted)
    if (matching.length === 0) return { ok: false, code: 'heading-missing', message: `no "## ${wanted}" heading in the body` }
    if (matching.length > 1) return { ok: false, code: 'heading-ambiguous', message: `heading "## ${wanted}" appears ${matching.length} times` }
    const section = matching[0]
    if (section === undefined) return { ok: false, code: 'heading-missing', message: `no "## ${wanted}" heading in the body` }
    if (selected.some((entry) => entry.start === section.start && entry.anchorStart === undefined)) {
      return { ok: false, code: 'heading-duplicate', message: `heading "## ${wanted}" is selected twice` }
    }
    const partial = request.start !== undefined || request.end !== undefined
    if (!partial) {
      if (section.end === section.start + 1) return { ok: false, code: 'heading-empty', message: `heading "## ${wanted}" has an empty section` }
      if (selected.some((entry) => section.start < entry.end && section.end > entry.start)) {
        return { ok: false, code: 'part-anchor-overlaps', message: `heading "## ${wanted}" overlaps another selected block` }
      }
      selected.push({ heading: wanted, start: section.start, end: section.end, text: lines.slice(section.start, section.end).join(LF), requestIndex })
      continue
    }
    if (request.start === undefined || request.end === undefined) {
      return { ok: false, code: 'part-anchor-incomplete', message: `heading "## ${wanted}" needs both start and end anchors` }
    }
    const startMatches: number[] = []
    const endMatches: number[] = []
    for (let index = 0; index < lines.length; index += 1) {
      if (index <= section.start || index >= section.end) continue
      if (lines[index] === request.start) startMatches.push(index)
      if (lines[index] === request.end) endMatches.push(index)
    }
    if (startMatches.length !== 1) return { ok: false, code: 'part-anchor-not-found', message: `heading "## ${wanted}" start anchor must match exactly one content line` }
    if (endMatches.length !== 1) return { ok: false, code: 'part-anchor-not-found', message: `heading "## ${wanted}" end anchor must match exactly one content line` }
    const start = startMatches[0]
    const end = endMatches[0]
    if (start === undefined || end === undefined || start > end) {
      return { ok: false, code: 'part-anchor-order', message: `heading "## ${wanted}" start anchor is after end anchor` }
    }
    if (selected.some((entry) => start < entry.end && end + 1 > entry.start)) {
      return { ok: false, code: 'part-anchor-overlaps', message: `heading "## ${wanted}" overlaps another selected block` }
    }
    selected.push({
      heading: wanted,
      start,
      end: end + 1,
      text: lines.slice(start, end + 1).join(LF),
      requestIndex,
      anchorStart: request.start,
      anchorEnd: request.end,
    })
  }
  return { ok: true, sections: selected }
}
