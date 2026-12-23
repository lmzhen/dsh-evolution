/**
 * Citation syntax, path resolution, reference scanning, and rewrite planning for skill bodies
 * and support files. Markdown files use Markdown link destinations plus explicit support paths;
 * every other support file is path-only (explicit support-rooted or ./ ../ paths), so code
 * identifiers and angle-bracket examples are never citations.
 */
import { FILE_SEGMENT_RE, SUPPORT_DIRS, scanFences, validateSupportPath } from '../shared/references.ts'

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
const EXPLICIT_TOKEN_RE = /(?<![A-Za-z0-9._/-])(?:(?:\.{1,2}\/)*(?:references|templates|scripts|assets)\/[A-Za-z0-9._/-]+|(?:\.{1,2}\/)+[A-Za-z0-9_][A-Za-z0-9._/-]*\.[A-Za-z0-9]+)/g
const SUPPORT_SHAPED_RE = /^(?:\.{1,2}\/)*(?:references|templates|scripts|assets)\//
const TOKEN_CHAR_RE = /[A-Za-z0-9._/-]/
const TRAILING_PUNCT_RE = /[.,;:]+$/
const FRAGMENT_RE = /^#([A-Za-z0-9._-]+)/

type CitationMode = 'markdown' | 'path-only'

function citationModeOf(file: string): CitationMode {
  const base = file.slice(file.lastIndexOf('/') + 1).toLowerCase()
  return base === 'skill.md' || /\.(?:md|markdown|mdx)$/.test(base) ? 'markdown' : 'path-only'
}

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

interface MarkdownLineScan {
  readonly destinations: ReadonlyArray<{ readonly start: number; readonly end: number }>
  readonly code: ReadonlyArray<{ readonly start: number; readonly end: number }>
}

function scanMarkdownLine(line: string): MarkdownLineScan {
  const destinations: Array<{ start: number; end: number }> = []
  const code: Array<{ start: number; end: number }> = []
  const refDef = /^\s{0,3}\[(?!\^)[^\]]+\]:\s*(<([^>]*)>|([^\s]+))/.exec(line)
  if (refDef !== null) {
    const raw = refDef[2] ?? refDef[3] ?? ''
    if (raw !== '') {
      const start = refDef.index + refDef[0].length - raw.length - (refDef[2] !== undefined ? 1 : 0)
      destinations.push({ start, end: start + raw.length })
    }
  }
  let i = 0
  while (i < line.length) {
    const ch = line[i]!
    if (ch === '\\') { i += 2; continue }
    if (ch === '`') {
      let n = 1
      while (line[i + n] === '`') n += 1
      let j = i + n
      let found = -1
      while (j < line.length) {
        if (line[j] === '`') {
          let m = 1
          while (line[j + m] === '`') m += 1
          if (m === n) { found = j; break }
          j += m
        } else j += 1
      }
      if (found !== -1) { code.push({ start: i, end: found + n }); i = found + n; continue }
      i += n
      continue
    }
    if (ch === '[' || (ch === '!' && line[i + 1] === '[')) {
      const open = ch === '[' ? i : i + 1
      let depth = 0
      let j = open
      for (; j < line.length; j += 1) {
        if (line[j] === '\\') { j += 1; continue }
        if (line[j] === '[') depth += 1
        else if (line[j] === ']') { depth -= 1; if (depth === 0) break }
      }
      if (j < line.length && line[j + 1] === '(') {
        let k = j + 2
        while (k < line.length && /\s/.test(line[k] ?? '')) k += 1
        let destStart = -1
        let destEnd = -1
        if (line[k] === '<') {
          destStart = k + 1
          let e = destStart
          while (e < line.length && line[e] !== '>') { if (line[e] === '\\') e += 1; e += 1 }
          if (e < line.length) { destEnd = e; k = e + 1 }
        } else {
          destStart = k
          let parens = 0
          let e = k
          for (; e < line.length; e += 1) {
            const c = line[e]!
            if (c === '\\') { e += 1; continue }
            if (c === '(') parens += 1
            else if (c === ')') { if (parens === 0) break; parens -= 1 }
            else if (/\s/.test(c) && parens === 0) break
          }
          destEnd = e
          k = e
        }
        if (destStart >= 0 && destEnd >= destStart) {
          destinations.push({ start: destStart, end: destEnd })
          let p = k
          while (p < line.length && /\s/.test(line[p] ?? '')) p += 1
          let pdepth = 0
          let q = p
          for (; q < line.length; q += 1) {
            const c = line[q]!
            if (c === '\\') { q += 1; continue }
            if (c === '(') pdepth += 1
            else if (c === ')') { if (pdepth === 0) break; pdepth -= 1 }
          }
          if (q < line.length) {
            if (j > open + 1) {
              const inner = scanMarkdownLine(line.slice(open + 1, j))
              for (const dest of inner.destinations) destinations.push({ start: dest.start + open + 1, end: dest.end + open + 1 })
              for (const span of inner.code) code.push({ start: span.start + open + 1, end: span.end + open + 1 })
            }
            i = q + 1
            continue
          }
        }
      }
      i = open + 1
      continue
    }
    i += 1
  }
  return { destinations, code }
}

function inSpans(spans: ReadonlyArray<{ readonly start: number; readonly end: number }>, start: number, end: number): boolean {
  return spans.some((span) => span.start <= start && end <= span.end)
}

