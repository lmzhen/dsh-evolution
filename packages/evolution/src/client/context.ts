/**
 * Structural views of the platform client seats this bundle consumes (slots, locale, configForms)
 * and the face every workbench view receives. The package ships outside the platform repository,
 * so the seams are declared structurally here instead of importing platform source; client bundles
 * may import only `shared/`, `react` and `@deepseek-ai/dsh-client-*` roots — this file imports none
 * of the latter, keeping the bundle's runtime surface to react + the module table.
 */
import type { ReactNode } from 'react'
import type { ClientApi } from './api.ts'
import type { Lang, MessageParams, Translate } from './i18n/index.ts'
import type { ResourceStore } from './store.ts'

/** Options bag handed to `slots.register` (list/keyed slot descriptors). */
export type SlotOptions = Record<string, unknown>

/** The platform slot registry surface used here (public slots client API). */
export interface SlotsSeat {
  inject(name: string, callback: () => Generator<unknown, void, unknown>): unknown
  register(options: SlotOptions, component: (props: never) => ReactNode): () => void
  entries?(name: string): readonly { options?: { id?: string } }[]
  subscribe?(name: string, listener: () => void): () => void
}

/** The platform locale seat (registration + active locale). */
export interface LocaleSeat {
  register(namespace: string, dictionaries: Record<string, unknown>): () => void
  bind(namespace: string): (key: string) => string
  getLocale?(): { active?: string }
  subscribe?(listener: () => void): () => void
}

/** One platform `configForms` op (`{op:'set'|'unset', path, value?}`). */
export interface ConfigPathOp {
  readonly op: 'set' | 'unset'
  readonly path: readonly string[]
  readonly value?: unknown
}

/** Platform config form snapshot for one row (rc.2 shape: value/base/user/revision). */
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
  mutate(ops: readonly ConfigPathOp[], expectedRevision?: number): Promise<unknown>
}

/** The client settings seat (`ctx.get('configForms')`), absent in a bare shell. */
export interface ConfigFormsSeat {
  get(entryId: string): ConfigFormLike | undefined
}

/** The client Cordis context surface this bundle touches. */
export interface ClientContext {
  slots?: SlotsSeat
  locale?: LocaleSeat
  effect?(execute: () => (() => void) | void, label?: string): unknown
  /** Register a Cordis service owned by this plugin fiber (rc.2 client plugins use `ctx.provide`). */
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

/** One notice line a view shows after an action (`ok` or `error`). */
export interface Notice {
  readonly tone: 'ok' | 'error'
  readonly text: string
}

/** The shared face handed to every workbench view (one object, built by the shell). */
export interface ViewFace {
  readonly t: Translate
  readonly lang: Lang
  readonly api: ClientApi
  readonly store: ResourceStore
  readonly now: () => number
  /** Switch the workbench to another view. */
  readonly openView: (view: WorkbenchViewId) => void
  /** Open one skill in the Skills view (health rows, review findings). */
  readonly openSkill: (name: string) => void
  /** Read the platform configForms seat lazily (absent in a bare shell). */
  readonly seat: () => ConfigFormsSeat | undefined
  /** Re-render when the configForms seat appears, is replaced or goes away. */
  readonly subscribeSeat: (listener: () => void) => () => void
  /** Current session id for session-bound commands (merge decisions); undefined when none. */
  readonly sessionId: () => string | undefined
}

/** Props the platform passes to a keyed `main` slot occupant / settings section. */
export interface SectionOwnerProps {
  readonly close?: () => void
}

/** Dynamic-key translate helper shape used in views for runtime-built keys. */
export type DynamicTranslate = (key: string, params?: MessageParams) => string
