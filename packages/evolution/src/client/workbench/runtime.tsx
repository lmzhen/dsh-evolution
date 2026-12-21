import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import type { ClientApi } from '../core/api.ts'
import type { QueryClient, QueryTag } from '../core/query.ts'
import type { CursorCache } from '../core/cursor.ts'
import type { ChatPort } from '../platform/chat.ts'
import type { ConfigFormsPort } from '../platform/config-forms.ts'
import type { LayoutPort } from '../platform/layout.ts'
import type { LanguageReader } from '../platform/seats.ts'
import type { UiStore, WorkbenchViewId } from './ui-state.ts'
import { makeT, type Translate } from '../i18n/index.ts'
import type { Lang } from '../i18n/rows.ts'

export interface Runtime {
  readonly api: ClientApi
  readonly queries: QueryClient
  readonly cursors: CursorCache
  readonly ui: UiStore
  readonly chat: ChatPort
  readonly sessionId: () => string | undefined
  readonly configForms: ConfigFormsPort
  readonly layout: LayoutPort
  readonly language: LanguageReader
  readonly invalidate: (tags: readonly QueryTag[] | 'all-data') => void
  readonly isRecoverable: (code: string | undefined) => boolean
  readonly now: () => number
  readonly scrollMemory: Map<WorkbenchViewId, number>
  readonly nextFocusSeq: () => number
  requestFocus(target: 'page' | 'skillDetail', view: WorkbenchViewId): void
  clearFocus(seq: number): void
  dispose(): void
}

export interface CreateRuntimeArgs {
  readonly api: ClientApi
  readonly queries: QueryClient
  readonly cursors: CursorCache
  readonly ui: UiStore
  readonly chat: ChatPort
  readonly sessionId: () => string | undefined
  readonly configForms: ConfigFormsPort
  readonly layout: LayoutPort
  readonly language: LanguageReader
  readonly invalidate: (tags: readonly QueryTag[] | 'all-data') => void
  readonly isRecoverable: (code: string | undefined) => boolean
  readonly now: () => number
}

export function createRuntime(args: CreateRuntimeArgs): Runtime {
  const scrollMemory = new Map<WorkbenchViewId, number>()
  let focusSeq = 0
  let disposed = false
  const nextFocusSeq = (): number => { focusSeq += 1; return focusSeq }
  return {
    ...args,
    scrollMemory,
    nextFocusSeq,
    requestFocus(target, view) {
      if (disposed) return
      args.ui.patch('shell', { focusRequest: { seq: nextFocusSeq(), target, view } })
    },
    clearFocus(seq) {
      const current = args.ui.getState().shell.focusRequest
      if (current !== null && current.seq === seq) args.ui.patch('shell', { focusRequest: null })
    },
    dispose() {
      disposed = true
      scrollMemory.clear()
    },
  }
}

const RuntimeContext = createContext<Runtime | undefined>(undefined)

export function RuntimeProvider(props: { readonly runtime: Runtime; readonly children: ReactNode }): ReactNode {
  return <RuntimeContext.Provider value={props.runtime}>{props.children}</RuntimeContext.Provider>
}

export function useRuntime(): Runtime {
  const runtime = useContext(RuntimeContext)
  if (runtime === undefined) throw new Error('evolution-ui: RuntimeProvider missing')
  return runtime
}

export function useLang(): Lang {
  const { language } = useRuntime()
  return useSyncExternalStore(language.subscribe, language.current, language.current)
}

export function useT(): Translate {
  const lang = useLang()
  return useMemo(() => makeT(lang), [lang])
}
