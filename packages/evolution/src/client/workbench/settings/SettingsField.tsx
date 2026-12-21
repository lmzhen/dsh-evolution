import type { ReactNode } from 'react'
import type { ConfigFormSnapshotLike } from '../../platform/context.ts'
import type { Lang } from '../../i18n/rows.ts'
import type { Translate } from '../../i18n/index.ts'
import { controlText, effectiveValue, fieldHelpText, fieldStates, fieldTitle, fieldUnit, invalidReason, isOverridden, peerOf, selectChoices, type ParamCard, type ParamField } from '../../models/params.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { Switch } from '../../ui/primitives/Switch.tsx'

export interface SettingsFieldProps {
  readonly card: ParamCard
  readonly field: ParamField
  readonly snapshot: ConfigFormSnapshotLike
  readonly lang: Lang
  readonly t: Translate
  readonly busy: boolean
  readonly error: string | undefined
  readonly draft: string | undefined
  readonly drafts: Readonly<Record<string, string>>
  readonly onDraft: (value: string) => void
  readonly onSave: (value: string | boolean) => void
  readonly onReset: () => void
}
export function SettingsField(props: SettingsFieldProps): ReactNode {
  const { card, field, snapshot, lang, t } = props
  const current = controlText(effectiveValue(snapshot, field))
  const text = props.draft ?? current
  const overridden = isOverridden(snapshot, field)
  const live = field.applies === 'live'
  const writable = snapshot.writable !== false
  const peer = peerOf(card, field)
  const peerText = peer === undefined ? undefined : (props.drafts[peer.key] ?? controlText(effectiveValue(snapshot, peer)))
  const invalid = invalidReason(lang, t, field, text, peerText, peer)
  const differs = props.draft !== undefined && props.draft !== current
  const disabled = !writable || props.busy || !live
  const states = fieldStates(t, field, overridden)
  const id = 'evo-param-' + field.id.replace(/[^a-zA-Z0-9_-]/g, '-')
  const title = fieldTitle(lang, field)
  const help = fieldHelpText(lang, t, field)
  const choices = field.control === 'select' ? selectChoices(lang, field) : []
  const showSave = live && (differs || invalid !== null)
  const saveDisabled = !writable || props.busy || invalid !== null || !differs
  return (
    <div className={disabled ? 'evo-field is-disabled' : 'evo-field'}>
      <div className="evo-field-label-row">
        <label className="evo-field-label" htmlFor={id}>{title}</label>
        {states.map((state) => <span key={state} className="evo-field-state">{state}</span>)}
      </div>
      <p className="evo-field-help">{help}</p>
      <div className="evo-field-control">
        {field.control === 'switch' ? (
          <>
            <Switch id={id} checked={current === 'true'} disabled={disabled} label={title} onChange={(next) => { props.onSave(next) }} />
            <span className="evo-tiny">{current === 'true' ? t('已开启') : t('已关闭')}</span>
            {overridden ? <button type="button" className="evo-btn evo-btn-sm evo-restore-btn" disabled={!writable || props.busy} onClick={props.onReset}>{props.busy ? t('恢复中…') : t('恢复默认')}</button> : null}
          </>
        ) : field.control === 'select' ? (
          <>
            <select id={id} className="evo-select" value={text} disabled={disabled} aria-invalid={invalid !== null ? 'true' : undefined} onChange={(event) => { props.onDraft(event.target.value) }}>
              {text === '' ? <option value="">—</option> : null}
              {text !== '' && !choices.some((c) => c.value === text) ? <option value={text}>{text}</option> : null}
              {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
            {showSave ? <Button type="button" size="sm" disabled={saveDisabled} onClick={() => { props.onSave(text) }}>{props.busy ? t('保存中…') : t('保存')}</Button> : null}
            {overridden ? <button type="button" className="evo-btn evo-btn-sm evo-restore-btn" disabled={!writable || props.busy} onClick={props.onReset}>{props.busy ? t('恢复中…') : t('恢复默认')}</button> : null}
          </>
        ) : (
          <>
            <input id={id} className="evo-input" type={field.control === 'number' ? 'number' : 'text'} inputMode={field.control === 'number' ? 'numeric' : undefined} value={text} disabled={disabled} aria-invalid={invalid !== null ? 'true' : undefined} aria-describedby={id + '-help'} onChange={(event) => { props.onDraft(event.target.value) }} />
            {field.unit !== undefined ? <span className="evo-unit">{fieldUnit(lang, field)}</span> : null}
            {showSave ? <Button type="button" size="sm" disabled={saveDisabled} onClick={() => { props.onSave(text) }}>{props.busy ? t('保存中…') : t('保存')}</Button> : null}
            {overridden ? <button type="button" className="evo-btn evo-btn-sm evo-restore-btn" disabled={!writable || props.busy} onClick={props.onReset}>{props.busy ? t('恢复中…') : t('恢复默认')}</button> : null}
          </>
        )}
      </div>
      {invalid !== null ? <p className="evo-notice-inline" role="alert">{invalid}</p> : null}
      {props.error !== undefined ? <p className="evo-notice-inline" role="alert">{props.error}</p> : null}
    </div>
  )
}
