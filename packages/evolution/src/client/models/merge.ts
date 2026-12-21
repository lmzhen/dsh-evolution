import type { MergeRow } from '../../shared/contract.ts'
import { graphemeParts } from '../core/text.ts'
import { displayBodyText, locateFrontmatterBlock, stripBom } from '../../shared/frontmatter-locate.ts'
import type { Translate } from '../i18n/index.ts'

export const MERGE_EXCERPT_GRAPHEMES = 51
export function mergeTarget(row: MergeRow): string { return row.targetName || row.target }
export function mergeSides(row: MergeRow): readonly { readonly side: 'a' | 'b'; readonly name: string; readonly isTarget: boolean }[] {
  const target = mergeTarget(row)
  const a = { side: 'a' as const, name: row.a, isTarget: row.a === target }
  const b = { side: 'b' as const, name: row.b, isTarget: row.b === target }
  if (row.mode === 'create-umbrella' || (!a.isTarget && !b.isTarget)) return [a, b]
  return a.isTarget ? [a, b] : [b, a]
}
export function mergeTitle(row: MergeRow, _t: Translate): string {
  const target = mergeTarget(row)
  if (row.mode === 'create-umbrella') {
    const names = row.names.length > 0 ? row.names : [row.a, row.b]
    return names.join(' + ')
  }
  const others = mergeSides(row).filter((s) => !s.isTarget).map((s) => s.name)
  if (others.length === 0) return target
  return target + ' + ' + others.join(' + ')
}
export function mergeSummary(row: MergeRow, t: Translate): string {
  const raw = (row.summary ?? '').trim()
  const machine = raw === '' || /^(merged\s+.+\s+into\s+.+|merge\s+(pair command|author job)|merge\s+into\s+.+|merge:)/i.test(raw)
  if (!machine) return raw
  const target = mergeTarget(row)
  return row.mode === 'create-umbrella' ? t('新建「{target}」，把来源并入其中；旧名字归档后仍可恢复。', { target }) : t('保留 {target}，把来源并入其中；旧名字归档后仍可恢复。', { target })
}
export function mergeRationale(row: MergeRow, t: Translate): string {
  const raw = (row.rationale ?? '').trim()
  if (raw !== '' && !/^(merge\s+|merged\s+)/i.test(raw)) return raw
  return t('这组技能覆盖同一套工作，合并后可少维护一份重复说明；旧名字会归档，仍可恢复。')
}
export function mergeProgressLabel(row: MergeRow, t: Translate): string {
  switch (row.stage) {
    case 'decide': return t('已判定，等你决定')
    case 'verify': return t('正在复核')
    case 'author': return t('正在整理合并')
    case 'commit': return t('正在写入')
    default: return t('—')
  }
}
export interface MergeBodyModel {
  readonly full: string
  readonly excerpt: string
  readonly totalChars: number
  readonly excerptChars: number
  readonly truncated: boolean
  readonly totalBytes: number
  readonly unclosedFrontmatter: boolean
}
export function mergeBodyTextModel(text: string, truncated: boolean, totalBytes: number): MergeBodyModel {
  const unclosed = truncated && locateFrontmatterBlock(text) === null && stripBom(text).trimStart().startsWith('---')
  const raw = unclosed ? '' : displayBodyText(text)
  const parts = graphemeParts(raw)
  const excerptParts = parts.slice(0, MERGE_EXCERPT_GRAPHEMES)
  return {
    full: raw,
    excerpt: excerptParts.join(''),
    totalChars: parts.length,
    excerptChars: excerptParts.length,
    truncated,
    totalBytes,
    unclosedFrontmatter: unclosed,
  }
}
export function mergeQueueKey(queue: MergeRow['queue']): string { return queue }
export function mergeActionReason(row: MergeRow): 'expired' | 'not-pending' | null {
  if (row.expired === true || row.queue === 'skipped' || row.state === 'skipped' || row.state === 'approved') return 'expired'
  if (row.queue !== 'pending' || row.state !== 'pending') return 'not-pending'
  return null
}
