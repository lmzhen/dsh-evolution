/**
 * Domain ports (28 §1.3): read-only config, confirm, diagnostics, DomainHost.
 * Platform/rows construct an adapter at startup; domain never imports platform values.
 */
import type { HomeKernel } from '../../kernel/home.ts'
import type { HomePaths } from '../../shared/paths.ts'
import type { ConfirmPort } from './confirm.ts'

export type DomainConfigSnapshot = Readonly<Record<string, unknown>>

export interface ConfigPort {
  /** Effective config value for a dotted key (e.g. 'curator.protectedSkillNames'); caller-supplied defaults apply. */
  get<T>(key: string): T
  /** Consistent snapshot for one operation (never cached across operations). */
  snapshot(): DomainConfigSnapshot
}

export interface DiagnosticsEntry { area: string; code: string; detail?: string; at: number; count: number }
export interface DiagnosticsSink {
  record(area: 'provider' | 'sync' | 'search' | 'memory' | 'history' | 'threat' | 'confirm' | 'policy' | string, event: { code: string; detail?: string; at?: number }): void
  snapshot(): ReadonlyArray<DiagnosticsEntry>
}
export interface DomainHost {
  readonly home: HomeKernel
  readonly paths: HomePaths
  readonly config: ConfigPort
  readonly confirm: ConfirmPort
  readonly now: () => number
  readonly diagnostics: DiagnosticsSink
}

/** In-process bounded diagnostics (doctor only; never persisted, never a second state store). */
export class InMemoryDiagnostics implements DiagnosticsSink {
  readonly #entries = new Map<string, DiagnosticsEntry>()
  readonly #max: number
  readonly #now: () => number
  constructor(opts: { now?: () => number; max?: number } = {}) {
    this.#now = opts.now ?? (() => Date.now())
    this.#max = Math.max(1, opts.max ?? 200)
  }
  record(area: string, event: { code: string; detail?: string; at?: number }): void {
    const at = event.at ?? this.#now()
    const key = `${area}\u0000${event.code}\u0000${event.detail ?? ''}`
    const prev = this.#entries.get(key)
    if (prev) {
      prev.count += 1
      prev.at = at
      return
    }
    if (this.#entries.size >= this.#max) {
      const first = this.#entries.keys().next().value
      if (first !== undefined) this.#entries.delete(first)
    }
    this.#entries.set(key, { area, code: event.code, ...(event.detail !== undefined ? { detail: event.detail } : {}), at, count: 1 })
  }
  snapshot(): ReadonlyArray<DiagnosticsEntry> {
    return [...this.#entries.values()].sort((a, b) => b.at - a.at)
  }
}

/** Snapshot config adapter: dotted keys are looked up directly; `get` falls back to nested lookup. */
export function createConfigPort(values: Record<string, unknown>, opts: { defaults?: Record<string, unknown> } = {}): ConfigPort {
  const flatten = (source: Record<string, unknown>, prefix = ''): Record<string, unknown> => {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(source)) {
      const key = prefix ? `${prefix}.${k}` : k
      if (typeof v === 'object' && v !== null && !Array.isArray(v)) Object.assign(out, flatten(v as Record<string, unknown>, key))
      else out[key] = v
    }
    return out
  }
  const lookup = (source: Record<string, unknown>, key: string): unknown => {
    if (Object.hasOwn(source, key)) return source[key]
    let cur: unknown = source
    for (const part of key.split('.')) {
      if (typeof cur !== 'object' || cur === null || !Object.hasOwn(cur, part)) return undefined
      cur = (cur as Record<string, unknown>)[part]
    }
    return cur
  }
  const snapshot: Record<string, unknown> = flatten(values)
  for (const [k, v] of Object.entries(opts.defaults ?? {})) {
    if (lookup(values, k) === undefined && !Object.hasOwn(snapshot, k)) snapshot[k] = v
  }
  const read = (key: string): unknown => {
    const own = lookup(values, key)
    return own !== undefined ? own : lookup(opts.defaults ?? {}, key)
  }
  return {
    get<T>(key: string): T {
      return read(key) as T
    },
    snapshot(): DomainConfigSnapshot {
      return { ...snapshot }
    },
  }
}

/** plan.meta.origin is the single origin channel (foreground|background_review|command|user|system|...). */
export function originOf(meta: unknown): string | undefined {
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) return undefined
  const origin = (meta as Record<string, unknown>).origin
  return typeof origin === 'string' ? origin : undefined
}

export function nowIso(now: () => number): string {
  return new Date(now()).toISOString()
}
