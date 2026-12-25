/**
 * Structural views of the platform client seats this bundle consumes (slots, locale, configForms,
 * sessions, uiWorkspace, layout, transport). No React / no platform package imports: the bundle
 * ships outside the platform repository, so every seam is declared structurally here.
 */
export type SlotOptions = Record<string, unknown>

export interface SlotsSeat {
  inject(name: string, callback: () => Generator<unknown, void, unknown>): unknown
  register(options: SlotOptions, component: (props: never) => unknown): () => void
  entries?(name: string): readonly { options?: { id?: string } }[]
  subscribe?(name: string, listener: () => void): () => void
}

export interface LocaleSeat {
  register(namespace: string, dictionaries: Record<string, unknown>): () => void
  bind?(namespace: string): (key: string) => string
  getLocale?(): { readonly active?: string }
  subscribe?(listener: () => void): () => void
}

/** One platform `configForms` op (`{op:'set'|'unset', path, value?}`). */
export interface ConfigPathOp {
  readonly op: 'set' | 'unset'
  readonly path: readonly string[]
  readonly value?: unknown
}

/** Platform config form snapshot for one row (0.3.0-rc.5 shape: value/base/user/revision). */
export interface ConfigFormSnapshotLike {
  readonly status?: 'loading' | 'ready' | 'unavailable' | string
  readonly value?: Record<string, unknown>
  readonly base?: Record<string, unknown>
  readonly user?: unknown
  readonly writable?: boolean
  readonly revision?: number
}

/** Platform config form for one row: snapshot + subscribe + revision-fenced mutate. */
export interface ConfigFormLike {
  getSnapshot(): ConfigFormSnapshotLike
  subscribe(listener: () => void): () => void
  mutate(ops: readonly ConfigPathOp[], expectedRevision?: number): Promise<boolean>
}

/** Platform config-forms seat (`ctx.get('configForms')`), absent in a bare shell. */
export interface ConfigFormsSeat {
  get(entryId: string): ConfigFormLike | undefined
}

/** Optional platform layout seat: switch the main panel (settings -> diagnostics). */
export interface LayoutSeatLike {
  selectPanel?(id: string): void
}

/** Platform new-session/writes surface (ui-workspace public client service). */
export interface UiWorkspaceLike {
  startSession?(workspaceId?: string, options?: { readonly prompt?: string; readonly whenDraftExists?: 'keep' | 'replace' | 'append'; readonly clearPreviousDraft?: boolean }): void
}

/** Optional platform workspaces list seat used to pre-check "no workspace" before chat actions. */
export interface WorkspacesSeatLike {
  list?: { getSnapshot?(): { readonly phase?: string; readonly items?: readonly unknown[] } }
}

/** Client Cordis context surface this bundle touches. */
export interface ClientContext {
  slots?: SlotsSeat
  locale?: LocaleSeat
  effect?(execute: () => (() => void) | void, label?: string): unknown
  provide?(name: string, value: unknown): unknown
  get?(name: string): unknown
  inject?(deps: readonly string[], callback: (scope: unknown) => unknown): unknown
  logger?: { warn?(message: string): void }
}

/** Views of the single evolution workbench page (the left navigation, in display order). */
export type WorkbenchViewId =
  | 'overview'
  | 'skills'
  | 'memory'
  | 'review'
  | 'approval'
  | 'merge'
  | 'curator'
  | 'maintenance'
  | 'health'
  | 'diagnostics'

export type SettingsPanel = 'overview' | 'settings' | 'diagnostics'

export interface Notice {
  readonly tone: 'ok' | 'error'
  readonly text: string
}
