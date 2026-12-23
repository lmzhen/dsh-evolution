/**
 * Conservative self-contained segmenter + position facts for the change preview.
 * Pure domain code: no Node/IO/platform imports (imports shared only) so the domain DAG stays acyclic.
 * It is deliberately NOT a Markdown parser: blank lines split; protected constructs never split; lists
 * merge across blank lines; headings are never cut out (positions are derived from shared line facts).
 */

interface FenceState { readonly char: '`' | '~'; readonly len: number; readonly indent: number; readonly list: boolean }
interface RawBlockState { readonly close: RegExp }
export interface SegmentPosition { readonly section?: string; readonly start?: true; readonly heading?: true }

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/
const ATX = /^#{1,6}(?:[ \t]|$)/
const LIST_LINE = /^ {0,3}([-+*]|\d+[.)])(?:[ \t]+|$)/
const LIST_MARK = /^([ \t]*)([-+*]|\d+[.)])([ \t]*)(.*)$/
const THEMATIC = /^ {0,3}([-*_])(?: *\1){2,} *$/
const SETEXT_UNDER = /^ {0,3}(=+|-+)\s*$/
const BLOCK_TAGS = new Set('address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link main menu menuitem nav noframes ol optgroup option p param search section summary table tbody td tfoot th thead title tr track ul'.split(' '))
const RAW_TAG = /^ {0,3}<(pre|script|style|textarea)(?:\s|>|$)/i

function indentCols(line: string): number {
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
  const m = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line)
  if (m === null) return null
  const run = m[2] ?? ''
  const info = m[3] ?? ''
  if (run.startsWith('`') && info.includes('`')) return null
  return { char: run[0] as '`' | '~', len: run.length, indent: (m[1] ?? '').length, info }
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

