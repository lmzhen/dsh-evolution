// @tier fast
import { describe, expect, it } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createStoreService, HomeFence, nodeEvolutionIo, StoreKernel } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { EvolutionFeedback } from '../src/feedback/index.ts'
import { STATE_V2_MIGRATION_MARKER } from '@deepseek-ai/dsh-evolution-core/state/storage'

describe('feedback cache through the MVCC bridge', () => {
  it('reads the rebuild cache from the feedback domain under the v2 marker', async () => {
    const root = await tempRoot('dsh-feedback-v2-')
    const evolution = join(root, 'evolution')
    await mkdir(join(evolution, 'state'), { recursive: true })
    await writeFile(join(evolution, 'state', STATE_V2_MIGRATION_MARKER), '{}\n')
    const io = nodeEvolutionIo()
    const fence = new HomeFence({ home: evolution })
    const kernel = new StoreKernel({ io, home: evolution, fence })
    await kernel.bootstrap({ feedback: { text: '{"version":2,"lastSeq":0,"skills":{},"sessions":{}}\n' } })
    const feedback = new EvolutionFeedback(io, root, undefined, () => {}, fence)
    await expect(feedback.recent()).resolves.not.toBeNull()
  })

  it('routes the rebuild cache through the feedback service when supplied', async () => {
    const root = await tempRoot('dsh-feedback-service-')
    const evolution = join(root, 'evolution')
    await mkdir(join(evolution, 'state'), { recursive: true })
    await writeFile(join(evolution, 'state', STATE_V2_MIGRATION_MARKER), '{}\n')
    const io = nodeEvolutionIo()
    const fence = new HomeFence({ home: evolution })
    const kernel = new StoreKernel({ io, home: evolution, fence })
    await kernel.bootstrap({ feedback: { text: '{"version":2,"lastSeq":0,"skills":{},"sessions":{}}\n' } })
    const feedback = new EvolutionFeedback(io, root, undefined, () => {}, fence, createStoreService(kernel))
    await expect(feedback.recent()).resolves.not.toBeNull()
  })

  it('restores and rewrites the rebuild cache through the feedback domain (no cache file)', async () => {
    const root = await tempRoot('dsh-feedback-domain-')
    const evolution = join(root, 'evolution')
    await mkdir(join(evolution, 'state'), { recursive: true })
    await writeFile(join(evolution, 'state', STATE_V2_MIGRATION_MARKER), '{}\n')
    const io = nodeEvolutionIo()
    const fence = new HomeFence({ home: evolution })
    const kernel = new StoreKernel({ io, home: evolution, fence })
    await kernel.bootstrap({
      feedback: { text: JSON.stringify({ version: 2, lastSeq: 0, skills: { alpha: { positive: 1, negative: 0, lastNote: null } }, sessions: {} }) },
    })
    const service = createStoreService(kernel)
    const feedback = new EvolutionFeedback(io, root, undefined, () => {}, fence, service)
    await feedback.restore(io)
    await feedback.record('beta', 'positive')
    await feedback.persistCache()
    const raw = (await service.read('feedback', { decode: value => value, encode: value => value })).value as { text: string }
    const cache = JSON.parse(raw.text) as { lastSeq: number; skills: Record<string, { positive: number }>; sessions: Record<string, { positive: number }> }
    expect(cache.lastSeq).toBeGreaterThanOrEqual(1)
    expect(cache.sessions.beta?.positive).toBe(1)
    // the legacy cache file is not the medium under v2.
    expect(await io.readText(join(evolution, 'feedback.json'))).toBeNull()
  })

  it('accepts the service at attach time without freezing the bridge', async () => {
    const root = await tempRoot('dsh-feedback-attach-')
    const evolution = join(root, 'evolution')
    await mkdir(join(evolution, 'state'), { recursive: true })
    await writeFile(join(evolution, 'state', STATE_V2_MIGRATION_MARKER), '{}\n')
    const io = nodeEvolutionIo()
    const fence = new HomeFence({ home: evolution })
    const kernel = new StoreKernel({ io, home: evolution, fence })
    await kernel.bootstrap({ feedback: { text: '{"version":2,"lastSeq":0,"skills":{},"sessions":{}}\n' } })
    const feedback = new EvolutionFeedback(io, root, undefined, () => {})
    feedback.attachIo(io, createStoreService(kernel))
    await expect(feedback.recent()).resolves.not.toBeNull()
  })
})
