/**
 * Minimal row assembly kit for the 1.0 rows.
 *
 * Rows are Cordis plugin modules in shape (`name` / `inject` / `apply`) but the structure gate forbids
 * bare imports in rows/ and root (`verify-structure` R01), so they never import Cordis types directly.
 * They reach the runtime through the structural context below: `ctx.get` / `ctx.provide` / `ctx.effect`
 * are public Cordis Context methods (the same ones the platform's own rows use). The runtime row
 * provides `evolution` (RuntimeHost); each capability row provides exactly one service under its
 * `evolution*` name — a real domain service where G1b implements it, or a typed RowUnavailable otherwise.
 */
import type { HistoryService } from '../domain/history.ts'
import type { ConfirmPort } from '../domain/policy/confirm.ts'
import type { ConfigPort, DiagnosticsSink, DomainConfigSnapshot, DomainHost } from '../domain/policy/ports.ts'
import type { HomeKernel } from '../kernel/home.ts'
import type { HomePaths } from '../shared/paths.ts'
import type { RunStore } from '../agency/types.ts'
import { isEvolutionError } from '../shared/errors.ts'
import { readWhitelist, type WhitelistReader, type WhitelistSnapshot } from '../domain/model-whitelist/snapshot.ts'

/** Public Cordis Context surface used by rows (no Cordis import; see module doc). */
export interface RowContext {
  get(name: string): unknown
  provide(name: string, value: unknown): unknown
  effect?(execute: () => (() => void) | void): unknown
  inject?(deps: string[], callback: (scope: RowContext) => void): unknown
  on?(name: string, listener: (...args: never[]) => unknown, options?: unknown): unknown
}

/** Service provided by the runtime row as `evolution`. */
export interface RuntimeHost {
  readonly home: HomeKernel
  readonly paths: HomePaths
  readonly config: ConfigPort
  readonly diagnostics: DiagnosticsSink
  readonly confirm: ConfirmPort
  readonly now: () => number
  readonly history: HistoryService
  readonly runStore?: RunStore
}

/** Explicit G3 placeholder: never a fake implementation; consumers narrow with `isRowUnavailable`. */
export interface RowUnavailable {
  readonly row: string
  readonly status: 'unavailable'
  readonly code: 'NOT_IMPLEMENTED'
  readonly detail: string
}

/** Build the typed unavailable record for a row whose G3 feature is not implemented yet. */
export function unavailable(row: string, detail: string): RowUnavailable {
  return { row, status: 'unavailable', code: 'NOT_IMPLEMENTED', detail }
}

/** Narrow a provided service value to a RowUnavailable record. */
export function isRowUnavailable(value: unknown): value is RowUnavailable {
  return typeof value === 'object' && value !== null && (value as { status?: unknown }).status === 'unavailable'
}

/** Read the runtime host from the row context (inject: ['evolution'] guarantees it is provided). */
export function runtimeOf(ctx: RowContext): RuntimeHost {
  const host = ctx.get('evolution')
  if (typeof host !== 'object' || host === null) {
    throw new Error('evolution runtime service is unavailable; mount the runtime row (@deepseek-ai/dsh-evolution/runtime) first')
  }
  return host as RuntimeHost
}

/** Optional-service read: a missing/throwing Cordis seat counts as absent, never as a fatal row error. */
export function safeGet(ctx: RowContext): (name: string) => unknown {
  return (key: string): unknown => { try { return ctx.get(key) } catch { return undefined } }
}

/** Single whitelist reader factory: wrap the already-built ConfigPort (never liveConfigPort(config)); active probe is lazy. */
export function createWhitelistReader(ctx: RowContext, port: ConfigPort): WhitelistReader {
  const get = safeGet(ctx)
  return {
    get: <T>(key: string): T => port.get<T>(key),
    isReviewActive: () => get('evolutionReview') !== undefined,
  }
}

/** Read the whitelist snapshot through the single factory (rows entry points). */
export function readWhitelistFrom(ctx: RowContext, port: ConfigPort): WhitelistSnapshot {
  return readWhitelist(createWhitelistReader(ctx, port))
}

/** Review-channel predicate: the review row's live mark when mounted, else the legacy `review:` actor convention. */
export function reviewSessionProbe(get: (name: string) => unknown): (sessionId: string) => boolean {
  return (sessionId: string): boolean => {
    try {
      const review = get('evolutionReview') as { isReviewSession?: (id: string) => unknown } | undefined
      if (typeof review?.isReviewSession === 'function') return review.isReviewSession(sessionId) === true
    } catch {
      // fall through to the actor-id convention
    }
    return sessionId.startsWith('review:')
  }
}

/** DomainHost view of the runtime host (the domain services take HomeKernel + ConfigPort + ports). */
export function domainHost(host: RuntimeHost): DomainHost {
  return { home: host.home, paths: host.paths, config: host.config, confirm: host.confirm, now: host.now, diagnostics: host.diagnostics }
}