interface MathIndex { readonly dollar: number[]; readonly bracket: number[] }
function buildMathIndex(lines: readonly string[]): MathIndex {
  const n = lines.length
  const dollar = new Array<number>(n + 1).fill(-1); const bracket = new Array<number>(n + 1).fill(-1)
  let d = -1; let b = -1
  for (let i = n - 1; i >= 0; i -= 1) {
    dollar[i] = d; bracket[i] = b
    const line = lines[i] ?? ''
    if (mathClosingLine(line, '$$')) d = i
    if (mathClosingLine(line, '\\[')) b = i
  }
  return { dollar, bracket }
}
/** Nearest legal closing line strictly after `from`, or -1 (precomputed: never rescans to EOF). */
function mathCloseAt(index: MathIndex, from: number, open: '$$' | '\\['): number {
  return (open === '$$' ? index.dollar[from] : index.bracket[from]) ?? -1
}
function mathOpen(line: string): '$$' | '\\[' | null {
  const m = /^( {0,3})(.*)$/.exec(line)
  if (m === null) return null
  const t = m[2] ?? ''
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
    const close = new RegExp('</' + tag + '>', 'i')
    return close.test(t) ? 'closed' : { close }
  }
  return null
}
function isTagNameChar(ch: string | undefined): boolean { return ch !== undefined && /[A-Za-z0-9-]/.test(ch) }
function isSpaceChar(ch: string | undefined): boolean { return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' }
/** CommonMark type-7 candidate: the whole line is one open/close tag; quoted attribute values may contain `>`. */
function isSingleTagLine(t: string): boolean {
  let i = 0
  if (t[i] !== '<') return false
  i += 1
  if (t[i] === '/') {
    i += 1
    while (isTagNameChar(t[i])) i += 1
    while (isSpaceChar(t[i])) i += 1
    return t[i] === '>' && t.slice(i + 1).trim() === ''
  }
  if (!/[A-Za-z]/.test(t[i] ?? '')) return false
  while (isTagNameChar(t[i])) i += 1
  while (i < t.length) {
    if (isSpaceChar(t[i])) { i += 1; continue }
    if (t[i] === '>') return t.slice(i + 1).trim() === ''
    if (t[i] === '/' && t[i + 1] === '>') return t.slice(i + 2).trim() === ''
    const start = i
    while (i < t.length && !/[ \t\n\r=/>]/.test(t[i] ?? '')) i += 1
    if (i === start) return false
    while (isSpaceChar(t[i])) i += 1
    if (t[i] !== '=') continue
    i += 1
    while (isSpaceChar(t[i])) i += 1
    const quote = t[i]
    if (quote === '"' || quote === "'") {
      i += 1
      while (i < t.length && t[i] !== quote) i += 1
      if (i >= t.length) return false
      i += 1
    } else {
      const valueStart = i
      while (i < t.length && !/[ \t\n\r>]/.test(t[i] ?? '')) i += 1
      if (i === valueStart) return false
    }
  }
  return false
}
function htmlBlockKind(line: string): 'raw' | 'block' | 'single' | null {
  const lead = leadingString(line)
  if (indentCols(lead) > 3) return null
  const t = line.slice(lead.length)
  if (t.startsWith('<!--') || t.startsWith('<![CDATA[') || t.startsWith('<?') || /^<![A-Za-z]/.test(t) || RAW_TAG.test(line)) return 'raw'
  const open = /^<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s|\/?>|$)/.exec(t)
  if (open !== null && BLOCK_TAGS.has((open[1] ?? '').toLowerCase())) return 'block'
  if (isSingleTagLine(t)) return 'single'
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
/** Whether an underline line closes a paragraph immediately above it (not a list/quote/code/HTML block). */
function setextPreceding(cur: readonly string[]): boolean {
  const nonblank = cur.filter((l) => !isBlank(l))
  if (nonblank.length === 0) return false
  let priorParagraph = false
  for (let k = 0; k < nonblank.length; k += 1) {
    const line = nonblank[k] ?? ''
    const last = k === nonblank.length - 1
    const strict = isParagraphLike(line)
    const single = htmlBlockKind(line) === 'single'
    if (last) {
      if (strict) return isDefinitionLike(line) ? priorParagraph : true
      return single && priorParagraph
    }
    if (strict && !isDefinitionLike(line)) priorParagraph = true
  }
  return false
}
function htmlBlockStart(line: string, inParagraph: boolean): 'block' | 'inline' | null {
  const hk = htmlBlockKind(line)
  if (hk === 'block' || (hk === 'single' && !inParagraph)) return 'block'
  if (hk === 'single') return 'inline'
  return null
}
function footnoteLine(line: string, at: number, mathIndex: MathIndex): 'flush' | 'math' | 'append' {
  if (/^ {0,3}\[\^[^\]]+\]:/.test(line) || fenceOpen(line) !== null || rawHtmlOpen(line) !== null) return 'flush'
  const mo = mathOpen(line)
  return mo !== null && mathCloseAt(mathIndex, at, mo) >= 0 ? 'math' : 'append'
}

