/**
 * SkillDoc — the ONE codec for SKILL.md text (28 §2; old `frontmatter.ts`,
 * `restructure-plan.ts` append helpers, `skill-store-contract.ts` section edit).
 *
 * All reads and writes of skill text go through this module: BOM is stripped for
 * the parse view and never written back (CS-01); CRLF/LF/mixed files rebuild with
 * the first-line EOL (`nl`); header lines keep key order, unknown keys, comments,
 * quoting, blank lines and each line's `\r`; body is the LF view. Every operation
 * returns a new value — nothing mutates in place.
 */
import { locateFrontmatterBlock, renderFrontmatterParts, stripCr, type Eol } from './frontmatter-block.ts'
import {
  normalizeFrontmatter,
  readLenientFrontmatter,
  readStrictFrontmatter,
  unsafeFrontmatterEntries,
  yamlPlainScalarNeedsQuotes,
  type PlatformStringSplit,
} from './skill-doc-yaml.ts'
import { SKILL_NAME_RE } from './skill-identity.ts'
import { selectSections } from './section-selection.ts'
import { graphemeCount, measureUnit } from '../text-metrics.ts'

export type { Eol } from './frontmatter-block.ts'
export type { PlatformStringSplit } from './skill-doc-yaml.ts'

/** One parsed SKILL.md. `body` is the LF view after the closing fence (render-ready; `.trim()` for routing text). */
export interface SkillDoc {
  /** The original input bytes exactly as read (BOM/mixed EOL included) — audit/roundtrip only. */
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

/** Limits for the write-path validator (28 §2.4). */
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

/** Shared split hint for size refusals. */
export const CONTENT_SPLIT_HINT = '建议拆成更小的 SKILL.md，把支撑文件放进 references/ 或 templates/。'

export type SkillValidationCode = 'SKILL_INVALID' | 'SKILL_NAME_MISMATCH' | 'BUDGET_EXCEEDED'

export interface SkillValidationFailure {
  ok: false
  code: SkillValidationCode
  params: Record<string, unknown>
  message: string
}

export type SkillValidationResult = { ok: true; doc: SkillDoc } | SkillValidationFailure

function failure(code: SkillValidationCode, reason: string, message: string, params: Record<string, unknown> = {}): SkillValidationFailure {
  return { ok: false, code, params: { reason, ...params }, message }
}

/**
 * Read the frontmatter block of a SKILL.md: block presence is enough (an empty
 * body is still judged by the audit). Returns null only when there is no valid
 * fence pair.
 * @param text - whole file bytes.
 * @returns the doc read, or null when no valid block exists.
 */
export function readSkillDoc(text: string): SkillDoc | null {
  const found = locateFrontmatterBlock(text)
  if (found === null) return null
  const strict = readStrictFrontmatter(found.block)
  const values = strict?.values ?? readLenientFrontmatter(found.block)
  const frontmatter: Record<string, string> = {}
  for (const [key, value] of values) frontmatter[key] = value
  const unsafeValues = unsafeFrontmatterEntries(found.block)
  const platformStringSplit: PlatformStringSplit[] = strict?.split ?? []
  return {
    raw: text,
    bom: found.bom,
    header: found.headerLines,
    body: found.body,
    nl: found.nl,
    frontmatter,
    ...(strict?.metadata === undefined ? {} : { metadata: strict.metadata }),
    strictFailed: strict === null,
    unsafeValues,
    platformStringSplit,
    catalogInvalid: strict === null || unsafeValues.length > 0 || platformStringSplit.length > 0,
  }
}

/**
 * Parse a SKILL.md for routing/display: a valid block AND a non-empty body.
 * @param text - whole file bytes.
 * @returns the doc, or null when there is no block or no body.
 */
export function parseSkillDoc(text: string): SkillDoc | null {
  const doc = readSkillDoc(text)
  if (doc === null || doc.body.trim() === '') return null
  return doc
}

/**
 * Whether the frontmatter is catalog-invalid as written, body-independent. A file
 * with no block is probed fail-closed after stripping a BOM and normalizing CRLF
 * (a block the byte-exact extractor cannot see but a real parser can is a split).
 * @param text - whole file bytes.
 * @returns true when the strict catalog would reject or re-read the block differently.
 */
export function frontmatterCatalogInvalid(text: string): boolean {
  const doc = readSkillDoc(text)
  if (doc !== null) return doc.catalogInvalid
  const probed = locateFrontmatterBlock(text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'))
  return probed !== null
}

/**
 * Serialize a doc: header lines rejoined, LF body restored to the doc's `nl`, BOM
 * never emitted. A body that does not start with `\n` gets one, so the closing
 * fence can never be glued to body text (`---# Heading`).
 * @param doc - the doc to render.
 * @returns the file bytes.
 */
export function renderSkillDoc(doc: SkillDoc): string {
  return renderFrontmatterParts(doc.header, doc.body, doc.nl)
}

function rebuildDoc(header: readonly string[], body: string, nl: Eol): SkillDoc {
  const next = readSkillDoc(renderFrontmatterParts(header, body, nl))
  if (next === null) throw new Error('skill-doc: rebuild lost the frontmatter block')
  return next
}

/**
 * Replace the body (header untouched); the body is LF-normalized and rendered with
 * the doc's `nl`.
 * @param doc - source doc.
 * @param body - new LF body.
 * @returns a new doc (BOM repaired away, signals re-read).
 */
export function withBody(doc: SkillDoc, body: string): SkillDoc {
  return rebuildDoc(doc.header, body.replace(/\r\n/g, '\n'), doc.nl)
}

/** One top-level frontmatter patch value: a scalar string, a string list, or null to remove the key. */
export type FrontmatterValue = string | readonly string[] | null

/**
 * Patch top-level frontmatter keys while preserving everything else: key order,
 * extra keys, nested `metadata`, comments, blank lines, quoting and the body.
 * Existing keys are replaced in place (a block scalar/sequence continuation span
 * is replaced whole); new keys are appended before the closing fence; null removes
 * the key. Values are quoted by the same predicate as the audit/normalizer.
 * @param doc - source doc.
 * @param patch - keys to set/remove (insertion order kept).
 * @returns a new doc with the body unchanged and signals re-read.
 */
export function withFrontmatter(doc: SkillDoc, patch: Readonly<Record<string, FrontmatterValue>>): SkillDoc {
  const lines = [...doc.header]
  for (const [key, value] of Object.entries(patch)) {
    const closingIndex = lines.length - 1
    const foundIndex = lines.findIndex((line, index) => index > 0 && index < closingIndex && topLevelKeyOf(line) === key)
    if (value === null) {
      if (foundIndex >= 0) lines.splice(foundIndex, keySpanEnd(lines, foundIndex, closingIndex) - foundIndex)
      continue
    }
    const formatted = `${key}: ${formatFrontmatterValue(value)}`
    if (foundIndex >= 0) {
      const end = keySpanEnd(lines, foundIndex, closingIndex)
      const cr = (lines[foundIndex] ?? '').endsWith('\r') ? '\r' : ''
      lines.splice(foundIndex, end - foundIndex, formatted + cr)
    } else {
      const cr = (lines[closingIndex] ?? '').endsWith('\r') ? '\r' : ''
      lines.splice(closingIndex, 0, formatted + cr)
    }
  }
  return rebuildDoc(lines, doc.body, doc.nl)
}

const TOP_LEVEL_KEY_RE = /^((?:"[^"]+"|'[^']+'|[A-Za-z0-9_-]+))\s*:/

function topLevelKeyOf(line: string): string | null {
  const match = TOP_LEVEL_KEY_RE.exec(stripCr(line))
  if (match === null) return null
  const raw = match[1] ?? ''
  return raw.startsWith('"') || raw.startsWith("'") ? raw.slice(1, -1) : raw
}

/** End index (exclusive) of one top-level key's line plus its indented continuation lines. */
function keySpanEnd(lines: readonly string[], start: number, closingIndex: number): number {
  let end = start + 1
  while (end < closingIndex) {
    const line = lines[end] ?? ''
    if (line.trim() === '') {
      let next = end + 1
      while (next < closingIndex && (lines[next] ?? '').trim() === '') next += 1
      const candidate = next < closingIndex ? (lines[next] ?? '') : ''
      if (!/^\s/.test(candidate)) break
      end = next
      continue
    }
    if (!/^\s/.test(line)) break
    end += 1
  }
  return end
}

function quotePlainScalar(value: string): string {
  if (/[\n\r]/.test(value)) return JSON.stringify(value)
  if (value.includes('"') || value.includes('\\')) return `'${value.replace(/'/g, "''")}'`
  return `"${value}"`
}

function formatFrontmatterValue(value: FrontmatterValue): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => {
      const text = String(item)
      return yamlPlainScalarNeedsQuotes(text) || /[,[\]{}]/.test(text) ? quotePlainScalar(text) : text
    }).join(', ')}]`
  }
  const text = String(value)
  if (text === '') return '""'
  return yamlPlainScalarNeedsQuotes(text) ? quotePlainScalar(text) : text
}

/**
 * Rename the strict-YAML `name` key without rewriting the rest of the header.
 * Handles the three legal key forms (`name:`, `"name":`, `'name':`, and the spaced
 * `name :` form), keeps indentation, rewrites only that line, and returns the doc
 * unchanged when no name line exists. Output is BOM-free and keeps `nl`.
 * @param doc - source doc.
 * @param newName - the new skill name.
 * @returns a new doc (or the same doc when there was no name line).
 */
export function renameName(doc: SkillDoc, newName: string): SkillDoc {
  const lines = [...doc.header]
  const closingIndex = lines.length - 1
  for (let index = 1; index < closingIndex; index += 1) {
    const line = lines[index] ?? ''
    if (!/^\s*(?:"name"|'name'|name)\s*:/.test(stripCr(line))) continue
    const indent = /^\s*/.exec(line)?.[0] ?? ''
    const cr = line.endsWith('\r') ? '\r' : ''
    lines[index] = indent + 'name: ' + newName + cr
    return rebuildDoc(lines, doc.body, doc.nl)
  }
  return doc
}

/** One section edit: whole H2 (or exact start/end content sub-block) replacement; the heading line is kept. */
export interface SkillSectionEdit {
  heading: string
  start?: string | undefined
  end?: string | undefined
  /** Replacement content without the `##` heading line (for a whole-section edit). */
  content: string
}

