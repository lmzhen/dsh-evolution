/**
 * Complete-content proof for a support-file read observation. Pure helpers shared by the
 * platform tool-event recorder: path candidates come from arguments/meta/result banners, and
 * a read is recognized only when the result reconstructs the current DB text exactly.
 */
import { sha256Hex } from './content.ts'

/** Logical support target mapped from one host/read path. */
export interface SupportTarget {
  readonly skillId: string
  readonly rel: string
}

/**
 * Map a read path to `skills/<id>/<rel>`: a path under the configured skills root, an
 * absolute path carrying a `/skills/` marker, or a logical `skills/...` path. `..`
 * segments, empty paths and `SKILL.md` (the body, not a support file) are refused.
 * @param rawPath - path from the read meta/envelope/arguments/banner.
 * @param skillsRoot - absolute skills root of the home.
 * @returns target, or null when the path is not a support file of this root.
 */
export function mapSupportPath(rawPath: string, skillsRoot: string): SupportTarget | null {
  const normalized = rawPath.replace(/\\/g, '/').trim()
  if (normalized === '' || normalized.includes('\u0000')) return null
  if (normalized.split('/').some((part) => part === '..')) return null
  const root = skillsRoot.replace(/\\/g, '/').replace(/\/+$/, '')
  let relative: string | null = null
  if (root !== '' && normalized.toLowerCase().startsWith(root.toLowerCase() + '/')) relative = normalized.slice(root.length + 1)
  else if (normalized.toLowerCase().startsWith('skills/')) relative = normalized.slice('skills/'.length)
  else {
    const at = normalized.toLowerCase().lastIndexOf('/skills/')
    if (at !== -1) relative = normalized.slice(at + '/skills/'.length)
  }
  if (relative === null) return null
  const parts = relative.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.length < 3) return null
  const [skillId, ...rest] = parts
  if (skillId === undefined || skillId === '') return null
  if (rest.length === 1 && rest[0] === 'SKILL.md') return null
  return { skillId, rel: rest.join('/') }
}

