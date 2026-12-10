/**
 * The client seams shared by the family's sidebar panels.
 *
 * The browser bundle keeps platform specifiers external, so these seat shapes are the
 * smallest contract the panels consume; keeping one copy prevents the three panels from
 * drifting when the platform adds a field.
 * @module @deepseek-ai/dsh-evolution-client-kit
 */
import type { ReactNode } from 'react'
import type { SupportedLocale } from './generated/i18n.generated.ts'

/** A client Context exposes get(); a structural test double may not. */
export interface ClientSeatReader {
  get?(name: string): unknown
}

/** Safe optional seat read: never a property read (Cordis throws before undefined). */
export function readClientSeat<T>(ctx: unknown, name: string): T | undefined {
  const reader = ctx as ClientSeatReader
  if (typeof reader.get === 'function') return reader.get(name) as T | undefined
  // Test doubles may expose the seat as a plain property; production Context always has get().
  return (reader as unknown as Record<string, unknown>)[name] as T | undefined
}


/** The dictionaries a family panel registers; English is always present. */
export type LocaleDictionaries = Partial<Record<SupportedLocale, Record<string, string>>> & { en: Record<string, string> }

/** Registration options for the global sidebar row. */
export interface PanelRowOptions {
  name: 'sidebar.panellist'
  id: string
  order: number
  /** The sidebar re-reads this on every projection, so a locale switch follows. */
  label: () => string
}

/** Registration options for the main-column body dispatched by the panel id. */
export interface PanelBodyOptions {
  name: 'main'
  key: string
  /** The face handed to the component: data and callbacks only, never a service. */
  inject: () => unknown
  /** Child slots the main keyed occupant declares. */
  children?: Readonly<Record<string, { readonly kind: 'list' | 'keyed'; readonly scope: 'root' }>>
}

/** The locale seat: one namespace registration and a bound translator. */
export interface LocaleSeat {
  register(namespace: string, dictionaries: LocaleDictionaries): () => void
  bind(namespace: string): (key: string) => string
}

/** The slot registry: an inject body may register and is disposed when it unmounts. */
export interface SlotsSeat {
  inject(name: string, body: () => Generator<() => void, void, void>): void
  register(options: PanelRowOptions | PanelBodyOptions, component: (props: never) => ReactNode): () => void
}

/** One view contribution inside a keyed workbench page (T1-08: named, not a loose Record). */
export interface ViewRegistrationOptions {
  readonly name: string
  readonly id: string
  readonly order: number
  readonly label: () => string
  readonly inject: () => unknown
}

/** The workbench view slot: the same inject seat, with view-shaped registration options. */
export interface ViewSlotsSeat extends Omit<SlotsSeat, 'register'> {
  register(options: ViewRegistrationOptions, component: (props: never) => ReactNode): () => void
}

/** The seat a workbench page contribution needs: view slots plus the locale seat. */
export interface WorkbenchSeat {
  slots: ViewSlotsSeat
  locale: LocaleSeat
}

/** Everything a sidebar panel asks the shell for. */
export interface ClientSeam {
  slots: SlotsSeat
  locale: LocaleSeat
}

/** One atomic path operation on a config form (the platform's mutate vocabulary). */
export interface ConfigPathOpLike {
  readonly op: 'set' | 'unset'
  readonly path: readonly string[]
  readonly value?: unknown
}

/** One client settings row's readable/writable face (platform configForms). */
export interface ConfigFormSnapshotLike<T = Record<string, unknown>> {
  status: 'loading' | 'ready' | 'unavailable'
  value: T | undefined
  /** Composition layer the Host resolved `value` over; what a cleared field reverts to. */
  base: unknown
  /** Raw user layer: a key's PRESENCE marks the override. */
  user: unknown
  writable: boolean
  revision: number | undefined
}
export interface ConfigFormLike<T = Record<string, unknown>> {
  getSnapshot(): ConfigFormSnapshotLike<T>
  subscribe(listener: () => void): () => void
  set(field: string, value: unknown): Promise<boolean>
  unset(field: string): Promise<boolean>
  /** Atomic multi-field save; `expectedRevision` is the read the caller is replacing. */
  mutate(ops: readonly ConfigPathOpLike[], expectedRevision?: number): Promise<boolean>
}
export interface ConfigFormsSeat {
  get<T = Record<string, unknown>>(entryId: string): ConfigFormLike<T> | undefined
}
export interface SettingsFace {
  merge?: ConfigFormLike
  platform?: ConfigFormLike
}
