import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { LOADING, type QueryDef, type QueryHandle, type QuerySnapshot, type QueryTag } from '../core/query.ts'
import { EMPTY_CURSOR, type CursorHandle, type CursorQueryDef, type CursorSnapshot } from '../core/cursor.ts'
import type { CommandDef, CommandHandlers, CommandOutcome, CommandsHandle, Notice } from '../core/commands.ts'
import type { Failure, Result } from '../core/errors.ts'
import { failureLine } from '../core/errors.ts'
import { makeT } from '../i18n/index.ts'
import type { Lang } from '../i18n/rows.ts'
import { attachConfigForm } from '../platform/config-forms.ts'
import type { ConfigFormSnapshotLike } from '../platform/context.ts'
import { useRuntime } from './runtime.tsx'
import type { WorkbenchUiState } from './ui-state.ts'

export function useQuery<P, T>(def: QueryDef<P, T>, params: P): QueryHandle<T> {
  const { queries } = useRuntime()
  const key = def.key(params)
  const paramsRef = useRef(params); paramsRef.current = params
  const subscribe = useCallback((cb: () => void) => queries.subscribe(key, cb), [queries, key])
  const getSnapshot = useCallback(() => queries.peek<T>(key) ?? (LOADING as QuerySnapshot<T>), [queries, key])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  useEffect(() => queries.retain(def, paramsRef.current), [queries, def, key])
  const refresh = useCallback(() => { queries.refresh(def, paramsRef.current) }, [queries, def, key])
  return { snapshot, refresh, retry: refresh }
}

export function useCursorQuery<P, T>(def: CursorQueryDef<P, T>, params: P): CursorHandle<T> {
  const { cursors } = useRuntime()
  const key = def.key(params)
  const paramsRef = useRef(params); paramsRef.current = params
  const subscribe = useCallback((cb: () => void) => cursors.subscribe(key, cb), [cursors, key])
  const getSnapshot = useCallback(() => cursors.peek<T>(key) ?? (EMPTY_CURSOR as CursorSnapshot<T>), [cursors, key])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  useEffect(() => cursors.retain(def, paramsRef.current), [cursors, def, key])
  const refresh = useCallback(() => { cursors.refresh(def, paramsRef.current) }, [cursors, def, key])
  const loadMore = useCallback(() => { cursors.loadMore(def, paramsRef.current) }, [cursors, def, key])
  return { snapshot, refresh, retry: refresh, loadMore, retryMore: loadMore }
}

export function useUi<K extends keyof WorkbenchUiState>(slice: K): [WorkbenchUiState[K], (patch: Partial<WorkbenchUiState[K]>) => void] {
  const { ui } = useRuntime()
  const getSnapshot = useCallback(() => ui.getState()[slice], [ui, slice])
  const value = useSyncExternalStore(ui.subscribe, getSnapshot, getSnapshot)
  const patch = useCallback((p: Partial<WorkbenchUiState[K]>) => { ui.patch(slice, p) }, [ui, slice])
  return [value, patch]
}

export function useConfigForm(entryId: string): ConfigFormSnapshotLike | undefined {
  const { configForms } = useRuntime()
  const [snapshot, setSnapshot] = useState<ConfigFormSnapshotLike | undefined>(() => configForms.get(entryId)?.getSnapshot())
  useEffect(() => {
    const onChange = (): void => { setSnapshot(configForms.get(entryId)?.getSnapshot()) }
    const attachment = attachConfigForm(configForms, entryId, onChange)
    setSnapshot(attachment.getSnapshot())
    return () => attachment.dispose()
  }, [configForms, entryId])
  return snapshot
}

