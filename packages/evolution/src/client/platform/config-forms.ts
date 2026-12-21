import type { ClientContext, ConfigFormLike, ConfigFormsSeat, ConfigFormSnapshotLike } from './context.ts'

export type { ConfigFormLike, ConfigFormsSeat, ConfigFormSnapshotLike }

export interface ConfigFormsPort {
  get(entryId: string): ConfigFormLike | undefined
  /** configForms seat is adopted / replaced / removed. */
  subscribe(listener: () => void): () => void
  dispose(): void
}

export function createConfigFormsPort(ctx: ClientContext): ConfigFormsPort {
  let seat: ConfigFormsSeat | undefined
  const listeners = new Set<() => void>()
  const notify = (): void => { for (const l of [...listeners]) l() }
  const adopt = (next: ConfigFormsSeat | undefined): void => { if (next === seat) return; seat = next; notify() }
  try { const initial = ctx.get?.('configForms') as ConfigFormsSeat | undefined; if (initial !== undefined) seat = initial } catch { /* absent */ }
  ctx.inject?.(['configForms'], (scoped) => {
    const value = (scoped as { configForms?: ConfigFormsSeat }).configForms ?? (ctx.get?.('configForms') as ConfigFormsSeat | undefined)
    adopt(value)
    return () => { adopt(undefined) }
  })
  return {
    get(entryId) {
      try { return (seat ?? ctx.get?.('configForms') as ConfigFormsSeat | undefined)?.get(entryId) } catch { return undefined }
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    dispose() { listeners.clear(); seat = undefined },
  }
}

export interface ConfigFormAttachment {
  getSnapshot(): ConfigFormSnapshotLike | undefined
  dispose(): void
}

/** Pure attach: caches snapshot, subscribes the initial form on first bind (no TDZ), late adopt/replace self-heals. */
export function attachConfigForm(port: ConfigFormsPort, entryId: string, onChange: () => void): ConfigFormAttachment {
  let alive = true
  let form: ConfigFormLike | undefined = undefined
  let offForm: (() => void) | undefined
  let offSeat: (() => void) | undefined
  let cached: ConfigFormSnapshotLike | undefined = port.get(entryId)?.getSnapshot()
  const read = (): ConfigFormSnapshotLike | undefined => port.get(entryId)?.getSnapshot()
  const refresh = (): void => { if (!alive) return; const next = read(); if (next !== cached) { cached = next; onChange() } }
  const bind = (): void => {
    const next = port.get(entryId)
    if (next === form) return
    offForm?.(); offForm = undefined; form = next
    if (form !== undefined) { try { offForm = form.subscribe(refresh) } catch { offForm = undefined } }
  }
  try { offSeat = port.subscribe(() => { if (!alive) return; bind(); refresh() }) } catch { offSeat = undefined }
  bind()
  refresh()
  return { getSnapshot: () => cached, dispose() { alive = false; offForm?.(); offSeat?.() } }
}
