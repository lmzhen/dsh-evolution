/**
 * E3 parameter metadata for the 1.0 settings page: the old 8 namespace cards become 7 row cards
 * (C2 §3.6/§5): review 8, memory 7 (memory-files + tool-memory merged), curator 12,
 * skill-authoring 10, approval 3, maintenance 1, merge 3 = 44 E3 fields.
 *
 * Each field carries the new canonical key (`row.relativeKey`), the relative key the platform
 * configForms seat speaks (`key`), the old parameter id used for its 8-language copy (`copyKey`),
 * the control kind, unit, select values, and the one real relation (`archiveAfterDays >=
 * staleAfterDays`). Old namespace strings are kept per card for the legacy note (and are what the
 * migration maps); writes go through the platform configForms `mutate(ops, revision)` API only.
 */
import type { MessageKey, Translate } from '../i18n/index.ts'
import type { Lang } from '../i18n/rows.ts'
import { fieldHint, fieldLabel, groupLabel, unitLabel, valueLabel } from './param-copy.ts'

/** Presentation-only grouping of the 7 cards (old write/organize/memory task groups, kept). */
export type SettingsGroup = 'write' | 'organize' | 'memory'
export const SETTINGS_GROUP_ORDER: readonly SettingsGroup[] = ['write', 'organize', 'memory']

export type ParamControl = 'number' | 'switch' | 'select' | 'text'

export interface ParamField {
  /** Canonical new key, `<row>.<relativeKey>` (old PARAM_EXPOSURE ids are mapped in C2 §5). */
  readonly id: string
  /** Old parameter id; key into the reviewed 8-language copy (`param-copy.ts`). */
  readonly copyKey: string
  /** Relative key inside the row config (what configForms snapshots and op paths use). */
  readonly key: string
  readonly group: string
  readonly control: ParamControl
  /** Unit key for number fields (old unit table key). */
  readonly unit?: string
  /** Allowed values for a select. */
  readonly values?: readonly string[]
  /** Param id used to look up the select's value labels (defaults to the field id where it has copy). */
  readonly valueCopyKey?: string
  /** Relation: this field must be >= the named peer (relative key on the same card). */
  readonly atLeast?: string
}

export interface ParamCard {
  /** New row id = platform configForms entry id. */
  readonly row: string
  /** Old settings namespaces this card replaces (shown as the legacy note; C2 §3.6). */
  readonly oldNamespaces: readonly string[]
  readonly titleKey: MessageKey
  readonly hintKey: MessageKey
  readonly group: SettingsGroup
  readonly fields: readonly ParamField[]
}

const f = (id: string, copyKey: string, key: string, group: string, control: ParamControl, extra: Partial<ParamField> = {}): ParamField => ({
  id, copyKey, key, group, control, ...extra,
})

