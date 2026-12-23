/**
 * SkillDoc — the one E2 codec for SKILL.md text (pure; no Node imports).
 *
 * Guarantees preserved from the frozen codec:
 * - A leading BOM is detected and repaired away on render (never written back);
 *   line endings keep the file's first-line EOL (`nl`).
 * - Header lines keep key order, unknown keys, comments, quoting, blank lines and
 *   each line's `\r`; the body is the LF view.
 * - Strict YAML (the existing `yaml` dependency, YAML 1.2 core) decides catalog
 *   validity; a lenient line scan keeps routing data readable when strict fails.
 * - Unsafe plain scalars are normalized by quoting and re-verified with the parser;
 *   duplicate keys/control characters reject the whole rewrite.
 */
import { SKILL_NAME_RE } from './references.ts'

export { SKILL_NAME_RE }

export { PLATFORM_STRING_FIELDS, stripCr, locateFrontmatterBlock, renderFrontmatterParts, DEFAULT_SKILL_LIMITS, AUTHORING_DESCRIPTION_BAR, readStrictFrontmatter, readLenientFrontmatter, yamlPlainScalarNeedsQuotes, unsafeFrontmatterEntries, normalizeFrontmatter, type Eol, type PlatformStringSplit, type FrontmatterBlock, type SkillDoc, type SkillLimits, type StrictFrontmatterValues, type FrontmatterNormalizeResult } from './frontmatter-block.ts'
import { locateFrontmatterBlock, renderFrontmatterParts, readStrictFrontmatter, readLenientFrontmatter, unsafeFrontmatterEntries, normalizeFrontmatter, DEFAULT_SKILL_LIMITS, AUTHORING_DESCRIPTION_BAR, type Eol, type PlatformStringSplit, type SkillDoc, type SkillLimits } from './frontmatter-block.ts'

/* ------------------------------------------------------------------ */
/* Parse / render                                                      */
/* ------------------------------------------------------------------ */

/** Read the frontmatter block of a SKILL.md: block presence is enough (empty body is judged by validators). */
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
    strictRoot: strict?.root ?? {},
    strictFailed: strict === null,
    unsafeValues,
    platformStringSplit,
    catalogInvalid: strict === null || unsafeValues.length > 0 || platformStringSplit.length > 0,
  }
}

/**
 * Parse a SKILL.md for routing/display: a valid block AND a non-empty body.
 * @param text - whole file text (BOM/CRLF tolerated).
 * @returns the doc, or null when there is no valid block or the body is empty.
 */
export function parseSkillDoc(text: string): SkillDoc | null {
  const doc = readSkillDoc(text)
  if (doc === null || doc.body.trim() === '') return null
  return doc
}

