// @tier fast
import { expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { MAX_TIMER_DELAY_MS } from '../src/constants.ts'
import { EvolutionLlm } from '../src/runtime/llm.ts'

it('API-3-04: a huge timeoutMs is clamped instead of throwing from AbortSignal.timeout', async () => {
  let seen: { signal?: AbortSignal } | undefined
  const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
  const ctx = new Context()
  ctx.provide('evolutionPlatform' as never, {
    ports: { llm: { completeText: async (request: { signal?: AbortSignal }) => { seen = request; return 'ok' } } },
  } as never)
  const llm = new EvolutionLlm(ctx)
  const text = await llm.text({
    purpose: 'maintain',
    messages: [],
    route: { provider: 'probe', model: 'probe' },
    timeoutMs: Number.MAX_SAFE_INTEGER,
  } as never)
  expect(text).toBe('ok')
  expect(seen?.signal).toBeDefined()
  expect(timeoutSpy).toHaveBeenCalledWith(MAX_TIMER_DELAY_MS)
  timeoutSpy.mockRestore()
})
