/**
 * Pure YAML layer of the SkillDoc codec (28 §2.2, §2.4; old `frontmatter.ts`).
 *
 * The `yaml` package (YAML 1.2 core) is the SAME parser the platform's
 * `skill-filesystem` catalog uses, so the strict read, the unsafe-value audit and
 * the write-path quoting all share one predicate and cannot disagree. The lenient
 * line scan exists only for blocks the strict parser rejects (legacy files keep
 * routing, `strictFailed` reports the split).
 */
import { parse as parseYaml } from 'yaml'
import { locateFrontmatterBlock } from './frontmatter-block.ts'
import { SKILL_NAME_RE } from './skill-identity.ts'

/** Fields the platform catalog reads as STRINGS; a non-string value reads as absent there. */
export const PLATFORM_STRING_FIELDS: readonly string[] = ['name', 'description', 'whenToUse']

/** One platform string field whose YAML value is not a string. */
export interface PlatformStringSplit {
  key: string
  /** `scalar` (number/boolean) is auto-quote repairable; `null` is not; sequence/mapping are refused. */
  kind: 'sequence' | 'mapping' | 'scalar' | 'null'
}

/** Strict YAML 1.2 read of one frontmatter block. */
export interface StrictFrontmatterValues {
  values: Map<string, string>
  split: PlatformStringSplit[]
  metadata?: Record<string, unknown> | undefined
}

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

/**
 * Frontmatter values as the strict platform catalog reads them, or null when the
 * block is not loadable as a YAML mapping. Scalars publish their text, arrays the
 * inline `[a, b]` form, and `metadata` the structured mapping.
 * @param block - inner frontmatter lines (between the fences).
 * @returns values/split/metadata, or null when the strict parser rejects the block.
 */
export function readStrictFrontmatter(block: string): StrictFrontmatterValues | null {
  if (block.trim() === '') return { values: new Map(), split: [] }
  let loaded: unknown
  try {
    // The block keeps each line's `\r` for byte reconstruction; YAML itself is
    // line-ending agnostic, and a trailing lone `\r` on the last entry would make
    // the parser reject a quoted scalar ("unexpected scalar at node end").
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
    if (key === 'metadata' && isRecord(value)) {
      metadata = value
    }
  }
  return { values, split, metadata }
}

/**
 * Lenient line scan, used only for a block the strict parser rejects. Block scalar
 * headers (`>` folded, `|` literal) read their indented continuation lines as the
 * value; plain lines are trimmed and unquoted.
 */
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

/**
 * Raw-line scan of a frontmatter block: the single owner of "which single-line
 * values the strict catalog cannot load as written". Ending-agnostic (each line
 * loses only a trailing `\r`).
 * @param block - inner frontmatter lines.
 * @returns `{key, value}` entries whose unquoted value would read as non-text.
 */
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

/**
 * YAML plain-scalar hazards that make an UNQUOTED value unloadable as its own text
 * to the strict catalog: `: `, ` #`, trailing `:`, a leading YAML indicator, or a
 * YAML 1.2 null/bool/number-shaped plain scalar (dec/hex/octal/exponent/`.inf`/
 * `.nan`). Already-quoted values, flow collections and block scalar headers are
 * safe; `yes/no/on/off` stay plain strings in YAML 1.2.
 * @param value - the raw single-line value text (after `key:`).
 * @returns true when the value must be quoted (or is a parse hazard).
 */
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
  if (/^0o[0-7]+$/.test(value)) return true
  if (/^(?:[-+]?\.inf|\.nan)$/i.test(value)) return true
  if (/^[-?:,[\]{}#&*!|>'"%@`\s]/.test(value)) return true
  return false
}

export interface FrontmatterNormalizeResult {
  content: string
  changed: boolean
  /** Frontmatter keys whose values were auto-quoted. */
  fields: string[]
  /** Values that cannot be auto-quoted safely (duplicate keys, control chars, parser rollback). */
  issues: string[]
}

/**
 * Normalize a SKILL.md frontmatter block into catalog-loadable YAML: unsafe
 * single-line values get quotes — double quotes normally, single quotes (with `''`
 * doubling) when the value contains `"` or `\`. Idempotent; body bytes untouched;
 * each line keeps its own `\r`. Every rewrite is re-verified with the real parser:
 * a rewrite that fails to parse or changes a value is rolled back and reported in
 * `issues` (fail-loud, never silent corruption). A duplicated key or a control
 * character refuses the whole rewrite.
 * @param content - whole SKILL.md text (BOM is repaired away only when a rewrite lands).
 * @returns the (possibly rewritten) content plus changed/fields/issues.
 */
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

/**
 * Skill names referenced by a SKILL.md's `related_skills` frontmatter: the nested
 * `metadata.hermes.related_skills` form (real corpus) or the legacy top-level key.
 * A name token must be delimited (no letter/digit/hyphen/underscore on either
 * side), satisfy SKILL_NAME_RE and not be the referencing skill itself; deduped.
 * @param content - the SKILL.md text.
 * @param exclude - the referencing skill id (self-reference is dropped).
 * @returns referenced skill names in first-seen order.
 */
export function relatedSkillNames(content: string, exclude?: string): string[] {
  const found = locateFrontmatterBlock(content)
  if (found === null || found.body.trim() === '') return []
  const strict = readStrictFrontmatter(found.block)
  const values = strict?.values ?? readLenientFrontmatter(found.block)
  const nestedHost = strict?.metadata?.['hermes']
  const nestedRaw = isRecord(nestedHost) ? nestedHost['related_skills'] : undefined
  const flat = values.get('related_skills')
  const raw = typeof flat === 'string'
    ? flat
    : Array.isArray(nestedRaw)
      ? `[${nestedRaw.map((item) => String(item)).join(', ')}]`
      : undefined
  if (typeof raw !== 'string') return []
  const names = new Set<string>()
  for (const match of raw.matchAll(/(?<![A-Za-z0-9_-])[a-z0-9][a-z0-9-]*(?![A-Za-z0-9_-])/g)) {
    const target = match[0]
    if (target && SKILL_NAME_RE.test(target) && target !== exclude) names.add(target)
  }
  return [...names]
}
