/**
 * Pure change-preview model: mode resolution, summary state machine and long-card helper.
 * No React / platform runtime import; flat tests can call this directly.
 */
import type { HistoryChangesData } from '../../../shared/contract.ts'
import type { Translate } from '../../i18n/index.ts'
import { classifyDisplayBody, type DisplayBodyKind } from './reading.ts'
import { displayBodyText } from '../../../shared/frontmatter-locate.ts'

export type DiffMode = 'changes' | 'compare' | 'source' | 'new'
export type ReadyChanges = Extract<HistoryChangesData, { status: 'ready' }>

export const DEFAULT_DIFF_MODES = { normal: 'source', first: 'source' } as const
export const FIELD_KEYS = {
  name: 'changes.field.name',
  description: 'changes.field.description',
  whenToUse: 'changes.field.whenToUse',
} as const
export const KIND_KEYS = { added: 'changes.tagAdded', modified: 'changes.tagModified', removed: 'changes.tagRemoved' } as const
export const COUNT_KEYS = { added: 'changes.added', modified: 'changes.modified', removed: 'changes.removed' } as const

export interface DiffModesInput {
  readonly against: number | null
  readonly hunks: ReadonlyArray<{ readonly newText?: string }>
  readonly changes?: HistoryChangesData | undefined
  readonly firstBodyKind?: DisplayBodyKind | undefined
}
export interface DiffModes { readonly available: DiffMode[]; readonly default: DiffMode | null }

/** Resolve available diff tabs and the default for one version-diff instance. */
export function resolveDiffModes(d: DiffModesInput): DiffModes {
  if (d.hunks.length === 0) return { available: [], default: null }
  if (d.against === null) {
    const kind = d.firstBodyKind ?? classifyDisplayBody(displayBodyText(d.hunks[0]?.newText ?? ''))
    return { available: ['new', 'source'], default: kind === 'render' ? DEFAULT_DIFF_MODES.first : 'source' }
  }
  if (d.changes?.status === 'ready') return { available: ['changes', 'compare', 'source'], default: DEFAULT_DIFF_MODES.normal }
  if (d.changes?.status === 'fallback' && d.changes.reason === 'missing') return { available: ['source'], default: 'source' }
  return { available: ['compare', 'source'], default: 'source' }
}

export interface ChangeSummary { readonly texts: string[]; readonly locations: string[] }
function collectLocations(data: ReadyChanges, sep: string): string[] {
  const seen: string[] = []
  for (const c of data.changes) {
    if (c.heading === true) continue
    const section = c.kind === 'removed' ? c.oldSection : c.newSection
    if (section === undefined || section === '') continue
    if (!seen.includes(section)) seen.push(section)
  }
  const shown = seen.slice(0, 6)
  if (seen.length > 6) shown.push('…')
  return shown.length === 0 ? [] : [shown.join(sep)]
}

/** Build the summary lines for a ready result. Conditions are independent (see design §6.3/§14). */
export function summarizeChanges(t: Translate, data: ReadyChanges): ChangeSummary {
  const texts: string[] = []
  const locations = collectLocations(data, t('changes.locationSep'))
  if (data.totalChanges > 0) {
    if (data.truncated) texts.push(t('changes.totalPartial', { n: data.totalChanges, shown: data.changes.length }))
    else {
      texts.push(t('changes.total', { n: data.totalChanges }))
      const counts: Array<['added' | 'modified' | 'removed', number]> = [['added', 0], ['modified', 0], ['removed', 0]]
      for (const c of data.changes) for (const item of counts) if (c.kind === item[0]) item[1] += 1
      for (const [kind, n] of counts) if (n > 0) texts.push(t(COUNT_KEYS[kind], { n }))
    }
  }
  if (locations.length > 0) {
    const key = data.truncated ? 'changes.locationsPartial' : 'changes.locations'
    texts.push(t(key, { paths: locations[0] ?? '' }))
  }
  if (data.metaChanges.length > 0) texts.push(t('changes.meta'))
  if (data.metaOtherChanged) texts.push(t('changes.otherSettings'))
  if (data.metaUnavailable) texts.push(t('changes.metaUnavailable'))
  if (data.metaDiffHidden) texts.push(t('changes.metaDiffHidden'))
  else if (data.metaTruncated) texts.push(t('changes.metaTruncated'))
  if (data.reordered) {
    if (data.totalChanges === 0 && data.changes.length === 0) texts.push(t('changes.reorderedOnly'))
    else texts.push(t('changes.reorderedNote'))
  }
  if (data.totalChanges === 0 && data.changes.length === 0 && !data.reordered && data.bodyChanged) texts.push(t('changes.bodyFormatOnly'))
  if (data.totalChanges === 0 && data.changes.length === 0 && !data.reordered && !data.bodyChanged && data.metaChanges.length === 0 && !data.metaOtherChanged && !data.metaUnavailable) texts.push(t('changes.noBody'))
  return { texts, locations }
}

/** Long modified card: old full text starts collapsed when either side is large. */
export function isLongChange(oldText: string | undefined, newText: string | undefined): boolean {
  if (oldText === undefined || newText === undefined) return false
  const big = (s: string): boolean => [...s].length > 800 || s.split('\n').length > 15
  return big(oldText) || big(newText)
}