/** All 7 row cards in display order (grouped by task on the page). */
export const PARAM_CARDS: readonly ParamCard[] = [
  {
    row: 'evolution-approval', oldNamespaces: ['evolution-approval'], titleKey: 'settings.card.approval', hintKey: 'settings.hint.approval', group: 'write',
    fields: [
      f('evolution-approval.enabled', 'evolution-approval.enabled', 'enabled', 'deployment', 'switch'),
      f('evolution-approval.pendingTtlMs', 'evolution-approval.pendingTtlMs', 'pendingTtlMs', 'deployment', 'number', { unit: '毫秒' }),
      f('evolution-approval.approvalConfirm', 'approvalConfirm', 'approvalConfirm', 'write-caps', 'select', { values: ['auto', 'ask'], valueCopyKey: 'approvalConfirm' }),
    ],
  },
  {
    row: 'merge', oldNamespaces: ['evolution-merge'], titleKey: 'settings.card.merge', hintKey: 'settings.hint.merge', group: 'write',
    fields: [
      f('merge.mergeApproval', 'mergeApproval', 'mergeApproval', 'merge', 'switch'),
      f('merge.mergeSkippedTtlDays', 'mergeSkippedTtlDays', 'mergeSkippedTtlDays', 'merge', 'number', { unit: '天' }),
      f('merge.mergeRunTimeoutMinutes', 'mergeRunTimeoutMinutes', 'mergeRunTimeoutMinutes', 'merge', 'number', { unit: '分钟' }),
    ],
  },
  {
    row: 'skill-authoring', oldNamespaces: ['tool-skill-manage', 'evolution-skills'], titleKey: 'settings.card.skills', hintKey: 'settings.hint.skills', group: 'write',
    fields: [
      f('skill-authoring.skillContentChars', 'skillContentChars', 'skillContentChars', 'write-caps', 'number', { unit: '字符' }),
      f('skill-authoring.maxSkillFileBytes', 'maxSkillFileBytes', 'maxSkillFileBytes', 'write-caps', 'number', { unit: '字节' }),
      f('skill-authoring.maxSkillNameLength', 'maxSkillNameLength', 'maxSkillNameLength', 'write-caps', 'number', { unit: '字符' }),
      f('skill-authoring.maxDescriptionLength', 'maxDescriptionLength', 'maxDescriptionLength', 'write-caps', 'number', { unit: '字符' }),
      f('skill-authoring.descriptionStrict', 'descriptionStrict', 'descriptionStrict', 'write-caps', 'switch'),
      f('skill-authoring.strictCrossSource', 'strictCrossSource', 'strictCrossSource', 'write-caps', 'switch'),
      f('skill-authoring.citationPolicy', 'citationPolicy', 'citationPolicy', 'write-caps', 'select', { values: ['verify', 'refuse'], valueCopyKey: 'citationPolicy' }),
      f('skill-authoring.supportFileCharPolicy', 'supportFileCharPolicy', 'supportFileCharPolicy', 'write-caps', 'select', { values: ['report', 'enforce'], valueCopyKey: 'supportFileCharPolicy' }),
      f('skill-authoring.skillWriteConfirm', 'skillWriteConfirm', 'skillWriteConfirm', 'write-caps', 'select', { values: ['auto', 'ask', 'timeout'], valueCopyKey: 'skillWriteConfirm' }),
      f('skill-authoring.skillWriteConfirmTimeoutSeconds', 'skillWriteConfirmTimeoutSeconds', 'skillWriteConfirmTimeoutSeconds', 'write-caps', 'number', { unit: '秒' }),
    ],
  },
  {
    row: 'curator', oldNamespaces: ['evolution-curator'], titleKey: 'settings.card.curator', hintKey: 'settings.hint.curator', group: 'organize',
    fields: [
      f('curator.curatorIntervalHours', 'curatorIntervalHours', 'curatorIntervalHours', 'curator', 'number', { unit: '小时' }),
      f('curator.staleAfterDays', 'staleAfterDays', 'staleAfterDays', 'curator', 'number', { unit: '天' }),
      f('curator.archiveAfterDays', 'archiveAfterDays', 'archiveAfterDays', 'curator', 'number', { unit: '天', atLeast: 'staleAfterDays' }),
      f('curator.minIdleHours', 'minIdleHours', 'minIdleHours', 'curator', 'number', { unit: '小时' }),
      f('curator.minIdleFailOpen', 'minIdleFailOpen', 'minIdleFailOpen', 'curator', 'switch'),
      f('curator.llmReview', 'llmReview', 'llmReview', 'curator', 'switch'),
      f('curator.curatorReviewMaxTokens', 'curatorReviewMaxTokens', 'curatorReviewMaxTokens', 'curator', 'number', { unit: 'token' }),
      f('curator.curatorReviewTimeoutMs', 'curatorReviewTimeoutMs', 'curatorReviewTimeoutMs', 'curator', 'number', { unit: '毫秒' }),
      f('curator.healthSoftBodyTokens', 'healthSoftBodyTokens', 'healthSoftBodyTokens', 'curator', 'number', { unit: 'token' }),
      f('curator.healthSoftBodyChars', 'healthSoftBodyChars', 'healthSoftBodyChars', 'curator', 'number', { unit: '字符' }),
      f('curator.healthStampDensityPerKb', 'healthStampDensityPerKb', 'healthStampDensityPerKb', 'curator', 'number', { unit: '处/KB' }),
      f('curator.healthChurnMinPatches', 'healthChurnMinPatches', 'healthChurnMinPatches', 'curator', 'number', { unit: '处' }),
    ],
  },
  {
    row: 'maintenance', oldNamespaces: ['evolution-commands'], titleKey: 'settings.card.commands', hintKey: 'settings.hint.commands', group: 'organize',
    fields: [
      f('maintenance.maintainHandoffOnSettle', 'evolution-commands.maintainHandoffOnSettle', 'maintainHandoffOnSettle', 'deployment', 'switch'),
    ],
  },
  {
    row: 'review', oldNamespaces: ['evolution-review'], titleKey: 'settings.card.review', hintKey: 'settings.hint.review', group: 'memory',
    fields: [
      f('review.reviewSkillInterval', 'reviewSkillInterval', 'reviewSkillInterval', 'review', 'number', { unit: '次' }),
      f('review.reviewMemoryInterval', 'reviewMemoryInterval', 'reviewMemoryInterval', 'review', 'number', { unit: '次' }),
      f('review.skillReviewTrigger', 'skillReviewTrigger', 'skillReviewTrigger', 'review', 'select', { values: ['cadence', 'completion', 'both'], valueCopyKey: 'skillReviewTrigger' }),
      f('review.skillReviewCompletionMinToolCalls', 'skillReviewCompletionMinToolCalls', 'skillReviewCompletionMinToolCalls', 'review', 'number', { unit: '次' }),
      f('review.reviewEnabled', 'reviewEnabled', 'reviewEnabled', 'review', 'switch'),
      f('review.reviewMode', 'reviewMode', 'reviewMode', 'review', 'select', { values: ['aux', 'inject'], valueCopyKey: 'reviewMode' }),
      f('review.reviewWakeInject', 'reviewWakeInject', 'reviewWakeInject', 'review', 'switch'),
      f('review.reviewNotice', 'reviewNotice', 'reviewNotice', 'review', 'switch'),
    ],
  },
  {
    row: 'memory', oldNamespaces: ['memory-files', 'tool-memory'], titleKey: 'settings.card.memory', hintKey: 'settings.hint.memory', group: 'memory',
    fields: [
      f('memory.memoryChars', 'memoryChars', 'memoryChars', 'memory', 'number', { unit: '字符' }),
      f('memory.userChars', 'userChars', 'userChars', 'memory', 'number', { unit: '字符' }),
      f('memory.memoryTokens', 'memoryTokens', 'memoryTokens', 'memory', 'number', { unit: 'token' }),
      f('memory.userTokens', 'userTokens', 'userTokens', 'memory', 'number', { unit: 'token' }),
      f('memory.addDatePrefix', 'addDatePrefix', 'addDatePrefix', 'memory', 'switch'),
      f('memory.maxConsolidationFailures', 'maxConsolidationFailures', 'maxConsolidationFailures', 'memory', 'number', { unit: '次' }),
      f('memory.entryPreviewChars', 'entryPreviewChars', 'entryPreviewChars', 'memory', 'number', { unit: '字符' }),
    ],
  },
]

