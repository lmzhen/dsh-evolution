/**
 * PTC review tool channel.
 *
 * The 0.3 platform runs PTC through `ctx.ptcRuntime`; there is no session child
 * and no `tool-executor-ptc` probe. This channel owns one program execution
 * directly: it resolves/runs the model's `run_code` argument and exposes the
 * review allowlist (plus `review_done`/`review_wait`) as PTC bindings.
 *
 * No session event is written: the frozen parent prefix is the only model
 * context, and review writes are attributed through the family review context.
 *
 * @module @deepseek-ai/dsh-evolution-review/review-ptc-channel
 */
import type { Context } from '@deepseek-ai/cordis'
import { createScope, type Scope } from '@deepseek-ai/dsh-scope'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import { currentReviewContext, withReviewContext } from '@deepseek-ai/dsh-evolution-core'
import type { ContentBlock, ToolCallBlock, ToolCallId, ToolSchema } from '@deepseek-ai/dsh-evolution-platform/contract'
import type { PtcBindingFunction, PtcJsonValue, PtcOutput, PtcRunResult, PtcRuntime } from '@deepseek-ai/dsh-ptc-runtime'
import type { ReviewReport, ReviewToolOutcome, ReviewToolPort } from './review-executor.ts'
import { REVIEW_DONE_TOOL_NAME, REVIEW_WAIT_TOOL_NAME, parseReviewReport } from './review-executor.ts'
import type { ReviewToolChannel } from './review-tool-channel.ts'
import type { ReviewWriteLocks } from './review-write-locks.ts'

// platform-declaration anchor: PTC runtime is declared by docs/subsystems/ptc-runtime.md;
// tools by packages/core/tools and workingDirectory by packages/session/working-directory.
// The review owns a native scope and optionally reads those platform services.

/** Mutable completion state filled by the in-code review tools. */
export interface PtcReviewControl {
  done: boolean
  report?: ReviewReport
  waitCount: number
}

const REVIEW_DONE_SIGNATURE = 'tools.review_done({ summary: string, memoryChanged: boolean, skillsChanged: string[], unresolved: string[] })'
const REVIEW_WAIT_SIGNATURE = 'tools.review_wait({ resource: string, timeoutMs?: number })'
const PTC_INSTRUCTION = 'You are reviewing in PTC mode. Write one or more run_code programs that call the available review tools with `await tools.<name>(args)`. When the review is complete, call `tools.review_done` as the only review action of that program. A precise no-op is still completed: always finish with `tools.review_done` instead of stopping without it. If a write reports resource-busy, call `tools.review_wait` and then re-read before retrying.\n\nReview tools:\n' + REVIEW_DONE_SIGNATURE + '\n' + REVIEW_WAIT_SIGNATURE

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

function textOf(content: readonly ContentBlock[]): string {
  return content.filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text').map(block => block.text).join('')
}

function jsonValue(value: unknown): PtcJsonValue | undefined {
  try {
    return JSON.parse(JSON.stringify(value)) as PtcJsonValue
  } catch {
    return undefined
  }
}

function outputContent(output: readonly PtcOutput[]): ContentBlock[] {
  const content: ContentBlock[] = []
  for (const block of output) {
    if (block.type === 'text') content.push({ type: 'text', text: block.text })
    else content.push({ type: 'image', attachment: block.attachment })
  }
  return content
}

function resultContent(result: PtcRunResult): ContentBlock[] {
  const content = outputContent(result.output)
  if (result.error !== undefined) {
    content.push({ type: 'text', text: 'PTC program failed (' + result.error.kind + '): ' + result.error.message })
  } else if (result.value !== undefined && result.value !== null) {
    const valueText = JSON.stringify(result.value)
    if (valueText !== 'null' && !content.some(block => block.type === 'text' && block.text === valueText)) {
      content.push({ type: 'text', text: valueText })
    }
  }
  return content.length > 0 ? content : [{ type: 'text', text: '(run_code completed with no output)' }]
}

/**
 * One shared PTC channel surface for all review tasks in this plugin instance.
 * The platform runtime is resolved per task so a late-mounted runtime heals.
 */
export class PtcReviewChannelHost {
  constructor(
    private readonly ctx: Context,
    private readonly tools: ReviewToolPort,
    private readonly locks: ReviewWriteLocks,
  ) {}

