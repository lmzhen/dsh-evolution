// @tier fast
import { describe, expect, it } from 'vitest'
import { createUserMessage, projectToolUpdates, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions, Message, StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { EpochHeader } from '@deepseek-ai/dsh-session'
import { captureReviewBoundary, ptcNestedAction, reviewActionOf, runReview, waitForReview } from '../src/review-executor.ts'
import type { ReviewBoundary, ReviewBoundarySource, ReviewLlmPort, ReviewParent, ReviewToolPort } from '../src/review-executor.ts'
import { ReviewWriteLocks } from '../src/review-write-locks.ts'
import { nativeReviewToolChannel } from '../src/review-tool-channel.ts'
import type { ReviewToolChannel } from '../src/review-tool-channel.ts'
import { withReviewContext } from '@deepseek-ai/dsh-evolution-core'

const call = { type: 'tool-call' as const, id: ToolCallId('call-1'), name: 'skill_manage', arguments: '{"name":"probe"}' }
const toolCallChunks: StreamChunk[] = [
  { type: 'block-start', index: 0, blockType: 'tool-call' },
  { type: 'block-end', index: 0, block: call },
  { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 3 } },
  { type: 'finish', reason: { kind: 'tool-calls' } },
]
const textChunks: StreamChunk[] = [
  { type: 'block-start', index: 0, blockType: 'text' },
  { type: 'text-delta', index: 0, text: 'done' },
  { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } },
  { type: 'finish', reason: { kind: 'stop' } },
]
const usageTextChunks: StreamChunk[] = [
  { type: 'block-start', index: 0, blockType: 'text' },
  { type: 'text-delta', index: 0, text: 'done' },
  { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } },
  { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 2 } },
  { type: 'finish', reason: { kind: 'stop' } },
]

const HEADER = {
  config: { provider: 'mock', model: 'mock', stop: ['STOP'] },
  tools: [
    { name: 'skill_manage', description: 'skill', parameters: {} },
    { name: 'read', description: 'read', parameters: {} },
  ],
} as EpochHeader

function parentMessages(): Message[] {
  return [createUserMessage({ content: [{ type: 'text', text: 'task' }], source: { kind: 'user' } })] as Message[]
}

function boundary(overrides: Partial<ReviewBoundary> = {}): ReviewBoundary {
  return {
    sessionId: SessionId('parent'),
    boundarySeq: 7,
    turn: 3,
    header: HEADER,
    messages: parentMessages(),
    toolHistory: { tools: HEADER.tools ?? [], updates: [] },
    ...overrides,
  }
}

function llm(script: (StreamChunk[] | 'hang')[]): ReviewLlmPort & { requests: GenerateOptions[]; hung: (() => void)[] } {
  const requests: GenerateOptions[] = []
  const hung: (() => void)[] = []
  return {
    requests,
    hung,
    stream(options) {
      requests.push({ ...options, messages: [...options.messages] })
      const next = script.shift()
      if (next === undefined) throw new Error('unexpected request')
      if (next === 'hang') {
        return (async function* () {
          await new Promise<void>((_resolve, reject) => {
            hung.push(() => { reject(new Error('stream aborted')) })
            options.signal?.addEventListener('abort', () => { reject(new Error('stream aborted')) }, { once: true })
          })
        })()
      }
      return (async function* () { for (const chunk of next) yield chunk })()
    },
  }
}

function tools(seen: { agent?: ReviewParent | undefined }): ReviewToolPort {
  return {
    async execute(input) {
      if (input.agent !== undefined) seen.agent = input.agent
      return { results: [{ callId: call.id, result: { content: [{ type: 'text' as const, text: 'ok' }] as ContentBlock[], isError: false } }] }
    },
  }
}

const runCodeCall = { type: 'tool-call' as const, id: ToolCallId('run-code-1'), name: 'run_code', arguments: JSON.stringify({ code: 'review', description: 'review' }) }
const runCodeChunks: StreamChunk[] = [
  { type: 'block-start', index: 0, blockType: 'tool-call' },
  { type: 'block-end', index: 0, block: runCodeCall },
  { type: 'finish', reason: { kind: 'tool-calls' } },
]

