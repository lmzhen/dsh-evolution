/**
 * SYS-G13-A11Y: the focus-restore ref table. A component registers the node that owns a focus target
 * once; restoring focus is a name lookup, never a class-name query. Targets and timing are unchanged:
 * the same node is focused at the same point in the commit/effect sequence.
 */
export interface FocusTargets {
  /** A ref callback: `register('skill:alpha')` hands React a callback that maps that name to its node. */
  register(name: string): (node: HTMLElement | null) => void
  /** Focus the node registered under a name. @returns whether a node was there. */
  focus(name: string): boolean
  /** Scroll the node registered under a name into view (the list's selected row). @returns whether a node was there. */
  scrollIntoView(name: string): boolean
  /** Drop a name whose node is gone (the ref callback's unmount path does this). */
  forget(name: string): void
}

/**
 * Build one focus table.
 * @returns the table.
 */
export function createFocusTargets(): FocusTargets {
  const nodes = new Map<string, HTMLElement>()
  return {
    register(name) {
      return (node) => {
        if (node === null) nodes.delete(name)
        else nodes.set(name, node)
      }
    },
    focus(name) {
      const node = nodes.get(name)
      if (node === undefined) return false
      node.focus()
      return true
    },
    scrollIntoView(name) {
      const node = nodes.get(name)
      if (node === undefined || typeof node.scrollIntoView !== 'function') return false
      node.scrollIntoView({ block: 'nearest' })
      return true
    },
    forget(name) { nodes.delete(name) },
  }
}
