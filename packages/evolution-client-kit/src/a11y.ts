/**
 * P1-13: the ONE roving-tabindex/trap implementation for the family.
 * Pure target resolution in `rovingIndex`; `rovingTabKey` adds select+focus.
 */

/** Keys a horizontal/vertical roving group responds to. */
export function rovingIndex(length: number, current: number, key: string, axis: 'horizontal' | 'vertical' = 'horizontal'): number | undefined {
  if (length <= 0) return undefined
  const forward = axis === 'horizontal' ? 'ArrowRight' : 'ArrowDown'
  const back = axis === 'horizontal' ? 'ArrowLeft' : 'ArrowUp'
  if (key === forward) return (current + 1 + length) % length
  if (key === back) return (current - 1 + length) % length
  if (key === 'Home') return 0
  if (key === 'End') return length - 1
  return undefined
}

export interface RovingKeyEvent {
  readonly key: string
  preventDefault(): void
}

/**
 * Move one roving group: select the next entry and focus its node on the next frame.
 * @returns whether the key belonged to the group (caller need not act).
 */
export function rovingTabKey<T>(event: RovingKeyEvent, order: readonly T[], current: T, select: (next: T) => void, focus: (next: T) => void): boolean {
  const nextIndex = rovingIndex(order.length, order.indexOf(current), event.key)
  if (nextIndex === undefined) return false
  event.preventDefault()
  const next = order[nextIndex] as T
  select(next)
  requestAnimationFrame(() => { focus(next) })
  return true
}

/**
 * Trap Tab inside an open overlay and close it on Escape.
 * @returns whether the event was handled.
 */
export function trapTabKey(event: { readonly key: string; readonly shiftKey?: boolean; preventDefault(): void }, container: HTMLElement, onClose: () => void): boolean {
  if (event.key === 'Escape') {
    event.preventDefault()
    onClose()
    return true
  }
  if (event.key !== 'Tab') return false
  const nodes = [...container.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter(node => !node.hasAttribute('disabled'))
  if (nodes.length === 0) return false
  const first = nodes[0] as HTMLElement
  const last = nodes[nodes.length - 1] as HTMLElement
  if (event.shiftKey === true && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (event.shiftKey !== true && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
  return true
}
