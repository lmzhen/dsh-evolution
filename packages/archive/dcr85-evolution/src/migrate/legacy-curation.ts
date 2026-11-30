/** Read-only import of legacy review/pending items into the curation domain. */

import { randomUUID } from 'node:crypto'

import type { FsPort } from '../kernel/index.ts'
import type { CurationService, CurationState } from '../domains/curation/index.ts'

export interface LegacyCurationImportReport {
  readonly imported: readonly string[]
  readonly skipped: readonly string[]
  readonly failed: readonly { readonly id: string; readonly reason: string }[]
}

interface LegacyReview {
  readonly id?: unknown
  readonly kind?: unknown
  readonly summary?: unknown
  readonly createdAt?: unknown
  readonly status?: unknown
  readonly origin?: unknown
  readonly sessionId?: unknown
  readonly resolvedAt?: unknown
  readonly claimedAt?: unknown
}

const STATES = new Set<CurationState>(['pending', 'approved', 'rejected', 'expired', 'applied'])

function dateOf(value: unknown, fallback: string): string {
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString()
  return fallback
}

/** Import `<legacyRoot>/evolution/pending-state.json` keyed review records. */
export async function importLegacyCuration(
  curation: CurationService,
  fs: FsPort,
  legacyRoot: string,
): Promise<LegacyCurationImportReport> {
  const root = legacyRoot.replace(/[\\/]+$/, '')
  const nonce = randomUUID()
  const imported: string[] = []
  const skipped: string[] = []
  const failed: Array<{ id: string; reason: string }> = []
  let document: unknown
  try {
    const text = await fs.readText(`${root}/evolution/pending-state.json`)
    document = text === undefined ? undefined : JSON.parse(text) as unknown
  } catch (error) {
    return { imported, skipped, failed: [{ id: '<pending-state.json>', reason: error instanceof Error ? error.message : String(error) }] }
  }
  if (document === undefined) return { imported, skipped, failed }
  if (typeof document !== 'object' || document === null || Array.isArray(document)) {
    return { imported, skipped, failed: [{ id: '<pending-state.json>', reason: 'expected an object of review records' }] }
  }

  const existing = new Set((await curation.list()).map(record => record.id))
  for (const review of Object.values(document as Record<string, LegacyReview | null>)) {
    if (review === null || typeof review !== 'object') {
      failed.push({ id: '<unknown>', reason: 'review is not an object' })
      continue
    }
    if (typeof review.id !== 'string' || review.id.length === 0) {
      failed.push({ id: '<unknown>', reason: 'review id is missing' })
      continue
    }
    if (existing.has(review.id)) {
      skipped.push(review.id)
      continue
    }
    try {
      const createdAt = dateOf(review.createdAt, new Date(0).toISOString())
      const updatedAt = dateOf(review.resolvedAt, dateOf(review.claimedAt, createdAt))
      const state = typeof review.status === 'string' && STATES.has(review.status as CurationState)
        ? review.status as CurationState
        : 'pending'
      await curation.importRecord({
        id: review.id,
        kind: typeof review.kind === 'string' && review.kind.length > 0 ? review.kind : 'legacy',
        title: typeof review.summary === 'string' && review.summary.length > 0
          ? review.summary
          : typeof review.kind === 'string' ? review.kind : review.id,
        state,
        createdAt,
        updatedAt,
        ...(typeof review.origin === 'string' || typeof review.sessionId === 'string'
          ? {
            payload: {
              ...(typeof review.origin === 'string' ? { origin: review.origin } : {}),
              ...(typeof review.sessionId === 'string' ? { sessionId: review.sessionId } : {}),
            },
          }
          : {}),
      }, { opId: `legacy:curation:${review.id}:${nonce}` })
      imported.push(review.id)
    } catch (error) {
      failed.push({ id: review.id, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { imported, skipped, failed }
}
