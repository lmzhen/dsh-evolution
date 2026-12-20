/**
 * Settings page: the 7 E3 row cards (44 fields) rendered data-driven from `settings/params.ts`,
 * grouped by task, plus the diagnostics card, the version/purpose line and a pointer to the
 * read-only parameter table. Values come from the platform `configForms` public seat and every
 * write is one revision-fenced `mutate(ops, revision)` call — the client never touches storage.
 * A missing seat is stated once (read-only) instead of rendering dead controls.
 */
import { createElement, useEffect, useState, type ReactNode } from 'react'
import { mutationAccepted, type ConfigFormLike, type ConfigFormSnapshotLike, type ViewFace } from '../context.ts'
import { failureLine, errorCodeText } from '../errors.ts'
import type { Lang } from '../i18n/rows.ts'
import { useSeat } from '../ui/hooks.ts'
import { Badge, NoticeLine, ViewHead } from '../ui/primitives.ts'
import {
  PARAM_CARDS, controlText, effectiveValue, fieldGroupTitle, fieldHelp, fieldTitle, fieldUnit, groupCards,
  invalidReason, isOverridden, peerOf, saveOps, selectChoices, unsetOp,
  type ParamCard, type ParamField, type SettingsGroup,
} from '../settings/params.ts'
import { DiagnosticsCard } from './diagnostics.ts'
import { joinFieldHelp } from '../view-feedback.ts'

/** Version and product bundle shown on the settings page and the plugin detail row (F6; rewritten by prepare-release). */
export const FAMILY_VERSION = '0.72.2'
export const PRODUCT_BUNDLE = '@deepseek-ai/dsh-evolution-all'

const GROUP_KEYS: Readonly<Record<SettingsGroup, 'settings.group.write' | 'settings.group.organize' | 'settings.group.memory'>> = {
  write: 'settings.group.write',
  organize: 'settings.group.organize',
  memory: 'settings.group.memory',
}

function mutateErrorText(lang: Lang, error: unknown): string {
  if (typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string') {
    return errorCodeText(lang, (error as { code: string }).code)
  }
  const message = error instanceof Error ? error.message : String(error)
  return failureLine(lang, { kind: 'server', status: 0, message }, 'action')
}

interface FieldControlProps {
  readonly face: ViewFace
  readonly field: ParamField
  readonly text: string
  readonly disabled: boolean
  readonly onChange: (text: string) => void
  readonly onCommit: (text: string) => void
}

function FieldControl(props: FieldControlProps): ReactNode {
  const { face, field, text, disabled } = props
  const id = 'evo-param-' + field.id.replace(/[^a-zA-Z0-9_-]/g, '-')
  if (field.control === 'switch') {
    return createElement('label', { className: 'evo-switch' },
      createElement('input', {
        id, type: 'checkbox', checked: text === 'true', disabled,
        onChange: (event: { target: { checked: boolean } }) => { props.onCommit(event.target.checked ? 'true' : 'false') },
      }),
      createElement('span', { className: 'evo-muted evo-small' }, text === 'true' ? '✓' : '—'),
    )
  }
  if (field.control === 'select') {
    return createElement('select', {
      id, className: 'evo-select', value: text, disabled,
      onChange: (event: { target: { value: string } }) => { props.onChange(event.target.value) },
    }, selectChoices(face.lang, field).map(choice => createElement('option', { key: choice.value, value: choice.value }, choice.label)))
  }
  return createElement('span', { className: 'evo-inline' },
    createElement('input', {
      id, type: field.control === 'number' ? 'number' : 'text', className: 'evo-input',
      value: text, disabled, inputMode: field.control === 'number' ? 'numeric' : 'text',
      onChange: (event: { target: { value: string } }) => { props.onChange(event.target.value) },
    }),
    field.unit === undefined ? null : createElement('span', { className: 'evo-muted evo-small' }, fieldUnit(face.lang, field)),
  )
}

interface FieldRowProps {
  readonly face: ViewFace
  readonly card: ParamCard
  readonly field: ParamField
  readonly snapshot: ConfigFormSnapshotLike
  readonly form: ConfigFormLike
  readonly writable: boolean
  readonly onNotice: (notice: { tone: 'ok' | 'error'; text: string } | null) => void
}

