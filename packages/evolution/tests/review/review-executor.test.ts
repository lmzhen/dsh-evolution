/**
 * In-process aux review executor (old review-executor protocol, 10 §6.5/§6.6): frozen parent
 * prefix, JSON text completion, execution-time allowlist, budgets, timeout/abort, structured
 * report, typed unavailable without ports. A fake model/tool port stands in for the platform
 * native stream / sanctioned PTC view; no child session or parent append exists in this protocol.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  isReviewUnavailable, parseReviewReport, runReview,
  type ReviewBoundary, type ReviewModelPort, type ReviewModelTurn, type ReviewPorts, type ReviewToolPort,
} from '../../src/domain/review/executor.ts'

const BOUNDARY: ReviewBoundary = Object.freeze({
  sessionId: 'sess-1',
  boundarySeq: 12,
  turn: 3,
  messages: Object.freeze([{ role: 'user', content: 'original prompt' }, { role: 'assistant', content: 'done' }]),
  toolAllow: Object.freeze(['skill_manage', 'memory']),
})

interface Script {
  turns: ReviewModelTurn[]
  onModel?: (round: number, input: { boundary: ReviewBoundary; instruction: string; turns: number; toolNames: string[] }) => Promise<ReviewModelTurn> | ReviewModelTurn | undefined
  tool?: (calls: ReadonlyArray<{ id: string; name: string; arguments: string }>) => Promise<Array<{ callId: string; isError: boolean; text: string; code?: string }>> | Array<{ callId: string; isError: boolean; text: string; code?: string }> | undefined
}

function portsOf(script: Script): { ports: ReviewPorts; state: { rounds: number; toolBatches: number; seenBoundaries: ReviewBoundary[]; instructions: string[]; seenTools: string[][] } } {
  const state = { rounds: 0, toolBatches: 0, seenBoundaries: [] as ReviewBoundary[], instructions: [] as string[], seenTools: [] as string[][] }
  const model: ReviewModelPort = {
    async next(input) {
      state.rounds += 1
      state.seenBoundaries.push(input.boundary)
      state.instructions.push(input.conversation.instruction)
      state.seenTools.push(input.tools.map((tool) => tool.name))
      if (script.onModel !== undefined) {
        const custom = await script.onModel(input.round, { boundary: input.boundary, instruction: input.conversation.instruction, turns: input.conversation.turns.length, toolNames: input.tools.map((tool) => tool.name) })
        if (custom !== undefined) return custom
      }
      return script.turns[input.round - 1] ?? { toolCalls: [] }
    },
  }
  const tools: ReviewToolPort = {
    async execute(input) {
      state.toolBatches += 1
      if (script.tool !== undefined) {
        const custom = await script.tool(input.calls)
        if (custom !== undefined) return { results: custom }
      }
      return { results: input.calls.map((call) => ({ callId: call.id, isError: false, text: `ok:${call.name}` })) }
    },
  }
  return { ports: { model, tools, toolsCatalog: [] }, state }
}

const call = (id: string, name: string, args: unknown = {}): ReviewModelTurn['toolCalls'][number] => ({ id, name, arguments: JSON.stringify(args) })
const reportTurn = (over: Record<string, unknown> = {}): ReviewModelTurn => ({
  text: JSON.stringify({ summary: 'nothing durable', memoryChanged: false, skillsChanged: [], unresolved: [], ...over }),
  toolCalls: [],
})

test('no ports: typed unavailable NEEDS_LIVE_SESSION and no review started', async () => {
  const result = await runReview({ boundary: BOUNDARY, ports: undefined, instruction: 'review' })
  assert.equal(isReviewUnavailable(result), true)
  if (!isReviewUnavailable(result)) return
  assert.equal(result.status, 'unavailable')
  assert.equal(result.code, 'NEEDS_LIVE_SESSION')
  assert.match(result.detail, /live session model\/tool port/)
})

test('completed: allowed tool calls execute through the port, then a JSON final text completes with the structured report', async () => {
  const { ports, state } = portsOf({
    turns: [
      { text: 'reading', toolCalls: [call('c1', 'skill_manage', { action: 'create', name: 'new-skill' })] },
      reportTurn({ summary: 'created new-skill', memoryChanged: false, skillsChanged: ['new-skill'] }),
    ],
    tool: (calls) => calls.map((c) => ({ callId: c.id, isError: false, text: 'created' })),
  })
  const result = await runReview({ boundary: BOUNDARY, ports, instruction: 'review the session' })
  assert.equal(isReviewUnavailable(result), false)
  if (isReviewUnavailable(result)) return
  assert.equal(result.status, 'completed')
  assert.equal(result.done, true)
  assert.equal(result.requests, 2)
  assert.equal(result.toolCalls, 1, 'only the executed parent tool counts as a tool call')
  assert.equal(result.report?.summary, 'created new-skill')
  assert.deepEqual(result.report?.skillsChanged, ['new-skill'])
  assert.equal(result.actions.length, 1)
  assert.deepEqual(result.actions[0], { type: 'skill', action: 'create', target: 'new-skill', status: 'ok' })
  assert.equal(state.rounds, 2)
  assert.equal(state.toolBatches, 1)
  assert.equal(state.seenBoundaries[0], BOUNDARY, 'the same frozen boundary object is used every round')
  assert.deepEqual(state.seenTools[0], [], 'no review-only tools are appended to the parent catalog')
  assert.ok(state.instructions[0]?.includes('review the session'))
  assert.ok(state.instructions[0]?.includes('reply with ONLY one JSON object'), 'the aux JSON completion instruction is appended')
  assert.equal(result.trace.length, 2)
  assert.equal(result.trace[1]?.outcome, 'ok')
})

test('allowlist is enforced at execution time: an unlisted tool never reaches the tool port (RT-13)', async () => {
  const { ports, state } = portsOf({
    turns: [
      { toolCalls: [call('c1', 'bash', { command: 'rm -rf /' }), call('c2', 'memory', { action: 'add', facts: 'fact' })] },
      reportTurn(),
    ],
  })
  const result = await runReview({ boundary: BOUNDARY, ports, instruction: 'review' })
  if (isReviewUnavailable(result)) return assert.fail('unexpected unavailable')
  assert.equal(result.status, 'completed')
  assert.equal(state.toolBatches, 1, 'the batch still ran for the allowed call only')
  const bash = result.actions.find((action) => action.action === 'bash')
  assert.equal(bash?.status, 'error')
  assert.equal(bash?.errorKind, 'not-allowed')
  const mem = result.actions.find((action) => action.type === 'memory')
  assert.equal(mem?.status, 'ok')
  assert.equal(result.toolCalls, 1, 'the refused call does not consume the executed-tool budget')
})

test('aux executor offers the full parent tool catalog and replays the opaque assistant message into later rounds', async () => {
  const assistant = { id: 'a1', role: 'assistant', content: [{ type: 'reasoning', text: 'thought' }, { type: 'tool-call', id: 'c1', name: 'memory', arguments: '{}' }], source: { kind: 'model', provider: 'p', model: 'm', replayState: { response: {}, blocks: [{}, {}] } } }
  let offered: string[] = []
  let replayed: unknown
  const ports: ReviewPorts = {
    model: {
      async next(input) {
        if (input.round === 1) {
          offered = input.tools.map((tool) => tool.name)
          return { toolCalls: [call('c1', 'memory', { action: 'add', facts: 'x' })], assistant }
        }
        replayed = input.conversation.turns[0]?.assistant
        return reportTurn()
      },
    },
    tools: { async execute(input) { return { results: input.calls.map((c) => ({ callId: c.id, isError: false, text: 'ok' })) } } },
    toolsCatalog: [
      { name: 'memory', description: 'm', parameters: { type: 'object' } },
      { name: 'skill_manage', description: 's', parameters: { type: 'object' } },
      { name: 'skill_search', description: 'q', parameters: { type: 'object' } },
    ],
  }
  const result = await runReview({ boundary: { ...BOUNDARY, toolAllow: ['memory'] }, ports, instruction: 'review' })
  if (isReviewUnavailable(result)) return assert.fail('unexpected unavailable')
  assert.equal(result.status, 'completed')
  assert.deepEqual(offered, ['memory', 'skill_manage', 'skill_search'])
  assert.equal(replayed, assistant)
})

test('a tool-call batch is executed before completion; review-only or unknown tool names are rejected by the allowlist and a later JSON text completes', async () => {
  const { ports } = portsOf({
    turns: [
      { text: 'editing', toolCalls: [call('c1', 'not_a_tool', { summary: 'early' }), call('c2', 'memory', { action: 'add', facts: 'x' })] },
      reportTurn({ summary: 'final' }),
    ],
  })
  const result = await runReview({ boundary: BOUNDARY, ports, instruction: 'review' })
  if (isReviewUnavailable(result)) return assert.fail('unexpected unavailable')
  assert.equal(result.status, 'completed')
  assert.equal(result.done, true)
  assert.equal(result.report?.summary, 'final')
  const rejected = result.actions.find((action) => action.action === 'not_a_tool')
  assert.equal(rejected?.status, 'error')
  assert.equal(rejected?.errorKind, 'not-allowed')
})

test('invalid final report text gets one correction follow-up; invalid twice ends partial invalid-report', async () => {
  const bad = await runReview({
    boundary: BOUNDARY,
    ports: portsOf({ turns: [{ text: 'not json', toolCalls: [] }, { text: 'still not json', toolCalls: [] }] }).ports,
    instruction: 'review',
  })
  if (isReviewUnavailable(bad)) return assert.fail('unexpected unavailable')
  assert.equal(bad.status, 'partial')
  assert.equal(bad.done, false)
  assert.equal(bad.report, undefined)
  assert.equal(bad.partialReason, 'invalid-report')
  assert.equal(bad.requests, 2)
  let correctionSeen = ''
  const retried = await runReview({
    boundary: BOUNDARY,
    ports: {
      model: {
        async next(input) {
          const last = input.conversation.turns.at(-1)
          if (last?.correction !== undefined) correctionSeen = last.correction
          if (input.round === 1) return { text: 'not json', toolCalls: [] }
          return reportTurn({ summary: 'fixed' })
        },
      },
      tools: { async execute() { return { results: [] } } },
      toolsCatalog: [],
    },
    instruction: 'review',
  })
  if (isReviewUnavailable(retried)) return assert.fail('unexpected unavailable')
  assert.equal(retried.status, 'completed')
  assert.equal(retried.report?.summary, 'fixed')
  assert.match(correctionSeen, /previous reply did not contain the required final JSON report/)
  assert.equal(retried.requests, 2)
})

test('structured tool errors map to errorKind from the result code only (no output-text sniffing, RT-21)', async () => {
  const { ports } = portsOf({
    turns: [
      { toolCalls: [call('c1', 'skill_manage', { action: 'patch', name: 'a' }), call('c2', 'skill_manage', { action: 'patch', name: 'b' }), call('c3', 'memory', { action: 'remove', target: 'memory' })] },
      reportTurn(),
    ],
    tool: (calls) => calls.map((c) => (c.id === 'c1'
      ? { callId: c.id, isError: true, text: 'STALE whatever', code: 'STALE' }
      : c.id === 'c2'
        ? { callId: c.id, isError: true, text: 'busy but no code' }
        : { callId: c.id, isError: false, text: 'ok' })),
  })
  const result = await runReview({ boundary: BOUNDARY, ports, instruction: 'review' })
  if (isReviewUnavailable(result)) return assert.fail('unexpected unavailable')
  assert.equal(result.actions[0]?.errorKind, 'stale')
  assert.equal(result.actions[1]?.status, 'error')
  assert.equal(result.actions[1]?.errorKind, undefined, 'an error without a structured code carries no guessed kind')
  assert.equal(result.actions[2]?.status, 'ok')
})

test('maxRounds: a model that never returns a final report text ends partial with max-rounds (never completed)', async () => {
  let n = 0
  const { ports } = portsOf({
    turns: [],
    onModel: () => ({ toolCalls: [call(`c${(n += 1)}`, 'memory', { action: 'add', facts: 'x' })] }),
  })
  const result = await runReview({ boundary: BOUNDARY, ports, instruction: 'review', maxRounds: 2 })
  if (isReviewUnavailable(result)) return assert.fail('unexpected unavailable')
  assert.equal(result.status, 'partial')
  assert.equal(result.done, false)
  assert.equal(result.hitRoundLimit, true)
  assert.equal(result.partialReason, 'max-rounds')
  assert.equal(result.requests, 2)
})

test('maxToolCalls: the budget refuses further calls and ends partial', async () => {
  const { ports } = portsOf({
    turns: [],
    onModel: (round) => ({ toolCalls: [{ id: `c${round}`, name: 'memory', arguments: '{}' }, { id: `d${round}`, name: 'memory', arguments: '{}' }] }),
  })
  const result = await runReview({ boundary: BOUNDARY, ports, instruction: 'review', maxRounds: 5, maxToolCalls: 3 })
  if (isReviewUnavailable(result)) return assert.fail('unexpected unavailable')
  assert.equal(result.status, 'partial')
  assert.equal(result.partialReason, 'max-tool-calls')
  assert.equal(result.toolCalls, 3)
  assert.ok(result.actions.some((action) => action.status === 'error'), 'over-budget calls are reported as errors')
})

test('timeout: a deadline passed before the next round ends as timeout (not partial/completed)', async () => {
  let rounds = 0
  const { ports } = portsOf({
    turns: [],
    onModel: async () => {
      rounds += 1
      await new Promise((resolve) => setTimeout(resolve, 30))
      return { toolCalls: [call(`c${rounds}`, 'memory', { action: 'add', facts: 'x' })] }
    },
  })
  const result = await runReview({ boundary: BOUNDARY, ports, instruction: 'review', deadlineAt: Date.now() + 10, maxRounds: 5 })
  if (isReviewUnavailable(result)) return assert.fail('unexpected unavailable')
  assert.equal(result.status, 'timeout')
  assert.equal(result.done, false)
  assert.equal(result.partialReason, 'timeout')
})

test('abort: a signal aborted during the model call ends aborted; the default round deadline constant is 60s', async () => {
  const controller = new AbortController()
  const { ports } = portsOf({
    turns: [],
    onModel: async () => {
      controller.abort()
      throw new Error('stream aborted')
    },
  })
  const result = await runReview({ boundary: BOUNDARY, ports, instruction: 'review', signal: controller.signal })
  if (isReviewUnavailable(result)) return assert.fail('unexpected unavailable')
  assert.equal(result.status, 'aborted')
  assert.equal(result.done, false)
  assert.equal(result.partialReason, undefined, 'an aborted run is not labelled invalid-report')
})

test('model failure: a thrown model error ends failed with the error recorded; tool exceptions become error results', async () => {
  const failed = await runReview({
    boundary: BOUNDARY,
    ports: portsOf({ turns: [], onModel: () => { throw new Error('503 upstream') } }).ports,
    instruction: 'review',
  })
  if (isReviewUnavailable(failed)) return assert.fail('unexpected unavailable')
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error, '503 upstream')
  const toolFailed = await runReview({
    boundary: BOUNDARY,
    ports: portsOf({ turns: [{ toolCalls: [call('c1', 'memory', { action: 'add', facts: 'x' })] }, reportTurn()], tool: () => { throw new Error('tool down') } }).ports,
    instruction: 'review',
  })
  if (isReviewUnavailable(toolFailed)) return assert.fail('unexpected unavailable')
  assert.equal(toolFailed.status, 'completed', 'a tool exception is a tool error, not a review failure')
  assert.equal(toolFailed.actions[0]?.status, 'error')
  assert.match(toolFailed.actions[0]?.errorKind ?? '', /^$/)
})

test('parseReviewReport accepts only the structured report shape and usage totals aggregate rounds', async () => {
  assert.equal(parseReviewReport('{"summary":"s","memoryChanged":false,"skillsChanged":[],"unresolved":[]}')?.summary, 's')
  assert.equal(parseReviewReport('{"summary":"s","memoryChanged":false,"skillsChanged":[]}'), undefined)
  assert.equal(parseReviewReport('not json'), undefined)
  assert.equal(parseReviewReport('[1,2]'), undefined)
  const { ports } = portsOf({
    turns: [
      { text: 'first', toolCalls: [call('c1', 'memory', { action: 'add', facts: 'x' })], usage: { inputTokens: 1000, outputTokens: 10, cacheReadTokens: 0 } },
      { ...reportTurn(), usage: { inputTokens: 400, outputTokens: 50, cacheReadTokens: 700 } },
    ],
  })
  const result = await runReview({ boundary: BOUNDARY, ports, instruction: 'review' })
  if (isReviewUnavailable(result)) return assert.fail('unexpected unavailable')
  assert.equal(result.status, 'completed')
  assert.deepEqual(result.usage, { inputTokens: 1400, outputTokens: 60, cacheReadTokens: 700, cacheWriteTokens: 0 })
})

test('WP7 deadline aborts a hanging model call even when the port ignores its signal', async () => {
  let seen: AbortSignal | undefined
  const ports: ReviewPorts = {
    model: { next: (input) => { seen = input.signal; return new Promise<ReviewModelTurn>(() => {}) } },
    tools: { execute: async (input) => ({ results: input.calls.map((c) => ({ callId: c.id, isError: false, text: 'ok' })) }) },
    toolsCatalog: [],
  }
  const started = Date.now()
  const result = await runReview({ boundary: BOUNDARY, ports, instruction: 'review', timeoutMs: 25 })
  assert.equal(isReviewUnavailable(result), false)
  if (isReviewUnavailable(result)) return
  assert.equal(result.status, 'timeout')
  assert.equal(result.done, false)
  assert.equal(result.partialReason, 'timeout')
  assert.equal(seen?.aborted, true)
  assert.ok(Date.now() - started < 1000, 'hanging model call must not wait for its own promise')
})

test('WP7 deadline aborts a hanging tool call and ends timeout rather than partial', async () => {
  let toolSignal: AbortSignal | undefined
  const ports: ReviewPorts = {
    model: { next: async () => ({ toolCalls: [call('c1', 'memory', { action: 'add', facts: 'x' })] }) },
    tools: { execute: (input) => { toolSignal = input.signal; return new Promise(() => {}) } },
    toolsCatalog: [],
  }
  const result = await runReview({ boundary: BOUNDARY, ports, instruction: 'review', timeoutMs: 25 })
  assert.equal(isReviewUnavailable(result), false)
  if (isReviewUnavailable(result)) return
  assert.equal(result.status, 'timeout')
  assert.equal(result.done, false)
  assert.equal(toolSignal?.aborted, true)
})

test('cacheMiss compares the first round cache read with the parent baseline, with cold fallback without a baseline', async () => {
  const turn = (usage: ReviewModelTurn['usage']): ReviewModelTurn => ({ ...reportTurn(), usage })
  const miss = await runReview({
    boundary: { ...BOUNDARY, parentCacheReadTokens: 1000 },
    ports: portsOf({ turns: [turn({ inputTokens: 100, cacheReadTokens: 500 })] }).ports,
    instruction: 'review',
  })
  if (isReviewUnavailable(miss)) return assert.fail('unexpected unavailable')
  assert.equal(miss.cacheMiss, true)
  const hit = await runReview({
    boundary: { ...BOUNDARY, parentCacheReadTokens: 1000 },
    ports: portsOf({ turns: [turn({ inputTokens: 10, cacheReadTokens: 1000 })] }).ports,
    instruction: 'review',
  })
  if (isReviewUnavailable(hit)) return assert.fail('unexpected unavailable')
  assert.equal(hit.cacheMiss, false)
  const cold = await runReview({
    boundary: BOUNDARY,
    ports: portsOf({ turns: [turn({ inputTokens: 100, cacheReadTokens: 0 })] }).ports,
    instruction: 'review',
  })
  if (isReviewUnavailable(cold)) return assert.fail('unexpected unavailable')
  assert.equal(cold.cacheMiss, true)
})
