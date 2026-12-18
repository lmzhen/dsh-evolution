/**
 * Platform model/tool ports for the in-process aux review. Structural only
 * (no domain imports): the model route comes from the live parent agent's
 * durable selection, while tool execution stays limited to the review
 * executor's own review_wait / review_done protocol.
 */

interface StreamChunk {
  type?: string
  text?: string
  id?: string
  name?: string
  argumentsDelta?: string
  index?: number
  reason?: string
}

interface LlmStreamLike {
  stream(options: Record<string, unknown>): AsyncIterable<StreamChunk>
}

interface AgentModelLike {
  current?(): { provider?: string; model?: string } | undefined
}

export interface ReviewModelTurnLike {
  text?: string
  toolCalls: ReadonlyArray<{ id: string; name: string; arguments: string }>
}

export interface ReviewModelInputLike {
  boundary: { messages: readonly unknown[] }
  conversation: {
    instruction: string
    turns: ReadonlyArray<{
      text: string
      calls: ReadonlyArray<{ id: string; name: string; arguments: string }>
      results: ReadonlyArray<{ callId: string; isError: boolean; text: string }>
    }>
  }
  tools: ReadonlyArray<{ name: string; description: string; parameters: Record<string, unknown> }>
  signal: AbortSignal
}

export interface ReviewPortsLike {
  model: { next(input: ReviewModelInputLike): Promise<ReviewModelTurnLike> }
  tools: { execute(input: { calls: ReadonlyArray<{ id: string; name: string; arguments: string }>; signal: AbortSignal; boundary: unknown }): Promise<{ results: Array<{ callId: string; isError: boolean; text: string; code?: string }> }> }
  toolsCatalog: ReadonlyArray<{ name: string; description: string; parameters: Record<string, unknown> }>
}

interface PlatformToolsLike {
  getAll(scope?: unknown): ReadonlyArray<{ name: string; description: string; parameters: Record<string, unknown> }>
  execute(input: Record<string, unknown>): Promise<{ results: ReadonlyArray<{ callId: string; result: { isError: boolean; content?: unknown; error?: { code?: string } } }> }>
}

function toolsOf(value: unknown): PlatformToolsLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const service = value as Partial<PlatformToolsLike>
  return typeof service.getAll === 'function' && typeof service.execute === 'function' ? service as PlatformToolsLike : undefined
}

function contentText(content: unknown): string {
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block === 'string') parts.push(block)
    else if (typeof block === 'object' && block !== null && typeof (block as { text?: unknown }).text === 'string') {
      parts.push((block as { text: string }).text)
    }
  }
  return parts.join('')
}

function streamOf(value: unknown): LlmStreamLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const stream = (value as { stream?: unknown }).stream
  return typeof stream === 'function' ? value as LlmStreamLike : undefined
}

function messageOf(role: 'user' | 'assistant', text: string): Record<string, unknown> {
  return { role, content: [{ type: 'text', text }] }
}

function parentText(message: unknown): string {
  if (typeof message === 'string') return message
  if (typeof message !== 'object' || message === null) return ''
  const record = message as { content?: unknown; message?: unknown }
  if (record.message !== undefined) return parentText(record.message)
  if (typeof record.content === 'string') return record.content
  if (!Array.isArray(record.content)) return ''
  const parts: string[] = []
  for (const block of record.content) {
    if (typeof block === 'string') parts.push(block)
    else if (typeof block === 'object' && block !== null && (block as { type?: unknown }).type === 'text' && typeof (block as { text?: unknown }).text === 'string') {
      parts.push((block as { text: string }).text)
    }
  }
  return parts.join('')
}

export function createReviewPorts(llm: unknown, agent: unknown, toolsService?: unknown): ReviewPortsLike | undefined {
  const service = streamOf(llm)
  if (service === undefined || typeof agent !== 'object' || agent === null) return undefined
  const modelSelection = (agent as { model?: AgentModelLike }).model?.current?.()
  const provider = typeof modelSelection?.provider === 'string' ? modelSelection.provider : ''
  const model = typeof modelSelection?.model === 'string' ? modelSelection.model : ''
  if (provider === '' || model === '') return undefined
  const platformTools = toolsOf(toolsService)
  const catalog = platformTools === undefined
    ? []
    : platformTools.getAll(agent).map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters }))
  return {
    model: {
      async next(input: ReviewModelInputLike): Promise<ReviewModelTurnLike> {
        const messages: Array<Record<string, unknown>> = []
        const parent = input.boundary.messages.map(parentText).filter((text) => text !== '')
        if (parent.length > 0) messages.push(messageOf('user', parent.map((text, index) => `[parent ${index + 1}] ${text}`).join('\n\n')))
        const history: string[] = []
        for (const turn of input.conversation.turns) {
          history.push(`assistant: ${turn.text}`)
          for (const call of turn.calls) history.push(`tool-call ${call.name}: ${call.arguments}`)
          for (const result of turn.results) history.push(`tool-result ${result.callId}${result.isError ? ' (error)' : ''}: ${result.text}`)
        }
        if (history.length > 0) messages.push(messageOf('user', history.join('\n')))
        if (messages.length === 0) messages.push(messageOf('user', 'Review the current session evidence.'))
        const calls = new Map<number, { id: string; name: string; arguments: string }>()
        let text = ''
        for await (const chunk of service.stream({
          provider,
          model,
          system: input.conversation.instruction,
          messages,
          tools: input.tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters })),
          signal: input.signal,
        })) {
          if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
          if (chunk.type === 'tool-call-delta' && typeof chunk.index === 'number') {
            const current = calls.get(chunk.index) ?? { id: '', name: '', arguments: '' }
            if (typeof chunk.id === 'string') current.id = chunk.id
            if (typeof chunk.name === 'string') current.name = chunk.name
            if (typeof chunk.argumentsDelta === 'string') current.arguments += chunk.argumentsDelta
            calls.set(chunk.index, current)
          }
          if (chunk.type === 'finish' && chunk.reason === 'error') throw new Error('review model stream failed')
        }
        return { text, toolCalls: [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => ({ id: call.id, name: call.name, arguments: call.arguments })) }
      },
    },
    tools: {
      async execute(input) {
        if (platformTools === undefined) {
          return {
            results: input.calls.map((call) => ({ callId: call.id, isError: true, text: `tool "${call.name}" is not mounted for aux review`, code: 'UNKNOWN_ACTION' })),
          }
        }
        try {
          const executed = await platformTools.execute({
            calls: input.calls.map((call) => ({ type: 'tool-call', id: call.id, name: call.name, arguments: call.arguments })),
            signal: input.signal,
            agent,
          })
          const byCall = new Map(executed.results.map((item) => [item.callId, item.result]))
          return {
            results: input.calls.map((call) => {
              const result = byCall.get(call.id)
              if (result === undefined) return { callId: call.id, isError: true, text: 'tool returned no result' }
              return {
                callId: call.id,
                isError: result.isError,
                text: contentText(result.content),
                ...(result.error?.code === undefined ? {} : { code: result.error.code }),
              }
            }),
          }
        } catch (error) {
          return {
            results: input.calls.map((call) => ({ callId: call.id, isError: true, text: `tool execution failed: ${error instanceof Error ? error.message : String(error)}` })),
          }
        }
      },
    },
    toolsCatalog: catalog,
  }
}
