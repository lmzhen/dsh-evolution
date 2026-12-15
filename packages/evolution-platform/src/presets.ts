/**
 * The agent-preset implementation half of the family's platform boundary.
 */
import type { Context } from '@deepseek-ai/cordis'
import type { PresetsPort } from './contract/index.ts'

export type { PresetDefinition, PresetDocument, PresetsPort } from './contract/index.ts'

/** Resolve the preset registry facade; undefined when the host has no agentPresets service. */
export function presetsPort(ctx: Context): PresetsPort | undefined {
  // platform-declaration anchor: agentPresets is declared in core PLATFORM_SERVICE_PROBES.
  const registry = ctx.get('agentPresets') as Partial<PresetsPort> | undefined
  if (registry === undefined) return undefined
  return {
    readDocument: (id) => {
      if (registry.readDocument === undefined) throw new Error('agentPresets service has no readDocument()')
      return registry.readDocument(id)
    },
    register: (definition) => {
      if (registry.register === undefined) throw new Error('agentPresets service has no register()')
      return registry.register(definition)
    },
    resolve: (id) => {
      if (registry.resolve === undefined) throw new Error('agentPresets service has no resolve()')
      return registry.resolve(id)
    },
    mount: (target, id) => {
      if (registry.mount === undefined) throw new Error('agentPresets service has no mount()')
      return registry.mount(target, id)
    },
    composedPreset: (target) => {
      if (registry.composedPreset === undefined) throw new Error('agentPresets service has no composedPreset()')
      return registry.composedPreset(target)
    },
  }
}