export type SectionEditResult =
  | { ok: true; markdown: string; noop: boolean }
  | { ok: false; code: string; message: string }

/**
 * Project one section edit to the exact SKILL.md a write stores. Whole-section
 * edits replace everything after the heading up to the next H2 (heading kept);
 * sub-block edits replace the exact anchored lines. Content is LF-normalized and
 * rendered with the doc's EOL; a BOM input is repaired away (CS-01).
 * @param doc - source doc.
 * @param edit - heading plus replacement content.
 * @returns the projected markdown and whether nothing would change.
 */
export function projectSectionEdit(doc: SkillDoc, edit: SkillSectionEdit): SectionEditResult {
  if (typeof edit.heading !== 'string' || edit.heading.trim() === '') return { ok: false, code: 'heading-required', message: 'section edit needs a non-empty heading' }
  const selection = selectSections(doc.body, [{
    heading: edit.heading,
    ...(edit.start === undefined ? {} : { start: edit.start }),
    ...(edit.end === undefined ? {} : { end: edit.end }),
  }])
  if (!selection.ok) return { ok: false, code: selection.code, message: `section edit rejected: ${selection.message}` }
  const section = selection.sections[0]
  if (section === undefined) return { ok: false, code: 'heading-missing', message: 'section edit rejected: no matching section' }
  const lines = doc.body.split('\n')
  const start = section.anchorStart === undefined ? section.start + 1 : section.start
  const end = section.end
  const replacement = edit.content === '' ? [] : edit.content.replace(/\r\n/g, '\n').split('\n')
  const nextBody = [...lines.slice(0, start), ...replacement, ...lines.slice(end)].join('\n')
  const markdown = renderSkillDoc(withBody(doc, nextBody))
  return { ok: true, markdown, noop: markdown.trimEnd() === doc.raw.trimEnd() }
}

