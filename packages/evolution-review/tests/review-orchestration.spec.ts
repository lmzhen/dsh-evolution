// @tier ci-only
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { apply as mountRuntime } from '@deepseek-ai/dsh-evolution-core/runtime'
import { EvolutionPlatform } from '@deepseek-ai/dsh-evolution-platform/service'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import * as Review from '../src/index.ts'

interface SavedState { turnsSinceMemory: number; turnsSinceSkill: number; lastTurn: number; pendingDebt?: { memory: boolean; skill: boolean } }
type HarnessOptions = {
  readonly failSave?: boolean
  readonly saveGate?: Promise<void>
  readonly reviewTimeoutMs?: number
}
type Harness = {
  readonly ctx: Context
  readonly agent: Agent
  readonly emitTurn: (turn?: number, text?: string) => void
  readonly emitTurnFor: (agent: Agent, turn?: number, text?: string) => void
  readonly appendTurnEndFor: (agent: Agent, turn: number) => void
  readonly state: () => SavedState | null
  readonly states: Map<string, SavedState>
  readonly appendHeader: (agent: Agent) => void
  readonly createAgent: (id: string) => Promise<Agent>
}

async function harness(options: HarnessOptions = {}): Promise<Harness> {
  const ctx = new Context()
  await mountAgentLoopTestDependencies(ctx)
  const loop = await mountAgentLoopTestHarness(ctx)
  await ctx.plugin(EvolutionPlatform)
  await ctx.plugin(mountRuntime)
  ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
  await ctx.plugin(Review, {
    reviewEnabled: true,
    reviewMode: 'aux',
    reviewMemoryInterval: 1,
    reviewSkillInterval: 2,
    // Result notices wake a parent turn through the loop; these lifecycle
    // cases measure the review leg only, so the notice channel stays off.
    reviewNotice: false,
    ...(options.reviewTimeoutMs === undefined ? {} : { reviewTimeoutMs: options.reviewTimeoutMs }),
  })
  const states = new Map<string, SavedState>()
  ctx.provide('evolutionState' as never, {
    reload: async () => {},
    loadReviewState: async (id: string) => states.get(id) ?? null,
    saveReviewState: async (id: string, record: SavedState) => {
      if (options.saveGate !== undefined) await options.saveGate
      if (options.failSave === true) throw new Error('save failed')
      states.set(id, record)
    },
  } as never)
  const createAgent = async (id: string): Promise<Agent> => await loop.create(SessionId(id))
  const emit = (agent: Agent, inputs: unknown): void => {
    const events = agent.session.append(inputs as never)
    for (const event of events) ctx.emit('session/event', agent.session, event)
  }
  // A log without a request/header event has no parent prefix to review; the
  // boundary capture refuses it. Tests that need a runnable review append one.
  const appendHeader = (agent: Agent): void => {
    emit(agent, [['request/header', {
      header: {
        config: { provider: 'mock', model: 'mock' },
        tools: [{ name: 'read', description: 'read', parameters: {} }],
      },
      reason: 'initial',
    }]])
  }
  const emitTurn = (agent: Agent, turn = 1, text = 'x'.repeat(600)): void => {
    emit(agent, [
      ['turn/start', { turn }],
      ['user/message', { content: [{ type: 'text', text }], source: { kind: 'user' } }, { surfaceOp: 'append' }],
      ['turn/end', { turn, reason: { kind: 'completed' } }],
    ])
  }
  const appendTurnEndFor = (agent: Agent, turn: number): void => {
    emit(agent, [['turn/end', { turn, reason: { kind: 'completed' } }]])
  }
  const agent = await createAgent('review-s1')
  return {
    ctx,
    agent,
    createAgent,
    appendHeader,
    states,
    emitTurn: (turn = 1, text = 'x'.repeat(600)) => emitTurn(agent, turn, text),
    emitTurnFor: emitTurn,
    appendTurnEndFor,
    state: () => states.get(agent.session.id) ?? null,
  }
}

function registerAdapter(ctx: Context, script: ConstructorParameters<typeof MockAdapter>[0]): MockAdapter {
  const adapter = new MockAdapter(script)
  ctx.llm.registerAdapter(['mock'], adapter)
  return adapter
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
    h.appendHeader(h.agent)
    h.emitTurn()
    await new Promise(resolve => setTimeout(resolve, 900))
    expect(h.state()?.pendingDebt).toEqual({ memory: true, skill: false })
    await h.ctx.fiber.dispose()
  })
})