/** Split a body into conservative self-contained segments (see design §5.2/§13.1/§14.1). */
export function scanSegments(body: string): string[] {
  const lines = body.split('\n')
  const mathIndex = buildMathIndex(lines)
  const out: string[] = []
  let cur: string[] = []
  let listStack: number[] = []
  let fence: FenceState | null = null
  let math: '$$' | '\\[' | null = null
  let raw: RawBlockState | null = null
  let footnote = false
  let inParagraph = false
  let htmlUntilBlank = false
  const flush = (): void => {
    while (cur.length > 0 && isBlank(cur[cur.length - 1] ?? '')) cur.pop()
    if (cur.length > 0) { out.push(cur.join('\n')); cur = [] }
    listStack = newLists(); footnote = false; inParagraph = false; htmlUntilBlank = false
  }
  const append = (line: string): void => { cur.push(line) }
  const applyList = (line: string): void => { listStack = trackList(listStack, line) }
  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    if (htmlUntilBlank) {
      if (!isBlank(line)) { append(line); i += 1; continue }
      htmlUntilBlank = false
    }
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
      if (plan.action === 'append') { while (i < plan.end) { append(lines[i] ?? ''); i += 1 }; footnote = plan.footnote; inParagraph = false; continue }
      footnote = plan.footnote
      if (plan.action === 'flush') flush()
      i = plan.end; continue
    }
    if (footnote) {
      const step = footnoteLine(line, i, mathIndex)
      if (step !== 'flush') {
        append(line)
        if (step === 'math') math = mathOpen(line)
        else if (isListLine(line)) applyList(line)
        i += 1; continue
      }
      flush()
    }
    const rawOpen = rawHtmlOpen(line)
    if (rawOpen === 'closed' || rawOpen !== null) {
      if (rawOpen === 'closed' || !rawOpen.close.test(line)) raw = rawOpen === 'closed' ? null : rawOpen
      if (indentCols(leadingString(line)) === 0) listStack = newLists()
      inParagraph = false; append(line); i += 1; continue
    }
    const fo = fenceOpen(line)
    if (fo !== null) {
      append(line)
      const lf = listStack.length > 0 && fo.indent > 0 && listContent(listStack) <= fo.indent
      fence = { char: fo.char, len: fo.len, indent: fo.indent, list: lf }
      inParagraph = false; i += 1; continue
    }
    const mo = mathOpen(line)
    if (mo !== null && mathCloseAt(mathIndex, i, mo) >= 0) {
      append(line); math = mo; inParagraph = false; i += 1; continue
    }
    const fnDef = /^ {0,3}\[\^[^\]]+\]:/.test(line)
    if (fnDef) { append(line); footnote = true; inParagraph = true; i += 1; continue }
    const htmlKind = htmlBlockStart(line, inParagraph)
    if (htmlKind === 'block') { append(line); listStack = newLists(); inParagraph = false; htmlUntilBlank = true; i += 1; continue }
    if (htmlKind === 'inline') { append(line); i += 1; continue }
    if (THEMATIC.test(line)) { append(line); listStack = newLists(); inParagraph = false; i += 1; continue }
    if (startsSetextUnderline(line) && setextPreceding(cur)) { append(line); inParagraph = false; i += 1; continue }
    if (ATX.test(line) || /^ {0,3}>/.test(line)) {
      append(line); listStack = newLists(); inParagraph = /^ {0,3}>/.test(line); i += 1; continue
    }
    append(line)
    if (isListLine(line)) applyList(line)
    inParagraph = true
    i += 1
  }
  if (cur.length > 0 || footnote) flush()
  return out
}
function rawListState(stack: readonly number[], indent: number): boolean {
  return stack.length > 0 && indent > 0 && listContent(stack) <= indent
}
function mathClosingLine(line: string, open: '$$' | '\\['): boolean {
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

interface LineFact { readonly kind: 'blank' | 'atx' | 'underline' | 'text' | 'html' | 'protected'; readonly atx?: { readonly level: number; readonly text: string } }
/** Line facts for positions: fence/math/raw/type-7/footnote aware, with one O(n) math-close index per segment. */
function lineFacts(segment: string): LineFact[] {
  const lines = segment.split('\n')
  const mathIndex = buildMathIndex(lines)
  const facts: LineFact[] = []
  let listStack: number[] = newLists()
  let fence: FenceState | null = null
  let math: '$$' | '\\[' | null = null
  let raw: RawBlockState | null = null
  let htmlUntilBlank = false; let inParagraph = false
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (isBlank(line)) { htmlUntilBlank = false; inParagraph = false; facts.push({ kind: 'blank' }); continue }
    if (htmlUntilBlank) { facts.push({ kind: 'html' }); continue }
    if (fence !== null) {
      const tr = fenceClose(line, fence)
      if (tr.close) fence = null
      else if (tr.reopen) { const op = fenceOpen(line); fence = op === null ? { char: fence.char, len: fence.len, indent: 0, list: false } : { char: op.char, len: op.len, indent: op.indent, list: rawListState(listStack, op.indent) } }
      facts.push({ kind: 'protected' }); continue
    }
    if (math !== null) { if (mathClosingLine(line, math)) math = null; facts.push({ kind: 'protected' }); continue }
    if (raw !== null) { if (raw.close.test(line)) raw = null; facts.push({ kind: 'protected' }); continue }
    const ro = rawHtmlOpen(line)
    if (ro === 'closed') { inParagraph = false; facts.push({ kind: 'protected' }); continue }
    if (ro !== null) { inParagraph = false; if (!ro.close.test(line)) raw = ro; facts.push({ kind: 'protected' }); continue }
    const hk = htmlBlockKind(line)
    if (hk === 'block' || (hk === 'single' && !inParagraph)) { htmlUntilBlank = true; inParagraph = false; facts.push({ kind: 'html' }); continue }
    if (hk === 'single') { facts.push({ kind: 'text' }); continue }
    const fo = fenceOpen(line)
    if (fo !== null) { const lf = listStack.length > 0 && fo.indent > 0 && listContent(listStack) <= fo.indent; fence = { char: fo.char, len: fo.len, indent: fo.indent, list: lf }; inParagraph = false; facts.push({ kind: 'protected' }); continue }
    const mo = mathOpen(line)
    if (mo !== null && mathCloseAt(mathIndex, i, mo) >= 0) { math = mo; inParagraph = false; facts.push({ kind: 'protected' }); continue }
    if (THEMATIC.test(line)) { listStack = newLists(); inParagraph = false; facts.push({ kind: 'underline' }); continue }
    if (startsSetextUnderline(line)) { inParagraph = false; facts.push({ kind: 'underline' }); continue }
    if (ATX.test(line)) {
      const m = /^(#{1,6})(?:[ \t]+(.*))?$/.exec(line)
      listStack = newLists(); inParagraph = false
      facts.push({ kind: 'atx', atx: { level: (m?.[1] ?? '#').length, text: stripHeading(line) } }); continue
    }
    if (isListLine(line)) { listStack = trackList(listStack, line); inParagraph = true; facts.push({ kind: 'text' }); continue }
    if (/^ {0,3}>/.test(line)) { listStack = newLists(); inParagraph = true; facts.push({ kind: 'text' }); continue }
    facts.push({ kind: 'text' }); inParagraph = true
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
  const cleaned = parts.filter((p) => p !== '').map((p) => codePointLength(p) <= 120 ? p : cpSlice(p, 119) + '…')
  if (cleaned.length === 0) return ''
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
  return tail === '' ? '' : '… › ' + cpSlice(tail, 240 - 3)
}
function isDefinitionLike(line: string): boolean { return /^ {0,3}\[(?!\^)[^\]]+\]:[ \t]*\S/.test(line) }
function sectionOf(parts: readonly string[]): string | undefined { const text = clipPath(parts); return text === '' ? undefined : text }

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
    const atxAll = nonblank.filter((x) => x.f.kind === 'atx')
    const headingOnly = atxAll.length === nonblank.length
    const atxList = atxAll.filter((x) => (x.f.atx?.text ?? '') !== '')
    const entry = stack.map((h) => h.text)
    if (headingOnly) {
      let section: string | undefined
      for (const x of atxList) {
        const a = x.f.atx!
        while (stack.length > 0 && (stack[stack.length - 1]?.level ?? 0) >= a.level) stack.pop()
        if (section === undefined) section = stack.length === 0 ? undefined : sectionOf(stack.map((h) => h.text))
        stack.push({ level: a.level, text: a.text })
      }
      out.push({ ...(section === undefined ? {} : { section }), heading: true }); continue
    }
    const startsSetext = detectSetext(lines, facts)
    const leadingHeadings = leadingAtx(nonblank).filter((x) => (x.f.atx?.text ?? '') !== '')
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
    const section = sectionPath === undefined ? undefined : sectionOf(sectionPath)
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
  const first = lines[i] ?? ''
  if (/^ {0,3}\[\^[^\]]+\]:/.test(first) || !isParagraphLike(first) || htmlBlockKind(first) === 'single') return false
  for (; i < facts.length; i += 1) {
    const kind = facts[i]?.kind
    if (kind === 'underline') {
      const line = lines[i] ?? ''
      if (SETEXT_UNDER.test(line) && (line.trim().startsWith('=') || line.trim().startsWith('-'))) return true
      return false
    }
    if (kind !== 'text') return false
    const line = lines[i] ?? ''
    if (!isParagraphLike(line) && htmlBlockKind(line) !== 'single') return false
  }
  return false
}
