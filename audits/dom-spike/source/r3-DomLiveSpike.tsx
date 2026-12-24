/* Spike round 2: keep the NEW document as the live platform MarkdownText (visible, React-managed),
 * annotate/hide/wrap/inject only in its rendered DOM; render the OLD document in an in-viewport
 * transparent staging only to clone old ghost blocks. Tests whether live React DOM tolerates manual
 * annotations and whether interactions/styles/highlighting are preserved. Lab experiment only. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useT } from '../runtime.tsx'
import { useQuery } from '../hooks.tsx'
import { q } from '../../core/queries.ts'
import { FailureBlock } from '../StateBlocks.tsx'
import { MarkdownDocument } from '../../ui/markdown/MarkdownDocument.tsx'
import { buildMarkdownLabels } from '../../ui/markdown/reading.ts'
import { SPIKE_CSS, snapshot, diffSnapshots, applyInline, markChildren, hasReactProps, norm, type BlockSnap } from './DomDiffSpike.tsx'

const LIVE_CSS = SPIKE_CSS + `
.evo-dom-hidden { display: none !important; }
`
interface LiveDiag { [key: string]: unknown }
function codeStates(root: Element): Array<{ shiki: boolean; lines: number; visible: boolean }> {
  return Array.from(root.querySelectorAll<HTMLElement>('.md-code-block')).map((c) => ({ shiki: c.querySelector('pre.shiki') !== null, lines: c.querySelectorAll('.shiki .line, pre code .line').length, visible: c.offsetParent !== null }))
}
export function DomLiveSpike(props: { readonly name: string; readonly v: number; readonly against: number }): ReactNode {
  const t = useT()
  const labels = useMemo(() => buildMarkdownLabels(t), [t])
  const oldQ = useQuery(q.skillBody, { name: props.name, v: props.against })
  const newQ = useQuery(q.skillBody, { name: props.name, v: props.v })
  const oldBody = oldQ.snapshot.data
  const newBody = newQ.snapshot.data
  const liveHostRef = useRef<HTMLDivElement>(null)
  const oldStageRef = useRef<HTMLDivElement>(null)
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
      const params = new URLSearchParams(window.location.search)
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''))
      const modeParam = (key: string): string | null => params.get(key) ?? hashParams.get(key)
      const plainOld = modeParam('oldghost') === 'plain'
      const wrapRaw = modeParam('wrapraw') === '1'
      const liveHost = liveHostRef.current
      const oldScroller = oldStageRef.current
      if (!liveHost || !oldScroller) return
      await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
      const newRoot = liveHost.querySelector('.evo-md')?.firstElementChild as HTMLElement | null
      const oldRoot = oldScroller.querySelector('.evo-md')?.firstElementChild as HTMLElement | null
      if (!newRoot || !oldRoot) throw new Error('markdown roots missing')
      const liveButtonsBefore = Array.from(newRoot.querySelectorAll('button'))
      const liveReactBoundBefore = liveButtonsBefore.filter(hasReactProps).length
      const newHiBefore = codeStates(newRoot)
      const oldHiBefore = codeStates(oldRoot)
      const snapStart = performance.now()
      const oldSnaps = snapshot(oldRoot)
      const newSnaps = snapshot(newRoot)
      const snapshotMs = Math.round(performance.now() - snapStart)
      const diffStart = performance.now()
      const result = diffSnapshots(oldSnaps, newSnaps)
      const diffMs = Math.round(performance.now() - diffStart)
      // Which old blocks will be cloned as ghosts? Removed blocks + code-modified blocks definitely need old highlight.
      const ghostOld = new Set<number>()
      for (const list of result.ghosts.before.values()) for (const oi of list) ghostOld.add(oi)
      for (const info of result.infos) if (info.status === 'modified' && info.oldIndex !== undefined && oldSnaps[info.oldIndex]?.kind === 'code') ghostOld.add(info.oldIndex)
      const needOldHighlight = !plainOld && [...ghostOld].some((oi) => oldSnaps[oi]?.kind === 'code')
      let oldScrollMs = 0
      if (needOldHighlight) {
        const scrollStart = performance.now()
        oldScroller.scrollTop = 0
        const step = Math.max(200, Math.floor(oldScroller.clientHeight * 0.7))
        for (let y = 0; y <= oldScroller.scrollHeight + step; y += step) { oldScroller.scrollTop = y; await new Promise<void>((r) => setTimeout(r, 140)) }
        for (let tries = 0; tries < 40; tries += 1) {
          if (codeStates(oldRoot).every((c) => c.shiki)) break
          await new Promise<void>((r) => setTimeout(r, 100))
        }
        oldScrollMs = Math.round(performance.now() - scrollStart)
      }
      const oldHiAfter = codeStates(oldRoot)
      // Build annotations on the LIVE new root.
      const buildStart = performance.now()
      const headingPath: string[][] = []
      const contextHeadings: number[][] = []
      const stack: Array<{ level: number; text: string; index: number }> = []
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
        }
      })
      const diag = { childGhosts: 0, childModified: 0, childAdded: 0, childRemoved: 0, childAttr: 0 }
      const contextShow = new Set<number>()
      const counts = { added: 0, modified: 0, removed: 0, moved: 0, unchanged: 0 }
      let inlineApplied = 0; let attrOnly = 0; let oldGhosts = 0; let ghostButtons = 0; let ghostReactBound = 0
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
      const addClass = (el: Element, ...cls: string[]): void => { for (const c of cls) el.classList.add(c) }
      let textBlocks = 0
      let unannotatedTextBlocks = 0
      let wrappedTextBlocks = 0
      const makeGhost = (ob: BlockSnap): HTMLElement => {
        if (!ob.el) {
          const p = document.createElement('p')
          p.textContent = ob.rawText
          return p
        }
        const c = ob.el.cloneNode(true) as HTMLElement
        for (const b of Array.from(c.querySelectorAll('button'))) { ghostButtons += 1; if (hasReactProps(b)) ghostReactBound += 1; b.remove() }
        return c
      }
      const ghostEl = (ob: BlockSnap): HTMLElement => {
        const g = makeGhost(ob); addClass(g, 'evo-dom-removed', 'evo-dom-old-ghost'); g.setAttribute('data-evo-ghost', 'modified-old'); return g
      }
      const appendGhosts = (key: number): void => {
        for (const oi of result.ghosts.before.get(key) ?? []) {
          const ob = oldSnaps[oi]!
          const ghost = makeGhost(ob)
          addClass(ghost, 'evo-dom-removed', 'evo-dom-old-ghost'); ghost.setAttribute('data-evo-ghost', 'removed')
          const ref = key < newSnaps.length ? (newSnaps[key]!.el ?? newSnaps[key]!.rawNode ?? null) : null
          newRoot.insertBefore(ghost, ref); oldGhosts += 1
        }
      }
      result.infos.forEach((info, i) => {
        appendGhosts(i)
        const nb = newSnaps[i]!
        if (!nb.el) {
          // Platform renders raw-HTML blocks as bare top-level text nodes. Default: leave new text
          // untouched and show marker + old ghost. Optional wrapraw mode wraps the live text node
          // in a <p> to test whether React tolerates the moved node (toggle/unmount).
          textBlocks += 1
          const rawNode = nb.rawNode ?? null
          if (info.status !== 'unchanged') {
            unannotatedTextBlocks += 1
            let target: HTMLElement | null = null
            if (wrapRaw && rawNode?.parentNode) {
              target = document.createElement('p')
              target.className = 'evo-dom-rawtext'
              rawNode.parentNode.insertBefore(target, rawNode)
              target.appendChild(rawNode)
              wrappedTextBlocks += 1
            }
            const anchor: Node | null = target ?? rawNode
            if (info.status === 'modified') {
              const ob = oldSnaps[info.oldIndex ?? -1]!
              const g = ghostEl(ob)
              anchor?.parentNode?.insertBefore(g, anchor); oldGhosts += 1
            }
            if (target) {
              addClass(target, 'evo-dom-modified')
              if (info.status === 'added') addClass(target, 'evo-dom-added')
              if (info.status === 'moved') addClass(target, 'evo-dom-moved')
              target.setAttribute('data-evo-status', info.status)
            } else {
              const note = document.createElement('span'); note.className = 'evo-dom-struct-note'; note.textContent = 'HTML 文本块（新文本未高亮）'
              rawNode?.parentNode?.insertBefore(note, rawNode)
            }
          }
          return
        }
        const el = nb.el as HTMLElement
        let show = true
        if (info.status === 'unchanged') {
          show = contextShow.has(i) || nb.kind === 'footnotes'
          addClass(el, 'evo-dom-unchanged')
          if (!show) { addClass(el, 'evo-dom-hidden'); el.setAttribute('data-evo-hidden', '1') }
        } else if (info.status === 'added') addClass(el, 'evo-dom-added')
        else if (info.status === 'moved') addClass(el, 'evo-dom-moved')
        else if (info.status === 'modified') {
          const ob = oldSnaps[info.oldIndex ?? -1]!
          if (nb.kind === 'p' || /^h[1-6]$/.test(nb.kind)) {
            addClass(el, 'evo-dom-modified')
            const inline = applyInline(el, ob.rawText, nb.rawText)
            if (inline.applied) { inlineApplied += 1; el.setAttribute('data-evo-inline', '1') } else if (norm(ob.rawText) === norm(nb.rawText)) {
              attrOnly += 1; addClass(el, 'evo-dom-attr-changed'); el.setAttribute('data-evo-structure', '1')
              const note = document.createElement('span'); note.className = 'evo-dom-struct-note'; note.textContent = '属性/结构变化'; note.title = '渲染文本相同，但属性或内联结构不同'
              el.insertBefore(note, el.firstChild)
            } else {
              const g = ghostEl(ob); newRoot.insertBefore(g, el); oldGhosts += 1
            }
          } else if (['ul', 'ol', 'table'].includes(nb.kind)) {
            const before = { m: diag.childModified, a: diag.childAdded, r: diag.childRemoved, x: diag.childAttr }
            if (ob.el) markChildren(ob.el, el, diag)
            const childChanged = diag.childModified + diag.childAdded + diag.childRemoved + diag.childAttr > before.m + before.a + before.r + before.x
            if (!childChanged) { addClass(el, 'evo-dom-modified'); const g = ghostEl(ob); newRoot.insertBefore(g, el); oldGhosts += 1 } else addClass(el, 'evo-dom-container-modified')
          } else {
            addClass(el, 'evo-dom-modified'); const g = ghostEl(ob); newRoot.insertBefore(g, el); oldGhosts += 1
          }
        }
        el.setAttribute('data-evo-status', info.status)
        if (info.status === 'unchanged' && !show) el.setAttribute('data-evo-hidden', '1')
      })
      appendGhosts(newSnaps.length)
      const liveButtonsAfter = Array.from(newRoot.querySelectorAll('button')).filter((b) => b.closest('[data-evo-ghost]') === null)
      const liveReactBoundAfter = liveButtonsAfter.filter(hasReactProps).length
      const ghostButtonsDom = Array.from(newRoot.querySelectorAll('[data-evo-ghost] button'))
      const buildMs = Math.round(performance.now() - buildStart)
      const readyMs = Math.round(performance.now() - t0)
      const diagnostics: LiveDiag = {
        skill: props.name, v: props.v, against: props.against, ready: true, mode: 'live-new',
        blocks: { old: oldSnaps.length, new: newSnaps.length, oldKinds: oldSnaps.map((b) => b.kind), newKinds: newSnaps.map((b) => b.kind) },
        counts, sections, reordered: result.reordered, removed: result.removed, inlineApplied, attrOnly, oldGhosts, childDiag: diag,
        highlights: { newBefore: newHiBefore, newAfterAnnotate: codeStates(newRoot), oldBefore: oldHiBefore, oldAfter: oldHiAfter },
        liveHighlightSettled: false,
        timingsMs: { oldScroll: oldScrollMs, snapshot: snapshotMs, diff: diffMs, build: buildMs, readyTotal: readyMs },
        live: { rootClass: newRoot.className, buttonsBefore: liveButtonsBefore.length, reactBoundBefore: liveReactBoundBefore, buttonsAfter: liveButtonsAfter.length, reactBoundAfter: liveReactBoundAfter },
        ghosts: { oldGhosts, ghostButtons, ghostReactBound, domButtons: ghostButtonsDom.length, reactBoundDom: ghostButtonsDom.filter(hasReactProps).length },
        textBlocks: { total: textBlocks, unannotated: unannotatedTextBlocks, wrapped: wrappedTextBlocks, wrapMode: wrapRaw, oldMode: plainOld ? 'plain' : 'highlight' },
        rootIsLive: liveHostRef.current?.querySelector('.evo-md')?.firstElementChild === newRoot,
        statuses: result.infos.map((s, i) => ({ i, kind: newSnaps[i]!.kind, status: s.status, text: newSnaps[i]!.text.slice(0, 40) })),
      }
      ;(window as unknown as { __domLiveSpike?: LiveDiag }).__domLiveSpike = diagnostics
      setPrepared(true)
      // Diagnostic only: after old staging unmounts and the live document is visible, see whether platform highlighting activates on its own.
      await new Promise<void>((r) => setTimeout(r, 900))
      diagnostics.highlights = { ...(diagnostics.highlights as Record<string, unknown>), newSettled: codeStates(newRoot) }
      diagnostics.liveHighlightSettled = true
      ;(window as unknown as { __domLiveSpike?: LiveDiag }).__domLiveSpike = diagnostics
    }
    void run().catch((e: unknown) => {
      const diagnostics = { error: String(e), ready: false, liveHighlightSettled: true }
      ;(window as unknown as { __domLiveSpike?: unknown }).__domLiveSpike = diagnostics
      setPrepared(true)
    })
    return () => { cancelled = true; void cancelled }
  }, [ready, oldText, newText, props.name, props.v, props.against])
  const toggleShowAll = (): void => {
    const next = !showAll
    setShowAll(next)
    const host = liveHostRef.current
    if (host) for (const el of Array.from(host.querySelectorAll<HTMLElement>('.evo-dom-unchanged[data-evo-hidden="1"]'))) el.classList.toggle('evo-dom-hidden', !next)
  }
  if (!ready) {
    if (oldQ.snapshot.failure !== undefined || newQ.snapshot.failure !== undefined) return <FailureBlock failure={oldQ.snapshot.failure ?? newQ.snapshot.failure!} onRetry={() => { oldQ.retry(); newQ.retry() }} />
    return <p className="evo-loading" role="status">{t('common.loading')}</p>
  }
  return (
    <div className="evo-dom-diff evo-live-diff" data-dom-live-spike={prepared ? 'ready' : 'preparing'}>
      <style>{LIVE_CSS}</style>
      <div className="evo-dom-bar">
        <span className="evo-dom-chip" style={{ background: '#eaeef2' }}>DOM 实验 R2 · 活新版</span>
        <button type="button" onClick={toggleShowAll}>{showAll ? '只看改动' : '展开未改内容'}</button>
        <span>新版保持平台 React 活的 MarkdownText；旧版仅隐藏 staging 提供 ghost 克隆</span>
      </div>
      <div ref={liveHostRef} data-dom-live-host="1">
        <MarkdownDocument text={newText} labels={labels} fallbackNotice={t('reader.renderFallback')} />
      </div>
      {!prepared ? (
        <div ref={oldStageRef} aria-hidden="true" data-dom-old-stage="1" style={{ position: 'fixed', left: 0, top: 0, width: '660px', height: '100vh', overflow: 'auto', opacity: 0, pointerEvents: 'none', zIndex: -1, background: '#fff' }}>
          <MarkdownDocument text={oldText} labels={labels} fallbackNotice={t('reader.renderFallback')} />
        </div>
      ) : null}
    </div>
  )
}
