/**
 * DeepSeek judge runner over the family LLM runtime. The engine calls
 * runner(prompt, cfg) and expects raw model text; the runtime owns provider
 * selection, purpose, transport and timeout.
 */
import type { EvolutionLlm } from '@deepseek-ai/dsh-evolution-core'
import { createUserMessage } from '@deepseek-ai/dsh-evolution-platform/values'
import { normalizeProviderKey } from '../domain/provider-key.ts'

export interface ModelRoute {
  readonly provider: string
  readonly model: string
}

/** The runtime service surface the merge engine consumes (the family service type, no shadow). */
export type MergeLlm = Pick<EvolutionLlm, 'available' | 'text'>

export function createEngineRunner(llm: MergeLlm, route: () => ModelRoute): (prompt: string, cfg?: Record<string, unknown>, signal?: AbortSignal) => Promise<string> {
  return async (prompt: string, cfg?: Record<string, unknown>, runSignal?: AbortSignal): Promise<string> => {
    if (!llm.available()) throw new Error('llm service unavailable: evolutionLlm is degraded')
    const selection = route()
    const timeout = Number(cfg?.timeoutMs)
    return await llm.text({
      purpose: 'evolution-merge-engine',
      route: { provider: normalizeProviderKey(selection.provider), model: selection.model },
      messages: [createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'user' } })],
      temperature: 0,
      ...(runSignal === undefined ? {} : { signal: runSignal }),
      ...(Number.isFinite(timeout) && timeout > 0 ? { timeoutMs: timeout } : {}),
    })
  }
}