export function useCommands(lang: Lang): CommandsHandle {
  const runtime = useRuntime()
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const alive = useRef(true)
  const t = useMemo(() => makeT(lang), [lang])
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  const invokeHandler = useCallback(async <A,>(handler: ((arg: A) => void | Promise<void>) | undefined, arg: A): Promise<void> => {
    if (handler === undefined || !alive.current) return
    try { await handler(arg) } catch (error) { console.error('evolution-ui: command UI handler failed', error) }
  }, [])
  const run = useCallback(<P, R>(def: CommandDef<P, R>, params: P, handlers?: CommandHandlers<R>): Promise<R | undefined> => {
    const key = def.id + ':' + (def.busyKey?.(params) ?? '')
    const showNotice = (tone: Notice['tone'], text: string | undefined): void => {
      if (alive.current && text !== undefined && text !== '') setNotice({ tone, text })
    }
    const outcomeNotice = (o: CommandOutcome): string | undefined => o.noticeKey === undefined ? undefined : t(o.noticeKey, o.noticeParams)
    const doInvalidate = (tags: readonly QueryTag[] | 'all-data' | null | undefined): void => {
      if (tags === null || tags === undefined) return
      try { runtime.invalidate(tags) } catch (error) { console.error('evolution-ui: invalidate after command failed', error) }
    }
    const failureTags = (failure: Failure): readonly QueryTag[] | 'all-data' | null => {
      if (def.failureInvalidate !== undefined) { try { return def.failureInvalidate(failure) } catch (error) { console.error('evolution-ui: failureInvalidate threw', error); return 'all-data' } }
      return runtime.isRecoverable(failure.code) ? 'all-data' : null
    }
    const perform = async (): Promise<R | undefined> => {
      if (alive.current) { setBusy(key); setNotice(null) }
      let result: Result<R>
      try { result = await def.run(runtime.api, params) }
      catch (error) {
        const failure: Failure = { kind: 'server', status: 0, message: error instanceof Error ? error.message : String(error) }
        showNotice('error', failureLine(lang, failure, 'action'))
        await invokeHandler(handlers?.onFailure, failure)
        doInvalidate(failureTags(failure))
        if (alive.current) setBusy(null)
        return undefined
      }
      try {
        if (!result.ok) {
          showNotice('error', failureLine(lang, result.failure, 'action'))
          await invokeHandler(handlers?.onFailure, result.failure)
          doInvalidate(failureTags(result.failure))
          return undefined
        }
        let verdict: CommandOutcome
        try { verdict = def.outcome?.(result.data) ?? { status: 'ok' } }
        catch (error) { console.error('evolution-ui: command outcome evaluator failed', error); verdict = { status: 'ok' } }
        let text: string | undefined
        try { text = outcomeNotice(verdict) } catch (error) { console.error('evolution-ui: command notice failed', error); text = undefined }
        if (verdict.status === 'failed') {
          const failure: Failure = { kind: 'refused', status: 0, ...(verdict.code === undefined ? {} : { code: verdict.code }), message: verdict.code ?? 'refused' }
          showNotice(verdict.noticeTone ?? 'error', text ?? failureLine(lang, failure, 'action'))
          await invokeHandler(handlers?.onFailure, failure)
          doInvalidate(verdict.invalidate !== undefined ? verdict.invalidate : failureTags(failure))
          return undefined
        }
        if (verdict.status === 'neutral') {
          if (text !== undefined) showNotice(verdict.noticeTone ?? 'info', text)
          doInvalidate(verdict.invalidate !== undefined ? verdict.invalidate : null)
          return undefined
        }
        if (verdict.noticeKey !== undefined) showNotice(verdict.noticeTone ?? 'ok', text)
        if (alive.current) await invokeHandler(handlers?.onSuccess, result.data)
        let tags: readonly QueryTag[] | 'all-data' | null
        if (verdict.invalidate !== undefined) tags = verdict.invalidate
        else {
          try { tags = def.invalidate(result.data) } catch (error) { console.error('evolution-ui: command invalidate evaluator failed', error); tags = 'all-data' }
        }
        doInvalidate(tags)
        return result.data
      } finally {
        if (alive.current) setBusy(null)
      }
    }
    const next = queue.current.then(perform, perform)
    queue.current = next.then(() => undefined, () => undefined)
    return next
  }, [runtime, lang, invokeHandler, t])
  return { busy, notice, setNotice, clearNotice: useCallback(() => { setNotice(null) }, []), run }
}

export function useMediaQuery(query: string): boolean {
  const get = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false
  const subscribe = useCallback((cb: () => void) => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
    const mql = window.matchMedia(query)
    mql.addEventListener?.('change', cb)
    return () => { mql.removeEventListener?.('change', cb) }
  }, [query])
  return useSyncExternalStore(subscribe, get, () => false)
}

export function useElementWidth<T extends Element>(): readonly [(node: T | null) => void, number] {
  const [node, setNode] = useState<T | null>(null)
  const [width, setWidth] = useState(0)
  const bind = useCallback((el: T | null) => { setNode(el) }, [])
  useLayoutEffect(() => {
    if (node === null) { setWidth(0); return }
    const read = (): void => { setWidth(node.getBoundingClientRect().width) }
    read()
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', read); return () => { window.removeEventListener('resize', read) } }
    const ro = new ResizeObserver(read); ro.observe(node)
    return () => { ro.disconnect() }
  }, [node])
  return [bind, width] as const
}

export function useSplitNarrow(): readonly [(node: HTMLDivElement | null) => void, boolean] {
  const [bind, width] = useElementWidth<HTMLDivElement>()
  return [bind, width > 0 && width < 720] as const
}

export const WorkbenchLayoutContext = createContext<boolean>(false)
export function useWorkbenchCompact(): boolean { return useContext(WorkbenchLayoutContext) }

export function useArmed(): readonly [string | null, (key: string | null) => void] {
  const [armed, setArmed] = useState<string | null>(null)
  useEffect(() => () => { setArmed(null) }, [])
  return [armed, setArmed] as const
}
