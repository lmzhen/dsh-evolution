/**
 * Platform `SkillProvider` adapter for the `skills` row (28 §6.1/§6.2; old
 * `catalog/index.ts`). It maps the DB-backed domain rows onto the rc.2 platform
 * skill contract: `source:'user-dsh'`, `provider:'dsh-evolution'`, `rank:390`,
 * `locator:{name}`, `path`/`resourceBase`, `content` = body, and the resolved
 * `invocation` policy. The platform registry keeps owning the catalog, cache,
 * `skill` tool and `<available_skills>` injection; nothing is duplicated here.
 *
 * Layering: the structure gate forbids platform→domain/kernel imports, so the
 * publish filter, include/exclude, frontmatter invocation overrides, body read
 * and warn-once diagnostics live in the domain `ProviderRowsReader`, injected as
 * `deps.source`. `deps.sync` is the injected `HomeKernel.syncExternal` +
 * `contentRevision`; the contract types below are structural copies of rc.2
 * `@deepseek-ai/dsh-skill` (`SkillProvider`, `SkillCandidate`, `SkillDefinition`,
 * `SkillProviderObservation`, `SkillLookupOptions`, `SkillProviderControl`).
 *
 * Short syncs (`list`: fast/50ms; `get`: hash/150ms; `skipIfBusy:true`): busy,
 * sync issues or read failures never throw to the platform — the current DB
 * rows are returned with a `provider.busy` / `provider.sync-issue` /
 * `provider.scan-failed` diagnostic. `list` always returns the explicit
 * `{candidates, complete}` observation; `complete:false` when sync was
 * busy/partial/failed, rows were unreadable, or a row read failed (the platform
 * then does not cache the observation). `get` returns `undefined` when the skill
 * is absent, excluded, unreadable or unpublishable.
 */
import { LIMITS } from '../shared/limits.ts'

export const EVOLUTION_SKILL_PROVIDER = 'dsh-evolution'
export const EVOLUTION_SKILL_SOURCE = 'user-dsh'
/** Below the platform `skill-filesystem` `user-dsh` rank (400) so the family tree wins duplicates. */
export const EVOLUTION_SKILL_RANK = 390
/** Short-sync lock wait budget for `list` (stat fast path; 28 §6.2 / DCR-G1b-07). */
export const SKILL_PROVIDER_LIST_WAIT_MS = 50
/** Short-sync lock wait budget for `get` (forced hash; 28 §6.2 / DCR-G1b-07). */
export const SKILL_PROVIDER_GET_WAIT_MS = 150

const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

/* ---------------- rc.2 platform skill contract (structural) ---------------- */

/** Origin bucket for a skill contribution (rc.2 `SkillSource`; the family uses `user-dsh`). */
export type SkillSource = 'user-dsh' | (string & {})
/** Resolved model/user invocation controls (rc.2 `SkillInvocationPolicy`). */
export interface SkillInvocationPolicy {
  readonly modelInvocable: boolean
  readonly userInvocable: boolean
}
/** Relative-resource base (rc.2 `SkillResourceBase`; the family always publishes a directory). */
export interface SkillResourceBase {
  readonly kind: 'directory'
  readonly path: string
  readonly host?: string | undefined
}
/** Caller context for one lookup (rc.2 `SkillLookupOptions`). */
export interface SkillLookupOptions {
  readonly cwd?: string | undefined
  readonly host?: string | undefined
  readonly signal?: AbortSignal | undefined
}
/** Provider catalog entry (rc.2 `SkillCandidate`). */
export interface SkillProviderCandidate {
  readonly path?: string | undefined
  readonly name: string
  readonly description: string
  readonly whenToUse?: string | undefined
  readonly invocation: SkillInvocationPolicy
  readonly source: SkillSource
  readonly provider: string
  readonly resourceBase?: SkillResourceBase | undefined
  readonly rank: number
  readonly locator: unknown
}
/** Loaded skill body (rc.2 `SkillDefinition`). */
export interface SkillProviderDefinition {
  readonly path?: string | undefined
  readonly name: string
  readonly description: string
  readonly whenToUse?: string | undefined
  readonly invocation: SkillInvocationPolicy
  readonly source: SkillSource
  readonly provider: string
  readonly resourceBase?: SkillResourceBase | undefined
  readonly content: string
}
/** Provider observation (rc.2 `SkillProviderObservation`); `complete:false` disables platform caching. */
export interface SkillProviderObservation {
  readonly candidates: readonly SkillProviderCandidate[]
  readonly complete: boolean
}
/** Registration-scoped invalidation capability (rc.2 `SkillProviderControl`; `signal` is platform-owned). */
export interface SkillProviderControlPort {
  readonly invalidate: () => void
}
/** Provider interface (rc.2 `SkillProvider`, except `list` always returns an observation). */
export interface SkillProviderPort {
  readonly name: string
  readonly list: (options: SkillLookupOptions) => Promise<SkillProviderObservation>
  readonly get: (candidate: SkillProviderCandidate, options?: SkillLookupOptions) => Promise<SkillProviderDefinition | undefined>
}

