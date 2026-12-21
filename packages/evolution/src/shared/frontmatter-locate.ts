/**
 * Pure frontmatter locator + display-body helper. No yaml import: shared by the backend validator
 * and the client merge/body renderer. Semantics are identical to the original codec (BOM stripped
 * for locating, exact `---` fences, LF-normalized body, one leading blank line dropped).
 */
export type Eol = '\n' | '\r\n'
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
    if (line === '---' || line === '---\r') { end = index; break }
  }
  if (end < 0) return null
  const headerLines = lines.slice(0, end + 1)
  const header = headerLines.join('\n')
  const rest = text.slice(header.length)
  return { bom, headerLines, header, block: lines.slice(1, end).join('\n'), body: rest.replace(/\r\n/g, '\n'), rest, nl }
}

export function stripBom(text: string): string {
  return text.startsWith('\uFEFF') ? text.slice(1) : text
}

/** Display body for merge cards: drop frontmatter + one leading blank line; empty body/no/invalid fence => original text. */
export function displayBodyText(text: string): string {
  const found = locateFrontmatterBlock(text)
  if (found === null || found.body.trim() === '') return text
  return found.body.replace(/^\s*\n/, '')
}
