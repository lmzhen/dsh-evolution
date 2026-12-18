/** Skill list/detail read models shared by the route envelope (live tree plus archived packages). */
import type { BodyView, HistorySkillRow, HistorySkillsData, SkillDetailData } from '../shared/contract.ts'
import type { ApiDeps } from './routes.ts'

export function queryHistorySkills(deps: ApiDeps): HistorySkillsData {
  const summaries = deps.history.summaryBySkill()
  const skills: HistorySkillRow[] = []
  const live = new Set<string>()
  for (const summary of deps.skills.listSummaries()) {
    live.add(summary.name)
    const count = summaries.get(summary.name)
    if (count === undefined || count.content === 0) continue
    skills.push({ name: summary.name, versions: count.content + count.support, description: summary.description, managed: summary.managed, protectedBy: summary.protectedBy, protectionUnknown: summary.protectionUnknown, lastAt: count.lastAt > 0 ? count.lastAt : null, pinned: summary.pinned, ...(summary.bodyChars !== undefined ? { bodyChars: summary.bodyChars } : {}), supportFiles: summary.supportFiles, unreadable: summary.unreadable })
  }
  for (const archived of deps.write.archive.listArchived?.() ?? []) {
    if (live.has(archived.skillId)) continue
    const count = summaries.get(archived.skillId)
    skills.push({ name: archived.skillId, versions: count === undefined ? 0 : count.content + count.support, description: archived.description, managed: true, protectedBy: null, protectionUnknown: false, lastAt: count !== undefined && count.lastAt > 0 ? count.lastAt : null, archived: true, state: 'archived', archivedAt: archived.archivedAt })
  }
  return { skills }
}

export function archivedSkillDetail(deps: ApiDeps, name: string, bodyView: (raw: string) => BodyView): SkillDetailData | undefined {
  const row = deps.write.archive.readArchived?.(name)
  if (row === undefined || row === null) return undefined
  return { name: row.skillId, description: row.description, ...(row.whenToUse === undefined ? {} : { whenToUse: row.whenToUse }), managed: true, pinned: false, protectedBy: null, protectionUnknown: false, body: bodyView(row.body), support: row.support.map((path) => ({ path })), versions: [], state: 'archived', archivedAt: row.archivedAt }
}
