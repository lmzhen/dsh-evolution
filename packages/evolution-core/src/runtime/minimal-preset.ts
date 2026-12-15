/** Keep the family's model-facing surface out of the platform's minimal and chat presets. */
import { optionalPort, platformEvents } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { Context } from '@deepseek-ai/cordis'

export const FAMILY_INACTIVE_PRESETS = ['minimal', 'chat'] as const
/** @param preset - active agent preset id. @returns whether family features stay off. */
export function isFamilyInactivePreset(preset: string | undefined): boolean {
  return preset === 'minimal' || preset === 'chat'
}
const SESSION_PRESETS = new WeakMap<object, string | undefined>()

/** Remember the effective preset of one session (updated on mode selection). */
export function noteSessionPreset(session: unknown, preset: string | undefined): void {
  if (session === null || typeof session !== 'object') return
  SESSION_PRESETS.set(session, preset)
}
/** The preset recorded by the guard, else the creation header. */
export function sessionPreset(session: unknown): string | undefined {
  if (session === null || typeof session !== 'object') return undefined
  if (SESSION_PRESETS.has(session)) return SESSION_PRESETS.get(session)
  const header = (session as { header?: { agentPreset?: unknown } }).header
  return typeof header?.agentPreset === 'string' ? header.agentPreset : undefined
}
/** @param session - a session-like object. @returns whether its preset has no family surface. */
export function isInactivePresetSession(session: unknown): boolean {
  return isFamilyInactivePreset(sessionPreset(session))
}
// platform-declaration anchor: sessionProjections is declared in core PLATFORM_SERVICE_PROBES.
/** Family tools that must never be model-visible in an inactive preset. */
export const PRESET_ISOLATION_DENY_TOOLS = [
  'memory',
  'skill_manage',
  'skill_search',
  'skill',
  'maintenance_probe',
  'merge_stage',
] as const

interface ScopedTools {
  restrict?(filter: { deny: readonly string[] }): () => void
}
interface RuntimeAgent {
  readonly id: unknown
  readonly session?: { readonly id?: unknown }
  readonly ctx?: unknown
}
interface ProjectionRegistry {
  snapshot?(target: unknown, keys?: readonly string[]): { values?: Record<string, unknown> } | undefined
}
function activePreset(ctx: Context, agent: RuntimeAgent): string | undefined {
  const registry = optionalPort(ctx, 'sessionProjections') as ProjectionRegistry | undefined
  const projected = registry?.snapshot?.(agent.session, ['agentPreset'])?.values?.agentPreset
  if (typeof projected === 'string') return projected
  const headerPreset = (agent.session as { header?: { agentPreset?: unknown } } | undefined)?.header?.agentPreset
  return typeof headerPreset === 'string' ? headerPreset : undefined
}
/** Install the per-agent inactive-preset guard (minimal + chat). */
export function installPresetIsolationGuard(ctx: Context): void {
  const disposers = new Map<unknown, () => void>()

  const sync = (agent: RuntimeAgent): void => {
    const key = agent.id
    const preset = activePreset(ctx, agent)
    noteSessionPreset(agent.session, preset)
    if (!isFamilyInactivePreset(preset)) {
      disposers.get(key)?.()
      disposers.delete(key)
      return
    }
    if (disposers.has(key)) return
    const tools = (agent.ctx as { tools?: ScopedTools } | undefined)?.tools
    if (tools?.restrict === undefined) return
    try {
      // Deny the full family set: platform restrict accepts names not yet mounted;
      // a row enabled after agent creation must not escape a creation-time snapshot.
      disposers.set(key, tools.restrict({ deny: [...PRESET_ISOLATION_DENY_TOOLS] }))
    } catch (error) {
      // A guard failure must never veto agent creation; the next sync retries.
      ctx.logger.warn('dsh-evolution-core: preset isolation tool restriction failed: ' + (error instanceof Error ? error.message : String(error)))
    }
  }

  // Other presets' platform tool-skill hook still runs in the agent scope; strip its
  // catalog from inactive sessions after every inner pre-step listener has run.
  platformEvents(ctx).on('agent/pre-step', async ({ agent }, next) => {
    const decision = await next()
    if (decision.kind === 'reject' || !isInactivePresetSession(agent.session)) return decision
    const messages = decision.messages.filter(message => (message.source as { kind?: unknown } | undefined)?.kind !== 'skill-catalog')
    return messages.length === decision.messages.length ? decision : { ...decision, messages }
  }, { prepend: true })

  ctx.inject(['agents'], child => {
    const events = child as unknown as {
      on(event: string, listener: (...args: unknown[]) => void): () => void
      agents?: { get(id: unknown): RuntimeAgent | undefined }
    }
    const created = events.on('agent/created', payload => {
      try {
        const agent = (payload as { agent?: RuntimeAgent } | undefined)?.agent
        if (agent !== undefined) sync(agent)
      } catch (error) {
        // agent/created is serial: a guard failure must not veto agent creation.
        ctx.logger.warn('dsh-evolution-core: preset isolation agent/created guard failed: ' + (error instanceof Error ? error.message : String(error)))
      }
    })
    const selected = events.on('agent-preset/selected', (sessionId) => {
      const agent = events.agents?.get(sessionId)
      if (agent !== undefined) sync(agent)
    })
    const disposed = events.on('agent/disposed', payload => {
      const agent = (payload as { agent?: RuntimeAgent } | undefined)?.agent
      if (agent === undefined) return
      disposers.get(agent.id)?.()
      disposers.delete(agent.id)
    })
    child.effect(() => () => {
      created()
      selected()
      disposed()
      for (const dispose of disposers.values()) dispose()
      disposers.clear()
    })
  })
}
