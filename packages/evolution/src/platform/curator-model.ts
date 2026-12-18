/**
 * Platform LLM adapter for the optional curator nomination pass. The domain
 * port is structural (`{ complete({prompt,maxTokens,timeoutMs,signal}) }`), so
 * this adapter does not import the domain or the platform LLM package.
 */

interface ModelConfigPort {
  get<T>(key: string): T
}

interface ModelStreamChunk {
  type?: string
  text?: string
  reason?: string
}

interface LlmStreamLike {
  stream(options: Record<string, unknown>): AsyncIterable<ModelStreamChunk>
}

function streamOf(value: unknown): LlmStreamLike | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const stream = (value as { stream?: unknown }).stream
  return typeof stream === 'function' ? value as LlmStreamLike : undefined
}

export function createCuratorModelPort(config: ModelConfigPort, llm: unknown): {
  complete(input: { prompt: string; maxTokens: number; timeoutMs: number; signal?: AbortSignal }): Promise<{ text: string }>
} | undefined {
  const service = streamOf(llm)
  if (service === undefined) return undefined
  const providerRaw = config.get<unknown>('curator.curatorProvider')
  const modelRaw = config.get<unknown>('curator.curatorModel')
  const provider = typeof providerRaw === 'string' && providerRaw !== '' ? providerRaw : 'deepseek-official'
  const model = typeof modelRaw === 'string' && modelRaw !== '' ? modelRaw : 'deepseek-v4-pro'
  return {
    async complete(input): Promise<{ text: string }> {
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
          provider,
          model,
          messages: [{ role: 'user', content: [{ type: 'text', text: input.prompt }] }],
          maxTokens: input.maxTokens,
          signal: controller.signal,
        })) {
          if (chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
          if (chunk.type === 'finish' && chunk.reason === 'error') throw new Error('curator model stream failed')
        }
      } finally {
        clearTimeout(timer)
        input.signal?.removeEventListener('abort', onAbort)
      }
      return { text }
    },
  }
}
