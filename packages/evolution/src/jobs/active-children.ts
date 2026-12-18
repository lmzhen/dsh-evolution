/** Process-local binding of live Job subagent sessions; tool rows use it to keep Job children read-only. */
const active = new Map<string, number>()

export function registerJobChild(sessionId: string): void {
  active.set(sessionId, (active.get(sessionId) ?? 0) + 1)
}

export function unregisterJobChild(sessionId: string): void {
  const count = active.get(sessionId)
  if (count === undefined) return
  if (count <= 1) active.delete(sessionId)
  else active.set(sessionId, count - 1)
}

export function isJobChildSession(sessionId: string): boolean {
  return active.has(sessionId)
}