const waitCall = { type: 'tool-call' as const, id: ToolCallId('wait-1'), name: 'review_wait', arguments: JSON.stringify({ resource: 'skill:probe', timeoutMs: 1 }) }
const waitChunks: StreamChunk[] = [
  { type: 'block-start', index: 0, blockType: 'tool-call' },
  { type: 'block-end', index: 0, block: waitCall },
  { type: 'finish', reason: { kind: 'tool-calls' } },
]

const doneCall = { type: 'tool-call' as const, id: ToolCallId('done-1'), name: 'review_done', arguments: JSON.stringify({ summary: 'done', memoryChanged: false, skillsChanged: ['probe'], unresolved: [] }) }
const doneChunks: StreamChunk[] = [
  { type: 'block-start', index: 0, blockType: 'tool-call' },
  { type: 'block-end', index: 0, block: doneCall },
  { type: 'finish', reason: { kind: 'tool-calls' } },
]

function allowed(): ReadonlySet<string> {
  return new Set(['skill_manage'])
}

function names(toolsList: readonly { readonly name: string }[] | undefined): string[] {
  return (toolsList ?? []).map(tool => tool.name)
}

it('aborts review_wait immediately instead of sleeping out its timeout (P2-16)', async () => {
  const controller = new AbortController()
  const started = Date.now()
  const waiting = waitForReview(60_000, controller.signal)
  setTimeout(() => controller.abort(), 10)
  await expect(waiting).rejects.toThrow('review_wait aborted')
  expect(Date.now() - started).toBeLessThan(1_000)
})

it('SYS-G11-SETTLE: a timed-out review_wait settles to lock-wait-exhausted with a round-timeout trace outcome', async () => {
  // Fault injection: another owner holds the resource for the whole wait, so
  // review_wait times out. The settlement table maps this trigger to
  // (partial, lock-wait-exhausted, round-timeout). Before the table the trace
  // outcome stayed 'ok' — the round had finished streaming, so the late
  // settlement never reached the pushed trace entry.
  const locks = new ReviewWriteLocks()
  locks.tryAcquire('skill:probe', 'other-review')
  try {
    const result = await runReview({
      boundary: boundary(), llm: llm([waitChunks]), tools: tools({}), instruction: 'review',
      toolAllow: allowed(), signal: new AbortController().signal, writeLocks: locks,
    })
    expect(result.status).toBe('partial')
    expect(result.partialReason).toBe('lock-wait-exhausted')
    expect(result.trace[0]?.outcome).toBe('round-timeout')
    expect(result.actions).toEqual([{ type: 'tool', action: 'review_wait', target: 'skill:probe', status: 'error' }])
  } finally {
    locks.dispose()
  }
})

it('derives native-shaped actions for PTC nested writes (P2-12)', () => {
  expect(ptcNestedAction('skill_manage', { name: 'probe' }, false)).toEqual({ type: 'skill', action: 'skill_manage', target: 'probe', status: 'ok' })
  expect(ptcNestedAction('memory', { target: 'notes' }, true)).toEqual({ type: 'memory', action: 'memory', target: 'notes', status: 'error' })
  expect(ptcNestedAction('read', { name: 'probe' }, false)).toBeUndefined()
})

