/** Evolution 2.0 domain model. Kept free of Node and platform imports. */

export type ActorKind = 'human' | 'model' | 'job' | 'external' | 'system'

export interface Actor {
  readonly kind: ActorKind
  readonly id?: string
  readonly sessionId?: string
  readonly jobId?: string
}

export type Origin = 'ui' | 'cli' | 'tool' | 'job' | 'reconcile' | 'migration' | 'system'

export type EntryKind = 'skill-doc' | 'support' | 'archive-doc' | 'archive-support' | 'memory'

export interface EntryAttrs {
  readonly pinned?: boolean
  readonly bundled?: boolean
  readonly hubInstalled?: boolean
  readonly managed?: boolean
  readonly protectedName?: boolean
  /** Archive metadata for archived skill-doc entries (replaces legacy .archive-reason sidecar). */
  readonly archivedAt?: number
  readonly archiveReason?: string
  readonly archiveName?: string
}

export interface Entry {
  readonly path: string
  readonly blob: string
  readonly kind: EntryKind
  readonly attrs?: EntryAttrs
  /** Optional POSIX mode (0o000-0o777) for materialized executable support files. */
  readonly mode?: number
}

export interface Manifest {
  readonly entries: readonly Entry[]
}

export interface PutChange {
  readonly op: 'put'
  readonly path: string
  readonly blob: string
  /** Optional full attribute set for an exact restore; omitted means preserve existing attrs. */
  readonly attrs?: EntryAttrs
  /** Optional file mode; omitted means preserve the existing entry mode or the 0o644 default. */
  readonly mode?: number
}

export interface DeleteChange {
  readonly op: 'delete'
  readonly path: string
}

export interface MoveChange {
  readonly op: 'move'
  readonly from: string
  readonly to: string
  readonly blob?: string
  readonly mode?: number
  readonly attrs?: EntryAttrs
}

export interface SetAttrsChange {
  readonly op: 'setAttrs'
  readonly path: string
  readonly attrs: EntryAttrs
}

export type Change = PutChange | DeleteChange | MoveChange | SetAttrsChange

export interface ChangeSet {
  readonly base: number
  readonly intent: string
  readonly changes: readonly Change[]
  readonly summary: string
  readonly reason?: string
}

export interface CommitRecord {
  readonly seq: number
  readonly id: string
  readonly parentId: string | null
  readonly parentSeq: number | null
  readonly manifest: Manifest
  readonly changes: readonly Change[]
  readonly actor: Actor
  readonly origin: Origin
  readonly intent: string
  readonly summary: string
  readonly reason?: string
  readonly createdAt: number
  readonly requestId?: string
}

export interface EventRecord {
  readonly seq: number
  readonly at: number
  readonly kind: string
  readonly actor: Actor
  readonly commitId?: string
  readonly payload: Record<string, unknown>
}

export type ProposalState = 'pending' | 'approved' | 'rejected' | 'cancelled' | 'superseded' | 'expired'

export interface ProposalRecord {
  readonly id: string
  readonly base: number
  readonly changes: readonly Change[]
  readonly intent: string
  readonly summary: string
  readonly reason?: string
  readonly actor: Actor
  readonly origin: Origin
  readonly policy: Record<string, unknown>
  readonly state: ProposalState
  readonly expiresAt: number | null
  readonly createdAt: number
  readonly decidedAt?: number
  readonly decidedBy?: Actor
  readonly commitId?: string
  /** Legacy-visible terminal reason (e.g. ttl_expired, STALE/PROTECTED validation code); separate from `reason` rationale. */
  readonly decidedReason?: string
}

export interface RunRecord {
  readonly id: string
  readonly kind: string
  readonly status: string
  readonly actor: Actor
  readonly origin?: string
  readonly sessionId?: string
  readonly timeoutAt?: number
  readonly trigger?: string
  readonly input?: unknown
  readonly result?: unknown
  readonly proposalIds?: readonly string[]
  readonly childSessionId?: string
  readonly createdAt: number
  readonly finishedAt?: number
  readonly error?: unknown
}

export interface Snapshot {
  readonly seq: number
  readonly manifest: Manifest
}

export interface ReadEvidence {
  readonly actor: string
  readonly resource: string
  readonly blob: string
  readonly via: string
  readonly at: number
  readonly lastSeq: number
  readonly count: number
}

export function actorKey(actor: Actor): string {
  if (actor.kind === 'model') return `session:${actor.sessionId ?? actor.id ?? ''}`
  if (actor.kind === 'job') return `job:${actor.jobId ?? actor.id ?? ''}`
  if (actor.kind === 'human') return `human:${actor.id ?? ''}`
  if (actor.kind === 'system') return `system:${actor.id ?? ''}`
  return `external:${actor.id ?? ''}`
}
