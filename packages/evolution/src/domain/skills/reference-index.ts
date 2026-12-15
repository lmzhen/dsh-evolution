/**
 * ReferenceIndex — the ONE citation scan for skill bodies and support files
 * (28 §3.1; old `citations.ts:248-343` resolution set preserved, CS-03/09/15 are
 * consumer/rewrite fixes).
 *
 * A citation is read from the file it is WRITTEN in: `SKILL.md` resolves from the
 * skill root; a support file resolves against its own directory. URL tails, fenced
 * samples, command arguments and unprovable prose mentions are `foreign` and never
 * resolved. Pure: existence is decided against the caller's file list.
 */
import { scanBodyHooks, scanFences } from './document-body.ts'
import { isFileShapedPath, SUPPORT_DIRS } from './skill-identity.ts'

export { scanBodyHooks, HOOK_LINE_RE, KEEP_LINE_RE } from './document-body.ts'
export type { BodyHookScan } from './document-body.ts'
export { isFileShapedPath } from './skill-identity.ts'

/** Support directories that make a path a citation of the owning skill. */
export const CITATION_SUPPORT_DIRS: readonly string[] = SUPPORT_DIRS

/** The directory a citation is read from. */
export type CitationBase = 'root' | 'file'

/** How one path-shaped token was classified. */
export type CitationKind =
  /** Starts with a support directory: a citation of this skill. */
  | 'citation'
  /** Inside a fenced code block: illustrative, never resolved. */
  | 'fence'
  /** Tail of a URL. */
  | 'url'
  /** Contains a support directory further along its path (`skills/scripts/foo.py`). */
  | 'foreign'
  /** A command line naming a path (`npm run scripts/build.mjs`). */
  | 'prose'

/** One scanned token with its classification and resolution. */
export interface CitationRef {
  /** The matched token, verbatim, after trailing sentence punctuation is stripped. */
  raw: string
  /** 1-based line number in the scanned content. */
  line: number
  /** Skill-root-relative target, or null when the token is not a citation of this skill. */
  target: string | null
  /** The base the token was read from. */
  base: CitationBase
  kind: CitationKind
  /** Whether `target` names a file in the caller's file list. */
  exists: boolean
  /** `#fragment` carried by the token, when present. */
  fragment?: string | undefined
}

/** One scan of a body or support file. */
export interface CitationReport {
  refs: readonly CitationRef[]
  /** Citations whose target is provably absent from the file list. */
  dangling: readonly CitationRef[]
  /** Citations a non-recursive listing cannot decide (target sits under a listed directory). */
  unverified: readonly CitationRef[]
  /** Path-shaped tokens that are not citations of this skill (foreign/url/prose/fence). */
  foreign: readonly CitationRef[]
  /** True when the scan stopped at the budget: a partial report never reads as clean. */
  truncated: boolean
}

/** Input of one scan. `files` must be the complete file list when the caller relies on `dangling`; unknown listings must not be passed as an empty list. */
export interface IndexInput {
  /** Markdown (a SKILL.md body or one support file). */
  content: string
  /** Skill-root-relative path of the text's owner (`SKILL.md` or `references/x.md`). */
  file: string
  /** All support files of the skill (files only; directories never count). */
  files: readonly string[]
  /** Citation ref budget; default 500. */
  budget?: number | undefined
}

/** Scan budget: bounded so a pathological body cannot stall a maintenance run. */
export const DEFAULT_CITATION_REF_BUDGET = 500

/** Words that introduce an executable command rather than a citation. */
const PROSE_COMMAND_PREFIXES: readonly string[] = ['npm', 'pnpm', 'yarn', 'npx', 'node', 'python', 'python3', 'bash', 'sh', 'git', 'gh', 'run']

/** Root-base tokens: a support directory may sit at the start. */
const ROOT_TOKEN_RE = /(?:references|templates|scripts|assets)\/[A-Za-z0-9._/-]+/g
/** File-base tokens: a support-dir path (optionally relative) or a relative path whose final segment is file-shaped. */
const FILE_TOKEN_RE = /(?<![A-Za-z0-9._/-])(?:(?:\.{1,2}\/)*(?:references|templates|scripts|assets)\/[A-Za-z0-9._/-]+|(?:\.{1,2}\/)*[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9._-]+)*\.[A-Za-z0-9]+)/g
const SUPPORT_SHAPED_RE = /^(?:\.{1,2}\/)*(?:references|templates|scripts|assets)\//
const TOKEN_CHAR_RE = /[A-Za-z0-9._/-]/
const TRAILING_PUNCT_RE = /[.,;:]+$/
const FRAGMENT_RE = /^#([A-Za-z0-9._-]+)/

/** Whether the token starting at `start` is the argument of a shell command. */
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

/**
 * Resolve `token` against `dir` inside the skill, collapsing `.`/`..` segments.
 * @param dir - the containing file's directory (skill-root-relative; '' = root).
 * @param token - the token as written.
 * @returns the skill-root-relative path, or null when it escapes the skill root.
 */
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

/**
 * The path a citation must be WRITTEN as once it lives in `fromFile`, so the same
 * target resolves from that file's directory.
 * @param fromFile - the skill-root-relative file the text is written into.
 * @param target - the skill-root-relative target the citation names.
 * @returns the file-relative form of that target.
 */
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