/** The 44 E3 fields across all cards. */
export const E3_FIELDS: readonly ParamField[] = PARAM_CARDS.flatMap(card => card.fields)

/** Group cards for the page in task order, omitting empty groups. */
export function groupCards(cards: readonly ParamCard[] = PARAM_CARDS): readonly { readonly group: SettingsGroup; readonly cards: readonly ParamCard[] }[] {
  return SETTINGS_GROUP_ORDER.map(group => ({ group, cards: cards.filter(card => card.group === group) })).filter(entry => entry.cards.length > 0)
}

/** The card rendering one row id, or undefined when the row is not an E3 owner. */
export function cardOf(row: string): ParamCard | undefined {
  return PARAM_CARDS.find(card => card.row === row)
}

/** The relative key a field writes inside its row config (configForms' own vocabulary). */
export function fieldKeyOf(field: ParamField): string {
  return field.key
}

/** Read a field's current effective value out of a configForms snapshot (`value`, then `base`). */
export function effectiveValue(snapshot: { readonly value?: Record<string, unknown>; readonly base?: Record<string, unknown> } | undefined, field: ParamField): unknown {
  if (snapshot === undefined) return undefined
  if (snapshot.value !== undefined && Object.hasOwn(snapshot.value, field.key)) return snapshot.value[field.key]
  if (snapshot.base !== undefined && Object.hasOwn(snapshot.base, field.key)) return snapshot.base[field.key]
  return undefined
}

