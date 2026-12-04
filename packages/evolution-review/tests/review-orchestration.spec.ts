// @tier ci-only
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { apply as mountRuntime } from '@deepseek-ai/dsh-evolution-core/runtime'
import { EvolutionPlatform } from '@deepseek-ai/dsh-evolution-platform/service'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Review from '../src/index.ts'

interface SavedState { turnsSinceMemory: number; turnsSinceSkill: number; lastTurn: number; pendingDebt?: { memory: boolean; skill: boolean } }

async function harness(options: { readonly failSave?: boolean } = {}) {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  const loop = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(EvolutionPlatform)
  await ctx.plugin(mountRuntime)
  await ctx.plugin(Review, { reviewEnabled: true, reviewMode: 'aux', reviewMemoryInterval: 1, reviewSkillInterval: 2 })
  const agent = await loop.create(SessionId('review-s1'))
  let saved: SavedState | null = null
  ctx.provide('evolutionState' as never, {
    reload: async () => {},
    loadReviewState: async () => saved,
    saveReviewState: async (_id: string, record: SavedState) => {
      if (options.failSave === true) throw new Error('save failed')
      saved = record
    },
  } as never)
  const emitTurn = (turn = 1, text = 'x'.repeat(600)): void => {
    const events = agent.session.append([
      ['turn/start', { turn }],
      ['user/message', { content: [{ type: 'text', text }], source: { kind: 'user' } }, { surfaceOp: 'append' }],
      ['turn/end', { turn, reason: { kind: 'completed' } }],
    ] as never)
    for (const event of events) ctx.emit('session/event', agent.session, event)
  }
  return { ctx, agent, emitTurn, state: () => saved }
}

describe('review scheduling orchestration (R1-06/R1b-04)', () => {
  it('keeps the consumed segment as persisted debt when the aux schedule cannot run', async () => {
    const h = await harness()
    h.emitTurn()
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(h.state()?.turnsSinceMemory).toBe(0)
    expect(h.state()?.pendingDebt).toEqual({ memory: true, skill: false })
    await h.ctx.fiber.dispose()
  })

  it('does not schedule when saving the boundary state throws', async () => {
    const h = await harness({ failSave: true })
    const completed: unknown[] = []
    h.ctx.on('evolution/review-completed' as never, ((event: unknown) => { completed.push(event) }) as never)
    h.emitTurn()
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(h.state()).toBeNull()
    expect(completed).toHaveLength(0)
    await h.ctx.fiber.dispose()
  })

  it('merges a second boundary debt instead of clearing the first one', async () => {
    const h = await harness()
    h.emitTurn(1, 'x'.repeat(600))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(h.state()?.pendingDebt).toEqual({ memory: true, skill: false })
    h.emitTurn(2, '修复了'.repeat(200))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(h.state()?.pendingDebt).toEqual({ memory: true, skill: true })
    expect(h.state()?.turnsSinceMemory).toBe(0)
    expect(h.state()?.turnsSinceSkill).toBe(0)
    await h.ctx.fiber.dispose()
  })

  it('keeps the debt when the aux review lease is busy', async () => {
    const h = await harness()
    h.ctx.provide('evolutionMutationAuthority' as never, {
      lease: {
        acquire: async () => ({ ok: false, reason: 'busy' }),
        release: async () => {},
      },
    } as never)
    h.emitTurn()
    await new Promise(resolve => setTimeout(resolve, 900))
    expect(h.state()?.pendingDebt).toEqual({ memory: true, skill: false })
    await h.ctx.fiber.dispose()
  })
})
