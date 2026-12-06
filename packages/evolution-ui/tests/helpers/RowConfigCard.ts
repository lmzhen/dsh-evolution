/** Test-only adapter: renders the same `ParamCardView` the production settings page renders inline. */
import { createElement, type ReactNode } from 'react'
import type { ClientParamField } from '../../src/panels/settings/generated-params.ts'
import type { MessageKey } from '../../src/panels/settings/messages.ts'
import { ParamCardView, type ParamLanguage } from '../../src/panels/settings/ParamCard.ts'
import { sectionSnapshotOf } from '../../src/panels/settings/source.ts'

export interface RowConfigFace {
  namespace: string
  fields: readonly ClientParamField[]
  t: (key: MessageKey, values?: Readonly<Record<string, string | number>>) => string
  lang?: () => ParamLanguage
}

export interface RowConfigCardProps extends RowConfigFace {
  form?: {
    state: Parameters<typeof sectionSnapshotOf>[0]
    mutate: (ops: readonly { op: 'set' | 'unset'; path: readonly (string | number)[]; value?: unknown }[], revision?: number) => Promise<boolean>
  }
}

export function RowConfigCard(props: RowConfigCardProps): ReactNode {
  const { t, fields, namespace, form, lang } = props
  if (form === undefined) return createElement('p', { className: 'evolution-param-note', role: 'status' }, t('seatMissing'))
  return ParamCardView({
    namespace,
    fields,
    t,
    ...(lang === undefined ? {} : { lang }),
    snapshot: sectionSnapshotOf(form.state),
    revision: form.state.revision,
    mutateOnce: async (ops, baseRevision) => form.mutate(ops, baseRevision ?? form.state.revision),
    clear: async (field, baseRevision) => form.mutate([{ op: 'unset', path: [field] }], baseRevision ?? form.state.revision),
  })
}
