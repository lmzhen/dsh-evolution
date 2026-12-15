/**
 * Review tool transport boundary.
 *
 * The review runner owns completion/limits; a channel owns the concrete tool
 * protocol. Native declares the parent catalog and lets the runner append the
 * review tools as a tool-history addition after the parent prefix; PTC supplies
 * the same port from a review-owned native scope whose review tools live in the
 * program SDK. The runner never branches on the platform tool mode.
 *
 * @module @deepseek-ai/dsh-evolution-review/review-tool-channel
 */
import type { ToolSchema } from '@deepseek-ai/dsh-evolution-platform/contract'
import type { ReviewBoundary, ReviewParent, ReviewReport, ReviewToolOutcome, ReviewToolPort } from './review-executor.ts'

/** One executable tool transport for a review task. */
export interface ReviewToolChannel {
  readonly mode: 'native' | 'ptc'
  /** Tool schemas the model may see; the runner adds the review tools itself. */
  readonly visibleTools: readonly ToolSchema[]
  /** Extra instruction appended after the review prompt (channel-specific protocol). */
  readonly instruction?: string
  /** Completion reported by the channel after a batch (PTC's in-code review_done). */
  completion?(): { readonly done: boolean; readonly report?: ReviewReport; readonly waitCount?: number } | undefined
  /** Execute the model's calls; implementations must not append to the parent Session. */
  execute(calls: Parameters<ReviewToolPort['execute']>[0]['calls'], signal: AbortSignal): Promise<{ readonly results: readonly ReviewToolOutcome[] }>
  /** Release channel-owned registrations for this task (PTC tool windows). */
  dispose?(): void | Promise<void>
}

/** Native transport: the frozen boundary's parent catalog plus the live tools service. */
export function nativeReviewToolChannel(
  boundary: ReviewBoundary,
  toolAllow: ReadonlySet<string>,
  tools: ReviewToolPort,
  executionAgent: ReviewParent,
): ReviewToolChannel {
  const blocked = (call: Parameters<ReviewToolPort['execute']>[0]['calls'][number]): ReviewToolOutcome => ({
    callId: call.id,
    result: {
      content: [{ type: 'text', text: 'Tool "' + call.name + '" is not available in this background review; use the review tools or finish with review_done.' }],
      isError: true,
    },
  })
  return {
    mode: 'native',
    // The parent catalog is the declaration base. The runner appends the review
    // tools as a tool-history addition, so a route with in-history tool updates
    // projects them after the parent prefix; the message prefix stays untouched.
    visibleTools: boundary.header.tools ?? [],
    instruction: 'Use only the review tools in this catalog (skill_manage, memory, skill, skill_search, read, glob, grep). Any other tool call is rejected before execution.',
    async execute(calls, signal) {
      const runnable = calls.filter(call => toolAllow.has(call.name))
      if (runnable.length === 0) return { results: calls.map(blocked) }
      const executed = await tools.execute({ calls: runnable, signal, agent: executionAgent })
      const byId = new Map(executed.results.map(result => [result.callId, result]))
      return { results: calls.map(call => byId.get(call.id) ?? blocked(call)) }
    },
  }
}
