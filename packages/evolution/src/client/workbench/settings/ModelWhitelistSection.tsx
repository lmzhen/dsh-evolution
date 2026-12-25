import { useEffect, useState, type ReactNode } from 'react'
import type { ReviewViewData, WhitelistView } from '../../../shared/contract.ts'
import { normalizeRoute, routeKey, sameRouteSet, type ModelRoute } from '../../../shared/model-whitelist.ts'
import { q } from '../../core/queries.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { Switch } from '../../ui/primitives/Switch.tsx'
import { useConfigForm, useQuery } from '../hooks.tsx'
import { useRuntime, useT } from '../runtime.tsx'

interface SnapshotLike { readonly status?: string; readonly value?: Record<string, unknown>; readonly base?: Record<string, unknown>; readonly revision?: number }
interface FormLike { mutate(ops: readonly { readonly op: 'set' | 'unset'; readonly path: readonly string[]; readonly value?: unknown }[], expectedRevision?: number): Promise<boolean> }

function savedOf(value: unknown): { models: ModelRoute[]; invalidCount: number } {
  if (value === undefined) return { models: [], invalidCount: 0 }
  if (!Array.isArray(value)) return { models: [], invalidCount: 1 }
  const models: ModelRoute[] = []; let invalidCount = 0
  for (const item of value) { const route = normalizeRoute(item); if (route === undefined) invalidCount += 1; else models.push(route) }
  return { models, invalidCount }
}
const modeOf = (raw: unknown): boolean | null => raw === true ? true : raw === false || raw === undefined ? false : null
const routeLabel = (route: ModelRoute): string => `${route.provider}/${route.model}`

interface Actions {
  readonly t: ReturnType<typeof useT>
  readonly form: FormLike | undefined
  readonly revision: number | undefined
  readonly modeOn: boolean | null
  readonly savedValid: readonly ModelRoute[]
  readonly invalidCount: number
  readonly draft: readonly ModelRoute[]
  readonly busy: boolean
  readonly selectionChanged: boolean
  readonly refresh: () => void
  readonly alert: (text: string) => void
  readonly notice: (text: string) => void
  readonly close: () => void
}
async function resetWhitelist(a: Actions): Promise<void> {
  if (a.busy || a.selectionChanged) return
  const empty = a.savedValid.length === 0 && a.invalidCount === 0
  if (a.modeOn === false && empty) return
  a.alert('')
  if (a.modeOn === false) {
    if (typeof window !== 'undefined' && !window.confirm(a.t('清空模型白名单？'))) return
    const ok = await a.form?.mutate([{ op: 'unset', path: ['modelWhitelist'] }], a.revision) === true
    if (!ok) a.alert(a.t('保存模型白名单失败，请重试。'))
    else { a.notice(a.t('已清空模型白名单。')); a.close(); a.refresh() }
    return
  }
  const prompt = a.modeOn === null || !empty ? a.t('关闭白名单模式并清空模型白名单？') : a.t('关闭白名单模式？')
  if (typeof window !== 'undefined' && !window.confirm(prompt)) return
  const off = await a.form?.mutate([{ op: 'set', path: ['modelWhitelistMode'], value: false }], a.revision) === true
  if (!off) { a.alert(a.t('关闭白名单模式失败，请重试。')); return }
  if (!empty) {
    const cleared = await a.form?.mutate([{ op: 'unset', path: ['modelWhitelist'] }]) === true
    if (!cleared) { a.alert(a.t('已关闭白名单模式，但清空模型白名单失败，请重试。')); a.refresh(); return }
    a.notice(a.t('已关闭白名单模式并清空模型白名单。'))
  } else a.notice(a.t('已关闭白名单模式。'))
  a.close(); a.refresh()
}

