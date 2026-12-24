/* Spike-only experiment: render old/new documents with the platform MarkdownText, snapshot the
 * rendered DOM as blocks, diff it, and build a static in-place diff view by cloning platform DOM.
 * Not part of the published plugin. No Markdown grammar lives here; the platform renderer is the parser. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useT } from '../runtime.tsx'
import { useQuery } from '../hooks.tsx'
import { q } from '../../core/queries.ts'
import { FailureBlock } from '../StateBlocks.tsx'
import { MarkdownDocument } from '../../ui/markdown/MarkdownDocument.tsx'
import { buildMarkdownLabels } from '../../ui/markdown/reading.ts'

export type Status = 'unchanged' | 'added' | 'removed' | 'modified' | 'moved'
export interface BlockSnap { readonly el: Element | null; readonly rawNode?: Node | null; readonly kind: string; readonly text: string; readonly sig: string; readonly rawText: string; readonly rawNodes: Text[] }
export interface StatusInfo { readonly status: Status; readonly oldIndex?: number }
export interface Ghosts { readonly before: Map<number, number[]> }
export interface DiffResult { readonly infos: StatusInfo[]; readonly ghosts: Ghosts; readonly reordered: boolean; readonly removed: number }

const SKIP_CLASS = new Set(['katex-mathml', 'sr-only'])
export function norm(s: string): string { return s.replace(/\s+/g, ' ').trim() }
function excluded(el: Element): boolean {
  const tag = el.tagName
  if (tag === 'BUTTON' || tag === 'SVG' || tag === 'STYLE' || tag === 'SCRIPT') return true
  if (el.hasAttribute('data-code-block-banner')) return true
  for (const c of Array.from(el.classList)) if (SKIP_CLASS.has(c)) return true
  return false
}
function collectRuns(el: Element): { text: string; nodes: Text[] } {
  let text = ''
  const nodes: Text[] = []
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      const t = node as Text
      const v = t.data
      if (v.length > 0) { nodes.push(t); text += v }
      return
    }
    if (node.nodeType !== 1) return
    const e = node as Element
    if (excluded(e)) return
    for (const child of Array.from(e.childNodes)) walk(child)
  }
  walk(el)
  return { text, nodes }
}
function codeText(el: Element): string {
  const code = el.querySelector('pre code')
  return code ? (code.textContent ?? '') : (el.textContent ?? '')
}
function mathText(el: Element): string {
  const html = el.querySelector('.katex-html')
  if (html) return html.textContent ?? ''
  return el.textContent ?? ''
}
function blockText(el: Element, kind: string): string {
  if (kind === 'code') return norm(codeText(el))
  if (kind === 'math') return norm(mathText(el))
  return norm(collectRuns(el).text)
}
function blockKind(el: Element): string {
  const tag = el.tagName.toLowerCase()
  if (/^h[1-6]$/.test(tag)) return tag
  if (el.classList.contains('md-code-block') || tag === 'pre') return 'code'
  if (el.classList.contains('tableScroll') || tag === 'table' || (tag === 'div' && el.querySelector(':scope > table') !== null)) return 'table'
  if (el.classList.contains('katex-display')) return 'math'
  if (tag === 'section' && el.hasAttribute('data-footnotes')) return 'footnotes'
  return tag
}
function structSig(el: Element, kind: string): string {
  if (kind === 'code') {
    const lang = (el.querySelector('[data-code-block-banner]')?.textContent ?? '').trim().split(/\s+/)[0] ?? ''
    return 'code:' + lang + '|' + norm(codeText(el))
  }
  if (kind === 'math') return 'math:' + norm(mathText(el))
  if (kind === 'footnotes') return 'footnotes:' + norm(collectRuns(el).text)
  const parts: string[] = []
  const walk = (node: Node): void => {
    if (node.nodeType === 3) { parts.push((node.textContent ?? '')); return }
    if (node.nodeType !== 1) return
    const e = node as Element
    if (excluded(e)) return
    const tag = e.tagName.toLowerCase()
    let attrs = ''
    if (tag === 'a') attrs = ':' + (e.getAttribute('href') ?? '')
    else if (tag === 'img') attrs = ':' + (e.getAttribute('src') ?? '') + ':' + (e.getAttribute('alt') ?? '')
    else if (tag === 'input') attrs = ':checkbox:' + String((e as HTMLInputElement).checked) + ':' + (e.getAttribute('type') ?? '')
    else if (tag === 'ol') attrs = ':start=' + (e.getAttribute('start') ?? '1')
    else if (tag === 'td' || tag === 'th') attrs = ':' + (e.getAttribute('align') ?? '') + ':' + (e.getAttribute('style') ?? '')
    parts.push('<' + tag + attrs + '>')
    for (const child of Array.from(e.childNodes)) walk(child)
    parts.push('</' + tag + '>')
  }
  walk(el)
  return norm(parts.join('')).slice(0, 4000)
}
export function snapshot(root: Element): BlockSnap[] {
  const out: BlockSnap[] = []
  for (const node of Array.from(root.childNodes)) {
    if (node.nodeType === 1) {
      const el = node as Element
      const kind = blockKind(el)
      const runs = kind === 'code' || kind === 'math' ? { text: '', nodes: [] } : collectRuns(el)
      const rawText = kind === 'code' ? codeText(el) : kind === 'math' ? mathText(el) : runs.text
      const text = blockText(el, kind)
      out.push({ el, rawNode: null, kind, text, sig: kind + '|' + text + '|' + structSig(el, kind), rawText, rawNodes: runs.nodes })
    } else if (node.nodeType === 3 && (node.textContent ?? '').trim() !== '') {
      const text = norm(node.textContent ?? '')
      out.push({ el: null, rawNode: node, kind: 'text', text, sig: 'text|' + text, rawText: node.textContent ?? '', rawNodes: [] })
    }
  }
  return out
}
function bigrams(text: string): Set<string> {
  const chars = [...text]
  const out = new Set<string>()
  for (let i = 0; i + 1 < chars.length; i += 1) out.add((chars[i] ?? '') + (chars[i + 1] ?? ''))
  return out
}
function similarity(a: string, b: string): number {
  if (a === b) return 1
  const ga = bigrams(a); const gb = bigrams(b)
  if (ga.size === 0 || gb.size === 0) return 0
  let common = 0
  for (const g of ga) if (gb.has(g)) common += 1
  return (2 * common) / (ga.size + gb.size)
}
function lcsAnchors(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const n = a.length; const m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) dp[i]![j] = a[i] === b[j] ? 1 + (dp[i + 1]![j + 1] ?? 0) : Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0)
  const out: Array<[number, number]> = []
  let i = 0; let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push([i, j]); i += 1; j += 1 } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) i += 1
    else j += 1
  }
  return out
}
export function diffSnapshots(oldB: readonly BlockSnap[], newB: readonly BlockSnap[]): DiffResult {
  const anchors = lcsAnchors(oldB.map((b) => b.sig), newB.map((b) => b.sig))
  const infos: StatusInfo[] = newB.map(() => ({ status: 'unchanged' }))
  const removedSet = new Set<number>()
  const oldBySig = new Map<string, number[]>(); const newBySig = new Map<string, number[]>()
  for (let i = 0; i < oldB.length; i += 1) { const k = oldB[i]!.sig; oldBySig.set(k, [...(oldBySig.get(k) ?? []), i]) }
  for (let j = 0; j < newB.length; j += 1) { const k = newB[j]!.sig; newBySig.set(k, [...(newBySig.get(k) ?? []), j]) }
  const anchorOld = new Map<number, number>(); const anchorNew = new Map<number, number>()
  for (const [oi, nj] of anchors) { anchorOld.set(oi, nj); anchorNew.set(nj, oi) }
  const oldMoved = new Set<number>(); const newMoved = new Set<number>()
  for (const [sig, olds] of oldBySig) {
    const news = newBySig.get(sig); if (!news) continue
    let oi = 0; let nj = 0
    // consume non-anchor occurrences in order
    for (const o of olds) {
      if (anchorOld.has(o)) continue
      while (nj < news.length && anchorNew.has(news[nj]!)) nj += 1
      if (nj < news.length) { oldMoved.add(o); newMoved.add(news[nj]!); nj += 1 }
      oi += 1
    }
  }
  for (const nj of newMoved) infos[nj] = { status: 'moved' }
  const pairs = new Map<number, number>() // new -> old
  const matchedOld = new Set<number>()
  const marks: Array<[number, number]> = [[-1, -1], ...anchors, [oldB.length, newB.length]]
  const ghosts: Map<number, number[]> = new Map()
  for (let k = 0; k + 1 < marks.length; k += 1) {
    const a = marks[k]!; const b = marks[k + 1]!
    const gapOld: number[] = []; const gapNew: number[] = []
    for (let i = a[0] + 1; i < b[0]; i += 1) if (!oldMoved.has(i)) gapOld.push(i)
    for (let j = a[1] + 1; j < b[1]; j += 1) if (!newMoved.has(j)) gapNew.push(j)
    const remOld: number[] = []
    if (gapOld.length === 1 && gapNew.length === 1 && oldB[gapOld[0]!]!.kind === newB[gapNew[0]!]!.kind && (oldB[gapOld[0]!]!.kind !== 'footnotes')) {
      pairs.set(gapNew[0]!, gapOld[0]!); matchedOld.add(gapOld[0]!); infos[gapNew[0]!] = { status: 'modified', oldIndex: gapOld[0]! }
    } else {
      // greedy similarity pairing inside the gap (same kind, sim >= 0.2; pure attribute/text-empty pairs allowed)
      const usedOld = new Set<number>()
      for (const nj of gapNew) {
        let best = -1; let bestSim = 0.2
        for (const oi of gapOld) {
          if (usedOld.has(oi) || matchedOld.has(oi) || oldB[oi]!.kind !== newB[nj]!.kind) continue
          const sim = similarity(oldB[oi]!.text, newB[nj]!.text)
          if (sim >= bestSim) { bestSim = sim; best = oi }
        }
        if (best >= 0) { usedOld.add(best); matchedOld.add(best); pairs.set(nj, best); infos[nj] = { status: 'modified', oldIndex: best } } else { infos[nj] = { status: 'added' } }
      }
    }
    for (const oi of gapOld) if (!matchedOld.has(oi) && !oldMoved.has(oi)) remOld.push(oi)
    for (const nj of gapNew) if (infos[nj]!.status === 'unchanged') infos[nj] = { status: 'added' }
    if (remOld.length > 0) {
      const key = b[1] === newB.length && b[0] === oldB.length ? newB.length : b[1]
      const list = [...(ghosts.get(key) ?? []), ...remOld]
      ghosts.set(key, list)
      for (const oi of remOld) removedSet.add(oi)
    }
  }
  return { infos, ghosts: { before: ghosts }, reordered: oldMoved.size > 0, removed: removedSet.size }
}
function lcsOps(a: readonly string[], b: readonly string[]): Array<{ t: 'eq' | 'del' | 'ins'; text: string }> {
  const n = a.length; const m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) dp[i]![j] = a[i] === b[j] ? 1 + (dp[i + 1]![j + 1] ?? 0) : Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0)
  const ops: Array<{ t: 'eq' | 'del' | 'ins'; text: string }> = []
  const push = (t: 'eq' | 'del' | 'ins', ch: string): void => {
    const last = ops[ops.length - 1]
    if (last !== undefined && last.t === t) {
      ops[ops.length - 1] = { t, text: last.text + ch }
    } else {
      ops.push({ t, text: ch })
    }
  }
  let i = 0; let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { push('eq', a[i]!); i += 1; j += 1 } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) { push('del', a[i]!); i += 1 } else { push('ins', b[j]!); j += 1 }
  }
  while (i < n) { push('del', a[i]!); i += 1 }
  while (j < m) { push('ins', b[j]!); j += 1 }
  return ops
}
export function applyInline(clone: HTMLElement, oldRaw: string, newRaw: string): { applied: boolean; changed: boolean } {
  const runs = collectRuns(clone)
  if (runs.nodes.length !== 1 || runs.text !== newRaw) return { applied: false, changed: false }
  const a = [...oldRaw]
  const b = [...newRaw]
  // Trim the common prefix/suffix in O(n) first: large blocks that only changed at the edges
  // (e.g. a 7k-char paragraph with its final character edited) stay inline instead of duplicating.
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1 }
  const midA = a.slice(start, endA)
  const midB = b.slice(start, endB)
  if (midA.length * midB.length > 160_000) return { applied: false, changed: false }
  const ops: Array<{ t: 'eq' | 'del' | 'ins'; text: string }> = []
  if (start > 0) ops.push({ t: 'eq', text: a.slice(0, start).join('') })
  ops.push(...lcsOps(midA, midB))
  if (endA < a.length) ops.push({ t: 'eq', text: a.slice(endA).join('') })
  const changed = ops.some((o) => o.t !== 'eq')
  if (!changed) return { applied: false, changed: false }
  const node = runs.nodes[0]!
  const frag = document.createDocumentFragment()
  for (const op of ops) {
    if (op.t === 'del') { const d = document.createElement('del'); d.className = 'evo-dom-del'; d.textContent = op.text; frag.appendChild(d) }
    else if (op.t === 'ins') { const ins = document.createElement('ins'); ins.className = 'evo-dom-ins'; ins.textContent = op.text; frag.appendChild(ins) }
    else frag.appendChild(document.createTextNode(op.text))
  }
  node.replaceWith(frag)
  return { applied: true, changed: true }
}
function childUnits(el: Element): Element[] {
  if (el.tagName === 'UL' || el.tagName === 'OL') return Array.from(el.children).filter((c) => c.tagName === 'LI')
  const table = el.tagName === 'TABLE' ? el : el.querySelector(':scope > table, table')
  if (table) {
    const rows = Array.from(table.querySelectorAll('tbody > tr, thead > tr, tr'))
    return rows.filter((r, i) => rows.indexOf(r) === i)
  }
  return []
}
export function markChildren(oldEl: Element, newEl: Element, diag: { childGhosts: number; childModified: number; childAdded: number; childRemoved: number; childAttr: number }): void {
  const oldUnits = childUnits(oldEl); const newUnits = childUnits(newEl)
  if (oldUnits.length === 0 || newUnits.length === 0) return
  const unitSig = (u: Element): string => structSig(u, u.tagName === 'TR' ? 'table' : 'li')
  const unitText = (u: Element): string => norm(u.textContent ?? '')
  const oldKeys = oldUnits.map(unitSig)
  const newKeys = newUnits.map(unitSig)
  const anchors = lcsAnchors(oldKeys, newKeys)
  const anchorOld = new Map<number, number>(); const anchorNew = new Map<number, number>()
  for (const [oi, nj] of anchors) { anchorOld.set(oi, nj); anchorNew.set(nj, oi) }
  const marks: Array<[number, number]> = [[-1, -1], ...anchors, [oldUnits.length, newUnits.length]]
  for (let k = 0; k + 1 < marks.length; k += 1) {
    const a = marks[k]!; const b = marks[k + 1]!
    const go: number[] = []; const gn: number[] = []
    for (let i = a[0] + 1; i < b[0]; i += 1) go.push(i)
    for (let j = a[1] + 1; j < b[1]; j += 1) gn.push(j)
    if (go.length === 0 && gn.length === 0) continue
    // pair by index for small gaps; mark new changed / added; ghost old removed/changed before matching new
    const usedOld = new Set<number>()
    for (const nj of gn) {
      let best = -1; let bestSim = 0.2
      for (const oi of go) { if (usedOld.has(oi)) continue; const sim = similarity(unitText(oldUnits[oi]!), unitText(newUnits[nj]!)); if (sim >= bestSim) { bestSim = sim; best = oi } }
      const nn = newUnits[nj]!
      if (best >= 0) {
        usedOld.add(best); nn.classList.add('evo-dom-child-modified'); diag.childModified += 1
        if (unitText(oldUnits[best]!) === unitText(newUnits[nj]!)) {
          diag.childAttr += 1
          nn.classList.add('evo-dom-child-attr')
          const note = document.createElement('span'); note.className = 'evo-dom-struct-note'; note.textContent = '属性变化'
          const host = nn.tagName === 'TR' ? (nn.querySelector('td, th') ?? nn) : nn
          host.insertBefore(note, host.firstChild)
        }
        const ghost = oldUnits[best]!.cloneNode(true) as Element; ghost.classList.add('evo-dom-removed', 'evo-dom-child-removed'); nn.parentElement?.insertBefore(ghost, nn); diag.childGhosts += 1
      } else { nn.classList.add('evo-dom-child-added'); diag.childAdded += 1 }
    }
    for (const oi of go) if (!usedOld.has(oi)) {
      const ghost = oldUnits[oi]!.cloneNode(true) as Element; ghost.classList.add('evo-dom-removed', 'evo-dom-child-removed')
      const ref = b[1] < newUnits.length ? newUnits[b[1]]! : null
      ref?.parentElement?.insertBefore(ghost, ref) ?? newUnits[newUnits.length - 1]?.parentElement?.appendChild(ghost)
      diag.childRemoved += 1; diag.childGhosts += 1
    }
  }
}
export function hasReactProps(el: Element): boolean { return Object.keys(el).some((k) => k.startsWith('__reactProps$') || k.startsWith('__reactFiber$')) }
export const SPIKE_CSS = `
.evo-dom-diff { position: relative; }
.evo-dom-bar { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin: 0 0 8px; font-size: 12.5px; color: var(--evo-ink-2); }
.evo-dom-bar button { font: inherit; padding: 3px 9px; border-radius: 6px; border: 1px solid #c9ced8; background: #fff; cursor: pointer; }
.evo-dom-chip { display:inline-block; padding:1px 7px; border-radius:999px; font-size:11.5px; font-weight:600; }
.evo-dom-added { background: rgba(46, 160, 67, .10); border-left: 3px solid #2da44e; padding-left: 10px; }
.evo-dom-modified { background: rgba(210, 153, 34, .10); border-left: 3px solid #bf8700; padding-left: 10px; }
.evo-dom-removed { background: rgba(207, 34, 46, .08); border-left: 3px solid #cf222e; padding-left: 10px; opacity: .88; }
.evo-dom-old-ghost { margin-bottom: 4px; }
.evo-dom-moved { background: rgba(130, 80, 223, .07); border-left: 3px solid #8250df; padding-left: 10px; }
.evo-dom-ins { background: rgba(46, 160, 67, .18); text-decoration: none; border-radius: 2px; }
.evo-dom-del { background: rgba(207, 34, 46, .14); text-decoration: line-through; border-radius: 2px; }
.evo-dom-child-modified { background: rgba(210, 153, 34, .12); }
.evo-dom-child-attr { outline: 1px solid rgba(130, 80, 223, .45); outline-offset: -1px; }
.evo-dom-container-modified { }
.evo-dom-child-added { background: rgba(46, 160, 67, .12); }
.evo-dom-child-removed { opacity: .75; text-decoration: line-through; }
.evo-dom-struct-note { display:inline-block; margin-right:6px; padding:0 6px; border-radius:4px; background:#8250df; color:#fff; font-size:11px; font-weight:600; vertical-align: middle; }
.evo-dom-hidden { display: none; }
.evo-dom-meta { margin: 0 0 6px; font-size: 12px; color: var(--evo-ink-3); }
`
export function DomDiffSpike(props: { readonly name: string; readonly v: number; readonly against: number }): ReactNode {
  const t = useT()
  const labels = useMemo(() => buildMarkdownLabels(t), [t])
  const oldQ = useQuery(q.skillBody, { name: props.name, v: props.against })
  const newQ = useQuery(q.skillBody, { name: props.name, v: props.v })
  const oldBody = oldQ.snapshot.data
  const newBody = newQ.snapshot.data
  const stageRef = useRef<HTMLDivElement>(null)
  const staticRef = useRef<HTMLDivElement>(null)
  const diagRef = useRef<Record<string, unknown> | null>(null)
  const [prepared, setPrepared] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const oldText = oldBody?.display ?? ''
  const newText = newBody?.display ?? ''
  const ready = oldBody !== undefined && newBody !== undefined
  useEffect(() => {
    if (!ready) return
    let cancelled = false
    const run = async (): Promise<void> => {
      const t0 = performance.now()
      const stage = stageRef.current
      const staticBox = staticRef.current
      if (!stage || !staticBox) return
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
      const scrollers = Array.from(stage.querySelectorAll<HTMLElement>('[data-dom-stage-scroll]'))
      const stagingRoots = scrollers.map((s) => s.querySelector('.evo-md')?.firstElementChild ?? null)
      const codeDiag = (): Array<{ kind: string; shiki: boolean; lines: number }> => scrollers.flatMap((s) => Array.from(s.querySelectorAll<HTMLElement>('.md-code-block')).map((c) => ({ kind: 'code', shiki: c.querySelector('pre.shiki') !== null, lines: c.querySelectorAll('.shiki .line, pre code .line').length })))
      const beforeScroll = codeDiag()
      // Scroll each in-viewport (opacity 0) staging scroller to activate viewport-gated highlighting and lazy grammars.
      const scrollStart = performance.now()
      if (beforeScroll.some((c) => !c.shiki)) {
        for (const s of scrollers) {
          s.scrollTop = 0
          const step = Math.max(200, Math.floor(s.clientHeight * 0.7))
          for (let y = 0; y <= s.scrollHeight + step; y += step) { s.scrollTop = y; await new Promise<void>((r) => setTimeout(r, 140)) }
        }
        // wait for lazy grammars / Shiki to settle (up to 4s)
        for (let tries = 0; tries < 40; tries += 1) {
          const now = codeDiag()
          if (now.every((c) => c.shiki)) break
          await new Promise<void>((r) => setTimeout(r, 100))
        }
      }
      const afterScroll = codeDiag()
      const scrollMs = Math.round(performance.now() - scrollStart)
      const oldRoot = stagingRoots[0]; const newRoot = stagingRoots[1]
      if (!oldRoot || !newRoot) return
      const snapStart = performance.now()
      const oldSnaps = snapshot(oldRoot); const newSnaps = snapshot(newRoot)
      const snapshotMs = Math.round(performance.now() - snapStart)
      const diffStart = performance.now()
      const result = diffSnapshots(oldSnaps, newSnaps)
      const diffMs = Math.round(performance.now() - diffStart)
      const buildStart = performance.now()
      // heading outline/context
      const headingPath: string[][] = []
      const contextHeadings: number[][] = []
      const stack: Array<{ level: number; text: string; index: number }> = []
      let seenContent = false
      newSnaps.forEach((b, i) => {
        const m = /^h([1-6])$/.exec(b.kind)
        if (m) {
          const level = Number(m[1])
          while (stack.length > 0 && stack[stack.length - 1]!.level >= level) stack.pop()
          contextHeadings[i] = stack.map((s) => s.index)
          headingPath[i] = stack.map((s) => s.text)
          stack.push({ level, text: b.text, index: i })
        } else {
          contextHeadings[i] = stack.map((s) => s.index)
          headingPath[i] = stack.map((s) => s.text)
          seenContent = true
        }
      })
      void seenContent
      // build static view
      const outRoot = newRoot.cloneNode(false) as HTMLElement
      const diag = { childGhosts: 0, childModified: 0, childAdded: 0, childRemoved: 0, childAttr: 0 }
      const contextShow = new Set<number>()
      const counts = { added: 0, modified: 0, removed: 0, moved: 0, unchanged: 0 }
      let inlineApplied = 0; let attrOnly = 0; let oldGhosts = 0; let clonedButtons = 0; let reactBoundCloned = 0
      const sections: string[] = []
      result.infos.forEach((info, i) => {
        counts[info.status] += 1
        if (info.status !== 'unchanged') for (const h of contextHeadings[i] ?? []) contextShow.add(h)
        if (info.status === 'modified' || info.status === 'added' || info.status === 'moved') {
          const sec = (headingPath[i] ?? []).join(' › ')
          if (sec !== '' && !sections.includes(sec)) sections.push(sec)
        }
      })
      counts.removed = result.removed
      const makeClone = (src: Element | null, _kind: string, text: string): HTMLElement => {
        if (src) {
          const c = src.cloneNode(true) as HTMLElement
          for (const b of Array.from(c.querySelectorAll('button'))) { clonedButtons += 1; if (hasReactProps(b)) reactBoundCloned += 1 }
          return c
        }
        const p = document.createElement('p'); p.textContent = text; return p
      }
      const addClass = (el: HTMLElement, ...cls: string[]): void => { for (const c of cls) el.classList.add(c) }
      const appendGhosts = (key: number): void => {
        for (const oi of result.ghosts.before.get(key) ?? []) {
          const ob = oldSnaps[oi]!
          const ghost = makeClone(ob.el, ob.kind, ob.text)
          addClass(ghost, 'evo-dom-removed', 'evo-dom-old-ghost')
          ghost.setAttribute('data-evo-ghost', 'removed')
          outRoot.appendChild(ghost); oldGhosts += 1
        }
      }
      result.infos.forEach((info, i) => {
        appendGhosts(i)
        const nb = newSnaps[i]!
        const clone = makeClone(nb.el, nb.kind, nb.text)
        let show = true
        if (info.status === 'unchanged') {
          show = contextShow.has(i) || nb.kind === 'footnotes'
          addClass(clone, 'evo-dom-unchanged')
          if (!show) addClass(clone, 'evo-dom-hidden')
        } else if (info.status === 'added') addClass(clone, 'evo-dom-added')
        else if (info.status === 'moved') addClass(clone, 'evo-dom-moved')
        else if (info.status === 'modified') {
          const ob = oldSnaps[info.oldIndex ?? -1]!
          if (nb.kind === 'p' || /^h[1-6]$/.test(nb.kind)) {
            addClass(clone, 'evo-dom-modified')
            const inline = nb.kind === 'p' || /^h[1-6]$/.test(nb.kind) ? applyInline(clone, ob.rawText, nb.rawText) : { applied: false, changed: false }
            if (inline.applied) { inlineApplied += 1; clone.setAttribute('data-evo-inline', '1') } else {
              const hasTextChange = norm(ob.rawText) !== norm(nb.rawText)
              if (!hasTextChange) {
                attrOnly += 1
                addClass(clone, 'evo-dom-attr-changed'); clone.setAttribute('data-evo-structure', '1')
                const note = document.createElement('span'); note.className = 'evo-dom-struct-note'; note.textContent = '属性/结构变化'; note.title = '渲染文本相同，但属性或内联结构不同（如链接 href、勾选框、加粗位置）'
                clone.insertBefore(note, clone.firstChild)
              } else {
                const ghost = makeClone(ob.el, ob.kind, ob.text); addClass(ghost, 'evo-dom-removed', 'evo-dom-old-ghost'); ghost.setAttribute('data-evo-ghost', 'modified-old'); outRoot.appendChild(ghost); oldGhosts += 1
              }
            }
          } else if (['ul', 'ol', 'table'].includes(nb.kind)) {
            const before = { g: diag.childGhosts, m: diag.childModified, a: diag.childAdded, r: diag.childRemoved, x: diag.childAttr }
            const oldEl = ob.el; if (oldEl) markChildren(oldEl, clone, diag)
            const childChanged = diag.childModified + diag.childAdded + diag.childRemoved + diag.childAttr > before.m + before.a + before.r + before.x
            if (!childChanged) {
              addClass(clone, 'evo-dom-modified')
              const ghost = makeClone(ob.el, ob.kind, ob.text); addClass(ghost, 'evo-dom-removed', 'evo-dom-old-ghost'); ghost.setAttribute('data-evo-ghost', 'modified-old'); outRoot.appendChild(ghost); oldGhosts += 1
            } else addClass(clone, 'evo-dom-container-modified')
          } else {
            addClass(clone, 'evo-dom-modified')
            const ghost = makeClone(ob.el, ob.kind, ob.text); addClass(ghost, 'evo-dom-removed', 'evo-dom-old-ghost'); ghost.setAttribute('data-evo-ghost', 'modified-old'); outRoot.appendChild(ghost); oldGhosts += 1
          }
        }
        clone.setAttribute('data-evo-status', info.status)
        if (info.status === 'unchanged' && !show) clone.setAttribute('data-evo-hidden', '1')
        outRoot.appendChild(clone)
      })
      appendGhosts(newSnaps.length)
      // clone into static box; keep the platform root class for its scoped typography
      outRoot.className = newRoot.className
      staticBox.replaceChildren(outRoot)
      // style/interaction diagnostics: compare staging vs static clones
      const cs = (el: Element | null): string => { if (!el) return ''; const c = getComputedStyle(el); return [c.fontSize, c.color, c.lineHeight, c.fontFamily, c.fontWeight].join('|') }
      const stagingH = scrollers[1]?.querySelector('.evo-md h1, .evo-md h2') ?? null
      const stagingP = scrollers[1]?.querySelector('.evo-md p') ?? null
      const cloneH = outRoot.querySelector('h1, h2'); const cloneP = outRoot.querySelector('p')
      const oldButtons = Array.from(oldRoot.querySelectorAll('button')).length + Array.from(newRoot.querySelectorAll('button')).length
      const reactBoundOriginal = Array.from(oldRoot.querySelectorAll('button')).filter(hasReactProps).length + Array.from(newRoot.querySelectorAll('button')).filter(hasReactProps).length
      const buildMs = Math.round(performance.now() - buildStart)
      const totalMs = Math.round(performance.now() - t0)
      const diagnostics = {
        skill: props.name, v: props.v, against: props.against, ready: true,
        blocks: { old: oldSnaps.length, new: newSnaps.length, oldKinds: oldSnaps.map((b) => b.kind), newKinds: newSnaps.map((b) => b.kind) },
        counts, sections, reordered: result.reordered, removed: result.removed, inlineApplied, attrOnly, oldGhosts, childDiag: diag,
        highlights: { beforeScroll, afterScroll },
        timingsMs: { scroll: scrollMs, snapshot: snapshotMs, diff: diffMs, build: buildMs, total: totalMs },
        styles: { stagingH: cs(stagingH), cloneH: cs(cloneH), stagingP: cs(stagingP), cloneP: cs(cloneP), hMatch: cs(stagingH) === cs(cloneH), pMatch: cs(stagingP) === cs(cloneP) },
        interactivity: { buttonsOriginal: oldButtons, buttonsReactBoundOriginal: reactBoundOriginal, buttonsCloned: clonedButtons, buttonsReactBoundCloned: reactBoundCloned },
        rootClass: { staging: newRoot.className, clone: outRoot.className },
        statuses: result.infos.map((s, i) => ({ i, kind: newSnaps[i]!.kind, status: s.status, text: newSnaps[i]!.text.slice(0, 40) })),
      }
      diagRef.current = diagnostics
      ;(window as unknown as { __domSpike?: unknown }).__domSpike = diagnostics
      setPrepared(true)
    }
    void run().catch((e: unknown) => { diagRef.current = { error: String(e) }; (window as unknown as { __domSpike?: unknown }).__domSpike = { error: String(e) }; setPrepared(true) })
    return () => { cancelled = true; void cancelled }
  }, [ready, oldText, newText, props.name, props.v, props.against])
  useEffect(() => {
    const box = staticRef.current
    if (!box) return
    for (const el of Array.from(box.querySelectorAll<HTMLElement>('.evo-dom-unchanged'))) {
      const isContext = el.getAttribute('data-evo-hidden') !== '1'
      if (isContext) continue
      el.style.display = showAll ? '' : 'none'
    }
  }, [showAll, prepared])
  if (!ready) {
    if (oldQ.snapshot.failure !== undefined || newQ.snapshot.failure !== undefined) return <FailureBlock failure={oldQ.snapshot.failure ?? newQ.snapshot.failure!} onRetry={() => { oldQ.retry(); newQ.retry() }} />
    return <p className="evo-loading" role="status">{t('common.loading')}</p>
  }
  return (
    <div className="evo-dom-diff" data-dom-spike={prepared ? 'ready' : 'preparing'}>
      <style>{SPIKE_CSS}</style>
      <div className="evo-dom-bar">
        <span className="evo-dom-chip" style={{ background: '#eaeef2' }}>DOM 实验视图</span>
        <button type="button" onClick={() => setShowAll((v) => !v)}>{showAll ? '只看改动' : '展开未改内容'}</button>
        <span>平台整篇渲染 → DOM 快照 diff → 静态克隆；未改块默认折叠</span>
      </div>
      {!prepared ? (
        <div ref={stageRef} aria-hidden="true" style={{ position: 'fixed', left: 0, top: 0, width: '660px', height: '100vh', overflow: 'hidden', opacity: 0, pointerEvents: 'none', zIndex: -1 }}>
          <div data-dom-stage-scroll="old" style={{ position: 'absolute', left: 0, top: 0, width: '660px', height: '100vh', overflow: 'auto', background: '#fff' }}>
            <MarkdownDocument text={oldText} labels={labels} fallbackNotice={t('reader.renderFallback')} />
          </div>
          <div data-dom-stage-scroll="new" style={{ position: 'absolute', left: 0, top: 0, width: '660px', height: '100vh', overflow: 'auto', background: '#fff' }}>
            <MarkdownDocument text={newText} labels={labels} fallbackNotice={t('reader.renderFallback')} />
          </div>
        </div>
      ) : null}
      <div ref={staticRef} className="evo-md evo-dom-diff-root" data-dom-static="1" />
    </div>
  )
}