function FieldRow(props: FieldRowProps): ReactNode {
  const { face, card, field, snapshot, form, writable } = props
  const { t } = face
  const [draft, setDraft] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null)
  const current = controlText(effectiveValue(snapshot, field))
  const text = draft ?? current
  const effective = field.applies === 'live'
  const peer = peerOf(card, field)
  const peerText = peer === undefined ? undefined : controlText(effectiveValue(snapshot, peer))
  const invalid = invalidReason(face.lang, t, field, text, peerText, peer)
  const overridden = isOverridden(snapshot, field)
  const baseValue = snapshot.base === undefined ? undefined : snapshot.base[field.key]
  const resetTo = baseValue === undefined || baseValue === null || typeof baseValue === 'object' ? null : String(baseValue)
  const differs = draft !== undefined && draft !== current
  const id = 'evo-param-' + field.id.replace(/[^a-zA-Z0-9_-]/g, '-')
  const run = async (kind: 'save' | 'reset', override?: string): Promise<void> => {
    if (busy !== null) return
    setBusy(kind)
    props.onNotice(null)
    try {
      const ops = kind === 'save' ? saveOps(field, override ?? text) : [unsetOp(field)]
      const accepted = await form.mutate(ops, snapshot.revision)
      if (!mutationAccepted(accepted)) {
        props.onNotice({ tone: 'error', text: kind === 'reset' ? t('settings.resetRefused') : t('approval.action.failed') })
        return
      }
      setDraft(undefined)
      props.onNotice({ tone: 'ok', text: kind === 'save' ? t('settings.saved') : t('settings.resetDone') })
    } catch (error) {
      const message = mutateErrorText(face.lang, error)
      props.onNotice({ tone: 'error', text: kind === 'reset' ? t('settings.resetRefused') + ' ' + message : message })
    } finally {
      setBusy(null)
    }
  }
  return createElement('div', { className: 'evo-field' },
    createElement('div', { className: 'evo-field-head' },
      createElement('label', { className: 'evo-field-label', htmlFor: id }, fieldTitle(face.lang, field)),
      effective
        ? overridden ? createElement(Badge, { tone: 'info' }, t('settings.overridden')) : createElement('span', { className: 'evo-muted evo-small' }, t('settings.deployment'))
        : createElement('span', { className: 'evo-muted evo-small' }, t('settings.declaredOnly')),
      !effective && overridden ? createElement(Badge, { tone: 'info' }, t('settings.overridden')) : null,
    ),
    createElement('p', { className: 'evo-muted evo-small' }, effective ? fieldHelp(face.lang, field) : joinFieldHelp(face.lang, fieldHelp(face.lang, field), t('settings.declaredOnlyHint'))),
    createElement('div', { className: 'evo-field-control' },
      createElement(FieldControl, {
        face, field, text,
        disabled: !writable || busy !== null || !effective,
        onChange: (next: string) => { setDraft(next) },
        onCommit: (next: string) => { setDraft(next); if (next !== current) void run('save', next) },
      }),
      field.control === 'switch' || !effective
        ? null
        : createElement('button', {
          type: 'button', className: 'evo-btn evo-btn-small', disabled: !writable || busy !== null || invalid !== null || !differs,
          onClick: () => { void run('save') },
        }, busy === 'save' ? t('settings.saving') : t('settings.apply')),
      overridden
        ? createElement('button', {
          type: 'button', className: 'evo-btn evo-btn-small', disabled: !writable || busy !== null,
          title: resetTo === null ? undefined : t('settings.resetTo', { value: resetTo }),
          onClick: () => { void run('reset') },
        }, busy === 'reset' ? t('settings.resetting') : t('settings.reset'))
        : null,
    ),
    invalid === null ? null : createElement('p', { className: 'evo-notice evo-notice-error', role: 'alert' }, invalid),
  )
}

