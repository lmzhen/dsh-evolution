/** Structural bridge from the legacy merge author port to the G8 merge.author Job. */
import type { Actor as E2Actor, Origin } from '../shared/model.ts'
import type { JobManager } from './manager.ts'

export interface LegacyMergeAuthorRequestLike {
  readonly runId: string
  readonly prompt: string
  readonly target: string
  readonly pair: { readonly a: string; readonly b: string }
  readonly actor: { readonly type: string; readonly id?: string }
  readonly childId?: string
}
export interface LegacyMergeAuthoringResultLike {
  readonly skillMd: string
  readonly supportFiles?: readonly { readonly path: string; readonly content: string }[]
}

export type LegacyMergeAuthorOutcomeLike =
  | { readonly ok: true; readonly result: LegacyMergeAuthoringResultLike }
  | { readonly ok: false; readonly code: string; readonly message: string }

function toE2Actor(actor: LegacyMergeAuthorRequestLike['actor']): E2Actor {
  if (actor.type === 'user') return { kind: 'human', ...(actor.id === undefined ? {} : { id: actor.id }) }
  if (actor.type === 'system' || actor.type === 'migration') return { kind: 'system', ...(actor.id === undefined ? {} : { id: actor.id }) }
  if (actor.type === 'external') return { kind: 'external', ...(actor.id === undefined ? {} : { id: actor.id }) }
  return { kind: 'model', ...(actor.id === undefined ? {} : { id: actor.id, sessionId: actor.id }) }
}

function toOrigin(actorType: string, origin?: string): Origin {
  if (actorType === 'user') return 'ui'
  if (actorType === 'system' || actorType === 'migration') return 'system'
  if (origin === 'command') return 'cli'
  if (origin === 'background_review' || origin === 'subagent') return 'job'
  return 'tool'
}

/** Convert an E2 Job actor to the legacy MergeService actor shape. */
export function legacyActorFromJob(actor: E2Actor): { type: 'user' | 'agent' | 'external' | 'system'; id?: string } {
  if (actor.kind === 'human') return { type: 'user', ...(actor.id === undefined ? {} : { id: actor.id }) }
  if (actor.kind === 'model') {
    const id = actor.id ?? actor.sessionId
    return { type: 'agent', ...(id === undefined ? {} : { id }) }
  }
  if (actor.kind === 'external') return { type: 'external', ...(actor.id === undefined ? {} : { id: actor.id }) }
  return { type: 'system', ...(actor.id === undefined ? {} : { id: actor.id }) }
}

/** Convert an E2 Job origin to the legacy WriteOrigin shape. */
export function legacyOriginFromJob(origin: Origin): 'foreground' | 'background_review' | 'command' | 'system' {
  if (origin === 'ui' || origin === 'cli') return 'command'
  if (origin === 'tool') return 'foreground'
  if (origin === 'migration' || origin === 'system') return 'system'
  return 'background_review'
}

export interface LegacyMergeAuthorPortLike {
  author(input: LegacyMergeAuthorRequestLike): Promise<LegacyMergeAuthorOutcomeLike>
  available(): boolean
  readonly ownedRun?: boolean
}

export function createMergeJobAuthorPort(jobs: JobManager): LegacyMergeAuthorPortLike {
  return {
    ownedRun: true,
    available: () => jobs.available(),
    async author(input) {
      if (input.childId === undefined || input.childId === '') {
        return { ok: false, code: 'NEEDS_LIVE_SESSION', message: 'merge authoring requires a live session id' }
      }
      if (!jobs.available()) return { ok: false, code: 'NEEDS_LIVE_SESSION', message: 'merge authoring requires a live subagent service' }
      try {
        const handle = await jobs.startJob('merge.author', {
          target: input.target,
          sources: [input.pair.a, input.pair.b],
          instruction: input.prompt,
        }, {
          actor: toE2Actor(input.actor),
          origin: toOrigin(input.actor.type),
          sessionId: input.childId,
        })
        const run = await jobs.wait(handle.runId)
        if (run.status !== 'completed') {
          return { ok: false, code: run.error?.code ?? 'AUTHOR_FAILED', message: run.error?.code ?? 'merge.author job did not complete' }
        }
        const output = run.result as { content?: unknown; supportFiles?: unknown } | undefined
        if (typeof output?.content !== 'string') return { ok: false, code: 'AUTHOR_FAILED', message: 'merge.author output missing content' }
        const supportFiles = Array.isArray(output.supportFiles)
          ? output.supportFiles.flatMap((item) => {
              if (typeof item !== 'object' || item === null) return []
              const file = item as { path?: unknown; content?: unknown }
              return typeof file.path === 'string' && typeof file.content === 'string' ? [{ path: file.path, content: file.content }] : []
            })
          : undefined
        const proposalId = run.proposalIds?.[0]
        return { ok: true, result: { skillMd: output.content, ...(supportFiles === undefined ? {} : { supportFiles }) }, ...(proposalId === undefined ? {} : { proposalId }) }
      } catch (error) {
        return { ok: false, code: 'AUTHOR_FAILED', message: error instanceof Error ? error.message : String(error) }
      }
    },
  }
}
