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

/** Public Cordis Context surface used by rows (no Cordis import; see module doc). */
export interface RowContext {
  get(name: string): unknown
  provide(name: string, value: unknown): unknown
  effect?(execute: () => (() => void) | void): unknown
  inject?(deps: string[], callback: (scope: RowContext) => void): unknown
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
 * follow-up). rc.2 `tools.register` validates output schemas and throws on an unsupported shape;
 * calling it inside `scope.effect` swallowed the throw and the tool silently disappeared from the
 * catalog. This helper calls register directly, records `tool.register-failed` into diagnostics on
 * error (visible in doctor/diagnostics), and only attaches the returned disposer to the scope.
 */
export interface ToolRegisterScope { effect?(execute: () => (() => void) | void): unknown }
export function registerToolSafely<T>(scope: ToolRegisterScope, diagnostics: DiagnosticsSink | undefined, name: string, create: () => T, register: (tool: T) => (() => void) | void): void {
  let dispose: (() => void) | void
  try {
    dispose = register(create())
  } catch (err) {
    diagnostics?.record('rows', { code: 'tool.register-failed', detail: `${name}: ${err instanceof Error ? err.message : String(err)}` })
    return
  }
  if (typeof dispose === 'function') scope.effect?.(() => dispose)
}
