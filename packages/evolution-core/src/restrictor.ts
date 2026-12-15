// The ONE extra preset row a restricted preset appends. It does NOT restrict the preset mount
// scope: that scope owns the preset's tool rows, and tools.restrict() only constrains INHERITED
// names (a scope's own layer is exempt). The row therefore observes child-agent creation and
// applies the restriction in the CHILD scope, where the preset rows are ancestors and the
// restriction is validated against the child's visible surface.
// Function plugin (no default export): inject waits for the registry that identifies which child
// belongs to this restricted preset; the restriction effect is owned by the child scope.
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-evolution-platform/contract'
import { presetsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import { toolsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import { errorText } from './errors.ts'

export const name = 'evolution-restrictor'
export const inject = ['agentPresets'] as const

export interface Config {
  readonly allow?: readonly string[]
  readonly deny?: readonly string[]
  /** Restricted preset id this row belongs to; only agents composed with it are restricted. */
  readonly presetId?: string
}

/** Platform restriction shape, derived from the tools port (no local shadow). */
type ToolRestriction = Parameters<NonNullable<ReturnType<typeof toolsPort>>['restrict']>[0]

interface AgentCreatedPayload {
  readonly agent?: Pick<Agent, 'ctx'>
}

function normalize(names: readonly string[] | undefined): readonly string[] {
  return [...new Set((names ?? []).map(value => value.trim()).filter(value => value !== ''))].sort()
}

function failure(detail: string): Error {
  return new Error(errorText('e-324-restricted-preset-unavailable', { a1: 'evolution restrictor ' + detail }))
}

export function apply(ctx: Context, config: Config = {}): void {
  const allow = normalize(config.allow)
  const deny = normalize(config.deny)
  if (allow.length === 0 && deny.length === 0) throw failure('needs a non-empty allow or deny set')
  const filter: ToolRestriction = {
    ...(allow.length > 0 ? { allow } : {}),
    ...(deny.length > 0 ? { deny } : {}),
  }
  const presetId = typeof config.presetId === 'string' && config.presetId.trim() !== '' ? config.presetId : undefined
  if (presetId === undefined) throw failure('requires the restricted presetId in its row config')
  const on = (ctx as unknown as { on?: (event: 'agent/created', listener: (payload: AgentCreatedPayload) => void) => unknown }).on
  if (typeof on !== 'function') throw failure('requires a context that owns on()')
  const presets = presetsPort(ctx)
  if (presets === undefined) {
    throw failure('requires the agentPresets service (inject: agentPresets)')
  }
  // The listener lives in the preset MOUNT scope: scope routing delivers every descendant
  // child's events here (a listener owned by an enclosing scope sees descendant events), and
  // `composedPreset` narrows it to the agents actually composed with this restricted preset.
  on.call(ctx, 'agent/created', (payload) => {
    const agent = payload.agent
    if (agent === undefined) return
    if (presets.composedPreset(agent.ctx) !== presetId) return
    const tools = toolsPort(agent.ctx)
    if (tools === undefined) throw failure('child scope exposes no tools.restrict()')
    agent.ctx.effect(() => tools.restrict(filter), 'evolution-restrictor:child')
  })
}