  async channel(
    taskId: string,
    parentAgent: unknown,
    visibleTools: readonly ToolSchema[],
    allowedTools: ReadonlySet<string>,
    onNested: (name: string, args: unknown, isError: boolean) => void,
  ): Promise<ReviewToolChannel & { control: PtcReviewControl; dispose(): Promise<void> }> {
    const runtime: PtcRuntime | undefined = this.ctx.get('ptcRuntime')
    if (runtime === undefined) throw new Error('PTC_UNAVAILABLE: ptcRuntime is not mounted')
    const control: PtcReviewControl = { done: false, waitCount: 0 }
    const host = this
    const parent = parentAgent as { session?: { header?: { cwd?: unknown } } } | undefined
    let cwd = typeof parent?.session?.header?.cwd === 'string' ? parent.session.header.cwd : process.cwd()
    let nestedSeq = 0
    let runInReviewContext = async <T>(body: () => Promise<T>): Promise<T> => await body()
    // The parent session is PTC-rooted, and a PTC root rejects direct calls
    // to native tool names. Give the review its own scope with a native root,
    // keyed by a review agent view that shares the parent Session (no child
    // Session), so native review tools execute through the real tool pipeline
    // while approval/working-directory keep the parent's identity.
    let scope: Scope | undefined
    let reviewAgent = parentAgent
    if (allowedTools.size > 0) {
      const scopedAgent = Object.create(parentAgent as object) as Record<PropertyKey, unknown>
      scope = createScope(this.ctx, scopedAgent, { parent: parentAgent as never })
      Object.defineProperty(scopedAgent, 'ctx', { value: scope.ctx, enumerable: true, configurable: false })
      try {
        await scope.ctx.plugin(NativeToolRegistry)
      } catch (error) {
        await scope.dispose().catch(() => {})
        throw error
      }
      reviewAgent = scopedAgent
    }
    let boundTools: ReadonlySet<string> = allowedTools
    if (scope !== undefined) {
      const toolsService = this.ctx.get('tools') as { getAll?: (scope?: unknown) => readonly { name: string }[] } | undefined
      if (typeof toolsService?.getAll === 'function') {
        try {
          const available = new Set(toolsService.getAll(reviewAgent).map(entry => entry.name))
          boundTools = new Set([...allowedTools].filter(name => available.has(name)))
        } catch {
          // A deployment without a readable native catalog keeps the allowlist;
          // individual calls still fail closed in the tool pipeline.
        }
      }
      const workingDirectory = this.ctx.get('workingDirectory') as { ensure?: (agent: unknown) => Promise<string> } | undefined
      if (typeof workingDirectory?.ensure === 'function') {
        try { cwd = await workingDirectory.ensure(reviewAgent) } catch { /* keep header / process cwd fallback */ }
      }
    }

    const executeTool = async (name: string, args: unknown, signal: AbortSignal): Promise<PtcJsonValue> => {
      const call: ToolCallBlock = {
        type: 'tool-call',
        id: (`ptc-review-${taskId}-${nestedSeq++}`) as ToolCallId,
        name,
        arguments: JSON.stringify(args ?? {}),
      }
      const executed = await runInReviewContext(async () => await host.tools.execute({ calls: [call], signal, agent: reviewAgent as never }))
      const outcome = executed.results[0]
      if (outcome === undefined) {
        onNested(name, args, true)
        throw new Error('review tool "' + name + '" returned no outcome')
      }
      onNested(name, args, outcome.result.isError)
      if (outcome.result.isError) throw new Error(textOf(outcome.result.content) || 'review tool "' + name + '" failed')
      const value = (outcome.result as { value?: unknown }).value
      const json = jsonValue(value)
      return json !== undefined ? json : textOf(outcome.result.content)
    }

    const functions: Record<string, PtcBindingFunction> = Object.create(null) as Record<string, PtcBindingFunction>
    for (const name of boundTools) {
      functions[name] = (args, signal) => executeTool(name, args, signal ?? new AbortController().signal)
    }
    functions[REVIEW_DONE_TOOL_NAME] = (args) => {
      const raw = asObject(args)
      const report = raw === undefined ? undefined : parseReviewReport(JSON.stringify(raw))
      if (report === undefined) return Promise.resolve({ ok: false })
      control.report = report
      control.done = true
      return Promise.resolve({ ok: true })
    }
    functions[REVIEW_WAIT_TOOL_NAME] = async (args, signal) => {
      const raw = asObject(args)
      const resource = typeof raw?.resource === 'string' ? raw.resource : ''
      const timeoutMs = typeof raw?.timeoutMs === 'number' && Number.isFinite(raw.timeoutMs) ? raw.timeoutMs : 1_000
      control.waitCount += 1
      if (resource === '') return { ok: true }
      return { ok: await host.locks.wait(resource, timeoutMs, signal ?? new AbortController().signal) }
    }

    return {
      mode: 'ptc',
      visibleTools,
      instruction: PTC_INSTRUCTION + '\n\nBound for this review: ' + (boundTools.size === 0 ? '(none)' : [...boundTools].sort().join(', ')) + '. Other tools shown in the inherited SDK are not bound and must not be called.',
      control,
      completion: () => control.done && control.report !== undefined ? { done: true, report: control.report, waitCount: control.waitCount } : undefined,
      async execute(calls, signal) {
        const results: ReviewToolOutcome[] = []
        // Program bindings cross the runtime boundary. Pin the review write
        // context captured by THIS execute so origins/read gates see
        // background_review even if the runtime callback loses ALS.
        const reviewContext = currentReviewContext()
        if (reviewContext !== undefined) {
          runInReviewContext = async <T>(body: () => Promise<T>): Promise<T> => await withReviewContext(reviewContext, body)
        }
        for (const call of calls) {
          if (call.name !== 'run_code') {
            results.push({ callId: call.id, result: { content: [{ type: 'text', text: 'Tool "' + call.name + '" is not available in this PTC review.' }], isError: true } })
            continue
          }
          let parsed: Record<string, unknown> | undefined
          try { parsed = asObject(JSON.parse(call.arguments || '{}')) } catch { parsed = undefined }
          const program = typeof parsed?.code === 'string' ? parsed.code : ''
          if (program.trim() === '') {
            results.push({ callId: call.id, result: { content: [{ type: 'text', text: 'run_code requires a non-empty `code` argument.' }], isError: true } })
            continue
          }
          try {
            const spec = runtime.resolve({
              program,
              bindings: [{ global: 'tools', functions }],
              cwd,
              signal,
            })
            const result = await runtime.run(spec)
            results.push({ callId: call.id, result: { content: resultContent(result), isError: result.error !== undefined } })
          } catch (error) {
            results.push({
              callId: call.id,
              result: { content: [{ type: 'text', text: 'run_code failed: ' + (error instanceof Error ? error.message : String(error)) }], isError: true },
            })
          }
        }
        return { results }
      },
      async dispose() {
        await scope?.dispose()
      },
    }
  }

  dispose(): void {
    // Channels own their scopes; the host keeps no shared per-task state to clear.
  }
}
