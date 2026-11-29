/** Human-readable command result rendering. Tool/model output stays canonical JSON. */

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
export function renderCommandResult(operation: string, result: unknown): string {
  if (operation === 'skills.list') {
    const skills = array(record(result)?.skills)
    if (skills.length === 0) return 'No skills.'
    return skills.map(skillLine).filter((line): line is string => line !== undefined).join('\n')
  }
  if (operation === 'skills.get' || operation === 'skills.create' || operation === 'skills.update' || operation === 'skills.undo') {
    return skillLine(record(result)?.skill) ?? 'No skill.'
  }
  if (operation === 'merge.status') {
    const latest = record(record(result)?.latest)
    const runs = array(record(result)?.runs)
    const head = latest === undefined
      ? 'No merge runs.'
      : `Latest: ${String(latest.id ?? '?')} ${String(latest.state ?? '?')} (${String(latest.kind ?? '?')})`
    return `${head}\nRuns: ${runs.length}`
  }
  if (operation === 'merge.queue') {
    const entries = array(record(result)?.entries)
    if (entries.length === 0) return 'Queue is empty.'
    return entries.map((entry) => {
      const item = record(entry)
      return `- ${String(item?.id ?? '?')} ${String(item?.pairKey ?? '?')} [${String(item?.state ?? '?')}]`
    }).join('\n')
  }
  if (operation === 'curation.list') {
    const items = array(record(result)?.items)
    if (items.length === 0) return 'No curation items.'
    return items.map((entry) => {
      const item = record(entry)
      return `- ${String(item?.id ?? '?')} [${String(item?.state ?? '?')}] ${String(item?.title ?? '')}`
    }).join('\n')
  }
  if (operation === 'activity.list') {
    const events = array(record(result)?.events)
    return events.length === 0 ? 'No activity.' : events.map((entry) => {
      const event = record(entry)
      return `- ${String(event?.at ?? '?')} ${String(event?.kind ?? '?')}${typeof event?.message === 'string' ? `: ${event.message}` : ''}`
    }).join('\n')
  }
  if (operation === 'memory.list') {
    const records = array(record(result)?.records)
    return records.length === 0 ? 'No memory documents.' : records.map((entry) => {
      const item = record(entry)
      return `- ${String(item?.title ?? item?.id ?? '?')}`
    }).join('\n')
  }
  if (operation === 'usage.list') {
    const records = array(record(result)?.records)
    return records.length === 0 ? 'No usage records.' : records.map((entry) => {
      const item = record(entry)
      return `- ${String(item?.key ?? '?')}: ${String(item?.count ?? 0)}`
    }).join('\n')
  }
  if (operation === 'discovery.list') {
    const sessions = array(record(result)?.sessions)
    return sessions.length === 0 ? 'No discovery sessions.' : sessions.map((entry) => {
      const session = record(entry)
      return `- ${String(session?.id ?? '?')} [${String(session?.state ?? '?')}]`
    }).join('\n')
  }
  return typeof result === 'string' ? result : JSON.stringify(result, null, 2)
}