/**
 * Append one Markdown block without mixing line endings: the base file's EOL is
 * used for the separator AND the appended block. Empty base returns the addition.
 * @param base - existing text (empty for a create).
 * @param addition - block to append (LF or CRLF; normalized to the base EOL).
 * @returns the combined text.
 */
export function appendMarkdownBlock(base: string, addition: string): string {
  if (base === '') return addition
  const eol = base.includes('\r\n') ? '\r\n' : '\n'
  const normalized = addition.replace(/\r\n/g, '\n').split('\n').join(eol)
  return base + eol + eol + normalized
}

const POINTER_LINE_PREFIX = '> 详见 '
const POINTER_REFS_PREFIX = '> 本节引用：'
const POINTER_REFS_CAP = 12

/**
 * One pointer block: the pointer line plus, when the caller cannot prove the child
 * keeps the links, the root-view citation list (capped at 12 with a visible ` …`).
 * @param rel - destination support path, skill-root-relative.
 * @param citedTargets - root-view citations the moved text keeps; empty = no list line.
 * @returns the block's lines (one or two), never including blank lines.
 */
export function pointerBlockLines(rel: string, citedTargets: readonly string[]): string[] {
  const lines = [POINTER_LINE_PREFIX + rel]
  if (citedTargets.length > 0) {
    const shown = citedTargets.slice(0, POINTER_REFS_CAP)
    lines.push(`${POINTER_REFS_PREFIX}${shown.join(' · ')}${citedTargets.length > shown.length ? ' …' : ''}`)
  }
  return lines
}

