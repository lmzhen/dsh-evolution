import { createElement, type ReactNode } from 'react'
import type { ClientContext, LocaleSeat, SlotsSeat } from './platform/context.ts'
import { createLanguageReader, createSessionIdReader, readSeat } from './platform/seats.ts'
import { createConfigFormsPort } from './platform/config-forms.ts'
import { createTransportPort } from './platform/transport.ts'
import { createLayoutPort } from './platform/layout.ts'
import { createChatPort } from './platform/chat.ts'
import { createClientApi } from './core/api.ts'
import { createQueryClient } from './core/query.ts'
import { createCursorCache } from './core/cursor.ts'
import { isRecoverable } from './core/commands.ts'
import type { QueryTag } from './core/query.ts'
import { createUiStore, INITIAL_UI_STATE } from './workbench/ui-state.ts'
import { createRuntime, RuntimeProvider } from './workbench/runtime.tsx'
import { WorkbenchRoot, WORKBENCH_ID, WORKBENCH_ORDER, WorkbenchIcon } from './workbench/WorkbenchRoot.tsx'
import { SettingsPage } from './workbench/settings/SettingsPage.tsx'
import { InstallScopeRow } from './workbench/settings/InstallScopeRow.tsx'
import { CSS, CSS_TAG_ID, injectStyles, type StyleDocument } from './styles/index.ts'
import { dictionariesByLocale, makeT } from './i18n/index.ts'

export const name = 'evolution-ui'
export const inject = ['slots', 'locale'] as const
export const NS = 'evolution'
export const SECTION_ID = 'evolution'
export const SECTION_ORDER = 25

export function apply(ctx: ClientContext): void {
  const slots = readSeat<SlotsSeat>(ctx, 'slots')
  const locale = readSeat<LocaleSeat>(ctx, 'locale')
  if (slots === undefined || locale === undefined) {
    ctx.logger?.warn?.('evolution-ui: client slots/locale seats are not mounted; workbench not registered')
    return
  }
  const doc = (globalThis as { document?: StyleDocument }).document
  ctx.effect?.(() => injectStyles(doc, CSS, CSS_TAG_ID), 'evolution-ui: styles')
  let localeRegistered = false
  ctx.effect?.(() => {
    try {
      const dispose = locale.register(NS, dictionariesByLocale())
      localeRegistered = true
      return dispose
    } catch (error) {
      ctx.logger?.warn?.('evolution-ui: locale dictionary refused; local 8-language fallback stays active: ' + String(error))
      return () => {}
    }
  }, 'evolution-ui: locale')
  const configForms = createConfigFormsPort(ctx)
  const transport = createTransportPort(ctx)
  const api = createClientApi({ transport: transport.get })
  const chat = createChatPort(ctx)
  const sessionId = createSessionIdReader(ctx)
  const language = createLanguageReader(locale)
  const layout = createLayoutPort(ctx)
  const queries = createQueryClient({ api, now: () => Date.now() })
  const cursors = createCursorCache({ api, now: () => Date.now() })
  const ui = createUiStore(INITIAL_UI_STATE)
  const invalidate = (tags: readonly QueryTag[] | 'all-data'): void => { queries.invalidate(tags); cursors.invalidate(tags) }
  const runtime = createRuntime({ api, queries, cursors, ui, chat, sessionId, configForms, language, layout, invalidate, isRecoverable, now: () => Date.now() })
  ctx.effect?.(() => () => {
    runtime.dispose()
    queries.dispose()
    cursors.dispose()
    configForms.dispose()
    transport.dispose()
  }, 'evolution-ui: runtime')
  const asSlot = <P,>(Component: (props: P) => ReactNode): ((props: never) => ReactNode) => Component as unknown as (props: never) => ReactNode
  const withRuntime = (node: ReactNode): ReactNode => createElement(RuntimeProvider, { runtime, children: node })
  const WorkbenchHost = (): ReactNode => withRuntime(createElement(WorkbenchRoot))
  const SettingsHost = (props: { readonly close?: () => void }): ReactNode => withRuntime(createElement(SettingsPage, props.close === undefined ? {} : { onClose: props.close }))
  const InstallScopeHost = (props: { readonly subject?: { readonly kind?: string; readonly pkg?: { readonly name?: string } } }): ReactNode =>
    withRuntime(createElement(InstallScopeRow, props.subject === undefined ? {} : { subject: props.subject }))
  const sectionLabel = (): string => makeT(language.current())('settings.title')
  const SectionIcon = (props: { readonly size?: number }): ReactNode => createElement(WorkbenchIcon, { size: props.size ?? 16, section: true })

  slots.inject('sidebar.panellist', function* () {
    yield slots.register({ name: 'sidebar.panellist', id: WORKBENCH_ID, order: WORKBENCH_ORDER, label: () => makeT(language.current())('entry.label') }, asSlot(WorkbenchIcon))
    yield slots.register({ name: 'main', key: WORKBENCH_ID, inject: () => ({}) }, asSlot(WorkbenchHost))
  })
  slots.inject('settings.section', function* () {
    yield slots.register({ name: 'settings.section', id: SECTION_ID, order: SECTION_ORDER, label: sectionLabel, ...(localeRegistered ? { locale: NS } : {}) }, asSlot(SettingsHost))
  })
  slots.inject('settings.section.icon', function* () {
    yield slots.register({ name: 'settings.section.icon', id: SECTION_ID, order: SECTION_ORDER, label: sectionLabel }, asSlot(SectionIcon))
  })
  slots.inject('plugins.detail.section', function* () {
    yield slots.register({ name: 'plugins.detail.section', id: 'evolution-install-scope' }, asSlot(InstallScopeHost))
  })
}
