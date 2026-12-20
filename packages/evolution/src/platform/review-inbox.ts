/** Platform inbox claimed/discarded events → ReviewService notice window (agent.session.id mapping). */
type InboxEvent = { kind: 'claimed' | 'discarded'; message: { id: string; source?: { kind?: string; form?: string; summary?: string } }; turn?: number }
interface InboxContext { on?(name: string, listener: (payload: unknown) => void): unknown }

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function normalize(payload: unknown, kind: InboxEvent['kind']): { sessionId: string; event: InboxEvent } | null {
  const body = recordOf(payload)
  const agent = recordOf(body?.agent)
  const session = recordOf(agent?.session)
  const sessionId = typeof session?.id === 'string' ? session.id : typeof agent?.id === 'string' ? agent.id : null
  const message = recordOf(body?.message)
  if (sessionId === null || sessionId === '' || typeof message?.id !== 'string') return null
  const source = recordOf(message.source)
  const normalizedSource = source === null ? undefined : {
    ...(typeof source.kind === 'string' ? { kind: source.kind } : {}),
    ...(typeof source.form === 'string' ? { form: source.form } : {}),
    ...(typeof source.summary === 'string' ? { summary: source.summary } : {}),
  }
  return {
    sessionId,
    event: {
      kind,
      message: { id: message.id, ...(normalizedSource === undefined ? {} : { source: normalizedSource }) },
      ...(kind === 'claimed' && typeof body?.turn === 'number' ? { turn: body.turn } : {}),
    },
  }
}

/** Subscribe to platform inbox lifecycle events; returns a manual disposer (listener failures are contained). */
export function attachReviewInboxEvents(ctx: InboxContext, onEvent: (sessionId: string, event: InboxEvent) => void): () => void {
  if (typeof ctx?.on !== 'function') return () => {}
  const disposers: Array<() => void> = []
  for (const [name, kind] of [['agent/inbox/claimed', 'claimed'], ['agent/inbox/discarded', 'discarded']] as const) {
    const dispose = ctx.on(name, (payload) => {
      try {
        const parsed = normalize(payload, kind)
        if (parsed !== null) onEvent(parsed.sessionId, parsed.event)
      } catch { /* advisory event feed */ }
    })
    if (typeof dispose === 'function') disposers.push(dispose as () => void)
  }
  return () => {
    for (const dispose of disposers) {
      try { dispose() } catch { /* advisory */ }
    }
  }
}