/** The platform `read` tool's persisted `meta` window subset (`FsReadMeta`). */
export interface ReadWindowMeta {
  readonly path: string
  readonly offset: number
  readonly totalLines: number
  readonly lines: ReadonlyArray<{ readonly number: number; readonly text: string }>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readWindowMetaOf(meta: unknown): ReadWindowMeta | null {
  if (!isRecord(meta)) return null
  const { path, offset, totalLines, lines } = meta
  if (typeof path !== 'string' || path === '' || typeof offset !== 'number' || typeof totalLines !== 'number' || !Array.isArray(lines)) return null
  const out: Array<{ number: number; text: string }> = []
  for (const line of lines) {
    if (!isRecord(line) || typeof line.number !== 'number' || typeof line.text !== 'string') return null
    out.push({ number: line.number, text: line.text })
  }
  return { path, offset, totalLines, lines: out }
}

const TRUNCATED_LINE_RE = /\.\.\. \(line truncated to \d+ chars\)$/
const TRUNCATION_MARKERS = /(?:output capped|showing lines \d+-\d+|use offset\s*=|\.\.\. \(line truncated|\(truncated)/i

/** Candidate raw texts reconstructed from one complete numbered read window. */
function readWindowCandidates(window: ReadWindowMeta): string[] | null {
  if (window.offset !== 1 || window.lines.length !== window.totalLines) return null
  for (let index = 0; index < window.lines.length; index += 1) {
    const line = window.lines[index]!
    if (line.number !== index + 1) return null
    if (TRUNCATED_LINE_RE.test(line.text)) return null
  }
  return textCandidates(window.lines.map((line) => line.text))
}

function textCandidates(lines: readonly string[]): string[] {
  const lf = lines.join('\n')
  const out = [lf, lf + '\n']
  if (lines.length > 0) {
    const crlf = lines.join('\r\n')
    out.push(crlf, crlf + '\r\n')
  }
  return out
}

/** Parse a platform `read` envelope (`<path>…</path><type>file</type><content>…</content>`). */
function parseReadEnvelope(resultText: string): { path: string; body: string } | null {
  const match = /^<path>([^\n]*)<\/path>\n<type>file<\/type>\n<content>\n([\s\S]*)\n<\/content>\s*$/.exec(resultText)
  if (match === null) return null
  return { path: match[1] ?? '', body: match[2] ?? '' }
}

/**
 * Extract candidate raw file texts from one successful official/raw file-tool result.
 * Kept as the platform-format fast path; generic complete numbered views are handled by
 * `numberedViewCandidates` during full observation.
 * @param resultText - model-facing result text.
 * @param meta - persisted `tool/result` meta (platform `read` window) when present.
 * @returns resolved path (when framed) and candidate raw texts; empty candidates = not usable.
 */
export function supportReadCandidates(resultText: string, meta: unknown): { readonly path: string | null; readonly candidates: string[] } {
  const window = readWindowMetaOf(meta)
  const envelope = parseReadEnvelope(resultText)
  if (window !== null) {
    const footer = window.totalLines === 0
      ? '(End of file - total 0 lines)\n</content>'
      : `\n\n(End of file - total ${window.totalLines} lines)\n</content>`
    if (!resultText.replace(/\s+$/, '').endsWith(footer)) return { path: window.path, candidates: [] }
    const candidates = readWindowCandidates(window)
    if (candidates === null || (envelope !== null && envelope.path !== '' && envelope.path !== window.path)) return { path: window.path, candidates: [] }
    return { path: window.path, candidates }
  }
  if (envelope !== null) {
    const footer = /(?:^|\n\n)\(End of file - total (\d+) lines\)$/.exec(envelope.body)
    if (footer === null) return { path: envelope.path, candidates: [] }
    const total = Number(footer[1])
    const lineBlock = envelope.body.slice(0, envelope.body.length - footer[0].length).replace(/^\n+/, '')
    if (lineBlock === '') return { path: envelope.path, candidates: total === 0 ? ['', '\n'] : [] }
    const lines: Array<{ number: number; text: string }> = []
    for (const raw of lineBlock.split('\n')) {
      const match = /^(\d+): (.*)$/.exec(raw)
      if (match === null) return { path: envelope.path, candidates: [] }
      lines.push({ number: Number(match[1]), text: match[2] ?? '' })
    }
    return { path: envelope.path, candidates: readWindowCandidates({ path: envelope.path, offset: 1, totalLines: total, lines }) ?? [] }
  }
  return { path: null, candidates: resultText === '' ? [] : [resultText] }
}

/** Collect string leaves from tool arguments/meta that can name a support path. */
function collectPathStrings(value: unknown, out: string[], depth: number, allStrings: boolean): void {
  if (depth > 5 || out.length >= 32) return
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (value.length <= 8192 && ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']')))) {
      try {
        collectPathStrings(JSON.parse(trimmed), out, depth + 1, allStrings)
        return
      } catch {
        // Not JSON; treat it as a plain string leaf.
      }
    }
    if (value.length > 0 && value.length <= 2048) out.push(value)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value.slice(0, 32)) collectPathStrings(item, out, depth + 1, allStrings)
    return
  }
  if (!isRecord(value)) return
  for (const [key, item] of Object.entries(value).slice(0, 48)) {
    if (typeof item === 'string') {
      if ((allStrings || /path|file|name|target|resource|location/i.test(key)) && item.length > 0 && item.length <= 2048) out.push(item)
    } else collectPathStrings(item, out, depth + 1, allStrings)
  }
}

