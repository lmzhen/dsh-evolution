/**
 * SkillSearchService — the `skill_search` read model (28 §6.3; old `search.ts` /
 * `main-entry.ts:91-139`).
 *
 * Every query reads the publish rows from the DB and builds a fresh in-memory
 * MiniSearch index for that call (small bounded catalog; no process cache).
 * DCR-12 retires the domain-map filter (no map producer); an explicit
 * `allowedSkillKeys` request still restricts the result. `searchEnabled` is a row
 * registration switch (rows decides whether to register the tool); this service
 * stays constructible and answers queries when the row is present.
 *
 * Read-only: no DB/fs write, no home lock, no second state.
 */
import MiniSearch, { type SearchResult } from 'minisearch'
import type { DomainHost } from '../policy/ports.ts'
import { ProviderRowsReader, type ProviderSkillRow } from './provider-rows.ts'
import type { SkillSearchRow } from './search-identity.ts'

/** Fields indexed by skill search; no body/path. */
export const SKILL_SEARCH_FIELDS = ['name', 'description', 'whenToUse'] as const
/** Query length cap: longer queries are refused with a degraded hint instead of blocking the loop. */
export const SKILL_SEARCH_MAX_QUERY_CHARS = 512
/** Result limit default and hard cap (old `clampLimit`: default 3, clamp 1–20). */
export const SKILL_SEARCH_DEFAULT_LIMIT = 3
export const SKILL_SEARCH_MAX_LIMIT = 20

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

/** Per-call options (cwd required; optional explicit allow list). */
export interface SkillSearchRequestOptions {
  readonly cwd?: string | undefined
  readonly allowedSkillKeys?: Iterable<string> | undefined
}

/** Constructor options: injectable rows reader. */
export interface SkillSearchServiceOptions {
  readonly rows?: ProviderRowsReader | undefined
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

function searchEngine(engine: MiniSearch<SearchDocument>, query: SkillSearchQuery, allowed: ReadonlySet<string> | undefined): SkillSearchResult {
  const limit = clampLimit(query.limit)
  if (query.query.length > SKILL_SEARCH_MAX_QUERY_CHARS) {
    return { results: [], truncated: false, degraded: true, hint: HINT_QUERY_TOO_LONG }
  }
  const terms = searchTerms(query.query)
  if (terms.length === 0) return { results: [], truncated: false }
  let fallback = false
  const visible = (hits: SearchResult[]): SearchResult[] => allowed === undefined ? hits : hits.filter((hit) => allowed.has(String(hit.id)))
  let filtered = visible(engine.search(query.query, { combineWith: 'AND' }))
  if (filtered.length === 0 && terms.length > 1) {
    const relaxed = visible(engine.search(query.query, { combineWith: 'OR' }))
    fallback = relaxed.length > 0
    filtered = relaxed
  }
  return {
    results: filtered.slice(0, limit).map(toHit),
    truncated: filtered.length > limit,
    ...(fallback ? { fallback: true } : {}),
  }
}

/**
 * `skill_search` read model (28 §6.3). Construct with the domain host; tests may
 * inject the rows reader.
 */
export class SkillSearchService {
  readonly #host: DomainHost
  readonly #rows: ProviderRowsReader

  constructor(host: DomainHost, options: SkillSearchServiceOptions = {}) {
    this.#host = host
    this.#rows = options.rows ?? new ProviderRowsReader(host)
  }

  /**
   * Run one `skill_search` query. Empty query/no terms → empty results; missing
   * cwd → degraded hint; query > 512 chars → degraded hint; index read/build
   * failure → degraded hint (never a silent empty); otherwise results in old shape.
   * @param query - query text + optional limit (default 3, clamped 1–20).
   * @param options - cwd view, optional explicit allow list/policy layers.
   * @returns old-shape result `{results, truncated, fallback?, stale?, degraded?, hint?}`.
   */
  async search(query: SkillSearchQuery, options: SkillSearchRequestOptions = {}): Promise<SkillSearchResult> {
    const cwd = typeof options.cwd === 'string' ? options.cwd : ''
    if (cwd.trim() === '') return { results: [], truncated: false, degraded: true, hint: HINT_NO_CWD }
    let read: { rows: readonly ProviderSkillRow[]; unreadable: readonly string[] }
    try {
      read = this.#rows.listRows()
    } catch (error) {
      this.#diag('search.read-failed', errorDetail(error))
      return { results: [], truncated: false, degraded: true, hint: HINT_INDEX_UNAVAILABLE }
    }
    if (read.unreadable.length > 0) this.#diag('search.unreadable', summarizeNames(read.unreadable))
    const rows = read.rows
    const explicitAllowed = options.allowedSkillKeys === undefined ? undefined : new Set(options.allowedSkillKeys)
    try {
      return searchEngine(buildEngine(rows), query, explicitAllowed)
    } catch (error) {
      this.#diag('search.failed', errorDetail(error))
      return { results: [], truncated: false, degraded: true, hint: HINT_INDEX_UNAVAILABLE }
    }
  }

  #diag(code: string, detail?: string): void {
    try {
      this.#host.diagnostics.record('search', { code, ...(detail === undefined ? {} : { detail }) })
    } catch {
      // Diagnostics never affect search.
    }
  }
}
