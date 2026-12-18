/**
 * Markdown sections, support-path identity and references for E2 skills.
 *
 * Pure, dependency-free (no Node, no YAML, no platform). One owner for:
 * - support path validation (`references|templates|scripts|assets`),
 * - fenced-code aware H2 section selection,
 * - citation scanning/resolution against a caller-provided file list,
 * - citation rewriting when text or support files move.
 */
import { EvolutionError } from './error.ts'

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

/* ------------------------------------------------------------------ */
/* Citations                                                           */
/* ------------------------------------------------------------------ */

/** Support directories that make a path a citation of the owning skill. */
export const CITATION_SUPPORT_DIRS: readonly string[] = SUPPORT_DIRS

export type CitationBase = 'root' | 'file'

export type CitationKind = 'citation' | 'fence' | 'url' | 'foreign' | 'prose'

export interface CitationRef {
  raw: string
  line: number
  target: string | null
  base: CitationBase
  kind: CitationKind
  exists: boolean
  fragment?: string | undefined
}

export interface CitationReport {
  refs: readonly CitationRef[]
  dangling: readonly CitationRef[]
  unverified: readonly CitationRef[]
  foreign: readonly CitationRef[]
  truncated: boolean
}

export interface IndexInput {
  content: string
  /** Skill-root-relative path of the text's owner (`SKILL.md` or `references/x.md`). */
  file: string
  /** All support files of the skill (files only; directories never count). */
  files: readonly string[]
  budget?: number | undefined
}

export const DEFAULT_CITATION_REF_BUDGET = 500

const PROSE_COMMAND_PREFIXES: readonly string[] = ['npm', 'pnpm', 'yarn', 'npx', 'node', 'python', 'python3', 'bash', 'sh', 'git', 'gh', 'run']
const ROOT_TOKEN_RE = /(?:references|templates|scripts|assets)\/[A-Za-z0-9._/-]+/g
const FILE_TOKEN_RE = /(?<![A-Za-z0-9._/-])(?:(?:\.{1,2}\/)*(?:references|templates|scripts|assets)\/[A-Za-z0-9._/-]+|(?:\.{1,2}\/)*[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9._-]+)*\.[A-Za-z0-9]+)/g
const SUPPORT_SHAPED_RE = /^(?:\.{1,2}\/)*(?:references|templates|scripts|assets)\//
const TOKEN_CHAR_RE = /[A-Za-z0-9._/-]/
const TRAILING_PUNCT_RE = /[.,;:]+$/
const FRAGMENT_RE = /^#([A-Za-z0-9._-]+)/

function isProseCommand(line: string, start: number): boolean {
  const max = 256
  let end = start
  let steps = 0
  while (end > 0 && steps < max && /\s/.test(line[end - 1] ?? '')) {
    end -= 1
    steps += 1
  }
  if (end === 0) return false
  let begin = end
  while (begin > 0 && steps < max && !/\s/.test(line[begin - 1] ?? '')) {
    begin -= 1
    steps += 1
  }
  return PROSE_COMMAND_PREFIXES.includes(line.slice(begin, end))
}

function lastSegmentOf(target: string): string {
  return target.slice(target.lastIndexOf('/') + 1)
}

function parentDirOf(target: string): string {
  const cut = target.lastIndexOf('/')
  return cut <= 0 ? '' : target.slice(0, cut)
}

function classifyToken(token: string): CitationKind {
  const head = token.split('/')[0] ?? ''
  return CITATION_SUPPORT_DIRS.includes(head) ? 'citation' : 'foreign'
}

function dirOfFile(file: string): string {
  const normalized = file.replace(/\\/g, '/').replace(/^\.\//, '')
  const cut = normalized.lastIndexOf('/')
  return cut <= 0 ? '' : normalized.slice(0, cut)
}

export function resolveCitationPath(dir: string, token: string): string | null {
  if (token.startsWith('/')) return null
  const stack = dir === '' ? [] : dir.split('/')
  for (const segment of token.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') {
      if (stack.length === 0) return null
      stack.pop()
      continue
    }
    stack.push(segment)
  }
  return stack.length === 0 ? null : stack.join('/')
}

export function relativeCitationPath(fromFile: string, target: string): string {
  const dir = dirOfFile(fromFile)
  const fromParts = dir === '' ? [] : dir.split('/')
  const targetParts = target.split('/')
  let shared = 0
  while (shared < fromParts.length && shared < targetParts.length && fromParts[shared] === targetParts[shared]) shared += 1
  const up = fromParts.length - shared
  const rest = targetParts.slice(shared)
  const relative = [...Array.from({ length: up }, () => '..'), ...rest].join('/')
  return relative === '' ? lastSegmentOf(target) : relative
}

function isLinkDestination(line: string, start: number, end: number): boolean {
  const before = line.slice(0, start).trimEnd()
  const after = line.slice(end).trimStart()
  return (before.endsWith('(') || before.endsWith('<')) && (after.startsWith(')') || after.startsWith('>'))
}

function classifyFileToken(
  line: string,
  start: number,
  end: number,
  token: string,
  dir: string,
  files: ReadonlySet<string>,
): { kind: CitationKind; target: string | null } {
  const joined = resolveCitationPath(dir, token)
  if (joined === null) return { kind: 'foreign', target: null }
  const namesFile = FILE_SEGMENT_RE.test(lastSegmentOf(joined)) || files.has(joined)
  if (!namesFile) return { kind: 'prose', target: null }
  const head = joined.split('/')[0] ?? ''
  if (!CITATION_SUPPORT_DIRS.includes(head)) return { kind: 'foreign', target: null }
  const intended = SUPPORT_SHAPED_RE.test(token) || files.has(joined) || isLinkDestination(line, start, end)
  return intended ? { kind: 'citation', target: joined } : { kind: 'foreign', target: null }
}

