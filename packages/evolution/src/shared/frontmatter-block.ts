/** Frontmatter block parsing/normalization shared by SKILL.md codec and validators. */
import { parse as parseYaml } from 'yaml'

export type Eol = '\n' | '\r\n'

/** Fields the platform catalog reads as STRINGS; a non-string value reads as absent there. */
export const PLATFORM_STRING_FIELDS: readonly string[] = ['name', 'description', 'whenToUse']

export interface PlatformStringSplit {
  key: string
  /** `scalar` (number/boolean) is auto-quote repairable; `null` is not; sequence/mapping are refused. */
  kind: 'sequence' | 'mapping' | 'scalar' | 'null'
}

export interface FrontmatterBlock {
  readonly bom: boolean
  readonly headerLines: readonly string[]
  readonly header: string
  readonly block: string
  /** LF-normalized body after the closing fence (starts with `\n` when a newline follows the fence). */
  readonly body: string
  /** Exact text after the header, before CRLF normalization (BOM stripped). */
  readonly rest: string
  readonly nl: Eol
}

export function stripCr(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line
}

/** Locate the frontmatter block; null when there is no valid fence pair. */
export function locateFrontmatterBlock(content: string): FrontmatterBlock | null {
  const bom = content.startsWith('\uFEFF')
  const text = bom ? content.slice(1) : content
  if (!text.trimStart().startsWith('---')) return null
  const firstBreak = text.indexOf('\n')
  const nl: Eol = firstBreak > 0 && text[firstBreak - 1] === '\r' ? '\r\n' : '\n'
  const lines = text.split('\n')
  const opening = stripCr(lines[0] ?? '')
  if (opening !== '---') return null
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (line === '---' || line === '---\r') {
      end = index
      break
    }
  }
  if (end < 0) return null
  const headerLines = lines.slice(0, end + 1)
  const header = headerLines.join('\n')
  const rest = text.slice(header.length)
  return {
    bom,
    headerLines,
    header,
    block: lines.slice(1, end).join('\n'),
    body: rest.replace(/\r\n/g, '\n'),
    rest,
    nl,
  }
}

/**
 * Rebuild a full file from header lines, an LF body and the chosen EOL. A body
 * that does not start with `\n` gets one, so the closing fence can never be
 * glued to body text.
 */
export function renderFrontmatterParts(headerLines: readonly string[], body: string, nl: Eol): string {
  const lfBody = body.replace(/\r\n/g, '\n')
  const separated = lfBody.startsWith('\n') ? lfBody : '\n' + lfBody
  const next = (headerLines.join('\n') + separated).replace(/\r\n/g, '\n')
  return nl === '\r\n' ? next.replace(/\n/g, '\r\n') : next
}

export interface SkillDoc {
  /** The original input text exactly as read (BOM/mixed EOL included) — audit/roundtrip only. */
  readonly raw: string
  /** Input started with one U+FEFF; never written back. */
  readonly bom: boolean
  /** Header lines from opening `---` through closing `---` (inclusive); each keeps its trailing `\r`. */
  readonly header: readonly string[]
  /** Body after the closing fence, CRLF normalized to LF (starts with `\n` when a newline follows the fence). */
  readonly body: string
  /** The file's first line ending: the single rebuild style and the write-time EOL. */
  readonly nl: Eol
  /** Lenient view: strict YAML scalars/sequences as text, or the line scan when strict failed. */
  readonly frontmatter: Readonly<Record<string, string>>
  /** Structured `metadata:` mapping when the strict parser loaded one. */
  readonly metadata?: Readonly<Record<string, unknown>> | undefined
  /** The strict YAML parser rejected the block. */
  readonly strictFailed: boolean
  /** Unquoted single-line values the strict catalog cannot load as written. */
  readonly unsafeValues: ReadonlyArray<{ key: string; value: string }>
  /** Platform string fields whose YAML value is not a string. */
  readonly platformStringSplit: ReadonlyArray<PlatformStringSplit>
  /** Not loadable as written: strict failure, unsafe value, or a split platform string field. */
  readonly catalogInvalid: boolean
}

/** Limits for the write-path validator. */
export interface SkillLimits {
  maxNameLength: number
  maxDescriptionLength: number
  maxSkillContentChars: number
  /** Refuse a description over the 60-grapheme authoring bar (default: advisory only). */
  descriptionStrict?: boolean | undefined
}

export const DEFAULT_SKILL_LIMITS: SkillLimits = {
  maxNameLength: 64,
  maxDescriptionLength: 1024,
  maxSkillContentChars: 100_000,
  descriptionStrict: false,
}

/** Hermes authoring quality bar for descriptions. */
export const AUTHORING_DESCRIPTION_BAR = 60

/* ------------------------------------------------------------------ */
/* YAML layer                                                          */
/* ------------------------------------------------------------------ */

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function withoutCr(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line
}

function splitKind(value: unknown): PlatformStringSplit['kind'] {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return 'sequence'
  if (typeof value === 'object') return 'mapping'
  return 'scalar'
}

export interface StrictFrontmatterValues {
  values: Map<string, string>
  split: PlatformStringSplit[]
  metadata?: Record<string, unknown> | undefined
}