function SettingsCard(props: { readonly face: ViewFace; readonly card: ParamCard }): ReactNode {
  const { face, card } = props
  const { t } = face
  const seat = useSeat(face)
  const form = seat()?.get(card.row)
  const [, bump] = useState(0)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  useEffect(() => form?.subscribe(() => { bump(n => n + 1) }), [form])
  const count = t('settings.cardCount', { n: card.fields.length })
  const accHead = createElement('summary', { className: 'evo-acc-head' },
    createElement('span', { className: 'evo-acc-title' }, t(card.titleKey)),
    createElement('span', { className: 'evo-acc-sub' }, t(card.hintKey)),
    createElement('span', { className: 'evo-acc-count' }, count),
    createElement('span', { className: 'evo-acc-chevron', 'aria-hidden': 'true' }, '▾'),
  )
  if (form === undefined) {
    return createElement('details', { className: 'evo-acc' },
      accHead,
      createElement('div', { className: 'evo-acc-body' },
        createElement('p', { className: 'evo-muted evo-small evo-acc-hint' }, t(card.hintKey)),
        createElement('p', { className: 'evo-muted', role: 'status' }, t('settings.seatMissing')),
      ),
    )
  }
  const snapshot = form.getSnapshot()
  const loading = snapshot.status === 'loading' && snapshot.value === undefined
  const unavailable = snapshot.status === 'unavailable'
  const writable = snapshot.writable !== false
  const groups: string[] = []
  for (const field of card.fields) if (!groups.includes(field.group)) groups.push(field.group)
  return createElement('details', { className: 'evo-acc' },
    accHead,
    createElement('div', { className: 'evo-acc-body' },
      createElement('p', { className: 'evo-muted evo-small evo-acc-hint' }, t(card.hintKey)),
      createElement('div', { className: 'evo-card-tools' },
        createElement('span', { className: 'evo-muted evo-small', title: t('settings.legacyHint') }, t('settings.legacy', { ns: card.oldNamespaces.join(' / ') })),
        writable ? null : createElement(Badge, { tone: 'warn' }, t('settings.readonly')),
        snapshot.status === 'unavailable' ? createElement(Badge, { tone: 'unknown' }, t('settings.unavailable')) : null,
      ),
      notice === null ? null : createElement(NoticeLine, { notice, t }),
      loading
        ? createElement('p', { className: 'evo-muted', role: 'status' }, t('settings.loading'))
        : unavailable
          ? createElement('p', { className: 'evo-muted', role: 'status' }, t('settings.unavailable'))
          : groups.map(group => createElement('div', { key: group, className: 'evo-field-group' },
            createElement('h4', { className: 'evo-subtitle' }, fieldGroupTitle(face.lang, group)),
            card.fields.filter(field => field.group === group).map(field => createElement(FieldRow, {
              key: field.id, face, card, field, snapshot, form, writable, onNotice: setNotice,
            })),
          )),
    ),
  )
}

/** The settings page body: version line, grouped E3 cards, diagnostics card and params pointer. */
export function SettingsPage(props: { readonly face: ViewFace }): ReactNode {
  const { face } = props
  const { t } = face
  return createElement('div', { className: 'evo-settings-page' },
    createElement(ViewHead, {
      title: t('settings.title'),
      lede: t('settings.subtitle'),
    }),
    createElement('p', { className: 'evo-muted evo-small' }, t('settings.versionLine', { version: FAMILY_VERSION, purpose: t('settings.aboutPurpose') })),
    createElement('div', { className: 'evo-settings-body' },
      createElement('h3', { className: 'evo-group-title' }, t('settings.groups.title')),
      ...groupCards(PARAM_CARDS).flatMap(entry => [
        createElement('h3', { key: 'group:' + entry.group, className: 'evo-settings-group' }, t(GROUP_KEYS[entry.group])),
        createElement('div', { key: 'cards:' + entry.group, className: 'evo-settings-acc' },
          ...entry.cards.map(card => createElement(SettingsCard, { key: card.row, face, card })),
        ),
      ]),
      createElement('h3', { className: 'evo-group-title' }, t('settings.diagnostics.title')),
      createElement(DiagnosticsCard, { face }),
      createElement('p', { className: 'evo-muted evo-small' }, t('settings.paramsNote')),
    ),
  )
}

/** Plugin-detail install-scope row (F6): shown only for the all bundle on the Plugins page. */
export function InstallScopeRow(props: { readonly face: ViewFace; readonly subject?: { readonly kind?: string; readonly pkg?: { readonly name?: string } } }): ReactNode {
  const subject = props.subject
  if (subject?.kind !== 'bundle' || subject.pkg?.name !== PRODUCT_BUNDLE) return null
  const { t } = props.face
  return createElement('div', { className: 'evo-install-scope' },
    createElement('h4', { className: 'evo-subtitle' }, t('settings.installScope')),
    createElement('p', { className: 'evo-small' }, t('settings.versionLine', { version: FAMILY_VERSION, purpose: t('settings.aboutPurpose') })),
    createElement('p', { className: 'evo-muted evo-small' }, t('settings.detailScope')),
  )
}
