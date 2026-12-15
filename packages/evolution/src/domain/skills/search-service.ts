/**
 * SkillSearchService — the `skill_search` read model (28 §6.3; old `search.ts` /
 * `main-entry.ts:91-139`).
 *
 * Every query reads the publish rows from the DB, derives the view/catalog/policy
 * digests, and reuses a per-view MiniSearch index only while all four key parts
 * (`viewKey`, `viewCatalogDigest`, `policyDigest`, `discoveryMode`) are unchanged.
 * `mode:'on'` blocks skills attached by an active edge to a disabled domain via
 * the domain map artifact; a missing/unreadable map degrades to
 * modelInvocable-only filtering (no blocked domains) and never blocks search, and
 * an explicit `allowedSkillKeys` request is never overridden. `searchEnabled`
 * is a row registration switch (rows decides whether to register the tool); this
 * service stays constructible and answers queries when the row is present.
 *
 * Read-only: no DB/fs write, no home lock, no second state (the index cache is
 * process memory only; staleness is self-healing via the row digests).
 */
import MiniSearch, { type SearchResult } from 'minisearch'
import type { DomainHost } from '../policy/ports.ts'
import {
  DomainMapReadModel,
  mergeDomainPolicy,
  type DomainPolicyLayer,
} from './domain-map.ts'
import { ProviderRowsReader, type ProviderSkillRow } from './provider-rows.ts'
import {
  searchIndexKeyOf,
  viewCatalogDigestOf,
  viewKeyOf,
  type SkillSearchRow,
} from './search-identity.ts'

/** Tokenizer version; changing the algorithm requires rebuilding indexes. */
export const SKILL_SEARCH_TOKENIZER_VERSION = 'cjk-bigram-v1'
/** Fields indexed by skill search; no body/path. */
export const SKILL_SEARCH_FIELDS = ['name', 'description', 'whenToUse'] as const
/** Index schema version; bump when indexed fields/options change. */
export const SKILL_SEARCH_INDEX_SCHEMA_VERSION = 'skill-search-v1'
/** Query length cap: longer queries are refused with a degraded hint instead of blocking the loop. */
export const SKILL_SEARCH_MAX_QUERY_CHARS = 512
/** Result limit default and hard cap (old `clampLimit`: default 3, clamp 1–20). */
export const SKILL_SEARCH_DEFAULT_LIMIT = 3
export const SKILL_SEARCH_MAX_LIMIT = 20
/** Per-view index cache bound (old `SkillSearchCache({maxEntries: 32})`). */
export const SKILL_SEARCH_CACHE_MAX_ENTRIES = 32

const HINT_NO_CWD = 'Skill search is unavailable without a session working directory.'
const HINT_QUERY_TOO_LONG = `Search query is longer than ${SKILL_SEARCH_MAX_QUERY_CHARS} characters; narrow it before searching.`
const HINT_INDEX_UNAVAILABLE = 'Skill search index is unavailable. Use the full catalog or skill(name).'

/** CJK characters (Han/Hiragana/Katakana/Hangul) with letters/marks/digits. */
const CJK = String.raw`[[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}]&&[\p{L}\p{M}\p{N}]]`
const RUN = new RegExp(String.raw`${CJK}+|[[\p{L}\p{M}\p{N}]--${CJK}]+`, 'gv')
const CJK_START = new RegExp(String.raw`^${CJK}`, 'v')

/**
 * Split NFKC text into CJK overlapping bigrams plus tail, and other letter/number
 * runs (old `searchTerms`; parity with plugin-market search). Callers lowercase.
 * @param text - indexed or queried text.
 * @returns terms in text order.
 */
export function searchTerms(text: string): string[] {
  return [...text.normalize('NFKC').matchAll(RUN)].flatMap(([run]) => {
    if (!CJK_START.test(run)) return [run]
    const chars = Array.from(run)
    return [...chars.slice(1).map((char, position) => chars[position]! + char), chars.at(-1)!]
  })
}

function cjkStart(term: string): boolean {
  return CJK_START.test(term)
}

function clampLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || Number.isNaN(limit)) return SKILL_SEARCH_DEFAULT_LIMIT
  return Math.min(SKILL_SEARCH_MAX_LIMIT, Math.max(1, Math.trunc(limit)))
}

function summarizeNames(names: readonly string[]): string {
  const shown = names.slice(0, 8).join(',')
  return names.length > 8 ? `${shown}(+${names.length - 8})` : shown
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

/** One matched skill summary (`matchedBy` prefers name > whenToUse > description). */
export interface SkillSearchHit {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string | undefined
  readonly matchedBy: 'name' | 'whenToUse' | 'description'
}

/** Old `skill_search` response fields; optional fields are present only when true/needed. */
export interface SkillSearchResult {
  readonly results: SkillSearchHit[]
  readonly truncated: boolean
  readonly fallback?: boolean | undefined
  readonly stale?: boolean | undefined
  readonly degraded?: boolean | undefined
  readonly hint?: string | undefined
}

/** Search request: query plus optional result limit. */
export interface SkillSearchQuery {
  readonly query: string
  readonly limit?: number | undefined
}

/** View context for one search call (cwd + optional scope key; old `viewKeyOf`). */
export interface SkillSearchView {
  readonly cwd: string
  readonly scopeKey: string | null
}

/** Optional policy layer supplied by the caller/rows (object or a per-view resolver). */
export type DomainPolicySource =
  | DomainPolicyLayer
  | null
  | undefined
  | ((view: SkillSearchView) => DomainPolicyLayer | null | undefined)

/** Per-call options (cwd/scopeKey select the view; workspace/scope policy layers are optional). */
export interface SkillSearchRequestOptions {
  readonly cwd?: string | undefined
  readonly scopeKey?: string | null | undefined
  /** Explicit allow list; when present the service does not apply its own domain filter. */
  readonly allowedSkillKeys?: Iterable<string> | undefined
  readonly workspacePolicy?: DomainPolicySource
  readonly scopePolicy?: DomainPolicySource
}

/** Constructor options: injectable cache/rows/map and default workspace/scope policy layers. */
export interface SkillSearchServiceOptions {
  readonly cache?: SkillSearchCache | undefined
  readonly rows?: ProviderRowsReader | undefined
  readonly map?: DomainMapReadModel | undefined
  readonly workspacePolicy?: DomainPolicySource
  readonly scopePolicy?: DomainPolicySource
}

interface SearchDocument {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly whenToUse: string
}

function buildEngine(rows: readonly SkillSearchRow[]): MiniSearch<SearchDocument> {
  const engine = new MiniSearch<SearchDocument>({
    fields: [...SKILL_SEARCH_FIELDS],
    storeFields: [...SKILL_SEARCH_FIELDS],
    tokenize: searchTerms,
    processTerm: (term) => term.toLowerCase(),
    searchOptions: {
      boost: { name: 3, whenToUse: 2 },
      prefix: true,
      combineWith: 'AND',
      fuzzy: (term) => (term.length >= 4 && !cjkStart(term) ? 0.2 : false),
      maxFuzzy: 2,
    },
  })
  const seen = new Set<string>()
  const documents: SearchDocument[] = []
  for (const row of rows) {
    if (!row.modelInvocable || seen.has(row.skillKey)) continue
    seen.add(row.skillKey)
    documents.push({ id: row.skillKey, name: row.name, description: row.description, whenToUse: row.whenToUse ?? '' })
  }
  engine.addAll(documents)
  return engine
}

function toHit(hit: SearchResult): SkillSearchHit {
  const fields = new Set(Object.values(hit.match).flat())
  const whenToUse = hit.whenToUse
  return {
    name: String(hit.name),
    description: String(hit.description),
    ...(whenToUse === undefined || whenToUse === '' ? {} : { whenToUse: String(whenToUse) }),
    matchedBy: fields.has('name') ? 'name' : fields.has('whenToUse') ? 'whenToUse' : 'description',
  }
}

/** One per-view MiniSearch index; no global engine and no projection-only filtering. */
export class SkillSearchIndex {
  readonly viewKey: string
  readonly #engine: MiniSearch<SearchDocument>
  #staleState = false

  private constructor(viewKey: string, engine: MiniSearch<SearchDocument>) {
    this.viewKey = viewKey
    this.#engine = engine
  }

  /** @returns an index over every modelInvocable row in this view (deduped by skillKey). */
  static fromRows(viewKey: string, rows: readonly SkillSearchRow[]): SkillSearchIndex {
    return new SkillSearchIndex(viewKey, buildEngine(rows))
  }

  /** Whether this index was kept after a failed rebuild. */
  get stale(): boolean {
    return this.#staleState
  }

  /** Mark the current index stale before/after a failed rebuild. */
  markStale(): void {
    this.#staleState = true
  }

  /**
   * Search this index: AND first, then OR fallback when AND found nothing for a
   * multi-term query; `allowedSkillKeys` filters hits before the limit is applied.
   * @param query - query text + optional limit.
   * @param options - optional explicit allow list.
   * @returns hits, truncation and optional fallback/stale/degraded/hint.
   */
  async search(query: SkillSearchQuery, options: { readonly allowedSkillKeys?: ReadonlySet<string> } = {}): Promise<SkillSearchResult> {
    const limit = clampLimit(query.limit)
    if (query.query.length > SKILL_SEARCH_MAX_QUERY_CHARS) {
      return {
        results: [],
        truncated: false,
        ...(this.#staleState ? { stale: true } : {}),
        degraded: true,
        hint: HINT_QUERY_TOO_LONG,
      }
    }
    const terms = searchTerms(query.query)
    if (terms.length === 0) return { results: [], truncated: false, ...(this.#staleState ? { stale: true } : {}) }
    let fallback = false
    let hits = this.#engine.search(query.query, { combineWith: 'AND' })
    if (hits.length === 0 && terms.length > 1) {
      const relaxed = this.#engine.search(query.query, { combineWith: 'OR' })
      fallback = relaxed.length > 0
      hits = relaxed
    }
    const allowed = options.allowedSkillKeys
    const filtered = allowed === undefined ? hits : hits.filter((hit) => allowed.has(String(hit.id)))
    return {
      results: filtered.slice(0, limit).map(toHit),
      truncated: filtered.length > limit,
      ...(fallback ? { fallback: true } : {}),
      ...(this.#staleState ? { stale: true } : {}),
    }
  }
}

/** Inputs for a cached per-view index lookup. */
export interface SkillSearchCacheKey {
  readonly viewKey: string
  readonly viewCatalogDigest: string
  readonly policyDigest: string
  readonly discoveryMode: string
}

/** Cache bounds + optional index builder (tests inject a failing/counting builder). */
export interface SkillSearchCacheOptions {
  readonly maxEntries?: number | undefined
  readonly createIndex?: ((viewKey: string, rows: readonly SkillSearchRow[]) => SkillSearchIndex) | undefined
}

interface CacheEntry {
  readonly key: string
  readonly viewKey: string
  readonly index: SkillSearchIndex
}

/** Per-view cache keyed by `searchIndexKeyOf`; never shares one engine across views. */
export class SkillSearchCache {
  readonly #entries = new Map<string, CacheEntry>()
  readonly #maxEntries: number
  readonly #createIndex: (viewKey: string, rows: readonly SkillSearchRow[]) => SkillSearchIndex

  constructor(options: SkillSearchCacheOptions = {}) {
    const max = options.maxEntries
    this.#maxEntries = typeof max === 'number' && Number.isFinite(max) ? Math.max(1, Math.floor(max)) : SKILL_SEARCH_CACHE_MAX_ENTRIES
    this.#createIndex = options.createIndex ?? SkillSearchIndex.fromRows
  }

  /** @returns the current number of cached view indices (bounded by maxEntries). */
  get size(): number {
    return this.#entries.size
  }

  /**
   * Get or build one view index. A failed rebuild retains the previous index of
   * that view (most recent entry) and marks it stale; no previous index → undefined.
   * @param key - view identity inputs for `searchIndexKeyOf`.
   * @param rows - current publish rows for the view.
   * @returns index plus cache-level stale state, or undefined when none is available.
   */
  async get(key: SkillSearchCacheKey, rows: readonly SkillSearchRow[]): Promise<{ index: SkillSearchIndex; stale: boolean } | undefined> {
    const cacheKey = searchIndexKeyOf({
      viewKey: key.viewKey,
      viewCatalogDigest: key.viewCatalogDigest,
      policyDigest: key.policyDigest,
      tokenizerVersion: SKILL_SEARCH_TOKENIZER_VERSION,
      indexSchemaVersion: SKILL_SEARCH_INDEX_SCHEMA_VERSION,
      discoveryMode: key.discoveryMode,
    })
    const existing = this.#entries.get(cacheKey)
    if (existing !== undefined) {
      this.#entries.delete(cacheKey)
      this.#entries.set(cacheKey, existing)
      return { index: existing.index, stale: false }
    }
    try {
      const index = this.#createIndex(key.viewKey, rows)
      this.#entries.set(cacheKey, { key: cacheKey, viewKey: key.viewKey, index })
      while (this.#entries.size > this.#maxEntries) {
        const oldest = this.#entries.keys().next().value
        if (oldest === undefined) break
        this.#entries.delete(oldest)
      }
      return { index, stale: false }
    } catch {
      let previous: CacheEntry | undefined
      for (const entry of this.#entries.values()) if (entry.viewKey === key.viewKey) previous = entry
      if (previous === undefined) return undefined
      previous.index.markStale()
      return { index: previous.index, stale: true }
    }
  }

  /** Drop every cached view index. */
  clear(): void {
    this.#entries.clear()
  }
}

/**
 * `skill_search` read model (28 §6.3). Construct with the domain host; tests may
 * inject the cache/rows reader/map read model and default policy layers.
 */
export class SkillSearchService {
  readonly #host: DomainHost
  readonly #rows: ProviderRowsReader
  readonly #map: DomainMapReadModel
  readonly #cache: SkillSearchCache
  readonly #workspacePolicy: DomainPolicySource
  readonly #scopePolicy: DomainPolicySource

  constructor(host: DomainHost, options: SkillSearchServiceOptions = {}) {
    this.#host = host
    this.#rows = options.rows ?? new ProviderRowsReader(host)
    this.#map = options.map ?? new DomainMapReadModel(host.home, host.diagnostics)
    this.#cache = options.cache ?? new SkillSearchCache()
    this.#workspacePolicy = options.workspacePolicy
    this.#scopePolicy = options.scopePolicy
  }

  /**
   * Run one `skill_search` query. Empty query/no terms → empty results; missing
   * cwd → degraded hint; query > 512 chars → degraded hint; index read/build
   * failure → degraded hint (never a silent empty); otherwise results in old shape.
   * @param query - query text + optional limit (default 3, clamped 1–20).
   * @param options - cwd/scopeKey view, optional explicit allow list/policy layers.
   * @returns old-shape result `{results, truncated, fallback?, stale?, degraded?, hint?}`.
   */
  async search(query: SkillSearchQuery, options: SkillSearchRequestOptions = {}): Promise<SkillSearchResult> {
    const cwd = typeof options.cwd === 'string' ? options.cwd : ''
    if (cwd.trim() === '') return { results: [], truncated: false, degraded: true, hint: HINT_NO_CWD }
    const scopeKey = typeof options.scopeKey === 'string' && options.scopeKey !== '' ? options.scopeKey : null
    const view: SkillSearchView = { cwd, scopeKey }
    let read: { rows: readonly ProviderSkillRow[]; unreadable: readonly string[] }
    try {
      read = this.#rows.listRows()
    } catch (error) {
      this.#diag('search.read-failed', errorDetail(error))
      return { results: [], truncated: false, degraded: true, hint: HINT_INDEX_UNAVAILABLE }
    }
    if (read.unreadable.length > 0) this.#diag('search.unreadable', summarizeNames(read.unreadable))
    const rows = read.rows
    const viewKey = viewKeyOf(view)
    const viewCatalogDigest = viewCatalogDigestOf(viewKey, rows, read.unreadable.length === 0)
    const mode = this.#mode()
    const explicitAllowed = options.allowedSkillKeys === undefined ? undefined : new Set(options.allowedSkillKeys)
    const { policyDigest, allowedSkillKeys } = this.#domainFilter(mode, rows, view, options, explicitAllowed)
    try {
      const cached = await this.#cache.get({ viewKey, viewCatalogDigest, policyDigest, discoveryMode: mode }, rows)
      if (cached === undefined) {
        this.#diag('search.index-unavailable')
        return { results: [], truncated: false, degraded: true, hint: HINT_INDEX_UNAVAILABLE }
      }
      const result = await cached.index.search(query, allowedSkillKeys === undefined ? {} : { allowedSkillKeys })
      const stale = result.stale === true || cached.stale
      return { ...result, ...(stale ? { stale: true } : {}) }
    } catch (error) {
      this.#diag('search.failed', errorDetail(error))
      return { results: [], truncated: false, degraded: true, hint: HINT_INDEX_UNAVAILABLE }
    }
  }

  #mode(): 'off' | 'on' {
    return this.#host.config.get<unknown>('skill-search.mode') === 'on' ? 'on' : 'off'
  }

  #domainFilter(
    mode: 'off' | 'on',
    rows: readonly ProviderSkillRow[],
    view: SkillSearchView,
    options: SkillSearchRequestOptions,
    explicit: ReadonlySet<string> | undefined,
  ): { policyDigest: string; allowedSkillKeys: ReadonlySet<string> | undefined } {
    if (mode !== 'on') return { policyDigest: 'off', allowedSkillKeys: explicit }
    const globalLayer: DomainPolicyLayer = {
      mode: 'on',
      pinDomains: this.#configNames('skill-search.pinDomains'),
      disableDomains: this.#configNames('skill-search.disableDomains'),
    }
    const workspace = this.#policyLayer(options.workspacePolicy !== undefined ? options.workspacePolicy : this.#workspacePolicy, view)
    const scope = this.#policyLayer(options.scopePolicy !== undefined ? options.scopePolicy : this.#scopePolicy, view)
    const snapshot = this.#map.read()
    const known = snapshot === null ? undefined : new Set(snapshot.domains.map((node) => node.id))
    const effective = mergeDomainPolicy(globalLayer, workspace, scope, known)
    const policyDigest = effective.digest()
    if (explicit !== undefined) return { policyDigest, allowedSkillKeys: explicit }
    if (snapshot === null) return { policyDigest, allowedSkillKeys: undefined }
    const blocked = new Set<string>()
    for (const edge of snapshot.edges) {
      if (edge.status === 'active' && effective.disabled.has(edge.domainId)) blocked.add(edge.skillKey)
    }
    const allowed = new Set<string>()
    for (const row of rows) if (row.modelInvocable && !blocked.has(row.skillKey)) allowed.add(row.skillKey)
    return { policyDigest, allowedSkillKeys: allowed }
  }

  #configNames(key: string): string[] {
    const value = this.#host.config.get<unknown>(key)
    if (!Array.isArray(value)) return []
    return value.filter((item): item is string => typeof item === 'string' && item.length > 0)
  }

  #policyLayer(source: DomainPolicySource, view: SkillSearchView): DomainPolicyLayer | undefined {
    if (source === undefined || source === null) return undefined
    if (typeof source === 'function') {
      try {
        return source(view) ?? undefined
      } catch (error) {
        this.#diag('search.policy-invalid', errorDetail(error))
        return undefined
      }
    }
    return source
  }

  #diag(code: string, detail?: string): void {
    try {
      this.#host.diagnostics.record('search', { code, ...(detail === undefined ? {} : { detail }) })
    } catch {
      // Diagnostics never affect search.
    }
  }
}
