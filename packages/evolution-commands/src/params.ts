/**
 * `/evolution params` view (G4/S4.1): the registry joined with the settings
 * surface, so one text answers "which parameters exist, who may write them, and
 * did I already override this one".
 *
 * The join key is the OWNER PACKAGE: `settings.describe()` keys a section by the Loader
 * entry id, which is the row id (core's `paramSettingsId` names that mapping), and reports
 * that section's raw user section (a key's PRESENCE is the override) plus the resolved
 * value. Everything here is pure; the command handler supplies the data.
 * @module @deepseek-ai/dsh-evolution-commands/params
 */
import type { HostLocale } from '@deepseek-ai/dsh-evolution-core'
import { PARAM_EXPOSURE, paramSettingsId, type ParamExposure } from '@deepseek-ai/dsh-evolution-core'
import type { HostCommandKey } from './generated/host-commands.ts'
import { hostCommandText } from './host-locale.ts'

/** One registered namespace, as `settings.describe()` reports it. */
export interface ParamSectionView {
  /** Raw user section: a key's presence marks a user override. */
  user?: Record<string, unknown> | undefined
  /** Resolved section (schema defaults < base < user). */
  value?: Record<string, unknown> | undefined
}

/** Which face a row's value comes from. */
export type ParamSource = 'user' | 'deployment' | 'unregistered'

/** One parameter as the command renders it. */
export interface ParamSurfaceRow {
  id: string
  group: ParamExposure['group']
  tier: ParamExposure['tier']
  /** Settings-side timing: live, restart, or none (not user-writable). */
  applies: ParamExposure['applies']
  owner: string
  source: ParamSource
  /** What that face holds, or undefined when no face reports a value. */
  value: unknown
}

/**
 * Join the registry with the settings surface.
 *
 * `user` means the raw user section carries this key; `deployment` means the
 * owner's namespace is registered but the key is unset (so the row/policy value
 * applies); `unregistered` means the owner package publishes no namespace at all
 * (or is not mounted), which is the honest answer for a deployment-only face.
 * The distinction matters: 'no user section' must never read as 'not overridden'
 * for a namespace that failed to register.
 * @param sections - namespace to surface view, from `settings.describe()`.
 * @param entries - registry entries (defaults to the family registry).
 * @returns one row per registry entry, in registry order.
 */
export function paramSurfaceRows(
  sections: ReadonlyMap<string, ParamSectionView>,
  entries: readonly ParamExposure[] = PARAM_EXPOSURE,
): ParamSurfaceRow[] {
  return entries.map((entry) => {
    const base = { id: entry.id, group: entry.group, tier: entry.tier, applies: entry.applies, owner: entry.owner }
    const namespace = paramSettingsId(entry.owner)
    const section = namespace === undefined ? undefined : sections.get(namespace)
    if (section === undefined) return { ...base, source: 'unregistered' as const, value: undefined }
    const user = section.user
    if (user !== undefined && Object.hasOwn(user, entry.id)) return { ...base, source: 'user' as const, value: user[entry.id] }
    return { ...base, source: 'deployment' as const, value: section.value?.[entry.id] }
  })
}

/**
 * The groups the registry actually carries, in registry order — the list an
 * unknown `--group` value is answered with.
 * @param entries - registry entries (defaults to the family registry).
 * @returns distinct group names.
 */
export function paramGroups(entries: readonly ParamExposure[] = PARAM_EXPOSURE): string[] {
  return [...new Set(entries.map(entry => entry.group))]
}