/**
 * Append pointer blocks to an existing text with the TEXT's own EOL (CS-15 fix):
 * the old emitter hard-coded `\n\n` and mixed LF into CRLF files. One blank line
 * precedes the first block and separates blocks; the result ends with one EOL.
 * @param body - existing text (full SKILL.md or a body).
 * @param blocks - pointer blocks in emission order.
 * @returns the text with the blocks appended (unchanged when no blocks).
 */
export function appendPointerBlocks(body: string, blocks: ReadonlyArray<readonly string[]>): string {
  if (blocks.length === 0) return body
  const eol = body.includes('\r\n') ? '\r\n' : '\n'
  let next = body.trimEnd()
  for (const block of blocks) next += eol + eol + block.join(eol)
  return next + eol
}

/** The bytes that land on disk for a SKILL.md write — the ONE content-limit accounting basis. */
export function skillMdOnDisk(content: string): string {
  return content.trimEnd() + '\n'
}

/** Whether `content` would exceed `limit` code points once written. */
export function exceedsContentLimit(content: string, limit: number): boolean {
  return measureUnit(skillMdOnDisk(content), 'codePoints') > limit
}

/** S1.2 repair path: a write that makes an already-over-limit file strictly smaller is allowed. */
export function shrinksOverLimit(next: string, current: string | null | undefined, limit: number): boolean {
  if (current === null || current === undefined || !exceedsContentLimit(current, limit)) return false
  return measureUnit(skillMdOnDisk(next), 'codePoints') < measureUnit(skillMdOnDisk(current), 'codePoints')
}

/** Core checks shared by the first pass and the post-normalize re-check. */
function checkSkillCore(text: string, doc: SkillDoc, limits: SkillLimits, expectedId: string | undefined, current: string | null | undefined): SkillValidationFailure | null {
  const unreadable = doc.platformStringSplit.filter((entry) => entry.kind === 'sequence' || entry.kind === 'mapping')
  if (unreadable.length > 0) {
    return failure('SKILL_INVALID', 'platform-string', 'platform string fields must be plain text, not YAML sequences/mappings', {
      fields: unreadable.map((entry) => entry.key),
    })
  }
  const name = doc.frontmatter['name']
  if (!name) return failure('SKILL_INVALID', 'name', 'frontmatter must contain name')
  if (!SKILL_NAME_RE.test(name)) return failure('SKILL_INVALID', 'name-shape', 'skill name must be lowercase letters, digits and hyphens', { name })
  if (name.length > limits.maxNameLength) return failure('SKILL_INVALID', 'name-length', 'skill name is too long', { length: name.length, max: limits.maxNameLength })
  if (expectedId !== undefined && name !== expectedId) {
    return failure('SKILL_NAME_MISMATCH', 'name-mismatch', 'frontmatter name does not match the target skill id', { expected: expectedId, actual: name })
  }
  const description = doc.frontmatter['description']
  if (!description) return failure('SKILL_INVALID', 'description', 'frontmatter must contain description')
  const descriptionChars = graphemeCount(description)
  if (descriptionChars > limits.maxDescriptionLength) {
    return failure('BUDGET_EXCEEDED', 'description-length', 'description exceeds the platform limit', { chars: descriptionChars, max: limits.maxDescriptionLength })
  }
  if (limits.descriptionStrict === true && descriptionChars > AUTHORING_DESCRIPTION_BAR) {
    return failure('SKILL_INVALID', 'description-authoring', 'description exceeds the 60-grapheme authoring bar', { chars: descriptionChars, bar: AUTHORING_DESCRIPTION_BAR })
  }
  if (exceedsContentLimit(text, limits.maxSkillContentChars) && !shrinksOverLimit(text, current, limits.maxSkillContentChars)) {
    return failure('BUDGET_EXCEEDED', 'content-length', `SKILL.md content exceeds ${limits.maxSkillContentChars} characters. ${CONTENT_SPLIT_HINT}`, {
      chars: measureUnit(skillMdOnDisk(text), 'codePoints'),
      max: limits.maxSkillContentChars,
    })
  }
  const nullSplit = doc.platformStringSplit.filter((entry) => entry.kind === 'null')
  if (nullSplit.length > 0) {
    return failure('SKILL_INVALID', 'platform-string', 'a platform string field is YAML null; quote it or remove the line', {
      fields: nullSplit.map((entry) => entry.key),
      kind: 'null',
    })
  }
  return null
}

