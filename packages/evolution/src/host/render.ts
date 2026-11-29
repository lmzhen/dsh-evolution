/** Human-readable command result rendering. Tool/model output stays canonical JSON. */

import { t, type CommandLocale } from './locale.ts'

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function array(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : []
}

function skillLine(value: unknown): string | undefined {
  const skill = record(value)
  if (skill === undefined || typeof skill.name !== 'string') return undefined
  const description = typeof skill.description === 'string' ? skill.description : ''
  const revision = typeof skill.revision === 'number' ? ` (rev ${skill.revision})` : ''
  return `${skill.name}${revision}${description.length === 0 ? '' : ` — ${description}`}`
}

/**
 * Render one operation result for the human command surface. Falls back to
 * JSON when the operation has no explicit human format yet.
 */
export function renderCommandResult(operation: string, result: unknown, locale: CommandLocale = 'en'): string {
  if (operation === 'skills.list') {
    const skills = array(record(result)?.skills)
    if (skills.length === 0) return t(locale, 'noSkills')
    return skills.map(skillLine).filter((line): line is string => line !== undefined).join('\n')
  }
  if (operation === 'skills.get' || operation === 'skills.create' || operation === 'skills.update' || operation === 'skills.undo') {
    return skillLine(record(result)?.skill) ?? t(locale, 'noSkill')
  }
  if (operation === 'merge.status') {
    const latest = record(record(result)?.latest)
    const runs = array(record(result)?.runs)
    const head = latest === undefined
      ? t(locale, 'noRuns')
      : t(locale, 'latest', { id: String(latest.id ?? '?'), state: String(latest.state ?? '?'), kind: String(latest.kind ?? '?') })
    return `${head}\n${t(locale, 'runs', { count: runs.length })}`
  }
  if (operation === 'merge.queue') {
    const entries = array(record(result)?.entries)
    if (entries.length === 0) return t(locale, 'queueEmpty')
    return entries.map((entry) => {
      const item = record(entry)
      return `- ${String(item?.id ?? '?')} ${String(item?.pairKey ?? '?')} [${String(item?.state ?? '?')}]`
    }).join('\n')
  }
  if (operation === 'curation.list') {
    const items = array(record(result)?.items)
    if (items.length === 0) return t(locale, 'noCuration')
    return items.map((entry) => {
      const item = record(entry)
      return `- ${String(item?.id ?? '?')} [${String(item?.state ?? '?')}] ${String(item?.title ?? '')}`
    }).join('\n')
  }
  if (operation === 'activity.list') {
    const events = array(record(result)?.events)
    return events.length === 0 ? t(locale, 'noActivity') : events.map((entry) => {
      const event = record(entry)
      return `- ${String(event?.at ?? '?')} ${String(event?.kind ?? '?')}${typeof event?.message === 'string' ? `: ${event.message}` : ''}`
    }).join('\n')
  }
  if (operation === 'memory.list') {
    const records = array(record(result)?.records)
    return records.length === 0 ? t(locale, 'noMemory') : records.map((entry) => {
      const item = record(entry)
      return `- ${String(item?.title ?? item?.id ?? '?')}`
    }).join('\n')
  }
  if (operation === 'usage.list') {
    const records = array(record(result)?.records)
    return records.length === 0 ? t(locale, 'noUsage') : records.map((entry) => {
      const item = record(entry)
      return `- ${String(item?.key ?? '?')}: ${String(item?.count ?? 0)}`
    }).join('\n')
  }
  if (operation === 'discovery.list') {
    const sessions = array(record(result)?.sessions)
    return sessions.length === 0 ? t(locale, 'noDiscovery') : sessions.map((entry) => {
      const session = record(entry)
      return `- ${String(session?.id ?? '?')} [${String(session?.state ?? '?')}]`
    }).join('\n')
  }
  return typeof result === 'string' ? result : JSON.stringify(result, null, 2)
}
