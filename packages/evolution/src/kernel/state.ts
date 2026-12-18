import type { Actor, EventDraft } from './plan.ts'
export interface UsageOp { key: string; window?: string; count?: number; expectRev?: number | null; meta?: unknown }
export interface StatePlan { kind: string; actor: Actor; events?: EventDraft[]; meta?: Array<{ key: string; value: string | null; expect?: string | null }>; usage?: UsageOp[]; artifacts?: Array<{ id?: string; kind: string; content: { text: string } | { bytesBase64: string }; meta?: unknown }>; dedupeKey?: string; runId?: string | null }
export interface StateReceipt { txId: string; rev: number; class: 'B'; kind: string; events: EventDraft[]; artifactIds: string[]; deduped: boolean }
