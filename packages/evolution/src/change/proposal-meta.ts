/**
 * Typed, versioned proposal metadata stored under `policy.proposalMeta` (DCR-19/D2).
 * Only intent inputs and display fields live here; ops/previews/events are derived from
 * the committed ChangeSet and base manifest, never stored as a legacy TxPlan.
 */
import type { ProposalRecord } from '../shared/model.ts'

export interface MemoryProposalPolicyMeta {
  readonly requiresApproval: boolean
  readonly pendingOnly?: boolean
  readonly reasons: readonly string[]
}

export interface MemoryProposalIntentMeta {
  readonly target: 'memory' | 'user'
  readonly operations: readonly Record<string, unknown>[]
  readonly origin?: string
}

export interface MemoryProposalMeta {
  readonly schemaVersion: 1
  readonly intent: 'memory.write'
  readonly title: string
  readonly rationale: string
  readonly policy: MemoryProposalPolicyMeta
  readonly meta?: MemoryProposalIntentMeta
  readonly summary?: string
  readonly events?: ReadonlyArray<{ readonly type: string; readonly payload: Record<string, unknown> }>
  readonly inputs?: readonly unknown[]
}

/** Generic DCR-19 typed proposal metadata envelope for any intent. */
export interface ProposalMeta {
  readonly schemaVersion: 1
  readonly intent: string
  readonly title: string
  readonly rationale: string
  readonly policy: MemoryProposalPolicyMeta
  readonly meta?: Record<string, unknown>
  readonly summary?: string
  readonly events?: ReadonlyArray<{ readonly type: string; readonly payload: Record<string, unknown> }>
  readonly inputs?: readonly unknown[]
}

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function metaEvents(value: unknown): Array<{ type: string; payload: Record<string, unknown> }> | undefined {
  if (!Array.isArray(value)) return undefined
  const out: Array<{ type: string; payload: Record<string, unknown> }> = []
  for (const item of value) if (plain(item) && typeof item.type === 'string' && plain(item.payload)) out.push({ type: item.type, payload: item.payload })
  return out
}

export function buildMemoryProposalMeta(input: {
  readonly title: string
  readonly rationale: string
  readonly summary?: string
  readonly policy: { readonly requiresApproval?: boolean; readonly pendingOnly?: boolean; readonly reasons?: unknown }
  readonly meta?: unknown
  readonly events?: ReadonlyArray<{ readonly type: string; readonly payload: Record<string, unknown> }>
  readonly inputs?: readonly unknown[]
}): MemoryProposalMeta {
  let meta: MemoryProposalIntentMeta | undefined
  if (plain(input.meta)) {
    const { target, operations, origin } = input.meta
    if ((target === 'memory' || target === 'user') && Array.isArray(operations)) {
      const guarded = operations.filter(plain)
      meta = { target, operations: guarded, ...(typeof origin === 'string' ? { origin } : {}) }
    }
  }
  return {
    schemaVersion: 1,
    intent: 'memory.write',
    title: input.title,
    rationale: input.rationale,
    policy: {
      requiresApproval: input.policy.requiresApproval === true,
      ...(input.policy.pendingOnly === true ? { pendingOnly: true } : {}),
      reasons: strings(input.policy.reasons),
    },
    ...(meta === undefined ? {} : { meta }),
    ...(input.summary === undefined ? {} : { summary: input.summary }),
    ...(input.events === undefined ? {} : { events: input.events }),
    ...(input.inputs === undefined ? {} : { inputs: input.inputs }),
  }
}