/** One cell: `—` when no face reports a value, JSON for arrays/objects. */
function renderValue(value: unknown): string {
  if (value === undefined) return '—'
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

/**
 * Render the rows as fixed-width text (one parameter per line, never truncated).
 * @param rows - rows from {@link paramSurfaceRows}.
 * @param options - whether the settings service answered at all.
 * @returns the command text.
 */
/** Display width: a CJK or fullwidth character occupies two terminal columns. */
const WIDE_RANGES = ['\u1100-\u115f', '\u2e80-\u303e', '\u3041-\u33ff', '\u3400-\u4dbf', '\u4e00-\u9fff',
  '\uac00-\ud7a3', '\uf900-\ufaff', '\ufe30-\ufe6f', '\uff00-\uff60', '\uffe0-\uffe6']
const WIDE_CHAR = new RegExp('[' + WIDE_RANGES.join('') + ']')

/**
 * Pad one cell to a display width, counting CJK characters as two columns.
 * @param text - the cell text.
 * @param columns - the target width in terminal columns.
 * @returns the text plus at least one space, so columns never touch.
 */
function pad(text: string, columns: number): string {
  let used = 0
  for (const char of text) used += WIDE_CHAR.test(char) ? 2 : 1
  return text + ' '.repeat(Math.max(1, columns - used))
}

/** Settings timing, in the operator's words: one catalog key per value. */
const APPLIES_KEYS: Readonly<Record<string, HostCommandKey>> = Object.freeze({ live: 'param.applies.live', restart: 'param.applies.restart', none: 'param.applies.none' })

/** Where a row's effective value comes from: one catalog key per value. */
const SOURCE_KEYS: Readonly<Record<string, HostCommandKey>> = Object.freeze({ user: 'param.source.user', deployment: 'param.source.deployment', unregistered: 'param.source.unregistered' })

/** The registry group's reader-facing name; the raw group id stays the `--group` value. */
const GROUP_LABEL_KEYS: Readonly<Record<ParamExposure['group'], HostCommandKey>> = Object.freeze({
  library: 'param.group.library',
  'write-caps': 'param.group.write-caps',
  review: 'param.group.review',
  memory: 'param.group.memory',
  curator: 'param.group.curator',
  deployment: 'param.group.deployment',
  merge: 'param.group.merge',
  internal: 'param.group.internal',
})

/**
 * The source column's word for one row (F-1).
 *
 * `unregistered` covers TWO different facts: the owner publishes no settings namespace (the value
 * really cannot be written — E-315/E-316) and the settings service itself is missing (then whether
 * the value could be written is UNKNOWN). Without a provider the column must not claim "not
 * writable", or it contradicts the legend and the footer of the very same output.
 * @param row - the row's surface facts.
 * @param providerMounted - whether a settings provider answered.
 * @param locale - the host human-output locale.
 * @returns the label for the source column.
 */
function sourceLabel(row: ParamSurfaceRow, providerMounted: boolean, locale: HostLocale): string {
  const key = SOURCE_KEYS[row.source]
  const label = key === undefined ? row.source : hostCommandText(locale, key)
  return providerMounted || row.source !== 'unregistered' ? label : hostCommandText(locale, 'param.source.unknown')
}

/**
 * Render the rows as fixed-width text (one parameter per line, never truncated).
 * @param rows - rows from {@link paramSurfaceRows}.
 * @param options - whether the settings service answered at all.
 * @param locale - the host human-output locale (headline, header, labels, legend).
 * @returns the command text.
 */
export function renderParamRows(rows: readonly ParamSurfaceRow[], options: { providerMounted: boolean }, locale: HostLocale = 'zh'): string {
  const header = pad(hostCommandText(locale, 'param.header.id'), 36) + pad(hostCommandText(locale, 'param.header.group'), 12) + pad(hostCommandText(locale, 'param.header.tier'), 6)
    + pad(hostCommandText(locale, 'param.header.applies'), 8) + pad(hostCommandText(locale, 'param.header.source'), 10) + hostCommandText(locale, 'param.header.value')
  const body = rows.map(row => {
    const appliesKey = APPLIES_KEYS[row.applies]
    return pad(row.id, 36) + pad(hostCommandText(locale, GROUP_LABEL_KEYS[row.group]), 12) + pad(row.tier, 6)
      + pad(appliesKey === undefined ? row.applies : hostCommandText(locale, appliesKey), 8) + pad(sourceLabel(row, options.providerMounted, locale), 10) + renderValue(row.value)
  })
  const tiers = ['E0', 'E1', 'E2', 'E3', 'E4']
    .map(tier => `${tier} ${rows.filter(row => row.tier === tier).length}`).join(' / ')
  const userRows = rows.filter(row => row.source === 'user').length
  // Without a settings provider the override count is UNKNOWN, not zero: printing
  // 'you changed 0 items' would read as 'you changed nothing', which we cannot know.
  const counts = options.providerMounted
    ? hostCommandText(locale, 'param.counts.known', { count: rows.length, tiers, userRows })
    : hostCommandText(locale, 'param.counts.unknown', { count: rows.length, tiers })
  const note = options.providerMounted
    ? hostCommandText(locale, 'param.note.known')
    : hostCommandText(locale, 'param.note.unmounted')
  // The platform's command row shows a command's FIRST LINE as its collapsed summary, so the
  // headline leads and the table follows: a reader who never expands still learns what this is.
  return [counts, '', header, ...body, '', hostCommandText(locale, 'param.legend.tiers'), note].join('\n')
}

/**
 * Render the rows as JSON for scripts (same fields, no formatting).
 * @param rows - rows from {@link paramSurfaceRows}.
 * @returns a JSON document with a `params` array.
 */
export function renderParamJson(rows: readonly ParamSurfaceRow[]): string {
  return JSON.stringify({ params: rows }, null, 2)
}