/** Whether the frontmatter is catalog-invalid as written (body-independent). */
export function frontmatterCatalogInvalid(text: string): boolean {
  const doc = readSkillDoc(text)
  if (doc !== null) return doc.catalogInvalid
  const probed = locateFrontmatterBlock(text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'))
  return probed !== null
}

/**
 * Serialize a doc: header lines rejoined, LF body restored to the doc's `nl`, BOM
 * never emitted. A body that does not start with `\n` gets one.
 */
export function renderSkillDoc(doc: SkillDoc): string {
  return renderFrontmatterParts(doc.header, doc.body, doc.nl)
}

function rebuildDoc(header: readonly string[], body: string, nl: Eol): SkillDoc {
  const next = readSkillDoc(renderFrontmatterParts(header, body, nl))
  if (next === null) throw new Error('skilldoc: rebuild lost the frontmatter block')
  return next
}

/** Replace the body (header untouched); LF-normalized and rendered with the doc's EOL. */
export function withBody(doc: SkillDoc, body: string): SkillDoc {
  return rebuildDoc(doc.header, body.replace(/\r\n/g, '\n'), doc.nl)
}

/* ------------------------------------------------------------------ */
/* Markdown helpers                                                    */
/* ------------------------------------------------------------------ */

/** Append one Markdown block using the base file's EOL for both separator and block. */
export function appendMarkdownBlock(base: string, addition: string): string {
  if (base === '') return addition
  const eol = base.includes('\r\n') ? '\r\n' : '\n'
  const normalized = addition.replace(/\r\n/g, '\n').split('\n').join(eol)
  return base + eol + eol + normalized
}

const POINTER_LINE_PREFIX = '> 详见 '
const POINTER_REFS_PREFIX = '> 本节引用：'
const POINTER_REFS_CAP = 12

/** One pointer block: pointer line plus optional root-view citation list (capped at 12). */
export function pointerBlockLines(rel: string, citedTargets: readonly string[]): string[] {
  const lines = [POINTER_LINE_PREFIX + rel]
  if (citedTargets.length > 0) {
    const shown = citedTargets.slice(0, POINTER_REFS_CAP)
    lines.push(`${POINTER_REFS_PREFIX}${shown.join(' · ')}${citedTargets.length > shown.length ? ' …' : ''}`)
  }
  return lines
}

/** Append pointer blocks with the text's own EOL; one blank line precedes the first block. */
export function appendPointerBlocks(body: string, blocks: ReadonlyArray<readonly string[]>): string {
  if (blocks.length === 0) return body
  const eol = body.includes('\r\n') ? '\r\n' : '\n'
  let next = body.trimEnd()
  for (const block of blocks) next += eol + eol + block.join(eol)
  return next + eol
}

/** The bytes that land on disk for a SKILL.md write — the one content-limit accounting basis. */
export function skillMdOnDisk(content: string): string {
  const firstBreak = content.indexOf('\n')
  const eol: Eol = firstBreak > 0 && content[firstBreak - 1] === '\r' ? '\r\n' : '\n'
  const body = content.replace(/(?:\r\n|\n)+$/, '')
  return body + eol
}

/** Unicode scalar-value count (no Node dependency). */
export function codePointCount(text: string): number {
  let count = 0
  for (const _ of text) count += 1
  return count
}

interface GraphemeSegmenter {
  segment(input: string): Iterable<unknown>
}

const SegmenterCtor = (Intl as unknown as { Segmenter?: new (locales?: string | readonly string[], options?: { granularity: 'grapheme' }) => GraphemeSegmenter }).Segmenter

/** User-perceived character count; falls back to code points without Intl.Segmenter. */
export function graphemeCount(text: string): number {
  if (SegmenterCtor === undefined) return codePointCount(text)
  const segmenter = new SegmenterCtor(undefined, { granularity: 'grapheme' })
  let count = 0
  for (const _ of segmenter.segment(text)) count += 1
  return count
}

/** Whether `content` would exceed `limit` code points once written. */
export function exceedsContentLimit(content: string, limit: number): boolean {
  return codePointCount(skillMdOnDisk(content)) > limit
}

/** Repair path: a write that makes an already-over-limit file strictly smaller is allowed. */
export function shrinksOverLimit(next: string, current: string | null | undefined, limit: number): boolean {
  if (current === null || current === undefined || !exceedsContentLimit(current, limit)) return false
  return codePointCount(skillMdOnDisk(next)) < codePointCount(skillMdOnDisk(current))
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export type SkillValidationCode = 'SKILL_INVALID' | 'SKILL_NAME_MISMATCH' | 'BUDGET_EXCEEDED'

export interface SkillValidationFailure {
  ok: false
  code: SkillValidationCode
  params: Record<string, unknown>
  message: string
}

export type SkillValidationResult = { ok: true; doc: SkillDoc; content: string } | SkillValidationFailure

export interface ValidateSkillDocumentOptions {
  expectedName?: string | undefined
  limits?: Partial<SkillLimits> | undefined
  /** Current text of the same skill, so a net shrink of an over-limit file passes. */
  current?: string | null | undefined
}

function failure(code: SkillValidationCode, reason: string, message: string, params: Record<string, unknown> = {}): SkillValidationFailure {
  return { ok: false, code, params: { reason, ...params }, message }
}

function checkSkillCore(
  text: string,
  doc: SkillDoc,
  limits: SkillLimits,
  expectedName: string | undefined,
  current: string | null | undefined,
): SkillValidationFailure | null {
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
  if (expectedName !== undefined && name !== expectedName) {
    return failure('SKILL_NAME_MISMATCH', 'name-mismatch', 'frontmatter name does not match the target skill id', { expected: expectedName, actual: name })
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
    return failure('BUDGET_EXCEEDED', 'content-length', `SKILL.md content exceeds ${limits.maxSkillContentChars} characters`, {
      chars: codePointCount(skillMdOnDisk(text)),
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
 * Validate a SKILL.md document: valid block + non-empty body, platform string
 * fields, name (present/shape/length/matches expectedName), description
 * (present/limits), content budget (with net-shrink repair), YAML normalization
 * (auto-quote repairable scalars) and post-normalize re-check. Unknown
 * frontmatter fields are preserved untouched.
 */
export function validateSkillDocument(text: string, options: ValidateSkillDocumentOptions = {}): SkillValidationResult {
  const limits: SkillLimits = { ...DEFAULT_SKILL_LIMITS, ...options.limits }
  if (typeof text !== 'string') throw new TypeError('SKILL.md content must be a string')
  const doc = readSkillDoc(text)
  if (doc === null || doc.body.trim() === '') {
    return failure('SKILL_INVALID', 'frontmatter', 'SKILL.md must open with a `---` line, close it with an identical `---` line, and carry a body')
  }
  const first = checkSkillCore(text, doc, limits, options.expectedName, options.current)
  if (first !== null) return first
  const normalized = normalizeFrontmatter(text)
  if (normalized.issues.length > 0) {
    return failure('SKILL_INVALID', 'normalize', 'frontmatter could not be normalized automatically', { issues: normalized.issues })
  }
  if (!normalized.changed) {
    if (doc.catalogInvalid) return failure('SKILL_INVALID', doc.strictFailed ? 'yaml' : 'platform-string', 'frontmatter is not loadable by the strict platform catalog')
    return { ok: true, doc, content: text }
  }
  const next = readSkillDoc(normalized.content)
  if (next === null) return failure('SKILL_INVALID', 'frontmatter', 'normalized frontmatter lost its block')
  const second = checkSkillCore(normalized.content, next, limits, options.expectedName, options.current)
  if (second !== null) return second
  if (next.catalogInvalid) return failure('SKILL_INVALID', next.strictFailed ? 'yaml' : 'platform-string', 'frontmatter is still not loadable after normalization')
  return { ok: true, doc: next, content: normalized.content }
}

/** Frozen-name compatibility wrapper around validateSkillDocument. */
export function validateSkillFrontmatter(
  text: string,
  expectedId?: string,
  limits: Partial<SkillLimits> = {},
  current?: string | null,
): SkillValidationResult {
  return validateSkillDocument(text, {
    ...(expectedId === undefined ? {} : { expectedName: expectedId }),
    limits,
    ...(current === undefined ? {} : { current }),
  })
}