function WhitelistHeader(props: { readonly t: ReturnType<typeof useT>; readonly modeOn: boolean | null; readonly hidden: boolean; readonly busy: boolean; readonly onToggle: () => void }): ReactNode {
  const { t, modeOn, hidden, busy } = props
  return (
    <div className="evo-wl-head">
      <div>
        <p className="evo-field-label">{t('白名单模式')}</p>
        <p className="evo-field-help">{t('只允许名单内的模型触发自动复核或执行整理；默认关闭。')}</p>
      </div>
      {modeOn !== null && !hidden ? (
        <div className="evo-field-control">
          <Switch checked={modeOn} disabled={busy} label={t('白名单模式')} onChange={() => { props.onToggle() }} />
          <span className="evo-tiny">{modeOn ? t('白名单模式已开启') : t('白名单模式已关闭')}</span>
        </div>
      ) : null}
    </div>
  )
}
function WhitelistStatus(props: { readonly t: ReturnType<typeof useT>; readonly errorState: boolean; readonly refreshFailed: boolean; readonly modeOn: boolean | null; readonly invalidCount: number; readonly notice: string | null; readonly alert: string | null; readonly loading: boolean; readonly refreshing: boolean; readonly onRetry: () => void }): ReactNode {
  const { t } = props
  return (
    <>
      {props.errorState ? <div className="evo-notice danger" role="alert"><p>{t('无法读取模型白名单状态，请重试。')}</p><Button type="button" size="sm" loading={props.refreshing} onClick={props.onRetry}>{t('重试')}</Button></div> : null}
      {props.loading ? <p className="evo-notice-inline" role="status">{t('正在读取白名单状态…')}</p> : null}
      {!props.errorState && props.refreshFailed ? <p className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</p> : null}
      {!props.errorState && props.modeOn === null ? <p className="evo-notice warn" role="alert">{t('模型白名单模式配置异常：自动复核不会运行，模型通过插件工具写入也会被拒绝。请恢复默认（关闭白名单模式）后重新配置；也可以先打开选择模型核对名单。')}</p> : null}
      {!props.errorState && props.modeOn === true && props.invalidCount > 0 ? <p className="evo-notice warn" role="alert">{t('模型白名单配置无效：自动复核不会运行，模型通过插件工具写入也会被拒绝。可以打开选择模型重新保存，或恢复默认。')}</p> : null}
      {!props.errorState && props.modeOn === false && props.invalidCount > 0 ? <p className="evo-notice warn" role="status">{t('白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。')}</p> : null}
      {props.notice !== null && props.notice !== '' ? <p className="evo-saved-note" role="status">{props.notice}</p> : null}
      {props.alert !== null && props.alert !== '' ? <p className="evo-notice danger" role="alert">{props.alert}</p> : null}
    </>
  )
}
function WhitelistPanel(props: { readonly t: ReturnType<typeof useT>; readonly options: readonly ModelRoute[]; readonly selectedKeys: ReadonlySet<string>; readonly savedKeys: ReadonlySet<string>; readonly busy: boolean; readonly saving: boolean; readonly selectionChanged: boolean; readonly invalidCount: number; readonly refreshing: boolean; readonly refreshFailed: boolean; readonly empty: boolean; readonly onToggle: (route: ModelRoute) => void; readonly onSave: () => void; readonly onCancel: () => void }): ReactNode {
  const { t } = props
  return (
    <div className="evo-wl-panel">
      {props.empty ? <p className="evo-hint">{props.refreshing ? t('模型列表加载中…') : t('当前没有可选的模型。')}</p> : null}
      {props.refreshFailed ? <p className="evo-hint">{t('模型列表读取失败，仍可编辑已保存的模型。')}</p> : null}
      <div className="evo-wl-models" role="group" aria-label={t('打开选择模型')}>
        {props.options.map((route) => { const key = routeKey(route); return (
          <label key={key} className="evo-wl-option">
            <input type="checkbox" checked={props.selectedKeys.has(key)} disabled={props.busy} onChange={() => { props.onToggle(route) }} />
            <span>{routeLabel(route)}</span>{props.savedKeys.has(key) ? <span className="evo-meta">{t('已保存')}</span> : null}
          </label>
        ) })}
      </div>
      <div className="evo-field-control">
        <Button type="button" size="sm" variant="ink" disabled={props.busy || (!props.selectionChanged && props.invalidCount === 0)} loading={props.saving} onClick={props.onSave}>{t('保存选择')}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={props.busy} onClick={props.onCancel}>{t('取消')}</Button>
        {props.selectionChanged ? <span className="evo-hint">{t('先保存或取消模型选择，再恢复默认。')}</span> : null}
      </div>
    </div>
  )
}