it('SYS-G11-ACTIONMAP: native and PTC classify one action through reviewActionOf', () => {
  // DCR-25 / P1-5: the two write channels each carried their own extraction.
  // Skill branch: the channels agree exactly (equivalence, pinned).
  expect(reviewActionOf({ name: 'skill_manage', args: JSON.stringify({ name: 'probe' }), status: 'ok' }))
    .toEqual(ptcNestedAction('skill_manage', { name: 'probe' }, false))
  expect(reviewActionOf({ name: 'skill_manage', args: '{"name":"probe"}', status: 'error', errorKind: 'busy' }))
    .toEqual({ type: 'skill', action: 'skill_manage', target: 'probe', status: 'error', errorKind: 'busy' })
  // Memory branch: the `target` argument is the ledger target on BOTH channels.
  // Declared normalization: the native path used to record the literal tool name
  // (`memory`), so the same write produced a different ledger row per channel.
  expect(reviewActionOf({ name: 'memory', args: JSON.stringify({ target: 'user' }), status: 'ok' }))
    .toEqual({ type: 'memory', action: 'memory', target: 'user', status: 'ok' })
  expect(ptcNestedAction('memory', { target: 'user' }, false))
    .toEqual({ type: 'memory', action: 'memory', target: 'user', status: 'ok' })
  // A malformed native argument string still records the tool name, never throws.
  expect(reviewActionOf({ name: 'memory', args: '{not json', status: 'error' }))
    .toEqual({ type: 'memory', action: 'memory', target: 'memory', status: 'error' })
  // The native result-driven 'staged' status flows through unchanged.
  expect(reviewActionOf({ name: 'skill', args: '{"name":"probe"}', status: 'staged' }))
    .toEqual({ type: 'tool', action: 'skill', target: 'probe', status: 'staged' })
})

describe('captureReviewBoundary', () => {
  it('freezes the prefix only while the Session still sits at the boundary seq', () => {
    const source: ReviewBoundarySource = {
      session: {
        id: SessionId('parent'),
        seq: 7,
        requestHeader: () => HEADER,
        deriveMessages: () => parentMessages(),
        toolHistory: () => ({ tools: [], updates: [] }),
      },
    }
    const frozen = captureReviewBoundary(source, 3, 7)
    expect(frozen).toMatchObject({ sessionId: 'parent', boundarySeq: 7, turn: 3, header: HEADER })
    expect(captureReviewBoundary(source, 3, 6)).toBeUndefined()
  })
})

