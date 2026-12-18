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
import { type Eol } from '../../shared/skilldoc.ts'
import {
  normalizeFrontmatter,
  type PlatformStringSplit,
} from '../../shared/skilldoc.ts'
import { SKILL_NAME_RE } from './skill-identity.ts'
import { selectSections } from '../../shared/references.ts'
import { graphemeCount, measureUnit } from '../text-metrics.ts'
import * as E2SkillDoc from '../../shared/skilldoc.ts'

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
export function readSkillDoc(text: string): SkillDoc | null { return E2SkillDoc.readSkillDoc(text) }

/**
 * Parse a SKILL.md for routing/display: a valid block AND a non-empty body.
 * @param text - whole file bytes.
 * @returns the doc, or null when there is no block or no body.
 */
export function parseSkillDoc(text: string): SkillDoc | null { return E2SkillDoc.parseSkillDoc(text) }

/**
 * Whether the frontmatter is catalog-invalid as written, body-independent. A file
 * with no block is probed fail-closed after stripping a BOM and normalizing CRLF
 * (a block the byte-exact extractor cannot see but a real parser can is a split).
 * @param text - whole file bytes.
 * @returns true when the strict catalog would reject or re-read the block differently.
 */
export function frontmatterCatalogInvalid(text: string): boolean { return E2SkillDoc.frontmatterCatalogInvalid(text) }

/**
 * Serialize a doc: header lines rejoined, LF body restored to the doc's `nl`, BOM
 * never emitted. A body that does not start with `\n` gets one, so the closing
 * fence can never be glued to body text (`---# Heading`).
 * @param doc - the doc to render.
 * @returns the file bytes.
 */
export function renderSkillDoc(doc: SkillDoc): string { return E2SkillDoc.renderSkillDoc(doc) }

/**
 * Replace the body (header untouched); the body is LF-normalized and rendered with
 * the doc's `nl`.
 * @param doc - source doc.
 * @param body - new LF body.
 * @returns a new doc (BOM repaired away, signals re-read).
 */
export function withBody(doc: SkillDoc, body: string): SkillDoc { return E2SkillDoc.withBody(doc, body) }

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
export function appendMarkdownBlock(base: string, addition: string): string { return E2SkillDoc.appendMarkdownBlock(base, addition) }

/**
 * One pointer block: the pointer line plus, when the caller cannot prove the child
 * keeps the links, the root-view citation list (capped at 12 with a visible ` …`).
 * @param rel - destination support path, skill-root-relative.
 * @param citedTargets - root-view citations the moved text keeps; empty = no list line.
 * @returns the block's lines (one or two), never including blank lines.
 */
export function pointerBlockLines(rel: string, citedTargets: readonly string[]): string[] { return E2SkillDoc.pointerBlockLines(rel, citedTargets) }

/**
 * Append pointer blocks to an existing text with the TEXT's own EOL (CS-15 fix):
 * the old emitter hard-coded `\n\n` and mixed LF into CRLF files. One blank line
 * precedes the first block and separates blocks; the result ends with one EOL.
 * @param body - existing text (full SKILL.md or a body).
 * @param blocks - pointer blocks in emission order.
 * @returns the text with the blocks appended (unchanged when no blocks).
 */
export function appendPointerBlocks(body: string, blocks: ReadonlyArray<readonly string[]>): string { return E2SkillDoc.appendPointerBlocks(body, blocks) }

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
