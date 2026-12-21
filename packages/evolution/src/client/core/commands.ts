import type { ClientApi } from './api.ts'
import { categoryOf, type Failure, type Result } from './errors.ts'
import type { QueryTag } from './query.ts'
import type { MessageParams } from '../i18n/rows.ts'

export type NoticeTone = 'ok' | 'error' | 'info'
export interface CommandNotice { readonly tone: NoticeTone; readonly text: string }
export type Notice = CommandNotice
export interface CommandOutcome {
  readonly status: 'ok' | 'partial' | 'failed' | 'neutral'
  readonly code?: string
  readonly noticeKey?: string
  readonly noticeParams?: MessageParams
  readonly noticeTone?: NoticeTone
  /** Overrides default invalidation: null = none; omitted = ok/partial use def.invalidate, failed uses recoverable all-data. */
  readonly invalidate?: readonly QueryTag[] | 'all-data' | null
}
export interface CommandHandlers<R> {
  readonly onSuccess?: (result: R) => void | Promise<void>
  readonly onFailure?: (failure: Failure) => void | Promise<void>
}
export interface CommandsHandle {
  readonly busy: string | null
  readonly notice: CommandNotice | null
  readonly setNotice: (notice: CommandNotice | null) => void
  readonly clearNotice: () => void
  readonly run: <P, R>(def: CommandDef<P, R>, params: P, handlers?: CommandHandlers<R>) => Promise<R | undefined>
}
export interface CommandDef<P, R> {
  readonly id: string
  run(api: ClientApi, params: P): Promise<Result<R>>
  readonly outcome?: (result: R) => CommandOutcome
  readonly invalidate: (result: R) => readonly QueryTag[] | 'all-data' | null
  readonly failureInvalidate?: (failure: Failure) => readonly QueryTag[] | 'all-data' | null
  readonly busyKey?: (params: P) => string
}
export function defineCommand<P, R>(def: CommandDef<P, R>): CommandDef<P, R> { return def }

export const RECOVER_CODES = new Set(['PROPOSAL_STALE', 'PROPOSAL_EXPIRED', 'PLAN_NOT_APPLICABLE', 'STALE_VERSION', 'STALE', 'RUN_EXPIRED', 'RUN_NOT_ACTIVE'])
export function isRecoverable(code: string | undefined): boolean {
  return code !== undefined && (RECOVER_CODES.has(code) || categoryOf(code) === 'stale' || categoryOf(code) === 'notFound')
}
