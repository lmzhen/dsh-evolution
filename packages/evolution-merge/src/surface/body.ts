import { probeText, type EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { probeStagingEntry } from '../domain/staging-index.ts'
/** Body resolution over a snapshot ref: stage body wins; lost/expired stage returns null. */
import { join } from 'node:path'
import type { BodyRef } from '../domain/merge-snapshot.ts'
import type { StageEntry } from '../domain/stage-aggregate.ts'

/** M1-02: stage-index / staged-file reads are THREE-state. `unknown` throws,
 * so the route can answer "unreadable" instead of rendering an empty body. */
async function readStageEntryOrThrow(io: EvolutionIoLike, home: string, rowId: string): Promise<StageEntry | null> {
  const probe = await probeStagingEntry(io, home, rowId)
  if (probe.kind === 'unknown') throw new Error('staging index is unreadable: ' + probe.reason)
  if (probe.kind === 'corrupt') throw new Error(probe.reason === 'parse' ? 'staging index is corrupt' : 'staging index entry is invalid')
  return probe.kind === 'present' ? probe.entry as StageEntry : null
}

export async function resolveBody(io: EvolutionIoLike, home: string, ref: BodyRef, rowBody: () => Promise<string | null>): Promise<string | null> {
  const stage = await readStageEntryOrThrow(io, home, ref.rowId)
  if (stage !== null && (stage.state === 'lost' || stage.state === 'expired')) return null
  if (stage !== null && stage.state === 'present') {
    const stagedPath = join(home, 'merge', 'runs', stage.ref, 'merged', ref.name)
    const staged = await probeText(io, stagedPath)
    if (staged.kind === 'unknown') throw new Error('staged body is unreadable: ' + staged.reason)
    if (staged.kind === 'present') return staged.value
  }
  return await rowBody()
}
