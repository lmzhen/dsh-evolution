/**
 * Conservative self-contained segmenter + position facts for the change preview.
 * Pure domain code: no Node/IO/platform imports (imports shared only) so the domain DAG stays acyclic.
 * It is deliberately NOT a Markdown parser: blank lines split; protected constructs never split; lists
 * merge across blank lines; headings are never cut out (positions are derived from shared line facts).
 */

export interface FenceState { readonly char: '`' | '~'; readonly len: number; readonly indent: number; readonly list: boolean }
export interface RawBlockState { readonly close: RegExp }
export interface SegmentPosition { readonly section?: string; readonly start?: true; readonly heading?: true }

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/
const ATX = /^#{1,6}(?:[ \t]|$)/
const LIST_LINE = /^ {0,3}([-+*]|\d+[.)])(?:[ \t]+|$)/
const LIST_MARK = /^([ \t]*)([-+*]|\d+[.)])([ \t]*)(.*)$/
const THEMATIC = /^ {0,3}([-*_])(?: *\1){2,} *$/
const SETEXT_UNDER = /^ {0,3}(=+|-+)\s*$/
export const BLOCK_TAGS = new Set('address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link main menu menuitem nav noframes ol optgroup option p param search section summary table tbody td tfoot th thead title tr track ul'.split(' '))
const RAW_TAG = /^ {0,3}<(pre|script|style|textarea)(?:\s|>|$)/i

export function indentCols(line: string): number {
  let col = 0
  for (const ch of line) {
    if (ch === ' ') col += 1
    else if (ch === '\t') col += 4 - (col % 4)
    else break
  }
  return col
}
function leadingString(line: string): string {
  let n = 0
  for (const ch of line) { if (ch === ' ' || ch === '\t') n += 1; else break }
  return line.slice(0, n)
}
function isBlank(line: string): boolean { return line.trim() === '' }
function isListLine(line: string): boolean { return LIST_LINE.test(line) }
function listInfo(line: string): { lead: number; content: number } | null {
  const m = LIST_MARK.exec(line)
  if (m === null) return null
  const leadRaw = m[1] ?? ''
  const lead = indentCols(leadRaw)
  if (lead > 3) return null
  const marker = m[2] ?? '-'
  const gapRaw = m[3] ?? ''
  const after = m[4] ?? ''
  let col = lead + marker.length
  if (gapRaw === '') {
    if (after !== '') return null
    col += 1
  } else {
    const gapCols = indentCols(' '.repeat(lead + marker.length) + gapRaw) - (lead + marker.length)
    col += Math.max(1, gapCols)
  }
  return { lead, content: col }
}
function startsSetextUnderline(line: string): boolean { return SETEXT_UNDER.test(line) }
function isParagraphLike(line: string): boolean {
  if (isBlank(line)) return false
  if (indentCols(line) >= 4) return false
  if (ATX.test(line) || FENCE_OPEN.test(line) || THEMATIC.test(line) || startsSetextUnderline(line)) return false
  if (/^ {0,3}>/.test(line) || isListLine(line)) return false
  if (htmlBlockKind(line) !== null) return false
  return true
}