/* ---------------- injected domain / kernel ports ---------------- */

/** Row fields the adapter maps onto candidates/definitions (domain `ProviderSkillRow` satisfies this). */
export interface ProviderSkillRowView {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string | undefined
  readonly invocation: SkillInvocationPolicy
  readonly path: string
  readonly resourceBasePath: string
}

/** Domain publish-row source (injected `ProviderRowsReader`; no frontmatter is parsed here). */
export interface SkillProviderRowsPort {
  knownSkillPaths(): string[]
  listRows(): { readonly rows: readonly ProviderSkillRowView[]; readonly unreadable: readonly string[] }
  readSkill(name: string): { readonly row: ProviderSkillRowView; readonly content: string } | null
}

/** `HomeKernel.syncExternal` subset used by the short syncs. */
export interface SkillProviderSyncOptions {
  paths: string[]
  mode: 'fast' | 'hash'
  waitMs: number
  skipIfBusy: boolean
  maxItems?: number
}
/** `SyncReport` subset consumed here. */
export interface SkillProviderSyncReport {
  readonly busy?: boolean | undefined
  readonly issues?: readonly { readonly path: string; readonly issue: string }[] | undefined
  readonly skipped?: readonly string[] | undefined
}
/** Injected sync port: `HomeKernel.syncExternal` + `HomeKernel.contentRevision`. */
export interface SkillProviderSyncPort {
  syncExternal(options: SkillProviderSyncOptions): Promise<SkillProviderSyncReport>
  contentRevision(): number
}
/** Diagnostics sink subset (`DiagnosticsSink` satisfies it). */
export interface SkillProviderDiagnostics {
  record(area: string, event: { code: string; detail?: string | undefined; at?: number | undefined }): void
}

/** Constructor deps: domain rows source + sync port + optional diagnostics. */
export interface SkillProviderDeps {
  readonly source: SkillProviderRowsPort
  readonly sync: SkillProviderSyncPort
  readonly diagnostics?: SkillProviderDiagnostics | undefined
}

function errorDetail(error: unknown): string {
  let raw: string
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code
    raw = typeof code === 'string' && code !== '' ? code : error.message
  } else {
    raw = String(error)
  }
  return raw.slice(0, 160)
}

interface SyncOutcome {
  readonly busy: boolean
  readonly issueCount: number
  readonly skipped: number
  readonly failed: boolean
}

function toCandidate(row: ProviderSkillRowView): SkillProviderCandidate {
  return {
    name: row.name,
    description: row.description,
    ...(row.whenToUse === undefined ? {} : { whenToUse: row.whenToUse }),
    invocation: { modelInvocable: row.invocation.modelInvocable, userInvocable: row.invocation.userInvocable },
    source: EVOLUTION_SKILL_SOURCE,
    provider: EVOLUTION_SKILL_PROVIDER,
    rank: EVOLUTION_SKILL_RANK,
    locator: { name: row.name },
    path: row.path,
    resourceBase: { kind: 'directory', path: row.resourceBasePath },
  }
}

/**
 * Provider adapter for the family skills tree; register it with
 * `ctx.skills.registerProvider((control) => { provider.attachControl(control); return provider })`.
 */
export class SkillProviderAdapter implements SkillProviderPort {
  readonly name = EVOLUTION_SKILL_PROVIDER
  readonly #source: SkillProviderRowsPort
  readonly #sync: SkillProviderSyncPort
  readonly #diagnostics: SkillProviderDiagnostics | undefined
  #control: SkillProviderControlPort | null = null
  #lastRev: number | null = null

  constructor(deps: SkillProviderDeps) {
    this.#source = deps.source
    this.#sync = deps.sync
    this.#diagnostics = deps.diagnostics
  }

  /**
   * Bind (or clear with null) the platform registration control used for
   * content-revision invalidation. Rows calls this inside `registerProvider`.
   * @param control - platform provider control or null.
   */
  attachControl(control: SkillProviderControlPort | null): void {
    this.#control = control
  }

