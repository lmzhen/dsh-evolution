/** Pure probe/masking helpers for the A″-refs change preview (no parser, no I/O). */

export function cpLen(text: string): number { return [...text].length }
export function cpSlice(text: string, max: number): string {
  const arr = [...text]
  return arr.length <= max ? text : arr.slice(0, max).join('')
}
export function excerptOf(text: string): string {
  const n = cpLen(text)
  return n <= 240 ? text : cpSlice(text, 240) + '…'
}
export function isWhitespaceOnly(oldText: string, newText: string): boolean {
  if (oldText === newText) return false
  return oldText.replace(/\s+/g, '') === newText.replace(/\s+/g, '')
}
export function lineCount(text: string): number { return text.split('\n').length }
export function isLongModified(oldText: string | undefined, newText: string | undefined): boolean {
  if (oldText === undefined || newText === undefined) return false
  return cpLen(oldText) > 800 || cpLen(newText) > 800 || lineCount(oldText) > 15 || lineCount(newText) > 15
}
export function nonBlankLines(body: string): string[] { return body.split('\n').filter((l) => l.trim() !== '') }
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/
export function isTableSegment(text: string): boolean {
  const lines = text.split('\n').filter((l) => l.trim() !== '')
  if (lines.length < 2) return false
  return (lines[0] ?? '').includes('|') && TABLE_SEP.test(lines[1] ?? '')
}
function maskInlineCode(line: string): string {
  let out = ''
  let i = 0
  while (i < line.length) {
    if (line[i] !== '`') { out += line[i] ?? ''; i += 1; continue }
    let n = 0
    while (line[i + n] === '`') n += 1
    const run = '`'.repeat(n)
    let end = -1
    let at = i + n
    while (at < line.length) {
      const idx = line.indexOf('`', at)
      if (idx < 0) break
      let k = idx
      while (line[k] === '`') k += 1
      if (k - idx === n) { end = idx; break }
      at = k
    }
    if (end < 0) { out += run; i += n; continue }
    out += ' '.repeat(end + n - i)
    i = end + n
  }
  return out
}
/** Mask code, math, comments and pre blocks. HTML element tags are kept for the html probe. */
export function maskCodeMath(text: string): string {
  const lines = text.split('\n')
  const out: string[] = []
  let fence: { char: string; len: number } | null = null
  let pre = false
  let comment = false
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (fence !== null) {
      out.push('')
      const m = /^[ \t]*(`{3,}|~{3,})[ \t]*$/.exec(line)
      if (m !== null && (m[1] ?? '')[0] === fence.char && (m[1] ?? '').length >= fence.len) fence = null
      continue
    }
    if (pre) { out.push(''); if (/<\/pre\s*>/i.test(line)) pre = false; continue }
    if (comment) { out.push(''); if (line.includes('-->')) comment = false; continue }
    const fm = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line)
    if (fm !== null && !((fm[1] ?? '').startsWith('`') && (fm[2] ?? '').includes('`'))) {
      fence = { char: (fm[1] ?? '')[0] ?? '`', len: (fm[1] ?? '').length }; out.push(''); continue
    }
    if (/^ {0,3}<pre(?:\s|>|$)/i.test(line)) { out.push(''); if (!/<\/pre\s*>/i.test(line)) pre = true; continue }
    if (/^ {0,3}<!--/.test(line)) { out.push(''); if (!line.includes('-->')) comment = true; continue }
    if (indentColsLocal(line) >= 4) { out.push(''); continue }
    const t = line.trim()
    if (t.startsWith('$$') || t.startsWith('\\[')) {
      const open = t.startsWith('$$') ? '$$' : '\\['
      const same = open === '$$' ? (t.length > 2 && t.slice(2).includes('$$')) : t.slice(2).includes('\\]')
      if (!same) {
        let close = -1
        for (let j = i + 1; j < lines.length; j += 1) {
          const c = (lines[j] ?? '').trimEnd()
          if (open === '$$' && c.endsWith('$$') && !c.endsWith('$$$')) { close = j; break }
          if (open === '\\[' && c.endsWith(']')) { close = j; break }
        }
        if (close > i) { while (i <= close) { out.push(''); i += 1 }; i -= 1; continue }
      }
    }
    out.push(maskInlineMath(maskInlineCode(line)))
  }
  return out.join('\n')
}
function indentColsLocal(line: string): number {
  let col = 0
  for (const ch of line) { if (ch === ' ') col += 1; else if (ch === '\t') col += 4 - (col % 4); else break }
  return col
}
function maskInlineMath(line: string): string {
  return line
    .replace(/\\\([^\\]*\\\)/g, (m) => ' '.repeat(m.length))
    .replace(/\\\[[^\n]*?\\\]/g, (m) => ' '.repeat(m.length))
    .replace(/\$\$[^$]+\$\$/g, (m) => ' '.repeat(m.length))
    .replace(/(^|[^\\])\$(?!\$)([^$\n]+)\$/g, (_m, p: string) => p + ' '.repeat(Math.max(0, _m.length - p.length)))
}
const AUTOLINK = /<(?:[A-Za-z][A-Za-z0-9+.-]*:[^>\s]+|[^\s<>@]+@[^\s<>]+)>/g
/** A conservative "reference-like" probe: only valid inline links/images are allowed to keep brackets. */
export function refsFlag(text: string): boolean {
  let masked = maskCodeMath(text)
  masked = masked.replace(/<[^>]*>/g, ' ').replace(AUTOLINK, ' ')
  const inline = /!?\[((?:[^\]\\]|\\.)*)\]\(((?:[^()\s\\]|\\.|\([^()\s]*\))+)\)/g
  masked = masked.replace(inline, ' ')
  return masked.includes('[')
}
const HTML_TAGS = new Set('details summary div span p br a img table thead tbody tr td th pre code kbd sup sub mark b i strong em ul ol li blockquote hr h1 h2 h3 h4 h5 h6 section article aside figure figcaption del ins small textarea script style iframe video audio picture source svg button form label input select option'.split(' '))
/** HTML element hint (only known element tags; autolinks/emails/comments/PI/generics do not trigger). */
export function htmlFlag(text: string): boolean {
  const masked = maskCodeMath(text).replace(AUTOLINK, ' ')
  for (const m of masked.matchAll(/<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s[^<>]*)?\/?>/g)) {
    const raw = m[1] ?? ''
    const lower = raw.toLowerCase()
    if (!HTML_TAGS.has(lower)) continue
    if (raw === lower || raw.length > 1) return true
  }
  return false
}
