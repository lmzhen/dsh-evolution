/**
 * Frozen event taxonomy (22 types) — the single source for kernel writes, gates and tests.
 * Adding a type is a schema/contract change (DCR + schema version bump); never invent ad-hoc names.
 */
export const EVENT_TYPES = [
  'proposal.created',
  'proposal.applied',
  'proposal.rejected',
  'proposal.cancelled',
  'proposal.stale',
  'skill.changed',
  'memory.changed',
  'external.import',
  'external.delete',
  'external.issue',
  'conflict',
  'run.started',
  'run.finished',
  'review.completed',
  'review.failed',
  'feedback.recorded',
  'merge.applied',
  'merge.undone',
  'curator.action',
  'maintenance.report',
  'migration.note',
  'legacy.record',
] as const

export type EventType = (typeof EVENT_TYPES)[number]

const EVENT_TYPE_SET: ReadonlySet<string> = new Set(EVENT_TYPES)

export function isEventType(value: unknown): value is EventType {
  return typeof value === 'string' && EVENT_TYPE_SET.has(value)
}
