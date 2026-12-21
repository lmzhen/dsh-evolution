import type { Localized } from '../rows.ts'
import { pagesRows } from './pages.ts'

/** English-only fixes on top of the translated page table (plural/space polish), keeping other languages intact. */
const EN_FIXES: Readonly<Record<string, string>> = {
  '{n} 次': '{n}×',
  '运行时：': 'Runtime: ',
  '这里只列出最近改动的技能；待我确认、合并待批、复核发现和健康提醒只在需要你处理时才占用第一行。待我确认里另有 {stale} 条需要重新暂存、{expired} 条已过期；这里只统计等你直接决定的未过期条目。': 'Only recently changed skills are listed here; approvals, pending merges, review findings and health alerts take the top row only when they need you. Approval also has {stale} to restage and {expired} expired; only unexpired items awaiting your direct decision are counted here.',
}
export const overrideRows: Readonly<Record<string, Localized>> = Object.fromEntries(
  Object.entries(pagesRows).filter(([key]) => EN_FIXES[key] !== undefined).map(([key, row]) => [key, { ...row, en: EN_FIXES[key]! }]),
)