interface EntryLike {
  options?: { id?: unknown; config?: unknown }
}

function entriesOf(configEditor: unknown): EntryLike[] {
  const source = configEditor as { entries?: () => unknown } | null | undefined
  if (source === null || source === undefined || typeof source.entries !== 'function') return []
  const raw = source.entries()
  return Array.isArray(raw) ? (raw as EntryLike[]) : []
}

function nested(config: unknown, parts: readonly string[]): unknown {
  let current: unknown = config
  for (const part of parts) {
    if (typeof current !== 'object' || current === null || !Object.hasOwn(current, part)) return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

/**
 * Live ConfigPort over `configEditor.entries()` (V1 value source): a dotted key is `<rowId>.<field...>`
 * read from that row's live raw config. Domain services read namespaced keys (`memory.memoryChars`,
 * `skills.modelInvocable`, `review.analyzers.threat.enabled`, ...), so every row shares this one port.
 */
export function liveConfigPort(configEditor: unknown): ConfigPort {
  return {
    get<T>(key: string): T {
      const parts = key.split('.')
      const row = parts.shift()
      if (row === undefined) return nested(undefined, parts) as T
      const entry = entriesOf(configEditor).find((item) => item?.options?.id === row)
      return nested(entry?.options?.config, parts) as T
    },
    snapshot(): DomainConfigSnapshot {
      const out: Record<string, unknown> = {}
      for (const entry of entriesOf(configEditor)) {
        const id = entry?.options?.id
        if (typeof id === 'string' && entry.options?.config !== undefined) out[id] = entry.options.config
      }
      return out
    },
  }
}

/**
 * Confirmation port used until the G3 platform adapter binds `userQuestions.ask`: returns
 * `unavailable`, which the existing confirm semantics treat as "proceed + CONFIRM_UNAVAILABLE warning"
 * (never a silent skip and never a fake confirmation).
 */
export const unavailableConfirmPort: ConfirmPort = { ask: async () => 'unavailable' }

/**
 * Register one model tool without letting a platform registration error vanish (Round 11 P1
 * follow-up). 0.3.0-rc.5 `tools.register` validates output schemas and throws on an unsupported shape;
 * calling it inside `scope.effect` swallowed the throw and the tool silently disappeared from the
 * catalog. This helper calls register directly, records `tool.register-failed` into diagnostics on
 * error (visible in doctor/diagnostics), and only attaches the returned disposer to the scope.
 */
export interface ToolRegisterScope { effect?(execute: () => (() => void) | void): unknown }

/**
 * Model-facing text for a family typed error. 0.3.0-rc.5 `toolErrorResult` renders only `error.message`,
 * and its `errorInfo` recognizes only platform `HarnessError`s; a family `EvolutionError` whose
 * default message is the bare code would hide `params` (`reason`, `field`, `limit`, `skillId`, …)
 * from the model, which then cannot self-correct (and the session log loses the reason).
 * Keep the code first, then any human message, then primitive params.
 */
export function modelToolErrorText(error: { code: string; message: string; params?: Record<string, unknown> }): string {
  const code = error.code
  const message = typeof error.message === 'string' ? error.message.trim() : ''
  const human = message !== '' && message !== code ? message : ''
  const parts: string[] = []
  for (const [key, value] of Object.entries(error.params ?? {})) {
    if (typeof value === 'string') parts.push(`${key}=${value.replace(/\s+/g, ' ').slice(0, 120)}`)
    else if (typeof value === 'number' || typeof value === 'boolean') parts.push(`${key}=${String(value)}`)
  }
  return `[${code}]${human === '' ? '' : ` ${human}`}${parts.length === 0 ? '' : ` (${parts.join(', ')})`}`
}

/** Wrap a tool's `execute` so thrown EvolutionErrors expose code+params through the model-visible message. */
function wrapModelToolErrors<T>(tool: T): T {
  if (tool === null || typeof tool !== 'object') return tool
  const record = tool as { execute?: unknown }
  if (typeof record.execute !== 'function') return tool
  const original = record.execute as (...args: unknown[]) => unknown
  const wrapped = {
    ...(tool as Record<string, unknown>),
    execute: async (...args: unknown[]) => {
      try {
        return await original(...args)
      } catch (error) {
        if (isEvolutionError(error)) {
          const text = modelToolErrorText(error)
          if (text !== error.message) error.message = text
        }
        throw error
      }
    },
  }
  return wrapped as T
}

export function registerToolSafely<T>(scope: ToolRegisterScope, diagnostics: DiagnosticsSink | undefined, name: string, create: () => T, register: (tool: T) => (() => void) | void): void {
  let dispose: (() => void) | void
  try {
    dispose = register(wrapModelToolErrors(create()))
  } catch (err) {
    diagnostics?.record('rows', { code: 'tool.register-failed', detail: `${name}: ${err instanceof Error ? err.message : String(err)}` })
    return
  }
  if (typeof dispose === 'function') scope.effect?.(() => dispose)
}