function classifyMarkdownToken(
  scanned: string,
  dir: string,
  files: ReadonlySet<string>,
  linkDestination: boolean,
  inlineCode: boolean,
  angleWrapped: boolean,
): { kind: CitationKind; target: string | null } {
  const resolved = scanned.replace(TRAILING_PUNCT_RE, '')
  const joined = resolveCitationPath(dir, resolved)
  if (joined === null) return { kind: 'foreign', target: null }
  const namesFile = FILE_SEGMENT_RE.test(lastSegmentOf(joined)) || files.has(joined)
  if (!namesFile) return { kind: 'prose', target: null }
  const head = joined.split('/')[0] ?? ''
  if (!CITATION_SUPPORT_DIRS.includes(head)) return { kind: 'foreign', target: null }
  const intended = SUPPORT_SHAPED_RE.test(resolved) || linkDestination || (files.has(joined) && !inlineCode && !angleWrapped)
  return intended ? { kind: 'citation', target: joined } : { kind: 'foreign', target: null }
}

function classifyPathOnlyToken(token: string, dir: string): { kind: CitationKind; target: string | null } {
  const joined = resolveCitationPath(dir, token)
  if (joined === null) return { kind: 'foreign', target: null }
  const head = joined.split('/')[0] ?? ''
  if (!CITATION_SUPPORT_DIRS.includes(head) || !FILE_SEGMENT_RE.test(lastSegmentOf(joined))) return { kind: 'foreign', target: null }
  return { kind: 'citation', target: joined }
}

function rootKind(scanned: string, token: string, files: ReadonlySet<string>, linkDestination: boolean): CitationKind {
  const traversal = scanned.split('/').includes('..')
  const namesFile = !traversal && (
    FILE_SEGMENT_RE.test(lastSegmentOf(token))
    || files.has(token)
    || linkDestination
  )
  const classified = classifyToken(scanned)
  return classified === 'citation' && !namesFile ? 'prose' : classified
}

export function indexReferences(input: IndexInput): CitationReport {
  const budget = input.budget ?? DEFAULT_CITATION_REF_BUDGET
  const files = new Set(input.files.map((path) => path.replace(/\\/g, '/')))
  const dir = dirOfFile(input.file)
  const base: CitationBase = dir === '' ? 'root' : 'file'
  const mode: CitationMode = base === 'root' ? 'markdown' : citationModeOf(input.file)
  const refs: CitationRef[] = []
  const seen = new Set<string>()
  let truncated = false
  let matchesScanned = 0
  const lines = input.content.split('\n')
  const fences = mode === 'markdown' ? scanFences(lines) : null
  for (let index = 0; index < lines.length && !truncated; index += 1) {
    const rawLine = lines[index] ?? ''
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (fences !== null && fences.marker[index] === true) continue
    const insideFence = fences !== null && fences.inside[index] === true
    for (const occurrence of scanLineOccurrences(line, base, dir, files, insideFence, mode)) {
      matchesScanned += 1
      if (matchesScanned > budget) {
        truncated = true
        break
      }
      const { raw: token, kind, target, fragment } = occurrence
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

export interface LineOccurrence {
  readonly raw: string
  readonly kind: CitationKind
  readonly target: string | null
  readonly fragment?: string | undefined
  readonly column: number
  readonly endColumn: number
}

/** The single occurrence scanner shared by indexReferences and positional rewrite helpers. */
export function scanLineOccurrences(line: string, base: CitationBase, dir: string, files: ReadonlySet<string>, insideFence: boolean, mode: CitationMode = base === 'root' ? 'markdown' : 'path-only'): LineOccurrence[] {
  const tokenRe = mode === 'path-only' ? EXPLICIT_TOKEN_RE : base === 'root' ? ROOT_TOKEN_RE : FILE_TOKEN_RE
  tokenRe.lastIndex = 0
  const out: LineOccurrence[] = []
  const md = mode === 'markdown' ? scanMarkdownLine(line) : null
  for (const match of line.matchAll(tokenRe)) {
    const matched = match[0]
    const matchedAt = match.index
    let start = matchedAt
    while (start > 0 && TOKEN_CHAR_RE.test(line[start - 1] ?? '')) start -= 1
    const prefix = line.slice(0, start)
    const tail = line.slice(matchedAt + matched.length)
    const fragment = FRAGMENT_RE.exec(tail)?.[1]
    const token = matched.replace(TRAILING_PUNCT_RE, '')
    const scanned = line.slice(start, matchedAt + matched.length)
    const endAt = matchedAt + matched.length
    const linkDestination = md !== null && inSpans(md.destinations, matchedAt, endAt)
    const inlineCode = md !== null && inSpans(md.code, matchedAt, endAt)
    const angleWrapped = start > 0 && line[start - 1] === '<' && line[endAt] === '>'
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
    } else if (mode === 'path-only') {
      const classified = classifyPathOnlyToken(scanned.replace(TRAILING_PUNCT_RE, ''), dir)
      kind = classified.kind
      target = classified.target
    } else if (base === 'root') {
      const rootToken = linkDestination && token.endsWith('/') ? token.slice(0, -1) : token
      kind = rootKind(scanned, rootToken, files, linkDestination)
      target = kind === 'citation' ? rootToken : null
    } else {
      const classified = classifyMarkdownToken(scanned, dir, files, linkDestination, inlineCode, angleWrapped)
      kind = classified.kind
      target = classified.target
    }
    out.push({ raw: token, kind, target, ...(fragment === undefined ? {} : { fragment }), column: matchedAt, endColumn: matchedAt + token.length })
  }
  return out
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
