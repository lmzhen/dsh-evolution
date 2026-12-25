import { useId, type ReactNode } from 'react'
import type { Lang } from '../../i18n/rows.ts'
import type { Translate } from '../../i18n/index.ts'
import type { ParamCard, ParamField } from '../../models/params.ts'
import { useConfigForm } from '../hooks.tsx'
import { SettingsField } from './SettingsField.tsx'

export interface SettingsCardProps {
  readonly card: ParamCard
  readonly open: boolean
  readonly onToggle: () => void
  readonly lang: Lang
  readonly t: Translate
  readonly busyFields: ReadonlySet<string>
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly drafts: Readonly<Record<string, string>>
  readonly notice: string | undefined
  readonly onActivity: () => void
  readonly onDraft: (field: ParamField, value: string) => void
  readonly onSave: (field: ParamField, value: string | boolean) => void
  readonly onReset: (field: ParamField) => void
  readonly extra?: ReactNode
}
export function SettingsCard(props: SettingsCardProps): ReactNode {
  const { card, open, t } = props
  const snapshot = useConfigForm(card.row)
  const bodyId = useId().replace(/:/g, '')
  const visibleFields = card.fields.filter((field) => field.key !== 'modelWhitelistMode' && field.key !== 'modelWhitelist')
  const count = t('{n} 项', { n: visibleFields.length })
  const loading = snapshot === undefined || (snapshot.status === 'loading' && snapshot.value === undefined && snapshot.base === undefined)
  const unavailable = snapshot?.status === 'unavailable'
  const readonly = snapshot?.writable === false
  return (
    <section className={open ? 'evo-acc is-open' : 'evo-acc'}>
      <button type="button" className="evo-acc-head" aria-expanded={open ? 'true' : 'false'} aria-controls={bodyId} onClick={() => { props.onActivity(); props.onToggle() }}>
        <span className="evo-acc-title">{t(card.titleKey)}</span>
        <span className="evo-acc-sub">{t(card.hintKey)}</span>
        <span className="evo-acc-count">{count}</span>
        <span className="evo-acc-chevron" aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div id={bodyId} className="evo-acc-body">
          <p className="evo-hint">{t(card.hintKey)}</p>
          {props.notice !== undefined ? <p className="evo-saved-note" role="status">{props.notice}</p> : null}
          {loading ? <p className="evo-notice-inline" role="status">{t('正在读取设置…')}</p> : null}
          {unavailable ? <p className="evo-notice-inline" role="status">{t('这个功能没有启动（对应的插件没有安装），暂时无法查看或修改这些设置。')}</p> : null}
          {snapshot === undefined && !loading ? <p className="evo-notice-inline" role="status">{t('设置服务尚未就绪或不可读，暂时无法查看或修改这些设置。')}</p> : null}
          {readonly ? <p className="evo-notice-inline" role="status">{t('当前设置为只读，暂时不能修改。')}</p> : null}
          {snapshot !== undefined && !unavailable ? visibleFields.map((field) => (
            <SettingsField
              key={field.key}
              card={card}
              field={field}
              snapshot={snapshot}
              lang={props.lang}
              t={props.t}
              busy={props.busyFields.has(field.key)}
              error={props.fieldErrors[field.key]}
              draft={props.drafts[field.key]}
              drafts={props.drafts}
              onDraft={(value) => { props.onActivity(); props.onDraft(field, value) }}
              onSave={(value) => { props.onActivity(); props.onSave(field, value) }}
              onReset={() => { props.onActivity(); props.onReset(field) }}
            />
          )) : null}
          {props.extra}
          <p className="evo-compat-note">
            <b>{t('兼容旧版设置')}</b> · {t('旧命名空间')} {card.oldNamespaces.map((ns, i) => <span key={ns}>{i > 0 ? ' / ' : ''}<code>{ns}</code></span>)}
          </p>
        </div>
      ) : null}
    </section>
  )
}
