/**
 * Browser half of `@deepseek-ai/dsh-evolution` (single client bundle, `lib/client.js`).
 *
 * Loaded only when the all bundle mounts the bare package-root UI row; the build wraps this module
 * as `window.__ModuleLoader__.load({ id, factory })`. It registers:
 * - one sidebar workbench (`evolution.workbench`: overview, skills, memory, review, approval,
 *   merge, curator, maintenance, health, diagnostics & params) via `sidebar.panellist` + `main`;
 * - one settings section (`evolution`, order 25) with its nav icon and the install-scope row on
 *   the Plugins page;
 * - the family's one stylesheet and (best effort) the `evolution` locale namespace.
 *
 * The client owns its copy (`i18n`), so a refused locale registration falls back to English and
 * never to a bare key. Every data read/write goes through the contract's two exact routes with a
 * injected transport seat (never a direct global `fetch`); settings go through the platform `configForms` seat. No platform internals,
 * no node APIs, no storage access.
 */
import { createElement, type ReactNode } from 'react'
import type { ConfigFormsSeat, ClientContext, LocaleSeat, SlotsSeat, ViewFace } from './context.ts'
import { createClientApi, normalizeTransport, TRANSPORT_SEATS, type Transport } from './api.ts'
import { createBrowserTransport } from './transport-browser.ts'
import { createResourceStore } from './store.ts'
import { dictionariesByLocale, makeT, normalizeLang, type Lang } from './i18n/index.ts'
import { CSS, CSS_TAG_ID, injectStyles, type StyleDocument } from './styles.ts'
import { WorkbenchIcon, WorkbenchPage, WORKBENCH_ID, WORKBENCH_ORDER, type WorkbenchBase } from './shell.ts'
import { InstallScopeRow, SettingsPage } from './views/settings.ts'
import { useLocaleTick } from './ui/hooks.ts'

export const name = 'evolution-ui'
/** Required client services: the slot registry and the locale seat (`dsh.client` brings their rows). */
export const inject = ['slots', 'locale']

/** Locale namespace this bundle registers (best effort; our own `t` never depends on it). */
export const NS = 'evolution'
/** Settings section id and order (the platform's own sections sit around 0/10/15/20). */
export const SECTION_ID = 'evolution'
export const SECTION_ORDER = 25

/** Structural read of one required client service (`ctx.get` is the public Cordis seat reader). */
function readSeat<T>(ctx: ClientContext, key: 'slots' | 'locale'): T | undefined {
  const direct = (ctx as unknown as Record<string, unknown>)[key]
  if (direct !== undefined && direct !== null) return direct as T
  try {
    const get = ctx.get
    return typeof get === 'function' ? (get.call(ctx, key) as T | undefined) : undefined
  } catch {
    return undefined
  }
}

/** The platform's notion of the current main-view session (public sessions seat); undefined when absent. */
function panelSessionId(ctx: ClientContext): string | undefined {
  try {
    const sessions = ctx.get?.('sessions') as { list?: { getSnapshot?: () => { byId?: Record<string, { retainedBy?: { mainView?: number } }> } } } | undefined
    const byId = sessions?.list?.getSnapshot?.()?.byId ?? {}
    for (const [id, row] of Object.entries(byId)) {
      if ((row.retainedBy?.mainView ?? 0) > 0) return id
    }
  } catch {
    /* a seat that refuses leaves the panel session-less; merge decisions report SESSION_REQUIRED */
  }
  return undefined
}

/**
 * Register the workbench surface, the settings section and the plugin-detail scope row.
 * @param ctx - client Cordis context (carries the `slots` and `locale` seats).
 */
