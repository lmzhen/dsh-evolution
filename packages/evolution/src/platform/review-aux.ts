/** Structural platform model/tool ports for the in-process aux review (frozen parent prefix, no domain imports). */

import { assertStreamSuccess, streamOf } from './llm-stream.ts'
import { AuxStreamAssembler, addAuxUsage, auxRouteOf, buildAuxRequest, type AuxFrozenPrefix, type AuxToolHistory, type AuxToolSpec, type AuxUsage } from './review-request.ts'

interface AgentModelLike { current?(): { provider?: string; model?: string } | undefined }
type ToolCatalogLike = ReadonlyArray<{ name: string; description: string; parameters: Record<string, unknown> }>
export interface ReviewModelTurnLike { text?: string; toolCalls: ReadonlyArray<{ id: string; name: string; arguments: string }>; usage?: { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number }; assistant?: unknown }
export interface ReviewModelInputLike {
  boundary: { sessionId?: string; messages: readonly unknown[]; prefix?: unknown }
  conversation: { instruction: string; turns: ReadonlyArray<{ text: string; assistant?: unknown; calls: ReadonlyArray<{ id: string; name: string; arguments: string }>; results: ReadonlyArray<{ callId: string; isError: boolean; text: string }> }> }
  tools: ToolCatalogLike
  signal: AbortSignal
}
export interface ReviewPortsLike { model: { next(input: ReviewModelInputLike): Promise<ReviewModelTurnLike> }; tools: { execute(input: { calls: ReadonlyArray<{ id: string; name: string; arguments: string }>; signal: AbortSignal; boundary: unknown }): Promise<{ results: Array<{ callId: string; isError: boolean; text: string; code?: string }> }> }; toolsCatalog: ToolCatalogLike }
interface PlatformToolsLike { getAll(scope?: unknown): ToolCatalogLike; execute(input: Record<string, unknown>): Promise<{ results: ReadonlyArray<{ callId: string; result: { isError: boolean; content?: unknown; error?: { message?: string; code?: string; info?: { code?: string } } } }> }> }
interface PrefixSessionLike {
  readonly seq?: unknown
  requestHeader?(): unknown
  deriveMessages?(): unknown
  toolHistory?(): unknown
}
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

function toolHistorySnapshot(raw: unknown, headerTools: unknown): AuxToolHistory {
  const history = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw as { tools?: unknown; updates?: unknown } : undefined
  const tools = Array.isArray(history?.tools) ? history.tools as AuxToolSpec[] : Array.isArray(headerTools) ? headerTools as AuxToolSpec[] : []
  const updates = Array.isArray(history?.updates) ? history.updates as AuxToolHistory['updates'][number][] : []
  return { tools: [...tools], updates: [...updates] }
}

/** Capture the parent request prefix synchronously at the completed-turn boundary (arrays are copied; messages stay frozen values). */
export function captureReviewPrefix(session: unknown): AuxFrozenPrefix | undefined {
  if (typeof session !== 'object' || session === null) return undefined
  const source = session as PrefixSessionLike
  if (typeof source.requestHeader !== 'function' || typeof source.deriveMessages !== 'function') return undefined
  let header: unknown
  try { header = source.requestHeader() } catch { return undefined }
  if (typeof header !== 'object' || header === null) return undefined
  const raw = header as { config?: unknown; tools?: unknown }
  if (typeof raw.config !== 'object' || raw.config === null || Array.isArray(raw.config)) return undefined
  let messages: unknown
  try { messages = source.deriveMessages() } catch { return undefined }
  if (!Array.isArray(messages)) return undefined
  let history: unknown
  if (typeof source.toolHistory === 'function') {
    try { history = source.toolHistory() } catch { return undefined }
  }
  const tools = Array.isArray(raw.tools) ? raw.tools as AuxToolSpec[] : undefined
  return {
    ...(typeof source.seq === 'number' ? { seq: source.seq } : {}),
    header: {
      config: { ...(raw.config as Record<string, unknown>) },
      ...(tools === undefined ? {} : { tools: [...tools] }),
    },
    messages: [...messages],
    toolHistory: toolHistorySnapshot(history, raw.tools),
  }
}

function prefixOf(value: unknown): AuxFrozenPrefix | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const prefix = value as Partial<AuxFrozenPrefix>
  if (typeof prefix.header !== 'object' || prefix.header === null || typeof prefix.header.config !== 'object' || prefix.header.config === null) return undefined
  if (!Array.isArray(prefix.messages) || typeof prefix.toolHistory !== 'object' || prefix.toolHistory === null) return undefined
  return prefix as AuxFrozenPrefix
}

export function createReviewPorts(llm: unknown, agent: unknown, toolsService?: unknown, selection?: { readonly provider: string; readonly model: string }, additions: readonly AuxToolSpec[] = []): ReviewPortsLike | undefined {
  const service = streamOf(llm)
  if (service === undefined || typeof agent !== 'object' || agent === null) return undefined
  const modelSelection = selection ?? (agent as { model?: AgentModelLike }).model?.current?.()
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
        const prefix = prefixOf(input.boundary.prefix)
        if (prefix === undefined) throw new Error('aux review frozen parent prefix is unavailable')
        const route = auxRouteOf(prefix)
        if (route === undefined) throw new Error('aux review frozen parent prefix has no model route')
        const assembler = new AuxStreamAssembler()
        let usage: AuxUsage | undefined
        for await (const chunk of service.stream(buildAuxRequest({
          prefix,
          instruction: input.conversation.instruction,
          additions,
          turns: input.conversation.turns,
          ...(typeof input.boundary.sessionId === 'string' && input.boundary.sessionId !== '' ? { sessionId: input.boundary.sessionId } : {}),
          signal: input.signal,
        }))) {
          assembler.push(chunk)
          if (chunk.type === 'usage') usage = addAuxUsage(usage ?? {}, chunk.usage)
          if (chunk.type === 'finish') assertStreamSuccess(chunk.reason, 'review model stream failed')
        }
        const turn = assembler.finalize(route.provider, route.model)
        return { text: turn.text, toolCalls: turn.toolCalls, ...(usage === undefined ? {} : { usage }), assistant: turn.assistant }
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