/** Strict YAML 1.2 read of one frontmatter block, or null when the parser rejects it. */
export function readStrictFrontmatter(block: string): StrictFrontmatterValues | null {
  if (block.trim() === '') return { values: new Map(), split: [] }
  let loaded: unknown
  try {
    loaded = parseYaml(block.split('\n').map(withoutCr).join('\n'))
  } catch {
    return null
  }
  if (loaded === null || loaded === undefined) return { values: new Map(), split: [] }
  if (typeof loaded !== 'object' || Array.isArray(loaded)) return null
  const values = new Map<string, string>()
  const split: PlatformStringSplit[] = []
  let metadata: Record<string, unknown> | undefined
  for (const [key, value] of Object.entries(loaded as Record<string, unknown>)) {
    if (typeof value !== 'string' && PLATFORM_STRING_FIELDS.includes(key)) {
      split.push({ key, kind: splitKind(value) })
    }
    if (typeof value === 'string') {
      values.set(key, value.trim())
      continue
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
      values.set(key, String(value))
      continue
    }
    if (Array.isArray(value)) {
      values.set(key, `[${value.map((item) => String(item)).join(', ')}]`)
      continue
    }
    if (key === 'metadata' && isRecord(value)) metadata = value
  }
  return { values, split, metadata }
}

/** Lenient line scan for blocks the strict parser rejects; block scalar continuations are read. */
export function readLenientFrontmatter(block: string): Map<string, string> {
  const values = new Map<string, string>()
  const blockLines = block.split('\n').map(withoutCr)
  for (let i = 0; i < blockLines.length; i += 1) {
    const line = blockLines[i] ?? ''
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (!match) continue
    const key = match[1]
    const value = match[2]
    if (key === undefined || value === undefined) continue
    const header = /^([>|])[+-]?\d*$/.exec(value.trim())
    if (header !== null) {
      const fold = header[1] === '>'
      const parts: string[] = []
      let scan = i + 1
      for (; scan < blockLines.length; scan += 1) {
        const raw = blockLines[scan] ?? ''
        if (raw.trim() === '') {
          parts.push('')
          continue
        }
        if (!/^\s/.test(raw)) break
        parts.push(raw.trim())
      }
      while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop()
      let folded = ''
      for (const part of parts) {
        if (part === '') {
          if (folded !== '' && !folded.endsWith('\n')) folded += '\n'
          continue
        }
        if (folded === '' || folded.endsWith('\n')) folded += part
        else folded += ` ${part}`
      }
      values.set(key, (fold ? folded : parts.join('\n')).trim())
      i = scan - 1
      continue
    }
    values.set(key, value.trim().replace(/^["']|["']$/g, ''))
  }
  return values
}

/** YAML plain-scalar hazards that make an unquoted value unloadable as its own text. */
export function yamlPlainScalarNeedsQuotes(value: string): boolean {
  if (value.length === 0) return false
  if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) return false
  if (/^\[.*\]$/.test(value) || /^\{.*\}$/.test(value)) return false
  if (/^[>|][+-]?\d*$/.test(value)) return false
  if (value.includes(': ')) return true
  if (value.includes(' #')) return true
  if (value.endsWith(':')) return true
  if (/^(?:null|true|false|~)$/i.test(value)) return true
  if (/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/.test(value)) return true
  if (/^0x[0-9a-f]+$/i.test(value)) return true
  if (/^0o[0-7]+$/i.test(value)) return true
  if (/^(?:[-+]?\.inf|\.nan)$/i.test(value)) return true
  if (/^[-?:,[\]{}#&*!|>'"%@`\s]/.test(value)) return true
  return false
}

export function unsafeFrontmatterEntries(block: string): Array<{ key: string; value: string }> {
  const found: Array<{ key: string; value: string }> = []
  for (const rawLine of block.split('\n')) {
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(withoutCr(rawLine))
    if (!match) continue
    const key = match[1]
    if (key === undefined) continue
    const value = (match[2] ?? '').trim()
    if (yamlPlainScalarNeedsQuotes(value)) found.push({ key, value })
  }
  return found
}

export interface FrontmatterNormalizeResult {
  content: string
  changed: boolean
  fields: string[]
  issues: string[]
}

/** Normalize unsafe plain frontmatter scalars by quoting, re-verified with the YAML parser. */
export function normalizeFrontmatter(content: string): FrontmatterNormalizeResult {
  const found = locateFrontmatterBlock(content)
  if (found === null) return { content, changed: false, fields: [], issues: [] }
  const lines = [...found.headerLines]
  const end = lines.length - 1
  const fields: string[] = []
  const issues: string[] = []
  const seen = new Set<string>()
  const originalValues = new Map<string, string>()
  let changed = false
  for (let i = 1; i < end; i += 1) {
    const raw = lines[i]
    if (raw === undefined) continue
    const match = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(withoutCr(raw))
    if (!match) continue
    const key = match[1]
    if (key === undefined) continue
    const value = (match[2] ?? '').trim()
    if (seen.has(key)) {
      issues.push(`${key}: duplicate frontmatter key — remove the repeated entry and retry`)
      continue
    }
    seen.add(key)
    if (!yamlPlainScalarNeedsQuotes(value)) continue
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value)) {
      issues.push(`${key}: value contains control characters — clean them manually`)
      continue
    }
    const quoted = value.includes('"') || value.includes('\\')
      ? `'${value.replace(/'/g, "''")}'`
      : `"${value}"`
    lines[i] = `${key}: ${quoted}${raw.endsWith('\r') ? '\r' : ''}`
    originalValues.set(key, value)
    fields.push(key)
    changed = true
  }
  if (issues.length > 0) return { content, changed: false, fields: [], issues }
  if (!changed) return { content, changed: false, fields: [], issues }
  const rewrittenBlock = lines.slice(1, end).map(withoutCr).join('\n')
  try {
    const parsed = parseYaml(rewrittenBlock) as Record<string, unknown>
    for (const key of fields) {
      if (String(parsed[key]) !== originalValues.get(key)) {
        throw new Error(`rewritten value for ${key} differs from the original`)
      }
    }
    return { content: lines.join('\n') + found.rest, changed: true, fields, issues }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return {
      content,
      changed: false,
      fields: [],
      issues: [`frontmatter rewrite verification failed (${reason}) — quoting skipped; wrap this value manually`],
    }
  }
}

