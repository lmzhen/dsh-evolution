// @tier ci-only
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { executeOne, mountToolHost } from '@deepseek-ai/dsh-evolution-test-support/tool-host'
import { registerSkillSearchTool } from '../src/index.ts'

it('registers skill_search with the static schema and executes provider results', async () => {
  const ctx = new Context()
  await mountToolHost(ctx)
  await ctx.plugin(Object.assign((inner: Context) => {
    registerSkillSearchTool(inner, { search: async ({ query }) => ({ results: [{ name: query, description: 'found' }], truncated: false }) })
  }, { inject: ['tools'] }))
  const result = await executeOne(ctx, { signal: new AbortController().signal, callId: ToolCallId('search-1'), name: 'skill_search', arguments: { query: 'alpha' } })
  expect(result.isError).toBe(false)
  expect(JSON.stringify(result.content)).toContain('alpha')
  const tools = ctx.get('tools')!
  const input = tools.get('skill_search')?.parameters as { properties?: Record<string, unknown> }
  expect(Object.keys(input.properties ?? {})).toEqual(['query', 'limit'])
})


it('calls the provider once and folds view policy inside it', async () => {
  const ctx = new Context()
  await mountToolHost(ctx)
  let calls = 0
  await ctx.plugin(Object.assign((inner: Context) => {
    registerSkillSearchTool(inner, {
      search: async () => {
        calls += 1
        return { results: [{ name: 'alpha', description: 'a' }], truncated: false }
      },
    })
  }, { inject: ['tools'] }))
  const result = await executeOne(ctx, { signal: new AbortController().signal, callId: ToolCallId('search-2'), name: 'skill_search', arguments: { query: 'x' } })
  expect(calls).toBe(1)
  expect(JSON.stringify(result.content)).toContain('alpha')
})
