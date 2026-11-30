/** Activity domain: durable events and feedback records; one commit per append. */

import { randomUUID } from 'node:crypto'
import { StoreFailure, type CommitId, type DomainCodec, type StoreKernel } from '../../kernel/index.ts'

export interface ActivityEvent {
  readonly schemaVersion: 1
  readonly id: string
  readonly kind: string
  readonly at: string
  readonly message?: string
  readonly data?: unknown
}

const PREFIX = 'event/'

const codec: DomainCodec<ActivityEvent> = {
  id: 'activity',
  version: 1,
  encode: value => value,
  decode: raw => raw as ActivityEvent,
}

function eventKey(event: ActivityEvent): string {
  return `${PREFIX}${event.at}-${event.id}`
}

function requireKind(kind: string): string {
  if (typeof kind !== 'string' || kind.trim().length === 0) {
    throw new StoreFailure('store-invalid-value', 'user', 'activity kind is required')
  }
  return kind
}

export interface ActivityWriteOptions {
  readonly opId: string
  readonly expectedHead?: CommitId
}

export class ActivityService {
  private readonly kernel: StoreKernel
  private readonly now: () => number
  private readonly newId: () => string

  constructor(kernel: StoreKernel, options: { readonly now?: () => number; readonly newId?: () => string } = {}) {
    this.kernel = kernel
    this.now = options.now ?? Date.now
    this.newId = options.newId ?? randomUUID
    kernel.registerCodec(codec)
  }

  async append(input: { readonly kind: string; readonly message?: string; readonly data?: unknown }, options: ActivityWriteOptions): Promise<ActivityEvent> {
    const kind = requireKind(input.kind)
    const event: ActivityEvent = {
      schemaVersion: 1,
      id: this.newId(),
      kind,
      at: new Date(this.now()).toISOString(),
      ...(input.message === undefined ? {} : { message: input.message }),
      ...(input.data === undefined ? {} : { data: input.data }),
    }
    return await this.kernel.transact({
      reads: ['activity'],
      writes: ['activity'],
      opId: options.opId,
      idempotencyKey: `activity:${options.opId}`,
      ...(options.expectedHead === undefined ? {} : { expectedHead: options.expectedHead }),
    }, tx => {
      tx.put(codec, eventKey(event), event)
      return event
    })
  }

  async list(input: { readonly limit?: number; readonly kind?: string } = {}): Promise<readonly ActivityEvent[]> {
    const limit = input.limit ?? 100
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new StoreFailure('store-invalid-value', 'user', 'activity limit must be a positive integer')
    }
    const snapshot = await this.kernel.snapshot()
    return snapshot.keys(codec)
      .filter(key => key.startsWith(PREFIX))
      .map(key => snapshot.query(codec, key))
      .filter((event): event is ActivityEvent => event !== undefined)
      .filter(event => input.kind === undefined || event.kind === input.kind)
      .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))
      .slice(0, limit)
  }
}
