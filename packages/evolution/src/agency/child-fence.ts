/**
 * Process-local fencing for task child sessions. While a model task is running, its subagent
 * session is a delegated read-only executor: write tools (`skill_manage`, `memory`) must refuse
 * it with the existing `job-child-read-only` reason, and review delivery must treat it as a
 * non-foreground child. Registration is reference-counted because a session id may be rebound
 * by recovery in edge cases.
 */
const active = new Map<string, number>()

export function registerTaskChild(sessionId: string): void {
  active.set(sessionId, (active.get(sessionId) ?? 0) + 1)
}

export function unregisterTaskChild(sessionId: string): void {
  const count = active.get(sessionId)
  if (count === undefined) return
  if (count <= 1) active.delete(sessionId)
  else active.set(sessionId, count - 1)
}

export function isTaskChildSession(sessionId: string): boolean {
  return active.has(sessionId)
}