function fenceOpen(line: string): { char: '`' | '~'; len: number; indent: number; info: string } | null {
  const m = /^([ \t]{0,3})(`{3,}|~{3,})(.*)$/.exec(line)
  if (m === null) return null
  const run = m[2] ?? ''
  const info = m[3] ?? ''
  if (run.startsWith('`') && info.includes('`')) return null
  return { char: run[0] as '`' | '~', len: run.length, indent: indentCols(m[1] ?? ''), info }
}
function fenceClose(line: string, state: FenceState): { close: boolean; reopen: boolean } {
  const m = /^([ \t]*)(`{3,}|~{3,})[ \t]*$/.exec(line)
  if (m === null) return { close: false, reopen: false }
  if ((m[2] ?? '')[0] !== state.char) return { close: false, reopen: false }
  const indent = indentCols(m[1] ?? '')
  const len = (m[2] ?? '').length
  if (len < state.len) return { close: false, reopen: false }
  if (state.list) {
    if (indent >= state.indent && indent <= state.indent + 3) return { close: true, reopen: false }
    if (indent < state.indent) return { close: false, reopen: true }
    return { close: false, reopen: false }
  }
  if (indent <= 3) return { close: true, reopen: false }
  return { close: false, reopen: false }
}

function mathClose(lines: readonly string[], from: number, open: '$$' | '\\['): number {
  for (let i = from + 1; i < lines.length; i += 1) {
    const t = (lines[i] ?? '').trim()
    if (open === '$$') {
      const m = /\$$/.exec(t)
      if (m === null || !t.endsWith('$$') || t.endsWith('$$$')) continue
      let bs = 0
      for (let k = t.length - 3; k >= 0 && t[k] === '\\'; k -= 1) bs += 1
      if (bs % 2 === 0) return i
    } else {
      if (!t.endsWith(']')) continue
      let bs = 0
      for (let k = t.length - 2; k >= 0 && t[k] === '\\'; k -= 1) bs += 1
      if (bs % 2 === 1) return i
    }
  }
  return -1
}
function mathOpen(line: string): '$$' | '\\[' | null {
  if (!/^ {0,3}/.test(line)) return null
  const t = line.trimStart()
  const lead = line.length - t.length
  if (lead > 3) return null
  if (t.startsWith('$$')) {
    const run = /^\$+/.exec(t)?.[0].length ?? 0
    if (run !== 2) return null
    const rest = t.slice(2).trimEnd()
    if (rest === '' || !rest.includes('$$')) return '$$'
    return null
  }
  if (t.startsWith('\\[')) {
    const rest = t.slice(2)
    if (rest.includes('\\]') || rest.includes('\\[')) return null
    return '\\['
  }
  return null
}
function rawHtmlOpen(line: string): RawBlockState | 'closed' | null {
  const lead = leadingString(line)
  if (indentCols(lead) > 3) return null
  const t = line.slice(lead.length)
  if (t.startsWith('<!--')) return t.includes('-->') ? 'closed' : { close: /-->/ }
  if (t.startsWith('<![CDATA[')) return t.includes(']]>') ? 'closed' : { close: /\]\]>/ }
  if (t.startsWith('<?')) return t.includes('?>') ? 'closed' : { close: /\?>/ }
  if (/^<![A-Za-z]/.test(t)) return t.includes('>') ? 'closed' : { close: />/ }
  const m = RAW_TAG.exec(line)
  if (m !== null) {
    const tag = (m[1] ?? '').toLowerCase()
    const same = new RegExp('</' + tag + '\\s*>', 'i').test(t)
    return same ? 'closed' : { close: new RegExp('</' + tag + '\\s*>', 'i') }
  }
  return null
}
function htmlBlockKind(line: string): 'raw' | 'block' | 'single' | null {
  const lead = leadingString(line)
  if (indentCols(lead) > 3) return null
  const t = line.slice(lead.length)
  if (t.startsWith('<!--') || t.startsWith('<![CDATA[') || t.startsWith('<?') || /^<![A-Za-z]/.test(t) || RAW_TAG.test(line)) return 'raw'
  const open = /^<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s|\/?>|$)/.exec(t)
  if (open !== null && BLOCK_TAGS.has((open[1] ?? '').toLowerCase())) return 'block'
  if (/^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>[ \t]*$/.test(t)) return 'single'
  return null
}

function newLists(): number[] { return [] }
function trackList(stack: number[], line: string): number[] {
  const info = listInfo(line)
  if (info === null) return stack
  const next = stack.slice()
  while (next.length > 0 && (next[next.length - 1] ?? 0) > info.lead) next.pop()
  next.push(info.content)
  return next
}
function listContent(stack: readonly number[]): number { return stack[stack.length - 1] ?? 0 }
type BlankAction = 'skip' | 'append' | 'flush'
function planBlank(lines: readonly string[], i: number, cur: readonly string[], listStack: readonly number[], footnote: boolean): { end: number; footnote: boolean; action: BlankAction } {
  let j = i + 1
  while (j < lines.length && isBlank(lines[j] ?? '')) j += 1
  const next = j < lines.length ? (lines[j] ?? '') : null
  if (cur.length === 0) return { end: j, footnote, action: 'skip' }
  let stillFootnote = footnote
  if (footnote) {
    if (next !== null && indentCols(next) >= 4) return { end: j, footnote: true, action: 'append' }
    stillFootnote = false
  }
  const list = listStack.length > 0
  const first = cur.find((l) => !isBlank(l))
  const indentedCode = first !== undefined && indentCols(first) >= 4
  if (next !== null && ((list && (isListLine(next) || indentCols(next) >= 2)) || (indentedCode && indentCols(next) >= 4))) {
    return { end: j, footnote: stillFootnote, action: 'append' }
  }
  return { end: j, footnote: stillFootnote, action: 'flush' }
}

/** Split a body into conservative self-contained segments (see design §5.2/§13.1/§14.1). */
export function scanSegments(body: string): string[] {
  const lines = body.split('\n')
  const out: string[] = []
  let cur: string[] = []
  let listStack: number[] = []
  let fence: FenceState | null = null
  let math: '$$' | '\\[' | null = null
  let raw: RawBlockState | null = null
  let footnote = false
  const flush = (): void => {
    while (cur.length > 0 && isBlank(cur[cur.length - 1] ?? '')) cur.pop()
    if (cur.length > 0) { out.push(cur.join('\n')); cur = [] }
    listStack = newLists(); footnote = false
  }
  const append = (line: string): void => { cur.push(line) }
  const applyList = (line: string): void => { listStack = trackList(listStack, line) }
  const firstNonBlank = (): string | undefined => cur.find((l) => !isBlank(l))
  const paraLike = (): boolean => { const f = firstNonBlank(); return f !== undefined && isParagraphLike(f) }
  const protectedStart = (line: string, at: number): boolean => {
    if (fenceOpen(line) !== null) return true
    const mo = mathOpen(line)
    if (mo !== null && mathClose(lines, at, mo) >= 0) return true
    return rawHtmlOpen(line) !== null
  }
  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    if (fence !== null) {
      const tr = fenceClose(line, fence)
      if (tr.close) { append(line); fence = null } else if (tr.reopen) {
        const op = fenceOpen(line)
        append(line)
        fence = op === null ? { char: fence.char, len: fence.len, indent: 0, list: false } : { char: op.char, len: op.len, indent: op.indent, list: rawListState(listStack, op.indent) }
      } else append(line)
      i += 1; continue
    }
    if (math !== null) {
      append(line)
      if (mathClosingLine(line, math)) math = null
      i += 1; continue
    }
    if (raw !== null) {
      append(line)
      if (raw.close.test(line)) raw = null
      i += 1; continue
    }
    if (isBlank(line)) {
      const plan = planBlank(lines, i, cur, listStack, footnote)
      if (plan.action === 'append') { while (i < plan.end) { append(lines[i] ?? ''); i += 1 }; footnote = plan.footnote; continue }
      footnote = plan.footnote
      if (plan.action === 'flush') flush()
      i = plan.end; continue
    }
    // Non-blank line outside protected states.
    if (footnote) {
      const newDef = /^ {0,3}\[\^[^\]]+\]:/.test(line)
      if (newDef || protectedStart(line, i)) { flush() } else {
        append(line)
        if (isListLine(line)) applyList(line)
        i += 1; continue
      }
    }
    const rawOpen = rawHtmlOpen(line)
    if (rawOpen === 'closed') { append(line); i += 1; continue }
    if (rawOpen !== null) {
      append(line)
      if (!rawOpen.close.test(line)) raw = rawOpen
      i += 1; continue
    }
    const fo = fenceOpen(line)
    if (fo !== null) {
      append(line)
      const lf = listStack.length > 0 && fo.indent > 0 && listContent(listStack) <= fo.indent
      fence = { char: fo.char, len: fo.len, indent: fo.indent, list: lf }
      i += 1; continue
    }
    const mo = mathOpen(line)
    if (mo !== null && mathClose(lines, i, mo) >= 0) {
      append(line); math = mo; i += 1; continue
    }
    const fnDef = /^ {0,3}\[\^[^\]]+\]:/.test(line)
    if (fnDef) { append(line); footnote = true; i += 1; continue }
    if (THEMATIC.test(line)) { append(line); listStack = newLists(); i += 1; continue }
    if (startsSetextUnderline(line) && paraLike()) { append(line); i += 1; continue }
    if (ATX.test(line) || /^ {0,3}>/.test(line) || htmlBlockKind(line) !== null) {
      if (isListLine(line) === false) listStack = newLists()
      append(line)
      if (isListLine(line)) applyList(line)
      i += 1; continue
    }
    append(line)
    if (isListLine(line)) applyList(line)
    i += 1
  }
  if (cur.length > 0 || footnote) flush()
  return out
}
function rawListState(stack: readonly number[], indent: number): boolean {
  return stack.length > 0 && indent > 0 && listContent(stack) <= indent
}
export function mathClosingLine(line: string, open: '$$' | '\\['): boolean {
  const t = line.trimEnd()
  if (open === '$$') {
    if (!t.endsWith('$$') || t.endsWith('$$$')) return false
    let bs = 0
    for (let k = t.length - 3; k >= 0 && t[k] === '\\'; k -= 1) bs += 1
    return bs % 2 === 0
  }
  if (!t.endsWith(']')) return false
  let bs = 0
  for (let k = t.length - 2; k >= 0 && t[k] === '\\'; k -= 1) bs += 1
  return bs % 2 === 1
}

export interface LineFact { readonly kind: 'blank' | 'atx' | 'underline' | 'text' | 'html' | 'protected'; readonly atx?: { readonly level: number; readonly text: string } }
/** Line facts shared by position scanning (and documented for the probe helpers). */
export function lineFacts(segment: string): LineFact[] {
  const lines = segment.split('\n')
  const facts: LineFact[] = []
  let listStack: number[] = newLists()
  let fence: FenceState | null = null
  let math: '$$' | '\\[' | null = null
  let raw: RawBlockState | null = null
  let htmlUntilBlank = false
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (isBlank(line)) { htmlUntilBlank = false; facts.push({ kind: 'blank' }); continue }
    if (fence !== null) {
      const tr = fenceClose(line, fence)
      if (tr.close) fence = null
      else if (tr.reopen) { const op = fenceOpen(line); fence = op === null ? { char: fence.char, len: fence.len, indent: 0, list: false } : { char: op.char, len: op.len, indent: op.indent, list: rawListState(listStack, op.indent) } }
      facts.push({ kind: 'protected' }); continue
    }
    if (math !== null) { if (mathClosingLine(line, math)) math = null; facts.push({ kind: 'protected' }); continue }
    if (raw !== null) { if (raw.close.test(line)) raw = null; facts.push({ kind: 'protected' }); continue }
    if (htmlUntilBlank) { facts.push({ kind: 'html' }); continue }
    const ro = rawHtmlOpen(line)
    if (ro === 'closed') { facts.push({ kind: 'protected' }); continue }
    if (ro !== null) { if (!ro.close.test(line)) raw = ro; facts.push({ kind: 'protected' }); continue }
    const hk = htmlBlockKind(line)
    if (hk === 'block' || hk === 'single') { htmlUntilBlank = true; facts.push({ kind: 'html' }); continue }
    const fo = fenceOpen(line)
    if (fo !== null) { const lf = listStack.length > 0 && fo.indent > 0 && listContent(listStack) <= fo.indent; fence = { char: fo.char, len: fo.len, indent: fo.indent, list: lf }; facts.push({ kind: 'protected' }); continue }
    const mo = mathOpen(line)
    if (mo !== null && mathClose(lines, i, mo) >= 0) { math = mo; facts.push({ kind: 'protected' }); continue }
    if (THEMATIC.test(line)) { listStack = newLists(); facts.push({ kind: 'underline' }); continue }
    if (startsSetextUnderline(line)) { facts.push({ kind: 'underline' }); continue }
    if (ATX.test(line)) {
      const m = /^(#{1,6})(?:[ \t]+(.*))?$/.exec(line)
      const level = (m?.[1] ?? '#').length
      const text = stripHeading(line)
      listStack = newLists()
      facts.push({ kind: 'atx', atx: { level, text } }); continue
    }
    if (isListLine(line)) { listStack = trackList(listStack, line); facts.push({ kind: 'text' }); continue }
    if (/^ {0,3}>/.test(line)) { listStack = newLists(); facts.push({ kind: 'text' }); continue }
    facts.push({ kind: 'text' })
  }
  return facts
}

export function stripHeading(line: string): string {
  let text = line.replace(/^#{1,6}[ \t]*/, '')
  text = text.replace(/[ \t]+#+[ \t]*$/, '')
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  text = text.replace(/`+([^`]*)`+/g, '$1').replace(/\*\*|__|~~/g, '')
  return text.replace(/\s+/g, ' ').trim()
}
function codePointLength(s: string): number { return [...s].length }
function cpSlice(s: string, max: number): string { const arr = [...s]; return arr.length <= max ? s : arr.slice(0, max).join('') }
function clipPath(parts: readonly string[]): string {
  const cleaned = parts.map((p) => cpSlice(p, 120))
  let start = cleaned.length
  let acc = ''
  while (start > 0) {
    const next = cleaned[start - 1] ?? ''
    const candidate = acc === '' ? next : next + ' › ' + acc
    if (codePointLength(candidate) > 240) break
    acc = candidate; start -= 1
  }
  const tail = cleaned.slice(start).reduce((a, b) => a === '' ? b : a + ' › ' + b, '')
  if (acc !== '') {
    if (start === 0) return acc
    const prefixed = '… › ' + acc
    return codePointLength(prefixed) <= 240 ? prefixed : '… › ' + cpSlice(acc, 236)
  }
  return '… › ' + cpSlice(tail, 240 - 3)
}
function isDefinitionLike(line: string): boolean { return /^ {0,3}\[[^\]]+\]:/.test(line) }

/** Derive per-segment positions from the same line facts (no separate HTML/setext parser). */
export function positionsFor(segments: readonly string[]): SegmentPosition[] {
  const stack: Array<{ level: number; text: string }> = []
  let seenContent = false
  const out: SegmentPosition[] = []
  for (const segment of segments) {
    const lines = segment.split('\n')
    const facts = lineFacts(segment)
    const nonblank = facts.map((f, idx) => ({ f, idx })).filter((x) => x.f.kind !== 'blank')
    if (nonblank.length === 0) { out.push({}); continue }
    const atxList = nonblank.filter((x) => x.f.kind === 'atx')
    const headingOnly = atxList.length === nonblank.length
    const entry = stack.map((h) => h.text)
    if (headingOnly) {
      let section: string | undefined
      for (const x of atxList) {
        const a = x.f.atx!
        while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= a.level) stack.pop()
        if (section === undefined) section = stack.length === 0 ? undefined : clipPath(stack.map((h) => h.text))
        stack.push({ level: a.level, text: a.text })
      }
      out.push({ ...(section === undefined ? {} : { section }), heading: true }); continue
    }
    const startsSetext = detectSetext(lines, facts)
    const leadingHeadings = leadingAtx(nonblank)
    let sectionPath: string[] | undefined
    let start: true | undefined
    if (leadingHeadings.length > 0) {
      for (const x of leadingHeadings) {
        const a = x.f.atx!
        while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= a.level) stack.pop()
        stack.push({ level: a.level, text: a.text })
      }
      sectionPath = stack.map((h) => h.text)
    } else {
      sectionPath = entry.length === 0 ? undefined : entry
      if (!seenContent && entry.length === 0 && !startsSetext) start = true
    }
    for (const x of atxList) {
      if (leadingHeadings.includes(x)) continue
      const a = x.f.atx!
      while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= a.level) stack.pop()
      stack.push({ level: a.level, text: a.text })
    }
    seenContent = true
    const section = sectionPath === undefined ? undefined : clipPath(sectionPath)
    out.push({ ...(section === undefined ? {} : { section }), ...(start === undefined ? {} : { start }) })
  }
  return out
}
function leadingAtx(nonblank: ReadonlyArray<{ f: LineFact }>): Array<{ f: LineFact }> {
  const out: Array<{ f: LineFact }> = []
  for (const x of nonblank) { if (x.f.kind !== 'atx') break; out.push(x) }
  return out
}
function detectSetext(lines: readonly string[], facts: readonly LineFact[]): boolean {
  let i = 0
  while (i < facts.length && (facts[i]?.kind === 'blank' || isDefinitionLike(lines[i] ?? ''))) i += 1
  if (i >= facts.length || facts[i]?.kind !== 'text') return false
  if (!isParagraphLike(lines[i] ?? '')) return false
  for (; i < facts.length; i += 1) {
    const kind = facts[i]?.kind
    if (kind === 'underline') {
      const line = lines[i] ?? ''
      if (SETEXT_UNDER.test(line) && (line.trim().startsWith('=') || line.trim().startsWith('-'))) return true
      return false
    }
    if (kind !== 'text') return false
  }
  return false
}
