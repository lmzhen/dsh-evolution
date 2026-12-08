/**
 * The DCR-85 section 9 surface registry: the one place a model tool, host
 * command or UI action gets a stable command id and declares the domains it
 * reads/writes. The registry is intentionally data-only: it is the id/domain
 * contract (closure-checked by {@link StoreService.query} /
 * {@link StoreService.command}), not a runtime concurrency gate.
 *
 * SYS-G12-SURFACE: the former `expectsCommit`/`expectedGeneration` runtime
 * guards were deleted. No production caller ever hit an `expectsCommit: true`
 * row or passed an activation generation, so both guards were unreachable
 * dead branches. Optimistic-concurrency refusal belongs to the caller that
 * OBSERVED a commit (it passes `expectedCommit`, which the kernel enforces as
 * a head CAS); a declaration can only be added back together with a real
 * caller, never ahead of one.
 *
 * Secrets are never represented here: settings/credentials stay on the platform
 * services and carry no store domain.
 *
 * @module @deepseek-ai/dsh-evolution-core/store/surface
 */

import type { StoreDomainId } from './types.ts'

export type StoreSurfaceKind = 'tool' | 'command' | 'ui' | 'provider'

export interface StoreSurfaceCommand {
  /** Stable id shared by the model tool, host command, and UI action. */
  readonly id: string
  readonly kind: StoreSurfaceKind
  /** Domains the surface may read. Empty for platform settings/credentials. */
  readonly reads: readonly StoreDomainId[]
  /** Domains the surface may write. Empty means read-only or platform-owned. */
  readonly writes: readonly StoreDomainId[]
}

