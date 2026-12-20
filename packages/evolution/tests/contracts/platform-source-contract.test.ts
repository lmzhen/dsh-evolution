import assert from 'node:assert/strict'
import test from 'node:test'
import { Context } from '@deepseek-ai/cordis'
import { attachRealJobs } from '../_support/real-cordis.ts'
import { platformSkipReason, readPlatformSource } from '../_support/platform-contract.ts'

const missingSource = platformSkipReason('source')

test('WP0 fixtures match the real DSH 0.3.0-rc.2 platform source anchors', { skip: missingSource }, () => {
  const llm = readPlatformSource('llm/llm/src/types.ts')!
  const finishMap = llm.match(/export interface FinishReasonMap \{([\s\S]*?)\n\}/)?.[1] ?? ''
  for (const kind of ['stop', 'tool-calls', 'max-tokens', 'aborted', 'error']) {
    assert.match(finishMap, new RegExp(`'${kind}'\\s*:\\s*\\{\\s*kind:\\s*'${kind}'`), `FinishReasonMap must define ${kind} as an object kind`)
  }
  assert.match(finishMap, /'error': \{ kind: 'error'; failure: LlmFailure \}/)
  assert.match(llm, /export interface TokenUsage \{[\s\S]*?inputTokens: number[\s\S]*?outputTokens: number/)
  assert.match(llm, /\{ type: 'usage'; usage: TokenUsage \}/)
  assert.match(llm, /type: 'finish'\s*\n\s*reason: FinishReason/)

  const tools = readPlatformSource('core/tools/src/contracts.ts')!
  const failure = tools.match(/export interface ToolFailure \{([\s\S]*?)\n\}/)?.[1] ?? ''
  assert.match(failure, /info\?: ToolErrorInfo/)
  const info = tools.match(/export interface ToolErrorInfo \{([\s\S]*?)\n\}/)?.[1] ?? ''
  assert.match(info, /code: string/)

  const subagent = readPlatformSource('subagent/subagent/src/types.ts')!
  const stops = subagent.match(/export interface SubagentStopReasonMap \{([\s\S]*?)\n\}/)?.[1] ?? ''
  for (const reason of ['completed', 'aborted', 'error', 'max-tokens', 'refusal']) {
    assert.match(stops, new RegExp(`\\b'?${reason}'?:\\s*'${reason}'`), `SubagentStopReasonMap must define ${reason}`)
  }
  assert.match(subagent, /export interface SubagentResult \{[\s\S]*?readonly stopReason: SubagentStopReason/)

  const inbox = readPlatformSource('core/agent/src/runtime-types.ts')!
  for (const kind of ['inserted', 'claimed', 'discarded']) assert.match(inbox, new RegExp(`'agent/inbox/${kind}'`))
  const configForm = readPlatformSource('client/ui-settings/src/client/config-form-types.ts')!
  assert.match(configForm, /mutate\([^)]*\): Promise<boolean>/)
})

const missingJobs = platformSkipReason('jobs')

test('WP0 real platform LocalJobRegistry owns start/get/kill/wait on a real Cordis Context', { skip: missingJobs }, async () => {
  const ctx = new Context()
  const jobs = await attachRealJobs(ctx)
  try {
    const { id, view } = jobs.startProbeJob()
    assert.match(id, /^bash-/)
    assert.equal(view.status, 'running')
    assert.equal(view.kind, 'bash')
    const settled = await jobs.killAndWait(id)
    assert.equal(settled.kill, 'requested')
    assert.equal(settled.status, 'killed')
    assert.match(String(settled.detail), /wp0 cancel/)
  } finally {
    await jobs.dispose()
    await ctx.fiber.dispose()
  }
})