  /**
   * List candidates for the current lookup: short-sync the known SKILL.md paths
   * (fast/50ms, skipIfBusy), then read the DB rows. Never throws for busy/failed
   * sync or unreadable rows: returns `{candidates, complete:false}` plus a
   * diagnostic when the observation is partial.
   * @param options - platform lookup options (`signal` aborts promptly).
   * @returns explicit observation, complete only when sync and row reads were full.
   */
  async list(options: SkillLookupOptions = {}): Promise<SkillProviderObservation> {
    options.signal?.throwIfAborted()
    this.#checkContentRevision()
    let complete = true
    let known: string[] = []
    let knownOk = true
    try {
      known = [...this.#source.knownSkillPaths()]
    } catch (error) {
      knownOk = false
      complete = false
      this.#diag('provider.scan-failed', `known-paths:${errorDetail(error)}`)
    }
    if (knownOk) {
      const sync = await this.#syncPaths(known, 'fast', SKILL_PROVIDER_LIST_WAIT_MS, 'list')
      if (sync.busy || sync.failed || sync.issueCount > 0 || sync.skipped > 0) complete = false
    }
    options.signal?.throwIfAborted()
    this.#checkContentRevision()
    let read: { readonly rows: readonly ProviderSkillRowView[]; readonly unreadable: readonly string[] }
    try {
      read = this.#source.listRows()
    } catch (error) {
      this.#diag('provider.scan-failed', errorDetail(error))
      return { candidates: [], complete: false }
    }
    if (read.unreadable.length > 0) {
      complete = false
      this.#diag('provider.scan-failed', `unreadable:${summarizeNames(read.unreadable)}`)
    }
    return { candidates: read.rows.map(toCandidate), complete }
  }

  /**
   * Load one skill: short-sync exactly `skills/<name>/SKILL.md` (forced hash,
   * 150ms, skipIfBusy), then read the DB row + body. Busy/failed sync falls back
   * to the current DB content with a diagnostic; absent/excluded/unreadable/
   * unpublishable skills return undefined.
   * @param candidate - a candidate previously returned by this provider.
   * @param options - platform lookup options (`signal` aborts promptly).
   * @returns the loaded definition or undefined.
   */
  async get(candidate: SkillProviderCandidate, options: SkillLookupOptions = {}): Promise<SkillProviderDefinition | undefined> {
    options.signal?.throwIfAborted()
    const name = typeof candidate?.name === 'string' ? candidate.name : ''
    if (!SKILL_NAME_RE.test(name)) return undefined
    this.#checkContentRevision()
    await this.#syncPaths([`skills/${name}/SKILL.md`], 'hash', SKILL_PROVIDER_GET_WAIT_MS, 'get')
    options.signal?.throwIfAborted()
    this.#checkContentRevision()
    let found: { readonly row: ProviderSkillRowView; readonly content: string } | null
    try {
      found = this.#source.readSkill(name)
    } catch (error) {
      this.#diag('provider.scan-failed', errorDetail(error))
      return undefined
    }
    if (found === null) return undefined
    const row = found.row
    return {
      name: row.name,
      description: row.description,
      ...(row.whenToUse === undefined ? {} : { whenToUse: row.whenToUse }),
      invocation: { modelInvocable: row.invocation.modelInvocable, userInvocable: row.invocation.userInvocable },
      source: EVOLUTION_SKILL_SOURCE,
      provider: EVOLUTION_SKILL_PROVIDER,
      resourceBase: { kind: 'directory', path: row.resourceBasePath },
      content: found.content,
      path: row.path,
    }
  }

  #syncPaths(paths: string[], mode: 'fast' | 'hash', waitMs: number, op: 'list' | 'get'): Promise<SyncOutcome> {
    return this.#sync.syncExternal({
      paths,
      mode,
      waitMs,
      skipIfBusy: true,
      maxItems: Math.min(paths.length, LIMITS.maxItemsPerSync),
    }).then((report) => {
      const issues = report.issues ?? []
      const skipped = report.skipped ?? []
      if (report.busy === true) {
        this.#diag('provider.busy', `${op}:waitMs=${waitMs}`)
        return { busy: true, issueCount: 0, skipped: 0, failed: false }
      }
      if (issues.length > 0) {
        const first = issues[0]!
        this.#diag('provider.sync-issue', `${op}:issues=${issues.length}:${first.path}:${first.issue}`)
      }
      if (skipped.length > 0) this.#diag('provider.sync-issue', `${op}:skipped=${skipped.length}`)
      return { busy: false, issueCount: issues.length, skipped: skipped.length, failed: false }
    }, (error: unknown) => {
      const detail = errorDetail(error)
      this.#diag('provider.sync-issue', `${op}:error=${detail}`)
      return { busy: false, issueCount: 0, skipped: 0, failed: true }
    })
  }

  /** Invalidate the platform catalog when content A revision moved since the last observation. */
  #checkContentRevision(): void {
    let rev: number
    try {
      rev = this.#sync.contentRevision()
    } catch (error) {
      this.#diag('provider.sync-issue', `content-rev:${errorDetail(error)}`)
      return
    }
    if (typeof rev !== 'number' || !Number.isFinite(rev)) return
    if (this.#lastRev !== null && rev !== this.#lastRev) this.#invalidateControl()
    this.#lastRev = rev
  }

  #invalidateControl(): void {
    if (this.#control === null) return
    try {
      this.#control.invalidate()
    } catch (error) {
      this.#diag('provider.sync-issue', `invalidate:${errorDetail(error)}`)
    }
  }

  #diag(code: string, detail?: string): void {
    try {
      this.#diagnostics?.record('provider', { code, ...(detail === undefined ? {} : { detail }) })
    } catch {
      // Diagnostics never affect serving.
    }
  }
}

function summarizeNames(names: readonly string[]): string {
  const shown = names.slice(0, 8).join(',')
  return names.length > 8 ? `${shown}(+${names.length - 8})` : shown
}

/** Create the platform skills provider adapter (rows wires the domain reader + HomeKernel sync). */
export function createSkillProvider(deps: SkillProviderDeps): SkillProviderAdapter {
  return new SkillProviderAdapter(deps)
}
