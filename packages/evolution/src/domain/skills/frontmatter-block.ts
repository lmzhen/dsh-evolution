/**
 * Frontmatter fence detection — the one owner of "where the block starts and ends"
 * (28 §2.2; old `frontmatter.ts:63-91`, CS-01 fixed).
 *
 * A leading BOM is stripped BEFORE detection; lines are split on LF and keep their
 * own trailing `\r`, so the exact original bytes are reconstructable and a mixed
 * line-ending file is readable. The closing fence must be exactly `---` (tolerating
 * only a trailing `\r`); ` --- ` and `----` are not fences.
 *
 * `body` is the LF-normalized view (`splitFrontmatter.body` convention: it starts
 * with the LF that follows the closing fence); `rest` is the exact bytes after the
 * header (used by the byte-preserving normalizer).
 */

/** The file's first line ending; writes rebuild every line with it. */
export type Eol = '\n' | '\r\n'

export interface FrontmatterBlock {
  /** Input started with exactly one U+FEFF. */
  readonly bom: boolean
  /** Header lines from the opening `---` through the closing `---` (inclusive); each keeps its trailing `\r`. */
  readonly headerLines: readonly string[]
  /** `headerLines.join('\n')` — the exact header bytes without BOM. */
  readonly header: string
  /** The inner frontmatter lines (between the fences), joined with LF; lines keep `\r`. */
  readonly block: string
  /** LF-normalized body after the closing fence (starts with `\n` when a newline follows the fence). */
  readonly body: string
  /** Exact text after the header, before CRLF normalization (BOM stripped). */
  readonly rest: string
  /** First line ending of the input; the single rebuild style. */
  readonly nl: Eol
}

export function stripCr(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line
}

/**
 * Locate the frontmatter block of a SKILL.md text.
 * @param content - the whole file, possibly BOM-prefixed and/or mixed-EOL.
 * @returns the block, or null when there is no valid block (no fence pair).
 */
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
 * Rebuild a full file from header lines, an LF body and the first-line EOL.
 *
 * The `separated` rule is the old `joinFrontmatter` guard: a body that does not
 * start with `\n` gets one, so `---# Heading` can never be emitted. Header lines
 * keep their own `\r`; the whole result is normalized to `nl` (CS-01/15).
 * @param headerLines - header lines through the closing fence (inclusive).
 * @param body - LF-normalized body (may start with `\n`).
 * @param nl - target line ending.
 * @returns the full file bytes.
 */
export function renderFrontmatterParts(headerLines: readonly string[], body: string, nl: Eol): string {
  const lfBody = body.replace(/\r\n/g, '\n')
  const separated = lfBody.startsWith('\n') ? lfBody : '\n' + lfBody
  const next = (headerLines.join('\n') + separated).replace(/\r\n/g, '\n')
  return nl === '\r\n' ? next.replace(/\n/g, '\r\n') : next
}
