/**
 * Platform LLM adapter for curator/condense model steps. The domain port is structural, so this
 * adapter never imports domain/rows. Routing is explicit: `readGovernanceRoute` keeps the legacy
 * fallback defaults (only a config-read throw is a route failure); `complete` never re-reads config.
 */
import type { ModelRoute } from '../shared/model-whitelist.ts'
import { normalizeRoute } from '../shared/model-whitelist.ts'
import { assertStreamSuccess, streamOf } from './llm-stream.ts'
import { userRequestInput } from './llm-messages.ts'

interface ModelConfigPort { get<T>(key: string): T }
export interface ModelInput { readonly prompt: string; readonly maxTokens: number; readonly timeoutMs: number; readonly signal?: AbortSignal }

const DEFAULT_PROVIDER = 'deepseek-official'
const DEFAULT_MODEL = 'deepseek-v4-pro'

/** Legacy fallback: missing/empty/non-string values fall back to the defaults; only config.get throwing is route-unreadable. */
export function readGovernanceRoute(config: ModelConfigPort): ModelRoute {
  const providerRaw = config.get<unknown>('curator.curatorProvider')
  const modelRaw = config.get<unknown>('curator.curatorModel')
  const route = normalizeRoute({
    provider: typeof providerRaw === 'string' && providerRaw.trim() !== '' ? providerRaw : DEFAULT_PROVIDER,
    model: typeof modelRaw === 'string' && modelRaw.trim() !== '' ? modelRaw : DEFAULT_MODEL,
  })
  if (route === undefined) throw new Error('curator governance route is unreadable')
  return route
}

export function createCuratorModelPort(config: ModelConfigPort, llm: unknown): {
  available(): boolean
  complete(input: ModelInput, route: ModelRoute): Promise<{ text: string }>
  completeLegacy(input: ModelInput): Promise<{ text: string }>
} {
  const readService = () => streamOf(llm)
  const complete = async (input: ModelInput, route: ModelRoute): Promise<{ text: string }> => {
    const service = readService()
    if (service === undefined) throw new Error('curator model unavailable: no live llm service')
    const controller = new AbortController()
    const onAbort = (): void => controller.abort()
    if (input.signal !== undefined) {
      if (input.signal.aborted) controller.abort()
      else input.signal.addEventListener('abort', onAbort, { once: true })
    }
    const timer = setTimeout(() => controller.abort(), Math.max(1, input.timeoutMs))
    const unref = (timer as { unref?: () => void }).unref
    if (typeof unref === 'function') unref.call(timer)
    let text = ''
    try {
      for await (const chunk of service.stream({
        provider: route.provider,
        model: route.model,
        messages: [userRequestInput(input.prompt)],
        maxTokens: input.maxTokens,
        signal: controller.signal,
      })) {
        if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
        if (chunk.type === 'finish') assertStreamSuccess(chunk.reason, 'curator model stream failed')
      }
    } finally {
      clearTimeout(timer)
      input.signal?.removeEventListener('abort', onAbort)
    }
    return { text }
  }
  return {
    available: () => llm !== undefined && streamOf(llm) !== undefined,
    complete,
    completeLegacy: async (input) => complete(input, readGovernanceRoute(config)),
  }
}
