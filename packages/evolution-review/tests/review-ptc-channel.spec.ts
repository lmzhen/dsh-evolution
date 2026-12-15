// @tier fast
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import ToolRuntime, { defineTool } from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as PtcToolRegistry from '@deepseek-ai/dsh-tool-registry-ptc'
import { createScope } from '@deepseek-ai/dsh-scope'
import type { ToolCallBlock } from '@deepseek-ai/dsh-evolution-platform/contract'
import type { PtcRunRequest, PtcRunResult, PtcRunSpec, PtcRuntime } from '@deepseek-ai/dsh-ptc-runtime'
import { PtcReviewChannelHost } from '../src/review-ptc-channel.ts'
import { ReviewWriteLocks } from '../src/review-write-locks.ts'

function runtimeOf(run: (spec: PtcRunSpec) => Promise<PtcRunResult>): PtcRuntime {
  return {
    language: 'typescript',
    programFormat: 'function-body',
    resolve: (request: PtcRunRequest) => ({ ...request, cwd: '/tmp', timeoutMs: null }) as PtcRunSpec,
    run,
  } as unknown as PtcRuntime
}

function runCode(id: string, code: string): ToolCallBlock {
  return { type: 'tool-call', id: id as never, name: 'run_code', arguments: JSON.stringify({ code, description: 'probe' }) }
}

it('runs one PTC program through ctx.ptcRuntime and reports review_done', async () => {
  const ctx = new Context()
  const runtime = runtimeOf(async spec => {
    await spec.bindings[0]!.functions.review_done!({ summary: 'done', memoryChanged: false, skillsChanged: ['probe'], unresolved: [] }, undefined)
    return { output: [{ type: 'text', text: 'program ok' }] }
  })
  ctx.provide('ptcRuntime', runtime as never)
  const host = new PtcReviewChannelHost(ctx, { execute: async () => ({ results: [] }) }, new ReviewWriteLocks())
  const channel = await host.channel('review-1', { session: { id: 'parent', header: { cwd: '/workspace' } } }, [{ name: 'run_code' } as never], new Set(['read']), () => {})
  expect(channel.mode).toBe('ptc')
  expect(channel.instruction).toContain('tools.review_done')
  const result = await channel.execute([runCode('call-1', 'return 1')], new AbortController().signal)
  expect(result.results[0]!.result).toMatchObject({ isError: false, content: [{ type: 'text', text: 'program ok' }] })
  expect(channel.completion!()).toMatchObject({ done: true, report: { summary: 'done' } })
  channel.dispose()
  host.dispose()
})

it('routes PTC tool bindings through the review tool port and reports nested actions', async () => {
  const calls: string[] = []
  const ctx = new Context()
  const runtime = runtimeOf(async spec => {
    await spec.bindings[0]!.functions.read!({ path: 'SKILL.md' }, undefined)
    return { output: [] }
  })
  ctx.provide('ptcRuntime', runtime as never)
  const host = new PtcReviewChannelHost(ctx, {
    execute: async input => {
      calls.push(input.calls[0]!.name)
      return { results: [{ callId: input.calls[0]!.id, result: { content: [{ type: 'text', text: 'read ok' }], isError: false } }] }
    },
  }, new ReviewWriteLocks())
  const nested: string[] = []
  const channel = await host.channel('review-2', { session: { id: 'parent' } }, [], new Set(['read']), (name, _args, isError) => nested.push(name + ':' + String(isError)))
  await channel.execute([runCode('call-2', 'return 1')], new AbortController().signal)
  expect(calls).toEqual(['read'])
  expect(nested).toEqual(['read:false'])
  channel.dispose()
  host.dispose()
})

it('fails the channel when no PTC runtime is mounted', async () => {
  const host = new PtcReviewChannelHost({ get: () => undefined } as never, { execute: async () => ({ results: [] }) }, new ReviewWriteLocks())
  await expect(host.channel('review-3', {}, [], new Set(), () => {})).rejects.toThrow(/PTC_UNAVAILABLE/)
})


it('executes review native tools through a native root under a PTC parent', async () => {
  const ctx = new Context()
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjections)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SystemPrompt, {})
  const parentAgent = { id: 'parent-ptc', session: { id: 'parent-ptc', header: { cwd: process.cwd() } } }
  const parentScope = createScope(ctx, parentAgent as never, {})
  ctx.tools.register(defineTool({
    name: 'read',
    description: 'review read probe',
    parameters: {},
    output: { schema: { type: 'null' }, render: () => [] },
    async execute() { return null },
  }))
  const runtime = runtimeOf(async spec => {
    const value = await spec.bindings[0]!.functions.read!({ path: 'x' }, undefined)
    return { output: [{ type: 'text', text: JSON.stringify(value) }] }
  })
  ctx.provide('ptcRuntime', runtime as never)
  await parentScope.ctx.plugin(PtcToolRegistry, {})
  const host = new PtcReviewChannelHost(ctx, { execute: async input => await ctx.tools.execute(input as never) as never }, new ReviewWriteLocks())
  const channel = await host.channel('review-native-root', parentAgent, [{ name: 'run_code' } as never], new Set(['read', 'memory']), () => {})
  // A name the native scope does not offer is not bound or advertised (host-bundle shape).
  expect(channel.instruction).toContain('Bound for this review: read')
  expect(channel.instruction).not.toContain('Bound for this review: read, memory')
  const result = await channel.execute([runCode('call-root', 'return 1')], new AbortController().signal)
  expect(result.results[0]!.result.isError).toBe(false)
  await channel.dispose()
  await parentScope.dispose()
  host.dispose()
})
