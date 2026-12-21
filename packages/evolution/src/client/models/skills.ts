import type { HistorySkillRow, VersionRow } from '../../shared/contract.ts'
import type { Translate } from '../i18n/index.ts'

export interface SkillRow {
  readonly name: string
  readonly description: string
  readonly pinned: boolean
  readonly archived: boolean
  readonly unreadable: boolean
  readonly protectionUnknown: boolean
  readonly protectedBy: string | null
  readonly managed: boolean
  readonly bodyChars: number | undefined
  readonly supportFiles: number | null | undefined
  readonly versions: number
  readonly lastAt: number | null
  readonly archivedAt: number | null
}
export type SkillFilter = 'all' | 'attention' | 'pinned' | 'archived'

export function toSkillRow(raw: HistorySkillRow): SkillRow {
  const archivedAt = raw.archivedAt ?? null
  const archived = raw.archived === true || raw.state === 'archived' || archivedAt !== null
  return {
    name: raw.name,
    description: raw.description ?? '',
    pinned: raw.pinned === true,
    archived,
    unreadable: raw.unreadable === true,
    protectionUnknown: raw.protectionUnknown === true,
    protectedBy: raw.protectedBy ?? null,
    managed: raw.managed !== false,
    bodyChars: raw.bodyChars,
    supportFiles: raw.supportFiles,
    versions: raw.versions ?? 0,
    lastAt: raw.lastAt,
    archivedAt,
  }
}
export function sortSkills(rows: readonly SkillRow[]): SkillRow[] {
  return [...rows].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
    const at = a.lastAt ?? -1; const bt = b.lastAt ?? -1
    if (at !== bt) return bt - at
    return a.name.localeCompare(b.name)
  })
}
export function filterSkills(rows: readonly SkillRow[], filter: SkillFilter, query: string): SkillRow[] {
  const q = query.trim().toLowerCase()
  return rows.filter((row) => {
    if (filter === 'attention' && !((row.unreadable || row.protectionUnknown) && !row.archived)) return false
    if (filter === 'pinned' && !row.pinned) return false
    if (filter === 'archived' && !row.archived) return false
    if (q === '') return true
    return row.name.toLowerCase().includes(q) || row.description.toLowerCase().includes(q)
  })
}
export function skillCounts(rows: readonly SkillRow[]): { all: number; attention: number; pinned: number; archived: number } {
  return {
    all: rows.length,
    attention: rows.filter((r) => (r.unreadable || r.protectionUnknown) && !r.archived).length,
    pinned: rows.filter((r) => r.pinned).length,
    archived: rows.filter((r) => r.archived).length,
  }
}
export function skillMeta(t: Translate, row: SkillRow, time: string): string {
  const body = row.bodyChars === undefined ? '—' : String(row.bodyChars)
  const support = row.supportFiles === undefined || row.supportFiles === null ? '—' : String(row.supportFiles)
  return [t('正文 {n} 字', { n: body }), t('附件 {n}', { n: support }), t('历史 {n} 条', { n: row.versions }), time].join(' · ')
}

export function versionSummary(t: Translate, v: VersionRow): string {
  const summary = (v.summary ?? '').trim()
  if (summary !== '') return summary
  switch (v.actionKind) {
    case 'restore': return t('把技能恢复到合并前的版本，描述、正文与标记均保持原样。')
    case 'patch': return t('补上发布前的基线核对与证据归档步骤。')
    case 'merge': return t('把来源技能合并进当前技能，旧名字归档后仍可恢复。')
    case 'archive': return t('把技能归档，保留历史版本以便恢复。')
    case 'create': return t('创建这个技能。')
    case 'undo': return t('回退到上一个版本。')
    default: return t('修改了技能内容。')
  }
}
export function versionActionLabel(t: Translate, v: VersionRow): string {
  if (v.actionKind === 'restore') return t('恢复 {name}', { name: v.path })
  if (v.actionKind === 'patch' || v.actionKind === 'update') return t('定点修改')
  if (v.actionKind === 'create') return t('创建')
  if (v.actionKind === 'merge') return t('合并')
  if (v.actionKind === 'archive') return t('归档')
  if (v.actionKind === 'undo') return t('回退')
  return v.action || t('修改')
}
export function isCurrentVersion(v: VersionRow, versions: readonly VersionRow[]): boolean {
  if (v.current === true) return true
  if (versions.some((x) => x.current === true)) return false
  return v.v === Math.max(...versions.map((x) => x.v))
}
export function sortVersions(versions: readonly VersionRow[]): VersionRow[] {
  return [...versions].sort((a, b) => b.v - a.v || b.at - a.at)
}
