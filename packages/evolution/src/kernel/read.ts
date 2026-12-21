import type { Actor, ProposalStatus, ProposalView, RunStatus } from './plan.ts'
import type { PathKind } from '../shared/paths.ts'
import type { StoredEditRound } from '../shared/contract.ts'

export interface PathRecord {
  path: string
  kind: PathKind
  skillId: string | null
  contentHash: string | null
  materializedHash: string | null
  diskSize: number | null
  diskMtimeMs: number | null
  mode: number
  deleted: boolean
  updatedTx: string | null
  updatedRev: number
}

export interface ContentRecord {
  hash: string
  kind: string
  text: string | null
  bytes: Uint8Array | null
  size: number
  createdAt: number
}

export interface TxRecord {
  txId: string
  class: 'A' | 'B'
  kind: string
  actor: Actor
  at: number
  baseRevision: number
  rev: number
  result: Record<string, unknown> | null
  proposalId: string | null
  runId: string | null
  undoOf: string | null
  migrationRef: string | null
  editRound?: StoredEditRound | undefined
}

export interface TxOpRecord {
  txId: string
  seq: number
  op: 'write' | 'delete'
  path: string
  beforeHash: string | null
  afterHash: string | null
  beforeMode: number | null
  afterMode: number | null
}

export interface EventRecord {
  seq: number
  txId: string
  type: string
  actor: Actor
  at: number
  payload: Record<string, unknown>
}

export interface UsageRecord {
  key: string
  window: string
  count: number
  meta: unknown
  updatedTx: string | null
  updatedRev: number | null
}

export interface ArtifactView {
  id: string
  kind: string
  contentHash: string
  createdAt: number
  meta: unknown
}

export interface RunRecord {
  runId: string
  kind: string
  key: string
  ownerInstance: string
  ownerPid: number
  status: RunStatus
  leaseExpiresAt: number
  stageDir: string | null
  result: Record<string, unknown> | null
  createdAt: number
  updatedAt: number
}

export interface QuickStats {
  revision: number
  skills: number
  paths: number
  deletedPaths: number
  pendingProposals: number
  runningRuns: number
  dirty: number
  events: number
}

export interface ListPathsQuery {
  prefix?: string
  kind?: PathKind
  skillId?: string
  includeDeleted?: boolean
}

export interface ListTxQuery {
  class?: 'A' | 'B'
  kind?: string
  runId?: string
  limit?: number
  beforeRev?: number
}

export interface ListEventsQuery {
  types?: string[]
  sinceSeq?: number
  untilSeq?: number
  legacyType?: string
  limit?: number
}

export interface ListProposalsQuery {
  status?: ProposalStatus
  kind?: string
  limit?: number
}

export interface ListRunsQuery {
  kind?: string
  key?: string
  status?: RunStatus
  limit?: number
}

export interface ListArtifactsQuery {
  kind?: string
  limit?: number
}

export interface HomeReader {
  revision(): number
  contentRevision(): number
  getPath(path: string): PathRecord | null
  listPaths(q?: ListPathsQuery): PathRecord[]
  getContent(hash: string): ContentRecord | null
  getTx(txId: string): TxRecord | null
  listTx(q?: ListTxQuery): TxRecord[]
  listTxOps(txId: string): TxOpRecord[]
  listEvents(q?: ListEventsQuery): EventRecord[]
  getProposal(proposalId: string): ProposalView | null
  listProposals(q?: ListProposalsQuery): ProposalView[]
  getRun(runId: string): RunRecord | null
  listRuns(q?: ListRunsQuery): RunRecord[]
  getUsage(q?: { prefix?: string }): UsageRecord[]
  getArtifact(id: string): ArtifactView | null
  listArtifacts(q?: ListArtifactsQuery): ArtifactView[]
  getMeta(key: string): string | null
  listMeta(prefix?: string): Record<string, string>
  quickStats(): QuickStats
}