/**
 * Write-path validator: the ONE rule for create/update/patch content.
 *
 * Order: valid block + non-empty body → platform string splits (sequence/mapping)
 * → name (present/shape/length/matches id) → description (present/limits/authoring
 * bar) → content limit (with net-shrink repair) → unrepairable YAML null → normalize
 * (auto-quote repairable scalars/unsafe values) and re-check; duplicate keys,
 * control characters or a failed parser verification reject the whole write.
 * @param text - candidate full SKILL.md bytes.
 * @param expectedId - target skill id; mismatch is SKILL_NAME_MISMATCH.
 * @param limits - limit overrides.
 * @param current - current on-disk bytes, so a net shrink of an over-limit file passes.
 * @returns the validated (possibly normalized) doc, or a typed refusal.
 */
export function validateSkillFrontmatter(
  text: string,
  expectedId?: string,
  limits: Partial<SkillLimits> = {},
  current?: string | null,
): SkillValidationResult {
  const merged: SkillLimits = { ...DEFAULT_SKILL_LIMITS, ...limits }
  const doc = readSkillDoc(text)
  if (doc === null || doc.body.trim() === '') {
    return failure('SKILL_INVALID', 'frontmatter', 'SKILL.md must open with a `---` line, close it with an identical `---` line, and carry a body')
  }
  const first = checkSkillCore(text, doc, merged, expectedId, current)
  if (first !== null) return first
  const normalized = normalizeFrontmatter(text)
  if (normalized.issues.length > 0) {
    return failure('SKILL_INVALID', 'normalize', 'frontmatter could not be normalized automatically', { issues: normalized.issues })
  }
  if (!normalized.changed) {
    if (doc.catalogInvalid) return failure('SKILL_INVALID', doc.strictFailed ? 'yaml' : 'platform-string', 'frontmatter is not loadable by the strict platform catalog')
    return { ok: true, doc }
  }
  const next = readSkillDoc(normalized.content)
  if (next === null) return failure('SKILL_INVALID', 'frontmatter', 'normalized frontmatter lost its block')
  const second = checkSkillCore(normalized.content, next, merged, expectedId, current)
  if (second !== null) return second
  if (next.catalogInvalid) return failure('SKILL_INVALID', next.strictFailed ? 'yaml' : 'platform-string', 'frontmatter is still not loadable after normalization')
  return { ok: true, doc: next }
}

/** Advisory authoring feedback for a description (never changes validation semantics). */
export interface AuthoringFeedback {
  /** Frontmatter description length in graphemes (0 when absent). */
  descriptionChars: number
  /** Whether the description exceeds the authoring bar (60) while still passing the platform limit. */
  over60: boolean
  /** Whether the description contains a colon (the standard requires double-quote wrapping). */
  hasColon: boolean
  /** Advice lines appended to mutation success messages. */
  lines: string[]
}

/**
 * Evaluate frontmatter against the authoring bar; the platform limits stay the
 * compatibility floor and this only advises (or, with descriptionStrict, feeds
 * the validator's refusal).
 * @param frontmatter - the lenient frontmatter view.
 * @returns length, bar verdict and advice lines.
 */
export function authoringFeedback(frontmatter: Readonly<Record<string, string>>): AuthoringFeedback {
  const description = frontmatter['description'] ?? ''
  const descriptionChars = graphemeCount(description)
  const over60 = descriptionChars > AUTHORING_DESCRIPTION_BAR
  const hasColon = description.includes(':')
  const lines: string[] = []
  lines.push(over60
    ? `描述为 ${descriptionChars}/60 个字符 —— 超过 60 字符的作者规范上限（Hermes 标准；技能目录会按平台配置的上限截断）。`
    : `描述为 ${descriptionChars}/60 个字符 —— 在作者规范上限之内。`)
  if (hasColon) lines.push('描述里含冒号 —— 请用双引号把整个取值包起来。')
  return { descriptionChars, over60, hasColon, lines }
}
