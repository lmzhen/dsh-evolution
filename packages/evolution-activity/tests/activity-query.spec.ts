// @tier fast
import { describe, expect, it } from 'vitest'
import { ACTIVITY_FILE_VERSION, activityFile, loadActivityQuery } from '../src/index.ts'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

/**
 * SYS-G10-READSEAM: ONE read-only query view. The stats projection used to be
 * re-validated in the UI host, so these cases pin the moved rules at the
 * package boundary: bad review rows are dropped (not rendered as zeros), the
 * summary aggregates the surviving rows, and the verdict distinguishes an
 * absent sidecar from an unreadable one.
 */
const review = (overrides: Record<string, unknown>): Record<string, unknown> => ({
  reviewId: 'review-1',
  sessionId: 'session-1',
  finalText: 'review text',
  at: 2000,
  kind: 'combined',
  status: 'completed',
  startedAt: 1000,
  finishedAt: 2000,
  ...overrides,
})

const write = async (root: string, payload: unknown): Promise<void> => {
  await nodeEvolutionIo().writeText(activityFile(root), JSON.stringify(payload))
}

describe('SYS-G10-READSEAM: activity query view', () => {
  it('projects valid review rows into the stats model and summarizes them', async () => {
    const root = await tempRoot('dsh-activity-query-')
    await write(root, {
      version: ACTIVITY_FILE_VERSION,
      items: [],
      reviews: [
        review({ reviewId: 'ok', kind: 'memory', status: 'partial', partialReason: 'deadline', requests: 2, toolCalls: 3, toolMode: 'ptc', preset: 'reviewer' }),
        review({ reviewId: 'ok-2', status: 'failed', hitRoundLimit: true }),
      ],
    })
    const query = await loadActivityQuery(root, nodeEvolutionIo())
    expect(query.verdict).toBe('readable')
    expect(query.records).toEqual([])
    expect(query.reviews).toHaveLength(2)
    expect(query.statsReviews.map(row => row.reviewId)).toEqual(['ok', 'ok-2'])
    expect(query.statsReviews[0]).toMatchObject({ kind: 'memory', status: 'partial', partialReason: 'deadline', requests: 2, toolCalls: 3, toolMode: 'ptc', preset: 'reviewer' })
    expect(query.statsReviewSummary).toMatchObject({ total: 2, completed: 0, partial: 1, failed: 1, hitRoundLimit: 1, avgRequests: 2, avgToolCalls: 3 })
  })

  it('drops malformed rows instead of failing the read or inventing zeros', async () => {
    const root = await tempRoot('dsh-activity-query-bad-')
    await write(root, {
      version: ACTIVITY_FILE_VERSION,
      items: [],
      reviews: [
        review({ reviewId: '' }),
        review({ kind: 'sideways' }),
        review({ status: 'done' }),
        review({ startedAt: 'then' }),
        review({ finishedAt: null }),
        review({ reviewId: 'good', requests: -1 }),
        'not-an-object',
      ],
    })
    const query = await loadActivityQuery(root, nodeEvolutionIo())
    expect(query.statsReviews.map(row => row.reviewId)).toEqual(['good'])
    // A malformed negative count is not a measurement: absent, not zero.
    expect(query.statsReviews[0]?.requests).toBeUndefined()
    expect(query.statsReviewSummary).toMatchObject({ total: 1 })
  })

  it('keeps absent, unreadable and newer-version reads distinguishable', async () => {
    const absent = await tempRoot('dsh-activity-query-absent-')
    expect((await loadActivityQuery(absent, nodeEvolutionIo())).verdict).toBe('absent')

    const broken = await tempRoot('dsh-activity-query-broken-')
    await nodeEvolutionIo().writeText(activityFile(broken), '{not json')
    const unreadable = await loadActivityQuery(broken, nodeEvolutionIo())
    expect(unreadable.verdict).toBe('unreadable')
    expect(unreadable.records).toEqual([])
    expect(unreadable.statsReviews).toEqual([])

    const foreign = await tempRoot('dsh-activity-query-foreign-')
    await write(foreign, { version: ACTIVITY_FILE_VERSION + 1, items: [], reviews: [review({ reviewId: 'future' })] })
    const read = await loadActivityQuery(foreign, nodeEvolutionIo())
    expect(read.verdict).toBe('foreign')
    expect(read.statsReviews.map(row => row.reviewId)).toEqual(['future'])
  })
})
