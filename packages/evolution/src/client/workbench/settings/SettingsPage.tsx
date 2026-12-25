import { useRef, useState, type ReactNode } from 'react'
import { groupCards, SETTINGS_GROUP_COPY } from '../../models/params.ts'
import { resetFieldAction, saveFieldAction, type SettingsOpsCtx } from './settings-ops.ts'
import { useT, useLang, useRuntime } from '../runtime.tsx'
import { useUi } from '../hooks.tsx'
import { WORKBENCH_ID } from '../WorkbenchRoot.tsx'
import { DiagnosticsCard } from './DiagnosticsCard.tsx'
import { FAMILY_VERSION } from './install-scope.ts'
import { SettingsCard } from './SettingsCard.tsx'
import { ModelWhitelistSection } from './ModelWhitelistSection.tsx'
export { FAMILY_VERSION, PRODUCT_BUNDLE } from './install-scope.ts'

export function SettingsPage(props: { readonly onClose?: () => void }): ReactNode {
  const t = useT()
  const lang = useLang()
  const runtime = useRuntime()
  const [settingsUi, patchSettings] = useUi('settings')
  const [busyFields, setBusyFields] = useState<ReadonlySet<string>>(() => new Set())
  const busyRef = useRef<ReadonlySet<string>>(new Set())
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({})
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({})
  const [notices, setNotices] = useState<Readonly<Record<string, string>>>({})
  const setBusy = (key: string, on: boolean): void => {
    const next = new Set(busyRef.current)
    if (on) next.add(key); else next.delete(key)
    busyRef.current = next
    setBusyFields(next)
  }
  const setFieldError = (key: string, message: string | undefined): void => {
    setFieldErrors((prev) => { const next = { ...prev }; if (message === undefined) delete next[key]; else next[key] = message; return next })
  }
  const setDraft = (key: string, value: string | undefined): void => {
    setDrafts((prev) => { const next = { ...prev }; if (value === undefined) delete next[key]; else next[key] = value; return next })
  }
  const setNotice = (rowId: string, message: string | undefined): void => {
    setNotices((prev) => { const next = { ...prev }; if (message === undefined) delete next[rowId]; else next[rowId] = message; return next })
  }
  const opsCtx: SettingsOpsCtx = { runtime, t, busyRef, setBusy, setFieldError, setDraft, setNotice }
  const openDiagnostics = (tab: 'run' | 'params'): string | null => {
    const ok = runtime.layout.selectPanel(WORKBENCH_ID)
    if (!ok) return t('无法打开诊断；请先关闭设置，再从工作台左侧进入「诊断与参数」。')
    runtime.ui.patch('shell', { view: 'diagnostics', explicitChoice: true, landingSettled: true, helpOpen: false, focusRequest: null })
    runtime.ui.patch('diagnostics', tab === 'params' ? { tab, paramGroup: '' } : { tab })
    props.onClose?.()
    const raf = (cb: () => void): void => { if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => { cb() }); else setTimeout(cb, 0) }
    raf(() => { raf(() => { runtime.requestFocus('page', 'diagnostics') }) })
    return null
  }
  const toggleCard = (rowId: string): void => {
    const open = settingsUi.openCards.includes(rowId)
    patchSettings({ openCards: open ? settingsUi.openCards.filter((id) => id !== rowId) : [...settingsUi.openCards, rowId] })
    if (open) setNotice(rowId, undefined)
  }
  return (
    <div className="evo-settings-page">
      <header className="evo-settings-head">
        <div>
          <h2>{t('能力进化')}</h2>
        </div>
      </header>
      <div className="evo-settings-scroll">
        <p className="evo-settings-lede">{t('所有可改的参数按功能列在下面；没列出的由安装时的配置决定。')}</p>
        <p className="evo-settings-version">{t('版本 {version} · 能力进化设置与技能历史', { version: FAMILY_VERSION })}</p>
        {groupCards().map((group) => (
          <div key={group.group}>
            <h3 className="evo-settings-group">{t(SETTINGS_GROUP_COPY[group.group])}</h3>
            {group.cards.map((card) => (
              <SettingsCard
                key={card.row}
                card={card}
                open={settingsUi.openCards.includes(card.row)}
                onToggle={() => { toggleCard(card.row) }}
                lang={lang}
                t={t}
                busyFields={busyFields}
                fieldErrors={fieldErrors}
                drafts={drafts}
                notice={notices[card.row]}
                onActivity={() => { if (notices[card.row] !== undefined) setNotice(card.row, undefined) }}
                onDraft={(field, value) => { setDraft(field.key, value) }}
                onSave={(field, value) => { void saveFieldAction(opsCtx, card.row, field, value) }}
                onReset={(field) => { void resetFieldAction(opsCtx, card.row, field) }}
                extra={card.row === 'review' ? <ModelWhitelistSection t={t} /> : undefined}
              />
            ))}
          </div>
        ))}
        <h3 className="evo-settings-group">{t('诊断与参数')}</h3>
        <DiagnosticsCard onOpen={openDiagnostics} />
      </div>
    </div>
  )
}
