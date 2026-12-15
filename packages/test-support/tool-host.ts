/**
 * Family test host for the 0.3 tool roots.
 *
 * Tests call one tool through the batch contract and never monkeypatch
 * ToolsService. Native and PTC roots are explicit; an absent target package is
 * a test-environment failure, not a fallback to the retired executor packages.
 */
import type { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolRegistry from '@deepseek-ai/dsh-tool-registry-native'
import * as PtcToolRegistry from '@deepseek-ai/dsh-tool-registry-ptc'

export type ToolHostExecutor = 'native' | 'ptc'

export interface ToolHostOptions {
  readonly executor?: ToolHostExecutor
  readonly ptcRuntime?: unknown
  readonly session?: boolean
  readonly systemPrompt?: boolean
}

export interface ToolCallInput {
  readonly callId?: unknown
  readonly name: string
  readonly arguments?: unknown
  readonly agent?: unknown
  readonly signal?: AbortSignal
}

/** Mount the registry, prompt service, and exactly one target tool root. */
export async function mountToolHost(ctx: Context, options: ToolHostOptions = {}): Promise<void> {
  const kind = options.executor ?? 'native'
  await ctx.plugin(MemorySessionDataService)
  if (options.session !== false) await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjections)
  if (options.systemPrompt !== false) await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  if (kind === 'ptc') {
    if (options.ptcRuntime !== undefined) await ctx.plugin(options.ptcRuntime as never, null as never)
    await ctx.plugin(PtcToolRegistry, {})
    return
  }
  await ctx.plugin(NativeToolRegistry)
}

/** Call one tool through the batch seam; return the inner result. */
export async function executeOne(ctx: Context, input: ToolCallInput): Promise<any> {
  const tools = ctx.get('tools') as { execute(value: unknown): Promise<{ results?: readonly { result?: unknown }[] }> } | undefined
  if (tools === undefined) throw new Error('tool-host: tools service is not mounted')
  const result = await tools.execute({
    calls: [{
      type: 'tool-call',
      id: input.callId ?? 'test-' + Math.random().toString(36).slice(2),
      name: input.name,
      arguments: typeof input.arguments === 'string' ? input.arguments : JSON.stringify(input.arguments ?? {}),
    }],
    signal: input.signal ?? new AbortController().signal,
    ...(input.agent === undefined ? {} : { agent: input.agent }),
  })
  return result.results?.[0]?.result
}

/** Call a batch and return the full target result. */
export async function executeBatch(ctx: Context, calls: readonly ToolCallInput[], options: { agent?: unknown; signal?: AbortSignal } = {}): Promise<any> {
  const tools = ctx.get('tools') as { execute(value: unknown): Promise<unknown> } | undefined
  if (tools === undefined) throw new Error('tool-host: tools service is not mounted')
  return tools.execute({
    calls: calls.map(call => ({
      type: 'tool-call',
      id: call.callId ?? 'test-' + Math.random().toString(36).slice(2),
      name: call.name,
      arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}),
    })),
    signal: options.signal ?? new AbortController().signal,
    ...(options.agent === undefined ? {} : { agent: options.agent }),
  })
}

/** Emit one agent-scoped inbox event through the target injection helper. */
export async function emitAgentInbox(ctx: Context, agent: unknown, name: string, payload: unknown): Promise<void> {
  const spec: string = '@deepseek-ai/dsh-agent'
  const mod = await import(/* @vite-ignore */ spec) as { emitAgentEvent?: (context: Context, target: unknown, event: string, data: unknown) => void }
  if (typeof mod.emitAgentEvent !== 'function') throw new Error('tool-host: @deepseek-ai/dsh-agent has no emitAgentEvent')
  mod.emitAgentEvent(ctx, agent, name, payload)
}