function rootKind(line: string, start: number, end: number, scanned: string, token: string, files: ReadonlySet<string>): CitationKind {
  const traversal = scanned.split('/').includes('..')
  const namesFile = !traversal && (
    FILE_SEGMENT_RE.test(lastSegmentOf(token))
    || files.has(token)
    || isLinkDestination(line, start, end)
  )
  const classified = classifyToken(scanned)
  return classified === 'citation' && !namesFile ? 'prose' : classified
}

export function indexReferences(input: IndexInput): CitationReport {
  const budget = input.budget ?? DEFAULT_CITATION_REF_BUDGET
  const files = new Set(input.files.map((path) => path.replace(/\\/g, '/')))
  const dir = dirOfFile(input.file)
  const base: CitationBase = dir === '' ? 'root' : 'file'
  const refs: CitationRef[] = []
  const seen = new Set<string>()
  let truncated = false
  let matchesScanned = 0
  const lines = input.content.split('\n')
  const fences = scanFences(lines)
  for (let index = 0; index < lines.length && !truncated; index += 1) {
    const rawLine = lines[index] ?? ''
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (fences.marker[index] === true) continue
    const insideFence = fences.inside[index] === true
    const tokenRe = base === 'root' ? ROOT_TOKEN_RE : FILE_TOKEN_RE
    tokenRe.lastIndex = 0
    for (const match of line.matchAll(tokenRe)) {
      matchesScanned += 1
      if (matchesScanned > budget) {
        truncated = true
        break
      }
      const matched = match[0]
      const matchedAt = match.index
      let start = matchedAt
      while (start > 0 && TOKEN_CHAR_RE.test(line[start - 1] ?? '')) start -= 1
      const prefix = line.slice(0, start)
      const tail = line.slice(matchedAt + matched.length)
      const fragment = FRAGMENT_RE.exec(tail)?.[1]
      const token = matched.replace(TRAILING_PUNCT_RE, '')
      const scanned = line.slice(start, matchedAt + matched.length)
      const linkDestination = isLinkDestination(line, start, matchedAt + matched.length)
      let kind: CitationKind
      let target: string | null
      if (insideFence) {
        kind = 'fence'
        target = null
      } else if (prefix.endsWith(':') && line.slice(start, start + 2) === '//') {
        kind = 'url'
        target = null
      } else if (isProseCommand(line, start)) {
        kind = 'prose'
        target = null
      } else if (base === 'root') {
        const rootToken = linkDestination && token.endsWith('/') ? token.slice(0, -1) : token
        kind = rootKind(line, start, matchedAt + matched.length, scanned, rootToken, files)
        target = kind === 'citation' ? rootToken : null
      } else {
        const resolved = scanned.replace(TRAILING_PUNCT_RE, '')
        const classified = classifyFileToken(line, start, matchedAt + matched.length, resolved, dir, files)
        kind = classified.kind
        target = classified.target
      }
      const key = `${index}|${kind}|${target ?? token}`
      if (seen.has(key)) continue
      seen.add(key)
      refs.push({
        raw: token,
        line: index + 1,
        target,
        base,
        kind,
        exists: target !== null && files.has(target),
        ...(fragment === undefined ? {} : { fragment }),
      })
      if (refs.length >= budget) {
        truncated = true
        break
      }
    }
  }
  const citations = refs.filter((ref) => ref.kind === 'citation')
  const undecidable = (ref: CitationRef): boolean => {
    const target = ref.target
    return target !== null && !ref.exists && files.has(parentDirOf(target))
  }
  return {
    refs,
    dangling: citations.filter((ref) => !ref.exists && !undecidable(ref)),
    unverified: citations.filter(undecidable),
    foreign: refs.filter((ref) => ref.kind !== 'citation'),
    truncated,
  }
}

/** Support-directory references in markdown; `..` tokens skipped. */
export function scanSupportRefs(text: string): string[] {
  const refs: string[] = []
  for (const match of text.matchAll(/(?<![A-Za-z0-9._/-])(?:references|templates|scripts|assets)\/[A-Za-z0-9._/-]+/g)) {
    const ref = match[0]
    if (ref.includes('..')) continue
    refs.push(ref)
  }
  return refs
}

/** Citation targets from the skill-root view, deduplicated and sorted. */
export function rootCitationTargets(content: string): string[] {
  const report = indexReferences({ content, file: 'SKILL.md', files: [] })
  return [...new Set(report.refs.filter((ref) => ref.kind === 'citation' && ref.target !== null).map((ref) => ref.target as string))].sort()
}

/* ------------------------------------------------------------------ */
/* Rewrite                                                             */
/* ------------------------------------------------------------------ */

export interface ReferenceMove {
  from: string
  to: string
}

export interface ReferenceRewriteEdit {
  line: number
  from: string
  to: string
  lineText?: string | undefined
  raw: string
}

export interface ReferenceRewritePlan {
  edits: readonly ReferenceRewriteEdit[]
  unresolved: readonly string[]
  residualDangling: readonly string[]
  moves: readonly ReferenceMove[]
}

export interface RehomingPlan {
  moves: ReferenceMove[]
  collisions: string[]
  unsafe: string[]
}

/** Plan re-homed support paths; collisions become `<dir>/<source>-<name>`, then `-2-`, ... */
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
    if (original === undefined) throw new EvolutionError('STALE', { reason: 'rewrite-line-missing', line: lineNo })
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

/** Rewrite every root-view citation so it resolves from `file`. */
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