/** Whether the user layer explicitly holds this key (presence, not value, marks an override). */
export function isOverridden(snapshot: { readonly user?: unknown } | undefined, field: ParamField): boolean {
  const user = snapshot?.user
  return typeof user === 'object' && user !== null && Object.hasOwn(user as Record<string, unknown>, field.key)
}

/** The text a control shows for a current value; booleans read `true`/`false`, absent reads ''. */
export function controlText(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

/** Parse the text a control holds into the value handed to a `set` op. */
export function parseFor(control: ParamControl, text: string): unknown {
  const trimmed = text.trim()
  if (control === 'switch') return trimmed === 'true'
  if (control === 'number') {
    const parsed = Number(trimmed)
    return trimmed !== '' && Number.isFinite(parsed) ? parsed : trimmed
  }
  return trimmed
}

/**
 * Whether one field's current text is a value the host can take; returns the localized reason or
 * null. Mirrors the one real cross-field rule (`archiveAfterDays >= staleAfterDays`) on the card
 * so the reader sees the reason before a save is staged.
 */
export function invalidReason(lang: Lang, t: Translate, field: ParamField, text: string, peerText: string | undefined, peerField: ParamField | undefined): string | null {
  const trimmed = text.trim()
  // QA-04: empty text means "no override" (unset) for every control, including optional number
  // fields without a default (e.g. curator.healthSoftBodyChars); it is not a validation error.
  if (trimmed === '') return null
  if (field.control === 'number') {
    if (!Number.isFinite(Number(trimmed))) return t('settings.invalidNumber')
    if (field.atLeast !== undefined && peerText !== undefined && peerText.trim() !== '' && Number.isFinite(Number(peerText))) {
      if (Number(trimmed) < Number(peerText)) {
        return t('settings.invalidAtLeast', {
          n: Number(peerText),
          unit: unitLabel(lang, field.unit),
          field: peerField === undefined ? t('settings.invalidAtLeastPeer') : fieldLabel(lang, peerField.copyKey),
        })
      }
    }
    return null
  }
  if (field.control === 'select' && field.values !== undefined) return field.values.includes(trimmed) ? null : t('settings.invalidSelect')
  return null
}

/** One configForms path op: set `key` to `value`. */
export interface PathOp {
  readonly op: 'set' | 'unset'
  readonly path: readonly string[]
  readonly value?: unknown
}

export function setOp(field: ParamField, value: unknown): PathOp {
  return { op: 'set', path: [field.key], value }
}

export function unsetOp(field: ParamField): PathOp {
  return { op: 'unset', path: [field.key] }
}

/** Save op for one field: clearing a number control removes the override instead of sending ''. */
export function saveOps(field: ParamField, text: string): PathOp[] {
  const trimmed = text.trim()
  if (field.control === 'number' && trimmed === '') return [unsetOp(field)]
  return [setOp(field, parseFor(field.control, trimmed))]
}

/** Readable label for one field (8-language copy by old id). */
export function fieldTitle(lang: Lang, field: ParamField): string {
  return fieldLabel(lang, field.copyKey)
}

/** Readable hint for one field. */
export function fieldHelp(lang: Lang, field: ParamField): string {
  return fieldHint(lang, field.copyKey)
}

/** Unit suffix for one number field. */
export function fieldUnit(lang: Lang, field: ParamField): string {
  return unitLabel(lang, field.unit)
}

/** Display choices for one select field. */
export function selectChoices(lang: Lang, field: ParamField): readonly { readonly value: string; readonly label: string }[] {
  if (field.values === undefined) return []
  return field.values.map(value => ({ value, label: valueLabel(lang, field.valueCopyKey ?? field.copyKey, value) }))
}

/** Group heading for one E3 field (deployment / write-caps / curator / merge / review / memory). */
export function fieldGroupTitle(lang: Lang, group: string): string {
  return groupLabel(lang, group)
}

/** The peer field a field's `atLeast` points at on the same card (undefined when it declares none). */
export function peerOf(card: ParamCard, field: ParamField): ParamField | undefined {
  if (field.atLeast === undefined) return undefined
  return card.fields.find(candidate => candidate.key === field.atLeast)
}