describe('runReview', () => {
  it('runs a bounded tool loop over the boundary prefix without appending', async () => {
    const b = boundary()
    const port = llm([toolCallChunks, textChunks])
    const seen: { agent?: ReviewParent | undefined } = {}
    const result = await runReview({
      boundary: b,
      llm: port,
      tools: tools(seen),
      executionAgent: { id: SessionId('parent'), session: { id: SessionId('parent') } },
      instruction: 'review',
      toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    expect(result.status).toBe('partial')
    expect(result.partialReason).toBe('missing review_done')
    expect(result.finalText).toBe('done')
    expect(result.toolCalls).toBe(1)
    expect(result.requests).toBe(2)
    expect(result.actions).toEqual([{ type: 'skill', action: 'skill_manage', target: 'probe', status: 'ok' }])
    expect(result.usage?.cacheReadTokens).toBe(3)
    expect(seen.agent?.id).toBe('parent')
  })

  it('accumulates usage across model rounds (R1-07)', async () => {
    const result = await runReview({
      boundary: boundary(),
      llm: llm([toolCallChunks, usageTextChunks]),
      tools: tools({}),
      instruction: 'review',
      toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    expect(result.requests).toBe(2)
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 10, cacheReadTokens: 6, cacheWriteTokens: 2 })
  })

  it('returns an error action for a tool outside the allowlist', async () => {
    const seen: { agent?: ReviewParent | undefined } = {}
    const result = await runReview({
      boundary: boundary(),
      llm: llm([toolCallChunks, textChunks]),
      tools: tools(seen),
      instruction: 'review',
      toolAllow: new Set(),
      signal: new AbortController().signal,
    })
    expect(result.actions).toEqual([{ type: 'skill', action: 'skill_manage', target: 'probe', status: 'error' }])
    expect(result.finalText).toBe('done')
    expect(seen.agent).toBeUndefined()
  })

  it('records a successful skill read in the review run context', async () => {
    const skillCall = { type: 'tool-call' as const, id: ToolCallId('read-call'), name: 'skill', arguments: '{"name":"read-skill"}' }
    const chunks: StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'tool-call' },
      { type: 'block-end', index: 0, block: skillCall },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ]
    const reads = new Set<string>()
    await withReviewContext({ reviewId: 'read-review', runId: 'read-review', reads }, async () => {
      await runReview({
        boundary: boundary(),
        llm: llm([chunks, textChunks]),
        tools: {
          async execute() {
            return { results: [{ callId: skillCall.id, result: { content: [{ type: 'text' as const, text: 'loaded' }], isError: false } }] }
          },
        },
        instruction: 'review',
        toolAllow: new Set(['skill']),
        signal: new AbortController().signal,
      })
    })
    expect(reads.has('read-skill')).toBe(true)
  })

  it('completes only after an explicit review_done tool call', async () => {
    const result = await runReview({
      boundary: boundary(),
      llm: llm([toolCallChunks, doneChunks]),
      tools: tools({}),
      instruction: 'review',
      toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    expect(result.status).toBe('completed')
    expect(result.done).toBe(true)
    expect(result.partialReason).toBeUndefined()
    expect(result.report).toEqual({ summary: 'done', memoryChanged: false, skillsChanged: ['probe'], unresolved: [] })
    expect(result.toolCalls).toBe(2)
  })

  it('marks a review without review_done partial', async () => {
    const result = await runReview({
      boundary: boundary(),
      llm: llm([textChunks]),
      tools: tools({}),
      instruction: 'review',
      toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    expect(result.status).toBe('partial')
    expect(result.done).toBe(false)
    expect(result.partialReason).toBe('missing review_done')
  })

  it('marks round exhaustion partial instead of completed', async () => {
    const result = await runReview({
      boundary: boundary(),
      llm: llm([toolCallChunks]),
      tools: tools({}),
      instruction: 'review',
      toolAllow: allowed(),
      maxRounds: 1,
      signal: new AbortController().signal,
    })
    expect(result.status).toBe('partial')
    expect(result.done).toBe(false)
    expect(result.hitRoundLimit).toBe(true)
    expect(result.partialReason).toBe('max review rounds reached before review_done')
  })

  it('executes a native review channel without bypassing the runner', async () => {
    const seen: { agent?: ReviewParent | undefined } = {}
    const execution = { id: SessionId('execution'), session: { id: SessionId('execution') } }
    const b = boundary()
    const channel = nativeReviewToolChannel(b, allowed(), tools(seen), execution)
    expect(channel.mode).toBe('native')
    expect(names(channel.visibleTools)).toEqual(names(HEADER.tools))
    const result = await runReview({
      boundary: b,
      llm: llm([toolCallChunks, doneChunks]),
      tools: tools({}),
      channel,
      instruction: 'review',
      toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    expect(result.status).toBe('completed')
    expect(result.actions[0]).toMatchObject({ action: 'skill_manage', status: 'ok' })
    expect(seen.agent).toBe(execution)
  })

  it('lets the model wait for a lock and continue to review_done', async () => {
    const result = await runReview({
      boundary: boundary(),
      llm: llm([waitChunks, doneChunks]),
      tools: tools({}),
      instruction: 'review',
      toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    expect(result.status).toBe('completed')
    expect(result.waitCount).toBe(1)
    expect(result.actions[0]).toMatchObject({ action: 'review_wait', target: 'skill:probe', status: 'ok' })
  })

  it('returns resource-busy to a second review instead of racing the writer', async () => {
    const locks = new ReviewWriteLocks()
    let startedResolve: (() => void) | undefined
    let releaseResolve: (() => void) | undefined
    const started = new Promise<void>(resolve => { startedResolve = resolve })
    const gate = new Promise<void>(resolve => { releaseResolve = resolve })
    let calls = 0
    const writer: ReviewToolPort = {
      async execute() {
        calls += 1
        startedResolve?.()
        await gate
        return { results: [{ callId: call.id, result: { content: [{ type: 'text' as const, text: 'ok' }], isError: false } }] }
      },
    }
    const first = runReview({
      boundary: boundary(), llm: llm([toolCallChunks, doneChunks]), tools: writer, instruction: 'review',
      toolAllow: allowed(), writeLocks: locks, owner: 'first', signal: new AbortController().signal,
    })
    await started
    const second = await runReview({
      boundary: boundary(), llm: llm([toolCallChunks, doneChunks]), tools: writer, instruction: 'review',
      toolAllow: allowed(), writeLocks: locks, owner: 'second', signal: new AbortController().signal,
    })
    expect(second.actions[0]).toMatchObject({ action: 'skill_manage', status: 'error', errorKind: 'busy' })
    releaseResolve?.()
    const firstResult = await first
    expect(firstResult.status).toBe('completed')
    expect(calls).toBe(1)
  })

  it('passes SKILL_STALE_VERSION through without mapping it to review_wait', async () => {
    const stale: ReviewToolPort = {
      async execute() {
        return {
          results: [{
            callId: call.id,
            result: { content: [{ type: 'text' as const, text: 'SKILL_STALE_VERSION: 文件在读取后发生变化，请重新读取再试' }], isError: true },
          }],
        }
      },
    }
    const result = await runReview({
      boundary: boundary(), llm: llm([toolCallChunks, doneChunks]), tools: stale, instruction: 'review',
      toolAllow: allowed(), signal: new AbortController().signal,
    })
    expect(result.status).toBe('completed')
    expect(result.waitCount).toBe(0)
    expect(result.actions[0]).toMatchObject({ action: 'skill_manage', status: 'error', errorKind: 'stale' })
    expect(result.actions.some(action => action.action === 'review_wait')).toBe(false)
  })

  it('marks tool-call budget exhaustion partial', async () => {
    const result = await runReview({
      boundary: boundary(), llm: llm([toolCallChunks]), tools: tools({}), instruction: 'review',
      toolAllow: allowed(), maxToolCalls: 1, signal: new AbortController().signal,
    })
    expect(result.status).toBe('partial')
    expect(result.done).toBe(false)
    expect(result.partialReason).toBe('max tool calls reached before review_done')
  })

  it('rejects review_done mixed with other calls', async () => {
    const mixed: StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'tool-call' },
      { type: 'block-end', index: 0, block: call },
      { type: 'block-start', index: 1, blockType: 'tool-call' },
      { type: 'block-end', index: 1, block: doneCall },
      { type: 'finish', reason: { kind: 'tool-calls' } },
    ]
    const result = await runReview({
      boundary: boundary(),
      llm: llm([mixed]),
      tools: tools({}),
      instruction: 'review',
      toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    expect(result.status).toBe('partial')
    expect(result.done).toBe(false)
    expect(result.partialReason).toBe('review_done must be the only tool call in its batch')
  })

  it('keeps the request prefix incremental: round n starts with round n-1 messages', async () => {
    const b = boundary()
    const model = llm([toolCallChunks, doneChunks])
    await runReview({
      boundary: b, llm: model, tools: tools({}), instruction: 'review', toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    const first = model.requests[0]!.messages
    const second = model.requests[1]!.messages
    // The parent prefix is the frozen boundary, untouched, and the second
    // request reuses the first request's array as an exact prefix.
    expect(first.slice(0, b.messages.length)).toEqual(b.messages)
    expect(second.slice(0, first.length)).toEqual(first)
    // Only assistant + tool-result messages were appended between rounds.
    expect(second.length).toBe(first.length + 2)
    expect(names(model.requests[1]!.tools)).toEqual(names(model.requests[0]!.tools))
    expect(model.requests[1]!.toolHistory).toBe(model.requests[0]!.toolHistory)
  })

  it('sends the parent toolHistory/stop and appends review tools as a tool-history addition', async () => {
    const b = boundary()
    const model = llm([textChunks])
    await runReview({
      boundary: b, llm: model, tools: tools({}), instruction: 'review', toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    const request = model.requests[0]!
    expect(request.stop).toEqual(['STOP'])
    expect(names(request.tools)).toEqual([...names(HEADER.tools), 'review_wait', 'review_done'])
    const history = request.toolHistory!
    expect(history.tools).toBe(b.toolHistory.tools)
    expect(history.updates).toHaveLength(1)
    const addition = history.updates[0]!
    expect(names(addition.additions)).toEqual(['review_wait', 'review_done'])
    const developer = request.messages.find(message => message.role === 'developer')
    expect(developer?.id).toBe(addition.messageId)
    expect(developer?.content).toEqual([
      { type: 'tool-addition', toolName: 'review_wait' },
      { type: 'tool-addition', toolName: 'review_done' },
    ])
    expect(request.messages.at(-1)?.role).toBe('user')
  })

  it('projects the review addition in-history on routes that support tool updates', async () => {
    const b = boundary()
    const model = llm([textChunks])
    await runReview({
      boundary: b, llm: model, tools: tools({}), instruction: 'review', toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    const request = model.requests[0]!
    const projected = projectToolUpdates(request.messages, request.tools, 'in-history', request.toolHistory)
    // Parent catalog first, review tools appended after it; the parent message
    // prefix is untouched and the addition stays in history.
    expect(names(projected.tools)).toEqual([...names(HEADER.tools), 'review_wait', 'review_done'])
    expect(projected.messages.slice(0, b.messages.length)).toEqual([...b.messages])
    expect(projected.messages.some(message => message.role === 'developer')).toBe(true)
    // The addition is a deferred in-history declaration, not a re-declared catalog.
    expect(projected.tools?.at(-1)).toMatchObject({ name: 'review_done', deferLoading: true })
    expect(request.tools?.at(-1)).toMatchObject({ name: 'review_done' })
    expect((request.tools?.at(-1) as { deferLoading?: unknown }).deferLoading).toBeUndefined()
  })

  it('keeps the review tools visible on routes without tool-update projection', async () => {
    const model = llm([textChunks])
    await runReview({
      boundary: boundary(), llm: model, tools: tools({}), instruction: 'review', toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    const request = model.requests[0]!
    // An unsupported route receives the request's explicit catalog (parent +
    // review tools) and no developer addition, so the review still terminates.
    const fallback = projectToolUpdates(request.messages, request.tools, undefined, request.toolHistory)
    expect(names(fallback.tools)).toEqual([...names(HEADER.tools), 'review_wait', 'review_done'])
    expect(fallback.messages.some(message => message.role === 'developer')).toBe(false)
  })

  it('lets a PTC channel execute run_code without the native allowlist or synthetic tools', async () => {
    let callsSeen = 0
    const channel: ReviewToolChannel = {
      mode: 'ptc',
      visibleTools: [{ name: 'run_code', description: 'run', parameters: {} }],
      async execute(calls) {
        callsSeen = calls.length
        return { results: calls.map(call => ({ callId: call.id, result: { content: [{ type: 'text' as const, text: 'ok' }], isError: false } })) }
      },
      completion: () => ({ done: true, report: { summary: 'ptc done', memoryChanged: false, skillsChanged: [], unresolved: [] } }),
    }
    const b = boundary({ header: { config: { provider: 'mock', model: 'mock' }, tools: [{ name: 'run_code', description: 'run', parameters: {} }] } as EpochHeader })
    const model = llm([runCodeChunks])
    const result = await runReview({
      boundary: b, llm: model, tools: tools({}), channel, instruction: 'review',
      toolAllow: new Set<string>(), signal: new AbortController().signal,
    })
    expect(callsSeen).toBe(1)
    expect(result.status).toBe('completed')
    expect(result.report?.summary).toBe('ptc done')
    expect(names(model.requests[0]!.tools)).toEqual(['run_code'])
    expect(model.requests[0]!.toolHistory?.updates).toHaveLength(0)
    expect(model.requests[0]!.toolHistory).toBe(b.toolHistory)
  })

  it('aborts with the accumulated ledger instead of losing it', async () => {
    const controller = new AbortController()
    const model = llm([toolCallChunks, 'hang'])
    const pending = runReview({
      boundary: boundary(), llm: model, tools: tools({}), instruction: 'review',
      toolAllow: allowed(), signal: controller.signal,
    })
    // Wait until the second request is hanging, then abort the run.
    await new Promise<void>(resolve => {
      const timer = setInterval(() => { if (model.requests.length === 2) { clearInterval(timer); resolve() } }, 1)
    })
    controller.abort()
    const result = await pending
    expect(result.status).toBe('aborted')
    expect(result.requests).toBe(2)
    expect(result.toolCalls).toBe(1)
    expect(result.actions).toHaveLength(1)
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 3, cacheWriteTokens: 0 })
    expect(result.trace).toHaveLength(2)
    expect(result.trace[1]?.outcome).toBe('aborted')
  })

  it('stops a hanging round at the total deadline and keeps the ledger', async () => {
    const model = llm(['hang'])
    const result = await runReview({
      boundary: boundary(), llm: model, tools: tools({}), instruction: 'review',
      toolAllow: allowed(), deadlineAt: Date.now() + 1_100, signal: new AbortController().signal,
    })
    expect(result.status).toBe('timeout')
    expect(result.requests).toBe(1)
    expect(result.toolCalls).toBe(0)
    expect(result.trace).toHaveLength(1)
    expect(result.trace[0]?.outcome).toBe('timeout')
    expect(result.error).toBeDefined()
  })

  it('does not open another round when the remaining budget is too small', async () => {
    const slow: ReviewToolPort = {
      async execute() {
        await new Promise(resolve => setTimeout(resolve, 400))
        return { results: [{ callId: call.id, result: { content: [{ type: 'text' as const, text: 'ok' }], isError: false } }] }
      },
    }
    const result = await runReview({
      boundary: boundary(), llm: llm([toolCallChunks, doneChunks]), tools: slow, instruction: 'review',
      toolAllow: allowed(), deadlineAt: Date.now() + 1_250, signal: new AbortController().signal,
    })
    expect(result.status).toBe('partial')
    expect(result.partialReason).toBe('review budget exhausted before the next round')
    expect(result.requests).toBe(1)
  })

  it('marks a cold first round (no cache read) and reports a warm one', async () => {
    const coldChunks: StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } },
      { type: 'usage', usage: { inputTokens: 1_000, outputTokens: 5, cacheReadTokens: 0 } },
      { type: 'finish', reason: { kind: 'stop' } },
    ]
    const cold = await runReview({
      boundary: boundary(), llm: llm([coldChunks]), tools: tools({}), instruction: 'review',
      toolAllow: allowed(), signal: new AbortController().signal,
    })
    expect(cold.cacheMiss).toBe(true)
    expect(cold.trace[0]).toMatchObject({ round: 1, inputTokens: 1_000, cacheReadTokens: 0, outcome: 'ok' })
    const warmChunks: StreamChunk[] = [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'block-end', index: 0, block: { type: 'text', text: 'done' } },
      { type: 'usage', usage: { inputTokens: 20, outputTokens: 5, cacheReadTokens: 600_000 } },
      { type: 'finish', reason: { kind: 'stop' } },
    ]
    const warm = await runReview({
      boundary: boundary(), llm: llm([warmChunks]), tools: tools({}), instruction: 'review',
      toolAllow: allowed(), signal: new AbortController().signal,
    })
    expect(warm.cacheMiss).toBe(false)
  })

  it('records committed outcomes from a failed tool batch (P2-11)', async () => {
    const partialResult = {
      callId: call.id,
      result: { content: [{ type: 'text' as const, text: 'committed' }] as ContentBlock[], isError: false },
    }
    const batchError = Object.assign(new Error('tool batch failed'), {
      name: 'ToolBatchExecutionError',
      partial: { results: [partialResult] },
    })
    const failingTools: ReviewToolPort = {
      async execute() { throw batchError },
    }
    const result = await runReview({
      boundary: boundary(),
      llm: llm([toolCallChunks, textChunks]),
      tools: failingTools,
      instruction: 'review',
      toolAllow: allowed(),
      signal: new AbortController().signal,
    })
    expect(result.status).toBe('failed')
    expect(result.actions.some(action => action.action === 'skill_manage' && action.status === 'ok')).toBe(true)
  })
})
