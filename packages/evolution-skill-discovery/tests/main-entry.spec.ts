// @tier ci-only
import { expect, it } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { Context } from '@deepseek-ai/cordis'
import { executeOne, mountToolHost } from '@deepseek-ai/dsh-evolution-test-support/tool-host'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { provideWorkingDirectoryFixture } from '@deepseek-ai/dsh-agent-loop-testkit'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as mainEntry from '../src/main-entry.ts'
import { activationReadyContext, provideActivationReady, provideSkillRootReady } from '@deepseek-ai/dsh-evolution-test-support/activation'
import { tempHome } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

const SEARCH_AGENT = { id: 'search-agent', session: { id: 'search-session', header: { cwd: process.cwd() } } } as unknown as Agent

/** The search face's platform seats: everything except the store's activation answer. */
async function base(withActivationReady: boolean): Promise<Context> {
  const ctx = withActivationReady ? activationReadyContext() : new Context()
  if (!withActivationReady) provideSkillRootReady(ctx)
  provideWorkingDirectoryFixture(ctx)
  await ctx.plugin(EvolutionIoRegistry)
  ctx.evolutionIo.registerProvider({ name: 'fake', readText: async () => null, writeText: async () => {}, remove: async () => {}, list: async () => [], exists: async () => false, rename: async () => {}, copy: async () => {} })
  await mountToolHost(ctx, { session: false })
  await ctx.plugin(SkillRegistry)
  return ctx
}

async function searchOnce(ctx: Context): Promise<string> {
  const result = await executeOne(ctx, { signal: new AbortController().signal, callId: ToolCallId('discovery-search-' + String(Math.random())), name: 'skill_search', arguments: { query: 'anything' }, agent: SEARCH_AGENT })
  return JSON.stringify(result.content)
}

async function eventually(check: () => Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  throw new Error('eventually: condition not met within ' + String(timeoutMs) + 'ms')
}

it('fails loud when mode:on has no llm', async () => {
  const ctx = await base(true)
  await expect(ctx.plugin(mainEntry, { featureEpoch: 'e', mode: 'on', searchEnabled: true })).rejects.toThrow(/requires an llm/)
})

it('exposes no search tool when searchEnabled is false', async () => {
  const ctx = await base(true)
  await ctx.plugin(mainEntry, { featureEpoch: 'e', mode: 'off', searchEnabled: false })
  expect(ctx.get('tools')?.get('skill_search')).toBeUndefined()
})

it('executes skill_search in mode:off without policy TDZ', async () => {
  const ctx = await base(true)
  await ctx.plugin(mainEntry, { featureEpoch: 'e', mode: 'off', searchEnabled: true })
  const text = await searchOnce(ctx)
  expect(text).toContain('Found 0 skill result(s)')
  expect(text).not.toContain('degraded')
})

// 21-07: the static dependency list is the SEARCH face; the store's activation answer
// (and generation) belongs to the domain face, which `mode: off` never mounts.
it('declares only the search face as its static dependencies', () => {
  expect(mainEntry.inject).toEqual(['evolutionIo', 'evolutionSkillRootReady', 'skills', 'tools', 'workingDirectory'])
})

it('mounts mode:off and serves skill_search without evolutionActivationReady', async () => {
  const ctx = await base(false)
  expect(ctx.get('evolutionActivationReady')).toBeUndefined()
  await ctx.plugin(mainEntry, { featureEpoch: 'e', mode: 'off', searchEnabled: true })
  const text = await searchOnce(ctx)
  expect(text).toContain('Found 0 skill result(s)')
  expect(text).not.toContain('degraded')
})

// The refusal must stay in the row's own apply, not move behind the activation wait:
// with the activation answer absent, `mode:on` without an llm still rejects the mount.
it('fails loud when mode:on has no llm even before activation settles', async () => {
  const ctx = await base(false)
  await expect(ctx.plugin(mainEntry, { featureEpoch: 'e', mode: 'on', searchEnabled: true })).rejects.toThrow(/requires an llm/)
})

it('mode:on waits for activation for the domain face and keeps searching meanwhile', async () => {
  await tempHome('dsh-discovery-domain-wait-')
  const ctx = await base(false)
  ctx.provide('evolutionLlm', { available: () => true, text: async () => '{}' })
  await ctx.plugin(mainEntry, { featureEpoch: 'e', mode: 'on', searchEnabled: true })
  // The search face applied immediately; the domain face is still PENDING on the
  // settled activation answer, so a search must degrade instead of throwing a TDZ.
  expect(await searchOnce(ctx)).toContain('waiting for the evolution state store')
  provideActivationReady(ctx)
  await eventually(async () => (await searchOnce(ctx)).includes('Found 0 skill result(s)'))
  expect(await searchOnce(ctx)).not.toContain('waiting for the evolution state store')
})
