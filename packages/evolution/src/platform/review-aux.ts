/** Structural platform model/tool ports for the in-process aux review (no domain imports). */

import { randomUUID } from 'node:crypto'
import { assertStreamSuccess, streamOf } from './llm-stream.ts'

interface AgentModelLike { current?(): { provider?: string; model?: string } | undefined }
type ToolCatalogLike = ReadonlyArray<{ name: string; description: string; parameters: Record<string, unknown> }>
export interface ReviewModelTurnLike { text?: string; toolCalls: ReadonlyArray<{ id: string; name: string; arguments: string }>; usage?: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number } }
export interface ReviewModelInputLike { boundary: { messages: readonly unknown[] }; conversation: { instruction: string; turns: ReadonlyArray<{ text: string; calls: ReadonlyArray<{ id: string; name: string; arguments: string }>; results: ReadonlyArray<{ callId: string; isError: boolean; text: string }> }> }; tools: ToolCatalogLike; signal: AbortSignal }
export interface ReviewPortsLike { model: { next(input: ReviewModelInputLike): Promise<ReviewModelTurnLike> }; tools: { execute(input: { calls: ReadonlyArray<{ id: string; name: string; arguments: string }>; signal: AbortSignal; boundary: unknown }): Promise<{ results: Array<{ callId: string; isError: boolean; text: string; code?: string }> }> }; toolsCatalog: ToolCatalogLike }
interface PlatformToolsLike { getAll(scope?: unknown): ToolCatalogLike; execute(input: Record<string, unknown>): Promise<{ results: ReadonlyArray<{ callId: string; result: { isError: boolean; content?: unknown; error?: { message?: string; code?: string; info?: { code?: string } } } }> }> }
function toolsOf(value: unknown): PlatformToolsLike | undefined { if (typeof value !== 'object' || value === null) return undefined; const service = value as Partial<PlatformToolsLike>; return typeof service.getAll === 'function' && typeof service.execute === 'function' ? service as PlatformToolsLike : undefined }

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

function messageOf(role: 'user' | 'assistant', text: string): Record<string, unknown> {
  return { id: randomUUID(), role, content: [{ type: 'text', text }] }
}

function parentText(message: unknown): string {
  if (typeof message === 'string') return message
  if (typeof message !== 'object' || message === null) return ''
  const synthetic = message as { role?: unknown; name?: unknown; arguments?: unknown; data?: unknown }
  if (synthetic.role === 'tool-call') return `[tool-call ${String(synthetic.name ?? 'tool')}] ${JSON.stringify(synthetic.arguments ?? null)}`
  if (synthetic.role === 'tool-result') return `[tool-result] ${JSON.stringify(synthetic.data ?? null)}`
  const record = message as { content?: unknown; message?: unknown }
  if (record.message !== undefined) return parentText(record.message)
  if (typeof record.content === 'string') return record.content
  if (!Array.isArray(record.content)) return ''
  const parts: string[] = []
  for (const block of record.content) {
    if (typeof block === 'string') parts.push(block)
    else if (typeof block === 'object' && block !== null && (block as { type?: unknown }).type === 'text' && typeof (block as { text?: unknown }).text === 'string') parts.push((block as { text: string }).text)
    else if (typeof block === 'object' && block !== null) parts.push(JSON.stringify(block))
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
        for (const raw of input.boundary.messages) {
          const text = parentText(raw)
          if (text === '') continue
          const role = typeof raw === 'object' && raw !== null && ((raw as { role?: unknown }).role === 'assistant' || (raw as { message?: { role?: unknown } }).message?.role === 'assistant') ? 'assistant' : 'user'
          const message = messageOf(role, text)
          // DSH's LLM layer reads message.source.replayState on every assistant message
          // (dsh-llm forAdapter). These prefix copies are plain text, not replayable
          // assistant turns, so tag them with the current model and no replay state.
          if (role === 'assistant') message.source = { kind: 'model', provider, model }
          messages.push(message)
        }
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
        let usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number } | undefined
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
          if (chunk.type === 'usage' && typeof chunk.usage === 'object' && chunk.usage !== null) {
            usage ??= { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
            for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const) {
              const value = chunk.usage[key]
              if (typeof value === 'number' && Number.isFinite(value)) usage[key] += value
            }
          }
          if (chunk.type === 'finish') assertStreamSuccess(chunk.reason, 'review model stream failed')
        }
        return { text, toolCalls: [...calls.entries()].sort(([a], [b]) => a - b).map(([, call]) => ({ id: call.id, name: call.name, arguments: call.arguments })), ...(usage === undefined ? {} : { usage }) }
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
                ...(result.error?.info?.code === undefined ? {} : { code: result.error.info.code }),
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
