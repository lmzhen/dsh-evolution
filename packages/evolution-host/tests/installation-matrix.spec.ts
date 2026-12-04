// @tier pre-tag
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { join } from 'node:path'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import MemoryRegistry from '@deepseek-ai/dsh-evolution-memory'
import * as MemoryFiles from '@deepseek-ai/dsh-evolution-memory/files'
import SkillUsageRegistry from '@deepseek-ai/dsh-evolution-skill-discovery/usage'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import { Storage, storageBackendServiceKey } from '@deepseek-ai/dsh-storage'
import { JsonStorageBackend } from '@deepseek-ai/dsh-storage-json'
import * as DomainFacility from '@deepseek-ai/dsh-storage-domain'
import * as DomainState from '@deepseek-ai/dsh-evolution-core/state/domain'
import EvolutionStateStorageRegistry from '@deepseek-ai/dsh-evolution-core/state/storage'
import EvolutionState from '@deepseek-ai/dsh-evolution-core/state'
import EvolutionPolicy from '@deepseek-ai/dsh-evolution-core/policy'
import EvolutionApproval from '@deepseek-ai/dsh-evolution-approval'
import * as EvolutionThreat from '@deepseek-ai/dsh-evolution-activity/threat'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as ToolMemory from '@deepseek-ai/dsh-evolution-memory/tools'
import * as ToolSkillManage from '@deepseek-ai/dsh-evolution-tool-skill-manage'
import * as EvolutionSkillCatalog from '@deepseek-ai/dsh-evolution-skill-discovery/catalog'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { provideActivationReady } from '@deepseek-ai/dsh-evolution-test-support/activation'

describe('layered installation matrix', () => {
  it('host-only: services exist, model tools do not', async () => {
    const root = await tempRoot('dsh-host-only-')
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    provideActivationReady(ctx)
    await ctx.plugin(Storage)
    const backend = new JsonStorageBackend(join(root, 'storage'))
    ctx.storage.backend.register('test-json', backend)
    ctx.provide(storageBackendServiceKey('test-json'), backend)
    await ctx.plugin(DomainFacility, { backend: 'test-json' })
    await ctx.plugin(EvolutionStateStorageRegistry)
    await ctx.plugin(DomainState)
    await ctx.plugin(EvolutionState, { provider: 'domain' })
    await ctx.plugin(MemoryRegistry)
    await ctx.plugin(MemoryFiles, { root: join(root, 'memories') })
    await ctx.plugin(SkillUsageRegistry, { root: join(root, 'skills') })
    await ctx.plugin(EvolutionApproval, { enabled: false })
    await ctx.plugin(EvolutionPolicy)
    await ctx.plugin(EvolutionThreat)

    expect(ctx.tools.get('memory')).toBeUndefined()
    expect(ctx.tools.get('skill_manage')).toBeUndefined()
    expect(ctx.memory).toBeDefined()
    expect(ctx.skillUsage).toBeDefined()
    expect(ctx.evolutionState).toBeDefined()
    expect(ctx.evolutionPolicy.get().version).toBe(1)

    const memory = await ctx.memory.applyBatch('memory', [{ action: 'add', facts: 'host only' }])
    expect(memory.ok).toBe(true)
    await ctx.skillUsage.record('host-only-skill', 'use')
    await ctx.evolutionState.saveReviewState('host-session', { turnsSinceMemory: 1, turnsSinceSkill: 2, lastTurn: 3 })
    expect(await ctx.evolutionState.loadReviewState('host-session')).toMatchObject({ turnsSinceMemory: 1 })

  })

  it('host + agent: adding the agent preset exposes model tools', async () => {
    const root = await tempRoot('dsh-host-agent-')
    const ctx = new Context()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    provideActivationReady(ctx)
    await ctx.plugin(Storage)
    const backend = new JsonStorageBackend(join(root, 'storage'))
    ctx.storage.backend.register('test-json', backend)
    ctx.provide(storageBackendServiceKey('test-json'), backend)
    await ctx.plugin(DomainFacility, { backend: 'test-json' })
    await ctx.plugin(EvolutionStateStorageRegistry)
    await ctx.plugin(DomainState)
    await ctx.plugin(EvolutionState, { provider: 'domain' })
    await ctx.plugin(MemoryRegistry)
    await ctx.plugin(MemoryFiles, { root: join(root, 'memories') })
    await ctx.plugin(SkillUsageRegistry, { root: join(root, 'skills') })
    await ctx.plugin(EvolutionApproval, { enabled: false })
    await ctx.plugin(EvolutionPolicy)
    await ctx.plugin(EvolutionThreat)
    expect(ctx.tools.get('memory')).toBeUndefined()

    // Agent plane: standard skill registry plus the three model tool rows.
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(ToolMemory, {})
    await ctx.plugin(ToolSkillManage)
    await ctx.plugin(EvolutionSkillCatalog, { root: join(root, 'skills') })

    // Class-level gate for PR #26 / issue #23: this row must mount with the
    // required services only. `evolutionMutationAuthority` is resolved per write,
    // never required by `inject`; a source-level regex is only a fast lint.
    expect(ctx.tools.get('memory')).toBeDefined()
    expect(ctx.tools.get('skill_manage')).toBeDefined()

  })
})