export const STORE_SURFACE_COMMANDS: readonly StoreSurfaceCommand[] = [
  // Usage sidecar bridge: usage/suppressed text documents.
  { id: 'usage.rw', kind: 'provider', reads: ['usage', 'suppressed'], writes: ['usage', 'suppressed'] },
  // Discovery bridge: domain map, projection journal and view snapshots.
  { id: 'discovery.rw', kind: 'provider', reads: ['discovery', 'domainMap', 'projectionJournal', 'viewSnapshots'], writes: ['discovery', 'domainMap', 'projectionJournal', 'viewSnapshots'] },
  // Memory bridge: MEMORY.md and USER.md.
  { id: 'memory.rw', kind: 'provider', reads: ['memoryFile', 'userFile'], writes: ['memoryFile', 'userFile'] },
  // Feedback rebuild cache (events stay append-only on the base medium).
  { id: 'feedback.rw', kind: 'provider', reads: ['feedback'], writes: ['feedback'] },
  // Internal merge/runs RMW bridges: they carry no human snapshot, so their
  // callers pass no expected commit. The user-visible `merge`/`maintain.handoff`
  // commands may still opt into the kernel's head CAS through `expectedCommit`.
  { id: 'merge.rw', kind: 'provider', reads: ['merge', 'mergeMeta'], writes: ['merge', 'mergeMeta'] },
  { id: 'reports.rw', kind: 'provider', reads: ['reports'], writes: ['reports'] },
  { id: 'runs.rw', kind: 'provider', reads: ['runs'], writes: ['runs'] },
  // 9.1 model tools
  { id: 'skill_manage', kind: 'tool', reads: ['state'], writes: ['state'] },
  { id: 'memory', kind: 'tool', reads: ['memoryFile', 'userFile'], writes: ['memoryFile', 'userFile'] },
  { id: 'skill_search', kind: 'tool', reads: ['discovery', 'domainMap'], writes: [] },
  { id: 'merge_stage', kind: 'tool', reads: ['merge', 'mergeMeta'], writes: [] },
  { id: 'maintenance_probe', kind: 'tool', reads: ['state', 'merge', 'runs'], writes: [] },
  { id: 'review_proposal', kind: 'tool', reads: ['state'], writes: [] },
  { id: 'usage_observation', kind: 'tool', reads: [], writes: [] },
  // 9.2 host commands
  { id: 'merge', kind: 'command', reads: ['merge', 'mergeMeta', 'runs', 'reports'], writes: ['merge', 'mergeMeta', 'runs', 'reports'] },
  // merge's subcommands are one host command with distinct command ids (§9.2).
  { id: 'merge.scan', kind: 'command', reads: ['merge', 'mergeMeta'], writes: ['merge', 'mergeMeta', 'runs'] },
  { id: 'merge.pair', kind: 'command', reads: ['merge', 'mergeMeta'], writes: ['merge', 'mergeMeta', 'runs'] },
  { id: 'merge.status', kind: 'command', reads: ['merge', 'mergeMeta', 'runs'], writes: [] },
  { id: 'merge.report', kind: 'command', reads: ['merge', 'runs', 'reports'], writes: [] },
  { id: 'merge.cancel', kind: 'command', reads: ['merge', 'runs'], writes: ['merge', 'runs'] },
  { id: 'merge.runs', kind: 'command', reads: ['runs'], writes: [] },
  { id: 'merge.doctor', kind: 'command', reads: ['merge', 'mergeMeta', 'runs', 'reports'], writes: [] },
  { id: 'merge.reconcile', kind: 'command', reads: ['merge', 'mergeMeta'], writes: ['merge', 'mergeMeta'] },
  { id: 'merge.pending', kind: 'command', reads: ['merge'], writes: [] },
  { id: 'merge.candidates', kind: 'command', reads: ['merge'], writes: [] },
  { id: 'merge.approve', kind: 'command', reads: ['merge'], writes: ['merge', 'mergeMeta'] },
  { id: 'merge.reject', kind: 'command', reads: ['merge'], writes: ['merge', 'mergeMeta'] },
  { id: 'merge.resume', kind: 'command', reads: ['merge', 'mergeMeta'], writes: ['merge', 'mergeMeta'] },
  { id: 'merge.skipped', kind: 'command', reads: ['merge'], writes: ['merge'] },
  { id: 'merge.discard', kind: 'command', reads: ['merge'], writes: ['merge'] },
  { id: 'merge.undo', kind: 'command', reads: ['merge', 'mergeMeta'], writes: ['merge', 'mergeMeta'] },
  { id: 'pending', kind: 'command', reads: ['state'], writes: [] },
  { id: 'approve', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'reject', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'release', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'doctor', kind: 'command', reads: ['state', 'merge', 'runs', 'reports'], writes: [] },
  { id: 'curator', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'migrate.state', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'mutations', kind: 'command', reads: ['state'], writes: [] },
  { id: 'restore', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'skill.restore', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'skill.history', kind: 'command', reads: ['state'], writes: [] },
  { id: 'skill.undo', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'skill.pin', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'skill.unpin', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'propose', kind: 'command', reads: ['state'], writes: ['state', 'reports'] },
  { id: 'skills.health', kind: 'command', reads: ['discovery'], writes: [] },
  { id: 'skills.refresh', kind: 'command', reads: ['discovery'], writes: ['domainMap'] },
  { id: 'learn', kind: 'command', reads: ['state'], writes: ['state', 'runs', 'reports'] },
  { id: 'review', kind: 'command', reads: ['state'], writes: ['state', 'runs', 'reports'] },
  { id: 'maintain', kind: 'command', reads: ['state'], writes: ['state', 'runs', 'reports'] },
  { id: 'maintain.status', kind: 'command', reads: ['runs', 'reports'], writes: [] },
  { id: 'maintain.report', kind: 'command', reads: ['runs', 'reports'], writes: [] },
  { id: 'maintain.handoff', kind: 'command', reads: ['runs'], writes: ['runs'] },
  { id: 'maintain.cancel', kind: 'command', reads: ['runs'], writes: ['runs'] },
  { id: 'params', kind: 'command', reads: ['state'], writes: [] },
  { id: 'offload', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'condense', kind: 'command', reads: ['state'], writes: ['state'] },
  { id: 'replay', kind: 'command', reads: ['state', 'runs'], writes: [] },
  // 9.3 UI actions
  { id: 'settings.key.describe', kind: 'ui', reads: [], writes: [] },
  { id: 'settings.key.set', kind: 'ui', reads: [], writes: [] },
  { id: 'settings.key.unset', kind: 'ui', reads: [], writes: [] },
  { id: 'settings.params.save', kind: 'ui', reads: [], writes: [] },
  { id: 'pending.approve', kind: 'ui', reads: ['state'], writes: ['state'] },
  { id: 'pending.reject', kind: 'ui', reads: ['state'], writes: ['state'] },
  { id: 'pending.release', kind: 'ui', reads: ['state'], writes: ['state'] },
  { id: 'skill.history.undo', kind: 'ui', reads: ['state'], writes: ['state'] },
  { id: 'diagnostics.open', kind: 'ui', reads: ['state', 'merge', 'runs'], writes: [] },
  { id: 'skill.health.refresh', kind: 'ui', reads: ['discovery'], writes: ['domainMap'] },
] as const

const byId = new Map(STORE_SURFACE_COMMANDS.map(command => [command.id, command]))

/** Find one surface command by its stable id. */
export function storeSurfaceCommand(id: string): StoreSurfaceCommand | undefined {
  return byId.get(id)
}

/** Fail closed when a new surface has no command id; used by composition tests. */
export function requireStoreSurfaceCommand(id: string): StoreSurfaceCommand {
  const command = byId.get(id)
  if (command === undefined) throw new Error('unregistered store surface command: ' + id)
  return command
}
