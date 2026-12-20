/** Structural adapter from platform ctx.subagents/ctx.agents to the G8 Job SubagentPort (no platform-package imports). */
import { canonicalJson } from '../shared/codec.ts'
import { EvolutionError } from '../shared/error.ts'

export interface JobSubagentRequestLike {
  readonly kind: string
  readonly prompt: string
  readonly input: unknown
  readonly outputSchema: Record<string, unknown>
  readonly signal: AbortSignal
  readonly sessionId: string
  readonly model?: string
}
export interface JobSubagentHandleLike {
  readonly childSessionId?: string
  readonly result: Promise<unknown>
  cancel?(reason?: string): Promise<void> | void
}
export interface JobSubagentPortLike {
  activate(request: JobSubagentRequestLike): Promise<JobSubagentHandleLike>
  available?(): boolean
}

function outputText(blocks: unknown): string {
  if (!Array.isArray(blocks)) return ''
  const parts: string[] = []
  for (const block of blocks) {
    if (typeof block === 'object' && block !== null && (block as { type?: unknown }).type === 'text') {
      const text = (block as { text?: unknown }).text
      if (typeof text === 'string') parts.push(text)
    }
  }
  return parts.join('\n')
}

export function createPlatformSubagentJobPort(get: (name: string) => unknown): JobSubagentPortLike {
  const lookup = (name: string): Record<string, unknown> | undefined => {
    try {
      const value = get(name)
      return typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined
    } catch { return undefined }
  }
  const current = (): { agents: Record<string, unknown> & { get: (id: string) => unknown }; subagents: Record<string, unknown> & { startActivation: (spec: Record<string, unknown>) => Promise<Record<string, unknown>> } } | undefined => {
    const agents = lookup('agents'), subagents = lookup('subagents')
    return typeof agents?.get === 'function' && typeof subagents?.startActivation === 'function'
      ? { agents: agents as Record<string, unknown> & { get: (id: string) => unknown }, subagents: subagents as Record<string, unknown> & { startActivation: (spec: Record<string, unknown>) => Promise<Record<string, unknown>> } } : undefined
  }
  return {
    available: () => current() !== undefined,
    async activate(request) {
      const live = current()
      if (live === undefined) throw new EvolutionError('JOB_UNAVAILABLE', { kind: request.kind, reason: 'no-subagent' })
      const parent = live.agents.get(request.sessionId)
      if (parent === undefined || parent === null) {
        throw new EvolutionError('JOB_UNAVAILABLE', { kind: request.kind, reason: 'no-live-session', sessionId: request.sessionId })
      }
      const prompt = request.prompt + '\n\nInput JSON:\n' + canonicalJson(request.input)
      const activation = await live.subagents.startActivation({
        provider: 'spawn',
        parent,
        prompt: [{ type: 'text', text: prompt }],
        outputSchema: request.outputSchema,
        signal: request.signal,
        delivery: 'caller',
        label: request.kind,
      })
      const childSessionId = typeof activation.childId === 'string' ? activation.childId : undefined
      const result = Promise.resolve(activation.result).then((raw) => {
        const value = raw as { structured?: unknown; output?: unknown; stopReason?: unknown; diagnostic?: unknown }
        if (value?.stopReason !== 'completed') {
          const detail = typeof value?.diagnostic === 'string' && value.diagnostic !== '' ? `: ${value.diagnostic}` : ''
          throw new Error(`subagent stopped without completing (${String(value?.stopReason ?? 'missing stopReason')})${detail}`)
        }
        if (value?.structured !== undefined) return value.structured
        const text = outputText(value?.output)
        if (text.trim() !== '') {
          try { return JSON.parse(text) as unknown } catch { /* fall through */ }
        }
        throw new Error('subagent returned no structured Job output')
      })
      const dispose = activation.dispose
      return {
        ...(childSessionId === undefined ? {} : { childSessionId }),
        result,
        ...(typeof dispose === 'function'
          ? { cancel: async (): Promise<void> => { await (dispose as () => Promise<void>).call(activation) } }
          : {}),
      }
    },
  }
}
