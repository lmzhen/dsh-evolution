// @tier pre-tag
/**
 * R2-08: the curator's advisory pass names `evolution-curator` / a route / messages /
 * maxTokens. The REAL `EvolutionLlm` service must accept exactly that input and put it
 * on the platform port, so the curator can keep casting to the real service type instead
 * of maintaining a hand-written `CuratorLlm` twin (deleted with this change).
 */
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { EvolutionLlm } from '@deepseek-ai/dsh-evolution-core'
import type { EvolutionLlmRequest } from '@deepseek-ai/dsh-evolution-platform/contract'
import { createUserMessage } from '@deepseek-ai/dsh-evolution-platform/values'

it('R2-08: EvolutionLlm accepts the curator call shape and forwards it to the port', async () => {
  let seen: EvolutionLlmRequest | undefined
  const ctx = new Context()
  ctx.provide('evolutionPlatform' as never, {
    ports: {
      llm: {
        completeText: async (request: EvolutionLlmRequest) => {
          seen = request
          return '{"prunings":[],"consolidations":[],"warnings":[]}'
        },
      },
    },
  } as never)
  const llm = new EvolutionLlm(ctx)
  const text = await llm.text({
    purpose: 'evolution-curator',
    route: { provider: 'deepseek-official', model: 'deepseek-flash' },
    messages: [createUserMessage('nominate skills')],
    maxTokens: 64,
  })
  expect(text).toContain('prunings')
  expect(seen?.purpose).toBe('evolution-curator')
  expect(seen?.provider).toBe('deepseek-official')
  expect(seen?.model).toBe('deepseek-flash')
  expect(seen?.maxTokens).toBe(64)
  expect(seen?.messages).toHaveLength(1)
})