export function ModelWhitelistSection(props: { readonly t?: ReturnType<typeof useT> }): ReactNode {
  const t = props.t ?? useT()
  const runtime = useRuntime()
  const snapshot = useConfigForm('review') as SnapshotLike | undefined
  const review = useQuery(q.review, undefined)
  const [panelOpen, setPanelOpen] = useState(false)
  const [draft, setDraft] = useState<ModelRoute[]>([])
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [alert, setAlert] = useState<string | null>(null)
  const form = runtime.configForms.get('review') as FormLike | undefined
  const rawMode = snapshot?.value?.modelWhitelistMode !== undefined ? snapshot.value.modelWhitelistMode : snapshot?.base?.modelWhitelistMode
  const rawWhitelist = snapshot?.value?.modelWhitelist !== undefined ? snapshot.value.modelWhitelist : snapshot?.base?.modelWhitelist
  const { models: savedValid, invalidCount } = savedOf(rawWhitelist)
  const modeOn = modeOf(rawMode)
  const data = review.snapshot.data as ReviewViewData | undefined
  const wl = data?.view?.whitelist as WhitelistView | undefined
  const failureCode = (review.snapshot as { readonly failure?: { readonly code?: string } }).failure?.code
  const inactive = wl === undefined && review.snapshot.data === undefined && (review.snapshot.status === 'failed' ? (failureCode === 'SERVICE_UNAVAILABLE' || failureCode === 'NOT_FOUND') : (review.snapshot.status === 'loading' || review.snapshot.status === 'ready'))
  const errorState = wl?.readError === true || wl?.degraded === true || data?.view?.degraded === true || review.snapshot.status === 'failed' || snapshot?.status === 'unavailable'
  const loading = snapshot === undefined || snapshot.status === 'loading' || review.snapshot.refreshing === true
  const refreshing = review.snapshot.refreshing === true
  const busy = saving || refreshing
  const selectionChanged = panelOpen && !sameRouteSet(draft, savedValid)
  const savedKeys = new Set(savedValid.map(routeKey))
  const options: ModelRoute[] = []; const seen = new Set<string>()
  for (const route of [...savedValid, ...draft, ...(wl?.catalog ?? [])]) { const key = routeKey(route); if (seen.has(key)) continue; seen.add(key); options.push(route) }
  const selectedKeys = new Set((panelOpen ? draft : savedValid).map(routeKey))
  useEffect(() => { if (panelOpen) setDraft(savedValid.map((route) => ({ ...route }))) /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [panelOpen])
  const openPanel = (): void => { setPanelOpen(true); setDraft(savedValid.map((route) => ({ ...route }))); setNotice(null); setAlert(null) }
  const toggle = (route: ModelRoute): void => { const key = routeKey(route); setDraft((prev) => prev.some((r) => routeKey(r) === key) ? prev.filter((r) => routeKey(r) !== key) : [...prev, { provider: route.provider, model: route.model }]) }
  const save = async (): Promise<void> => {
    if (busy) return
    if (modeOn === true && draft.length === 0) { setAlert(t('至少保留一个模型；或先关闭白名单模式。')); return }
    setSaving(true); setAlert(null); setNotice(null)
    try {
      const ok = await form?.mutate([{ op: 'set', path: ['modelWhitelist'], value: draft.map((r) => ({ provider: r.provider, model: r.model })) }], snapshot?.revision) === true
      if (!ok) setAlert(t('保存模型白名单失败，请重试。'))
      else { setPanelOpen(false); setNotice(t('已保存模型白名单。')); review.refresh() }
    } finally { setSaving(false) }
  }
  const toggleMode = async (): Promise<void> => {
    if (busy || modeOn === null) return
    setAlert(null); setNotice(null); setSaving(true)
    try {
      if (modeOn === true) {
        const ok = await form?.mutate([{ op: 'set', path: ['modelWhitelistMode'], value: false }], snapshot?.revision) === true
        if (!ok) setAlert(t('关闭白名单模式失败，请重试。')); else { setNotice(t('已关闭白名单模式。')); review.refresh() }
      } else {
        if (selectionChanged) { setAlert(t('先保存或取消模型选择，再恢复默认。')); return }
        if (savedValid.length === 0 || invalidCount > 0) { setAlert(t('至少选择一个模型；或先关闭白名单模式。')); openPanel(); return }
        const ok = await form?.mutate([{ op: 'set', path: ['modelWhitelistMode'], value: true }], snapshot?.revision) === true
        if (!ok) setAlert(t('开启白名单模式失败，请重试。')); else { setNotice(t('白名单模式已开启')); review.refresh() }
      }
    } finally { setSaving(false) }
  }
  const close = (): void => {
    if (selectionChanged && typeof window !== 'undefined' && !window.confirm(t('放弃未保存的模型选择？'))) return
    setPanelOpen(false); setDraft([]); setAlert(null)
  }
  if (inactive) return null
  const empty = savedValid.length === 0 && invalidCount === 0
  return (
    <section className="evo-wl-section" aria-label={t('白名单模式')}>
      <WhitelistHeader t={t} modeOn={modeOn} hidden={errorState} busy={busy} onToggle={() => { void toggleMode() }} />
      {!errorState ? <p className="evo-field-help">{t('名单外模型的 memory / skill_manage 写入会被拒绝；只读查询、搜索与平台自带工具不受影响。')}</p> : null}
      <WhitelistStatus t={t} errorState={errorState} refreshFailed={review.snapshot.refreshFailure !== undefined} modeOn={modeOn} invalidCount={invalidCount} notice={notice} alert={alert} loading={loading} refreshing={refreshing} onRetry={() => { review.refresh() }} />
      {!errorState ? (
        <div className="evo-field-control">
          <Button type="button" size="sm" onClick={panelOpen ? close : openPanel} disabled={busy}>{panelOpen ? t('收起模型列表') : t('打开选择模型')}</Button>
          <span className="evo-meta">{t('已选 {n} 个', { n: (panelOpen ? draft : savedValid).length })}</span>
          <Button type="button" size="sm" variant="ghost" onClick={() => { void resetWhitelist({ t, form, revision: snapshot?.revision, modeOn, savedValid, invalidCount, draft, busy, selectionChanged, refresh: () => { review.refresh() }, alert: setAlert, notice: setNotice, close }) }} disabled={busy || selectionChanged || (modeOn === false && empty)} title={modeOn === false && empty ? t('没有可清空的模型。') : undefined}>{t('恢复默认')}</Button>
        </div>
      ) : null}
      {panelOpen && !errorState ? <WhitelistPanel t={t} options={options} selectedKeys={selectedKeys} savedKeys={savedKeys} busy={busy} saving={saving} selectionChanged={selectionChanged} invalidCount={invalidCount} refreshing={refreshing} refreshFailed={review.snapshot.refreshFailure !== undefined} empty={options.length === 0} onToggle={toggle} onSave={() => { void save() }} onCancel={close} /> : null}
    </section>
  )
}
