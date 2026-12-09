/**
 * Every platform service the family reaches for with `ctx.get`, and what degrades without it.
 *
 * O-2 (v46 audit): the family probes the platform's optional services — the platform has no
 * formalized "optional dependency", so an ABSENT service is a silent downgrade and the diagnostic
 * surface is the only place a reader can learn about it. `/evolution doctor` used to judge six of
 * them; this table is the single source it judges the rest from, and the arch guard cross-checks it
 * against the actual probe sites so a new `ctx.get` cannot stay undeclared.
 *
 * `side` decides who can judge it: `host` probes run in the plugin process (doctor judges those),
 * `client` probes run in the browser half, where the host has no view of the seats.
 * @module @deepseek-ai/dsh-evolution-core
 */

import type { PlatformServiceProbe } from './contract.ts'

export type { PlatformServiceProbe } from './contract.ts'

/** The probes, in service-name order (the guard checks this list against the tree). */
export const PLATFORM_SERVICE_PROBES: readonly PlatformServiceProbe[] = Object.freeze([
  { service: 'agentDefaultModel', feature: 'the model route inherited by a plugin review branch', side: 'host' },
  { service: 'agentPresets', feature: 'the preset mount that gives a plugin review branch its tools/system', side: 'host' },
  { service: 'agents', feature: 'review and curator subagent wake-ups', side: 'host' },
  { service: 'approval', feature: 'the platform approval policy the approval row shadows', side: 'host' },
  { service: 'commands', feature: 'the /skill-domain confirmation command surface', side: 'host' },
  { service: 'connection', feature: 'the platform exact-route carrier for family host routes', side: 'host' },
  { service: 'configEditor', feature: 'the params view inherited-vs-override column', side: 'host' },
  { service: 'configForms', feature: 'the platform config-form seat the settings page renders through', side: 'client' },
  { service: 'remote.credentials', feature: 'the settings page credential-remote section (optional client seat)', side: 'client' },
  { service: 'evolutionApproval', feature: 'pending writes: list, approve and reject from the command surface', side: 'host' },
  { service: 'evolutionCurator', feature: '/evolution curator subcommands, skill undo and history', side: 'host' },
  { service: 'evolutionFeedback', feature: 'the feedback aggregate and event log behind skill_manage feedback', side: 'host' },
  { service: 'evolutionIo', feature: 'every durable read and write (the IO seam)', side: 'host' },
  { service: 'evolutionMerge', feature: 'merge command delegation and the merge doctor fact', side: 'host' },
  { service: 'evolutionMutationAuthority', feature: 'the family-wide mutation lease, fence and lock authority', side: 'host' },
  { service: 'evolutionMemoryBudget', feature: 'the memory-budget divergence section of this report', side: 'host' },
  { service: 'evolutionPlatform', feature: 'the single host edge object behind every family platform port', side: 'host' },
  { service: 'evolutionPolicy', feature: 'the policy snapshot that shadows row knobs', side: 'host' },
  { service: 'evolutionReplay', feature: '/evolution replay', side: 'host' },
  { service: 'evolutionState', feature: 'the state facade behind activity and replay', side: 'host' },
  { service: 'evolutionStore', feature: 'the unified MVCC query/command service for v2 surfaces', side: 'host' },
  { service: 'fs', feature: 'byte and version reads behind skill observations and platform io', side: 'host' },
  { service: 'llm', feature: 'the curator one-shot review model call', side: 'host' },
  { service: 'memory', feature: 'the cross-session memory store (review and learning-graph reads)', side: 'host' },
  { service: 'pluginInventory', feature: 'the plugin inventory view', side: 'host' },
  { service: 'pluginManager', feature: 'the platform plugin and preset surfaces this report reads', side: 'host' },
  { service: 'profileContext', feature: 'writing the agent-preset row into a profile patch', side: 'host' },
  { service: 'sessionProjections', feature: 'the domain-owned session units', side: 'host' },
  { service: 'evolutionProjections', feature: 'the family-owned projection runtime behind the pure readers', side: 'host' },
  { service: 'evolutionLlm', feature: 'the family LLM runtime for auxiliary model calls', side: 'host' },
  { service: 'settings', feature: 'the settings user layer and the params view', side: 'host' },
  { service: 'skillUsage', feature: 'usage counters feeding the curator and the review planner', side: 'host' },
  { service: 'skills', feature: 'the platform skill catalog the skill tool writes through', side: 'host' },
  { service: 'storageDomain', feature: 'the storage-domain state provider', side: 'host' },
  { service: 'subagents', feature: 'the review/curator subagent execution kernel', side: 'host' },
  { service: 'systemPrompt', feature: 'the protected-skills prompt variable', side: 'host' },
  { service: 'tools', feature: 'tool registration and the guard seam', side: 'host' },
  { service: 'userQuestions', feature: 'the owner confirmation prompt behind skill writes', side: 'host' },
  { service: 'workingDirectory', feature: 'the cwd used for skill snapshots and per-view policy files', side: 'host' },
])

/**
 * The HOST-side probes that do not resolve in this runtime — what `/evolution doctor` prints as
 * "capability absence". Empty is the normal, healthy answer: every capability the family can use
 * is mounted, and the section stays away.
 * @param has - a `ctx.get(name) !== undefined` probe of the running context.
 * @returns the absent host-side probes, in declaration order.
 */
export function absentHostServices(has: (name: string) => boolean): PlatformServiceProbe[] {
  return PLATFORM_SERVICE_PROBES.filter(entry => entry.side === 'host' && !has(entry.service))
}