function collectTextPathHints(resultText: string, skillsRoot: string, out: string[]): void {
  for (const match of resultText.slice(0, 4096).matchAll(/<path>([^\n<]+)<\/path>/g)) out.push(match[1] ?? '')
  const root = skillsRoot.replace(/\\/g, '/').replace(/\/+$/, '')
  const scan = resultText.slice(0, 2048).replace(/\\/g, '/')
  for (const probe of root !== '' ? [root + '/'] : []) {
    let at = scan.indexOf(probe)
    while (at !== -1 && out.length < 32) {
      const rest = scan.slice(at)
      const token = /^[^\s"'<>|)\]}]+/.exec(rest)?.[0] ?? ''
      if (token !== '') out.push(token)
      at = scan.indexOf(probe, at + probe.length)
    }
  }
  for (const match of scan.matchAll(/(?:^|[\s"'<>(\[])((?:\.\.?\/)*(?:skills\/)[A-Za-z0-9._/-]+)/g)) out.push(match[1] ?? '')
  for (const match of scan.matchAll(/(?:^|[\s"'<>(\[])((?:\.\.?\/)+[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+)/g)) out.push(match[1] ?? '')
}

function collectPaths(input: { readonly arguments: unknown; readonly meta: unknown; readonly resultText: string; readonly skillsRoot: string }): SupportTarget[] {
  const raw: string[] = []
  const window = readWindowMetaOf(input.meta)
  if (window !== null) raw.push(window.path)
  const envelope = parseReadEnvelope(input.resultText)
  if (envelope !== null && envelope.path !== '') raw.push(envelope.path)
  collectPathStrings(input.arguments, raw, 0, true)
  collectPathStrings(input.meta, raw, 0, false)
  collectTextPathHints(input.resultText, input.skillsRoot, raw)
  const seen = new Set<string>()
  const out: SupportTarget[] = []
  for (const candidate of raw) {
    const target = mapSupportPath(candidate, input.skillsRoot)
    if (target === null) continue
    const key = `${target.skillId}:${target.rel}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(target)
  }
  return out
}

const NUMBERED_LINE_RES = [
  /^\s*(\d+):\s?(.*)$/,
  /^\s*(\d+)\t(.*)$/,
  /^\s*(\d+)\s*\|\s?(.*)$/,
  /^\s*(\d+)→(.*)$/,
]

function parseNumberedLine(line: string): { number: number; text: string } | null {
  for (const re of NUMBERED_LINE_RES) {
    const match = re.exec(line)
    if (match !== null) return { number: Number(match[1]), text: match[2] ?? '' }
  }
  return null
}

/**
 * Reconstruct raw content from a generic banner + line-numbered complete view. The numbered
 * block must cover 1..N where N equals the DB text line count and each reconstructed line
 * must equal the DB line. Absence of an end marker is allowed only when the exact line block
 * proves completeness by matching the current DB text; truncation/capping markers always reject.
 */
export function numberedViewCandidates(resultText: string, expectedText: string): string[] {
  if (TRUNCATION_MARKERS.test(resultText)) return []
  const expectedLines = expectedText.replace(/\r\n/g, '\n').split('\n')
  const hasTrailing = expectedLines.length > 0 && expectedLines[expectedLines.length - 1] === ''
  const dbLines = hasTrailing ? expectedLines.slice(0, -1) : expectedLines
  if (dbLines.length === 0) return []
  const rawLines = resultText.replace(/\r\n/g, '\n').split('\n')
  for (let start = 0; start < rawLines.length; start += 1) {
    const first = parseNumberedLine(rawLines[start] ?? '')
    if (first === null || first.number !== 1 || first.text !== dbLines[0]) continue
    const parsed: Array<{ number: number; text: string }> = [first]
    let cursor = start + 1
    while (cursor < rawLines.length && parsed.length < dbLines.length) {
      const next = parseNumberedLine(rawLines[cursor] ?? '')
      if (next === null) break
      if (next.number !== parsed.length + 1 || next.text !== dbLines[parsed.length]) break
      parsed.push(next)
      cursor += 1
    }
    if (parsed.length !== dbLines.length) continue
    const complete = textCandidates(parsed.map((line) => line.text))
    if (complete.includes(expectedText)) return complete
  }
  return []
}

export interface SupportReadObservationInput {
  readonly arguments: unknown
  readonly meta: unknown
  readonly resultText: string
  readonly skillsRoot: string
  readonly readSupport: (skillId: string, rel: string) => { readonly hash: string; readonly text: string } | null
}

export interface SupportReadObservation {
  readonly match: { readonly target: SupportTarget; readonly hash: string; readonly text: string } | null
  readonly ambiguous: readonly string[]
}

/**
 * Decide whether one successful tool result proves the model saw the complete current content
 * of a support file. Tool names are irrelevant. A match requires one unambiguous target whose
 * current DB text equals a complete candidate from the official/raw or generic numbered view.
 * @param input - tool arguments/meta/result text, skills root and current DB support lookup.
 * @returns the unique matching target or an ambiguity list; never guesses a partial read.
 */
export function observeSupportRead(input: SupportReadObservationInput): SupportReadObservation {
  const targets = collectPaths(input)
  if (targets.length === 0) return { match: null, ambiguous: [] }
  const matches: Array<{ readonly target: SupportTarget; readonly hash: string; readonly text: string }> = []
  for (const target of targets) {
    const current = input.readSupport(target.skillId, target.rel)
    if (current === null) continue
    const candidates = [...supportReadCandidates(input.resultText, input.meta).candidates, ...numberedViewCandidates(input.resultText, current.text)]
    if (!candidates.some((candidate) => candidate === current.text && sha256Hex(candidate) === current.hash)) continue
    matches.push({ target, hash: current.hash, text: current.text })
  }
  if (matches.length === 1) return { match: matches[0] ?? null, ambiguous: [] }
  return { match: null, ambiguous: matches.map((m) => `${m.target.skillId}:${m.target.rel}`) }
}
