import { tokensCss } from './tokens.css.ts'
import { baseCss } from './base.css.ts'
import { pagesCss } from './pages.css.ts'
import { extraCss } from './extra.css.ts'
import { motionCss } from './motion.css.ts'

export const CSS_TAG_ID = 'evolution-ui'
export const CSS = [tokensCss, baseCss, pagesCss, extraCss, motionCss].join('\n')

export interface StyleDocument {
  head?: { appendChild(node: unknown): unknown } | null
  createElement(tag: string): { setAttribute(name: string, value: string): void; textContent?: string; id?: string }
  getElementById?(id: string): unknown
  querySelector?(selector: string): unknown
}

/** Idempotently replace our own <style> node; removes it on dispose. No document => no-op. */
export function injectStyles(doc: StyleDocument | undefined, css: string = CSS, tagId: string = CSS_TAG_ID): () => void {
  if (doc === undefined || doc.head === undefined || doc.head === null) return () => {}
  try {
    const existing = doc.getElementById?.(tagId) ?? doc.querySelector?.('style[data-plugin-css="' + tagId + '"]')
    if (existing !== undefined && existing !== null) { const parent = (existing as { parentNode?: { removeChild?(n: unknown): unknown } }).parentNode; parent?.removeChild?.(existing) }
    const node = doc.createElement('style')
    node.setAttribute('data-plugin-css', tagId)
    node.setAttribute('data-evolution-ui', '1')
    node.textContent = css
    doc.head.appendChild(node)
    return () => { const parent = (node as { parentNode?: { removeChild?(n: unknown): unknown } }).parentNode; parent?.removeChild?.(node) }
  } catch { return () => {} }
}