describe('review boundary is the completed turn', () => {
  it('refuses a stale boundary: a Session that advanced during the state save starts no review', async () => {
    let releaseSave: (() => void) | undefined
    const saveGate = new Promise<void>(resolve => { releaseSave = resolve })
    const h = await harness({ saveGate })
    const adapter = registerAdapter(h.ctx, [textResponse('noop'), textResponse('noop'), textResponse('noop'), textResponse('noop')])
    h.appendHeader(h.agent)
    h.emitTurn(1, 'turn-one'.repeat(100))
    await new Promise(resolve => setTimeout(resolve, 20))
    // A new turn starts while the completed boundary's state save is blocked:
    // the frozen prefix must not be taken from this half-started turn.
    const events = h.agent.session.append([
      ['turn/start', { turn: 2 }],
      ['user/message', { content: [{ type: 'text', text: 'half-turn'.repeat(100) }], source: { kind: 'user' } }, { surfaceOp: 'append' }],
    ] as never)
    for (const event of events) h.ctx.emit('session/event', h.agent.session, event)
    releaseSave?.()
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(adapter.requests).toHaveLength(0)
    expect(h.state()?.pendingDebt).toEqual({ memory: true, skill: false })
    // The next COMPLETED boundary captures a fresh prefix and runs the review
    // (memory + skill debt, both over the turn-two prefix).
    h.appendTurnEndFor(h.agent, 2)
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(adapter.requests).toHaveLength(2)
    for (const request of adapter.requests) {
      const reviewed = request.messages.map(message => JSON.stringify(message.content)).join('\n')
      expect(reviewed).toContain('half-turn')
    }
    await h.ctx.fiber.dispose()
  })
})

describe('review lifecycle limits and ledger', () => {
  it('admits at most 8 concurrent aux reviews and keeps the 9th debt latched', async () => {
    const h = await harness()
    const adapter = registerAdapter(h.ctx, Array.from({ length: 8 }, () => 'hang' as const))
    const agents = [h.agent]
    for (let index = 2; index <= 9; index += 1) agents.push(await h.createAgent('review-s' + index))
    for (const agent of agents) h.appendHeader(agent)
    for (const agent of agents.slice(0, 8)) {
      h.emitTurnFor(agent, 1)
      await new Promise(resolve => setTimeout(resolve, 30))
    }
    for (let attempt = 0; attempt < 100 && adapter.requests.length < 8; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    expect(adapter.requests.length).toBe(8)
    // The 9th completed boundary is refused (no queue): its debt stays latched
    // and no ninth model request is issued.
    h.emitTurnFor(agents[8]!, 1)
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(adapter.requests.length).toBe(8)
    expect(h.states.get('review-s9')?.pendingDebt).toEqual({ memory: true, skill: false })
    await h.ctx.fiber.dispose()
  })

  // The configured review timeout is 20s; the spec must wait it out rather than
// inheriting a shorter default that made this assertion unreachable.
it('records the accumulated usage/trace ledger when the review times out', { timeout: 40_000 }, async () => {
    const h = await harness({ reviewTimeoutMs: 5_000 })
    registerAdapter(h.ctx, [{
      hangAfter: [{ type: 'usage', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 0 } }],
    }])
    const completed: Array<{ status?: string; partialReason?: string; requests?: number; usage?: unknown; trace?: unknown; cacheMiss?: unknown; error?: unknown }> = []
    h.ctx.on('evolution/review-completed' as never, ((event: { status?: string }) => { completed.push(event) }) as never)
    h.appendHeader(h.agent)
    h.emitTurn()
    for (let attempt = 0; attempt < 1200 && completed.length === 0; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    expect(completed).toHaveLength(1)
    expect(completed[0]).toMatchObject({ requests: 1 })
  // The platform line may surface the same deadline as `timeout` (rc.5 local)
  // or as `partial` + partialReason (released upstream); the ledger contract is
  // the deadline reason, not the status spelling.
    expect(String(completed[0]?.partialReason ?? completed[0]?.status)).toMatch(/timeout|deadline/i)
    expect(['timeout', 'partial']).toContain(completed[0]?.status)
    expect(completed[0]?.usage).toMatchObject({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 0 })
    expect(completed[0]?.trace).toHaveLength(1)
    expect(completed[0]?.cacheMiss).toBe(true)
    expect(String(completed[0]?.error ?? completed[0]?.partialReason ?? '')).toMatch(/timeout|deadline/i)
    await h.ctx.fiber.dispose()
  })
})