/** Whether `token` sits where a markdown link's destination belongs (`](x.md)` or `<x.md>`). */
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
  const namesFile = FILE_SEGMENT_RE_LOCAL.test(lastSegmentOf(joined)) || files.has(joined)
  if (!namesFile) return { kind: 'prose', target: null }
  const head = joined.split('/')[0] ?? ''
  if (!CITATION_SUPPORT_DIRS.includes(head)) return { kind: 'foreign', target: null }
  const intended = SUPPORT_SHAPED_RE.test(token) || files.has(joined) || isLinkDestination(line, start, end)
  return intended ? { kind: 'citation', target: joined } : { kind: 'foreign', target: null }
}

/** Local copy of the file-shaped final-segment rule (kept beside its only use here). */
const FILE_SEGMENT_RE_LOCAL = /^[^.].*\.[^.]+$/

function rootKind(line: string, start: number, end: number, scanned: string, token: string, files: ReadonlySet<string>): CitationKind {
  const traversal = scanned.split('/').includes('..')
  const namesFile = !traversal && (
    FILE_SEGMENT_RE_LOCAL.test(lastSegmentOf(token))
    || files.has(token)
    || isLinkDestination(line, start, end)
  )
  const classified = classifyToken(scanned)
  return classified === 'citation' && !namesFile ? 'prose' : classified
}

/**
 * Resolve every path-shaped token in `content`.
 * @param input - content, the owner's skill-root-relative path, the skill's file list, optional budget.
 * @returns refs plus dangling/unverified/foreign subsets; `truncated` marks a budget stop.
 */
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

/** Support-directory references in markdown (`references/…`, `templates/…`, `scripts/…`, `assets/…`); `..` tokens skipped. */
export function scanSupportRefs(text: string): string[] {
  const refs: string[] = []
  for (const match of text.matchAll(/(?<![A-Za-z0-9._/-])(?:references|templates|scripts|assets)\/[A-Za-z0-9._/-]+/g)) {
    const ref = match[0]
    if (ref.includes('..')) continue
    refs.push(ref)
  }
  return refs
}

/**
 * References that leave the skill root: parent traversals or absolute support paths,
 * deduplicated in first-seen order. Only file-shaped tails count (a route literal or
 * a shebang is not an external support declaration).
 */
export function scanExternalRefs(text: string): string[] {
  const refs: string[] = []
  for (const match of text.matchAll(/(?:^|[\s("'`])((?:\.\.\/)+[A-Za-z0-9._/-]+|\/[A-Za-z0-9._/-]+)/g)) {
    const ref = match[1]?.replace(/[.,;:]+$/, '')
    if (ref === undefined || ref.length === 0 || refs.includes(ref)) continue
    const tail = ref.slice(ref.lastIndexOf('/') + 1)
    if (!/\.[A-Za-z0-9]+$/.test(tail)) continue
    refs.push(ref)
  }
  return refs
}

/** Files named by body-level resolved citations, hook lines and keep markers (CS-09: no basename substring match). */
function bodyPointedTargets(body: string, supportFiles: readonly string[]): Set<string> {
  const pointed = new Set<string>()
  for (const ref of indexReferences({ content: body, file: 'SKILL.md', files: supportFiles }).refs) {
    if (ref.kind === 'citation' && ref.target !== null) pointed.add(ref.target)
  }
  const hooks = scanBodyHooks(body)
  for (const target of hooks.targets) pointed.add(target)
  for (const target of hooks.kept.keys()) pointed.add(target)
  return pointed
}

/**
 * Support files nothing points at (CS-09 fix). A pointer is a resolved citation
 * target from the body or from a scanned support file, a sanctioned hook line, or a
 * `keep` marker; a bare basename mention (`See data.md` never points at
 * `references/a.md`) does not count. Only file-shaped support entries participate.
 * @param body - SKILL.md content.
 * @param supportFiles - the skill's support files (file-only listing).
 * @param supportCitations - per-support-file citation scans, when available.
 * @returns support paths with no pointer, in listing order.
 */
export function missingSupportPointers(
  body: string,
  supportFiles: readonly string[],
  supportCitations?: ReadonlyMap<string, CitationReport>,
): string[] {
  const pointed = bodyPointedTargets(body, supportFiles)
  if (supportCitations !== undefined) {
    for (const report of supportCitations.values()) {
      for (const ref of report.refs) {
        if (ref.kind === 'citation' && ref.target !== null) pointed.add(ref.target)
      }
    }
  }
  return supportFiles.filter((path) => isFileShapedPath(path) && !pointed.has(path))
}

/**
 * Body-level pointer detail, same lexical/resolved-target rule as
 * {@link missingSupportPointers} without support-file association: support files
 * that no body citation, hook line or keep marker points at.
 * @param body - SKILL.md content.
 * @param supportFiles - the skill's support files.
 * @returns support paths without a body-level pointer, in listing order.
 */
export function unhookedSupportPointers(body: string, supportFiles: readonly string[]): string[] {
  const pointed = bodyPointedTargets(body, supportFiles)
  return supportFiles.filter((path) => isFileShapedPath(path) && !pointed.has(path))
}