export function memoryProposalMetaOf(record: Pick<ProposalRecord, 'intent' | 'policy'>): MemoryProposalMeta | null {
  if (record.intent !== 'memory.write') return null
  const raw = record.policy.proposalMeta
  if (!plain(raw) || raw.schemaVersion !== 1 || raw.intent !== 'memory.write') return null
  if (typeof raw.title !== 'string' || typeof raw.rationale !== 'string' || !plain(raw.policy)) return null
  const policy = raw.policy
  if (typeof policy.requiresApproval !== 'boolean' || !Array.isArray(policy.reasons)) return null
  let meta: MemoryProposalIntentMeta | undefined
  if (raw.meta !== undefined) {
    if (!plain(raw.meta) || (raw.meta.target !== 'memory' && raw.meta.target !== 'user') || !Array.isArray(raw.meta.operations)) return null
    const origin = raw.meta.origin
    if (origin !== undefined && typeof origin !== 'string') return null
    meta = { target: raw.meta.target, operations: raw.meta.operations.filter(plain), ...(origin === undefined ? {} : { origin }) }
  }
  if (raw.summary !== undefined && typeof raw.summary !== 'string') return null
  const events = metaEvents(raw.events)
  return {
    schemaVersion: 1,
    intent: 'memory.write',
    title: raw.title,
    rationale: raw.rationale,
    policy: {
      requiresApproval: policy.requiresApproval,
      ...(policy.pendingOnly === true ? { pendingOnly: true } : {}),
      reasons: strings(policy.reasons),
    },
    ...(meta === undefined ? {} : { meta }),
    ...(raw.summary === undefined ? {} : { summary: raw.summary }),
    ...(events === undefined ? {} : { events }),
    ...(Array.isArray(raw.inputs) ? { inputs: raw.inputs } : {}),
  }
}

export function proposalMetaOf(record: Pick<ProposalRecord, 'intent' | 'policy'>): ProposalMeta | null {
  const raw = record.policy.proposalMeta
  if (!plain(raw) || raw.schemaVersion !== 1 || raw.intent !== record.intent) return null
  if (typeof raw.title !== 'string' || typeof raw.rationale !== 'string' || !plain(raw.policy)) return null
  const policy = raw.policy
  if (typeof policy.requiresApproval !== 'boolean' || !Array.isArray(policy.reasons)) return null
  if (policy.pendingOnly !== undefined && typeof policy.pendingOnly !== 'boolean') return null
  if (raw.meta !== undefined && !plain(raw.meta)) return null
  if (raw.summary !== undefined && typeof raw.summary !== 'string') return null
  const events = metaEvents(raw.events)
  return {
    schemaVersion: 1,
    intent: raw.intent,
    title: raw.title,
    rationale: raw.rationale,
    policy: {
      requiresApproval: policy.requiresApproval,
      ...(policy.pendingOnly === true ? { pendingOnly: true } : {}),
      reasons: strings(policy.reasons),
    },
    ...(raw.meta === undefined ? {} : { meta: raw.meta }),
    ...(raw.summary === undefined ? {} : { summary: raw.summary }),
    ...(events === undefined ? {} : { events }),
    ...(Array.isArray(raw.inputs) ? { inputs: raw.inputs } : {}),
  }
}

export function buildProposalMeta(input: {
  readonly intent: string
  readonly title: string
  readonly rationale: string
  readonly policy: { readonly requiresApproval?: boolean; readonly pendingOnly?: boolean; readonly reasons?: readonly unknown[] }
  readonly meta?: Record<string, unknown>
  readonly summary?: string
  readonly events?: ReadonlyArray<{ readonly type: string; readonly payload: Record<string, unknown> }>
  readonly inputs?: readonly unknown[]
}): ProposalMeta {
  return {
    schemaVersion: 1,
    intent: input.intent,
    title: input.title,
    rationale: input.rationale,
    policy: {
      requiresApproval: input.policy.requiresApproval === true,
      ...(input.policy.pendingOnly === true ? { pendingOnly: true } : {}),
      reasons: strings(input.policy.reasons ?? []),
    },
    ...(input.meta === undefined ? {} : { meta: input.meta }),
    ...(input.summary === undefined ? {} : { summary: input.summary }),
    ...(input.events === undefined ? {} : { events: input.events }),
    ...(input.inputs === undefined ? {} : { inputs: input.inputs }),
  }
}
