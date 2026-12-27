/**
 * Consumer adapter from the merge service's live-parent author port to the Agency Runtime.
 * Actor/origin mapping and result/error projection preserve the 0.79 merge authoring contract;
 * proposal staging and the AuxModel second pass remain in MergeService.
 */
import type { Actor, Origin } from '../shared/model.ts'
import type { AgencyRuntime } from './gateway.ts'

export interface MergeTaskAuthorRequestLike {
  readonly runId: string
  readonly prompt: string
  readonly target: string
  readonly pair: { readonly a: string; readonly b: string }
  readonly actor: { readonly type: string; readonly id?: string }
  readonly childId?: string
}
export interface MergeTaskAuthoringResultLike {
  readonly skillMd: string
  readonly supportFiles?: readonly { readonly path: string; readonly content: string }[]
}

export type MergeTaskAuthorOutcomeLike =
  | { readonly ok: true; readonly result: MergeTaskAuthoringResultLike; readonly proposalId?: string }
  | { readonly ok: false; readonly code: string; readonly message: string }

export interface MergeTaskAuthorPortLike {
  author(input: MergeTaskAuthorRequestLike): Promise<MergeTaskAuthorOutcomeLike>
  available(): boolean
  readonly ownedRun?: boolean
}

function toActor(actor: MergeTaskAuthorRequestLike['actor']): Actor {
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

export function createMergeTaskAuthorPort(runtime: AgencyRuntime): MergeTaskAuthorPortLike {
  return {
    ownedRun: true,
    available: () => runtime.available(),
    async author(input) {
      if (input.childId === undefined || input.childId === '') {
        return { ok: false, code: 'NEEDS_LIVE_SESSION', message: 'merge authoring requires a live session id' }
      }
      if (!runtime.available()) return { ok: false, code: 'NEEDS_LIVE_SESSION', message: 'merge authoring requires a live subagent service' }
      try {
        const handle = await runtime.start('merge.author', {
          target: input.target,
          sources: [input.pair.a, input.pair.b],
          instruction: input.prompt,
        }, {
          actor: toActor(input.actor),
          origin: toOrigin(input.actor.type),
          sessionId: input.childId,
        })
        const run = await runtime.wait(handle.runId)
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