export function apply(ctx: ClientContext): void {
  const slots = readSeat<SlotsSeat>(ctx, 'slots')
  const locale = readSeat<LocaleSeat>(ctx, 'locale')
  if (slots === undefined || locale === undefined) {
    ctx.logger?.warn?.('evolution-ui: the client slots/locale seats are not mounted; the workbench is not registered')
    return
  }
  const doc = (globalThis as { document?: StyleDocument }).document
  ctx.effect?.(() => injectStyles(doc, CSS, CSS_TAG_ID), 'evolution-ui: styles')

  // Best-effort registration of the merged dictionary; the local `t` below reads the same
  // 8-language catalog, so a refused registration can only yield English, never a bare key.
  let localeRegistered = false
  ctx.effect?.(() => {
    try {
      const dispose = locale.register(NS, dictionariesByLocale())
      localeRegistered = true
      return dispose
    } catch (error) {
      ctx.logger?.warn?.('evolution-ui: the locale seat refused the dictionary (' + String(error) + '); using the bundled copy')
      return () => {}
    }
  }, 'evolution-ui: locale')

  const language = (): Lang => normalizeLang(locale.getLocale?.().active)
  const subscribeLocale = (listener: () => void): (() => void) => {
    try {
      return locale.subscribe?.(listener) ?? (() => {})
    } catch {
      return () => {}
    }
  }

  // configForms seat: read lazily and follow its appearance/replacement (`ctx.inject` is the public
  // Cordis way to wait for an optional service without leaving the whole bundle pending).
  let seat: ConfigFormsSeat | undefined
  const seatListeners = new Set<() => void>()
  const setSeat = (next: ConfigFormsSeat | undefined): void => {
    seat = next
    for (const listener of [...seatListeners]) listener()
  }
  const readConfigForms = (): ConfigFormsSeat | undefined => {
    if (seat !== undefined) return seat
    try {
      return ctx.get?.('configForms') as ConfigFormsSeat | undefined
    } catch {
      return undefined
    }
  }
  const subscribeSeat = (listener: () => void): (() => void) => {
    seatListeners.add(listener)
    return () => { seatListeners.delete(listener) }
  }
  try {
    const initial = ctx.get?.('configForms') as ConfigFormsSeat | undefined
    if (initial !== undefined) setSeat(initial)
  } catch {
    /* no settings seat yet; cards read it lazily when the settings shell appears */
  }
  ctx.inject?.(['configForms'], (scoped) => {
    const value = (scoped as { configForms?: ConfigFormsSeat }).configForms ?? (ctx.get?.('configForms') as ConfigFormsSeat | undefined)
    if (value !== undefined) setSeat(value)
    return () => { setSeat(undefined) }
  })

  // Browser data plane (G8-3 + DCR-G4-5). The UI itself never reads the global fetch: every call
  // goes through the injected transport seat `evolutionClientTransport` (alias
  // `evolutionTransport`), resolved lazily via `ctx.get` and awaited via `ctx.inject` (same
  // pattern as configForms above). This plugin is the DEFAULT PROVIDER of that seat: the single
  // browser adapter (`transport-browser.ts`, the only file allowed to read the page fetch) is
  // registered through Cordis `ctx.provide` — the same API the platform's connection/locale
  // plugins use for `ctx.provide('connection', ...)` / `ctx.provide('locale', ...)`.
  // A seat provided by the platform/G5 wins (it is read first; our provide is skipped when the
  // name is already owned). With no fetch carrier (bare shell / non-browser test) no seat is
  // provided and every call keeps the typed, localized TRANSPORT_UNAVAILABLE failure.
  let injectedTransport: Transport | undefined
  let providedSeat: string | undefined
  const browserTransport = createBrowserTransport()
  if (browserTransport !== undefined && typeof ctx.provide === 'function') {
    try {
      ctx.provide('evolutionClientTransport', browserTransport)
      providedSeat = 'evolutionClientTransport'
      injectedTransport = browserTransport
    } catch {
      /* another provider already owns the canonical seat; `ctx.get` below resolves it */
    }
  }
  const readTransport = (): Transport | undefined => {
    for (const seatName of TRANSPORT_SEATS) {
      try {
        const transport = normalizeTransport(ctx.get?.(seatName))
        if (transport !== undefined) return transport
      } catch {
        /* a refusing seat counts as absent; the call then fails typed TRANSPORT_UNAVAILABLE */
      }
    }
    return injectedTransport
  }
  for (const seatName of TRANSPORT_SEATS) {
    if (seatName === providedSeat) continue
    ctx.inject?.([seatName], (scoped) => {
      const value = (scoped as Record<string, unknown>)[seatName] ?? (ctx.get?.(seatName) as unknown)
      const transport = normalizeTransport(value)
      if (transport !== undefined) injectedTransport = transport
      return () => { injectedTransport = undefined }
    })
  }
  const api = createClientApi({ transport: readTransport })
  const store = createResourceStore()
  const base: WorkbenchBase = {
    api,
    store,
    now: () => Date.now(),
    seat: readConfigForms,
    subscribeSeat,
    sessionId: () => panelSessionId(ctx),
  }
  const faceOf = (lang: Lang): ViewFace => ({ ...base, lang, t: makeT(lang), openView: () => {}, openSkill: () => {} })

  const WorkbenchHost = (): ReactNode => createElement(WorkbenchPage, { base, language, subscribeLocale })
  const SettingsHost = (): ReactNode => {
    useLocaleTick(subscribeLocale)
    return createElement(SettingsPage, { face: faceOf(language()) })
  }
  const InstallScopeHost = (props: { readonly subject?: { readonly kind?: string; readonly pkg?: { readonly name?: string } } }): ReactNode => {
    useLocaleTick(subscribeLocale)
    const face = faceOf(language())
    return createElement(InstallScopeRow, { face, ...(props.subject === undefined ? {} : { subject: props.subject }) })
  }
  const SectionIcon = (props: { readonly size?: number }): ReactNode => {
    const size = props.size ?? 16
    return createElement('svg', {
      width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      strokeWidth: 1.6, strokeLinecap: 'round', 'aria-hidden': true,
    }, createElement('path', { d: 'M12 3v4m0 10v4M3 12h4m10 0h4M5.6 5.6l2.8 2.8m7.2 7.2 2.8 2.8m0-12.8-2.8 2.8M8.4 15.6l-2.8 2.8' }))
  }
  const asSlot = <T,>(component: (props: T) => ReactNode): ((props: never) => ReactNode) => component as unknown as (props: never) => ReactNode
  const sectionLabel = (): string => makeT(language())('settings.title')

  slots.inject('sidebar.panellist', function* () {
    yield slots.register({ name: 'sidebar.panellist', id: WORKBENCH_ID, order: WORKBENCH_ORDER, label: () => makeT(language())('entry.label') }, asSlot(WorkbenchIcon))
    yield slots.register({ name: 'main', key: WORKBENCH_ID, inject: () => ({}) }, asSlot(WorkbenchHost))
  })
  slots.inject('settings.section', function* () {
    yield slots.register({
      name: 'settings.section', id: SECTION_ID, order: SECTION_ORDER, label: sectionLabel,
      ...(localeRegistered ? { locale: NS } : {}),
    }, asSlot(SettingsHost))
  })
  slots.inject('settings.section.icon', function* () {
    yield slots.register({ name: 'settings.section.icon', id: SECTION_ID, order: SECTION_ORDER, label: sectionLabel }, asSlot(SectionIcon))
  })
  slots.inject('plugins.detail.section', function* () {
    yield slots.register({ name: 'plugins.detail.section', id: 'evolution-install-scope' }, asSlot(InstallScopeHost))
  })
}
