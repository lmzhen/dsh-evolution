/**
 * `skill-search` capability row (all-only): `SkillSearchService` read model + `skill_search`
 * tool (28 §6.3; old discovery `tool.ts`). Args `query` (required) + `limit` (integer;
 * default 3, clamped 1–20); `allowedSkillKeys` stays a caller-side service option, never
 * model input. Output is the old shape `{results, truncated, fallback?, stale?, degraded?,
 * hint?}` with the old render. No session / no working directory → `degraded:true` + hint
 * (cwd via soft-probed `workingDirectory.ensure(agent, signal)`); service failure degrades
 * with a hint. `skill-search.searchEnabled=false` → tool not registered (service stays).
 * Read-only: no DB/file write, no home lock.
 */
import { SkillSearchService, type SkillSearchResult } from '../domain/skills/search-service.ts'
import { EvolutionError } from '../shared/errors.ts'
import { domainHost, registerToolSafely, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-skill-search'
export const inject = ['evolution']

const SKILL_SEARCH_DESCRIPTION = 'Search skill summaries by name, description, or whenToUse when coverage is uncertain. Results are summaries, not bodies; a matching name can be loaded directly. Empty results are inconclusive; the full catalog remains available.'
const HINT_NO_CWD = 'Skill search is unavailable without a session working directory.'
const HINT_FAILED = 'Skill search failed. Use the full catalog or load an exact skill by name with skill(name).'

const SKILL_SEARCH_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: { query: { type: 'string', description: 'Search terms; CJK and ASCII are supported.' }, limit: { type: 'integer', description: 'Maximum results; defaults to 3, capped at 20.' } },
  required: ['query'],
}
const SKILL_SEARCH_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object', additionalProperties: false,
  properties: {
    results: { type: 'array', items: { type: 'object', additionalProperties: false, properties: { name: { type: 'string' }, description: { type: 'string' }, whenToUse: { type: 'string' }, matchedBy: { type: 'string' } }, required: ['name', 'description'] } },
    truncated: { type: 'boolean' }, fallback: { type: 'boolean' }, stale: { type: 'boolean' }, degraded: { type: 'boolean' }, hint: { type: 'string' },
  },
  required: ['results', 'truncated'],
}

interface ToolAgentLike { readonly id?: unknown; readonly session?: { readonly id?: unknown } }
/** Structural `ToolRunContext` subset this tool reads. */
export interface SkillSearchToolExec { readonly agent?: ToolAgentLike; readonly signal?: AbortSignal }
/** Canonical `skill_search` tool output (old shape; optional fields only when set). */
export interface SkillSearchToolOutput { results: Array<{ name: string; description: string; whenToUse?: string; matchedBy?: string }>; truncated: boolean; fallback?: boolean; stale?: boolean; degraded?: boolean; hint?: string }
interface RegisteredToolLike {
  name: string; description: string; parameters: Record<string, unknown>
  output: { schema: Record<string, unknown>; render(args: unknown, value: SkillSearchToolOutput): Array<{ type: 'text'; text: string }> }
  execute(args: unknown, exec: SkillSearchToolExec): Promise<SkillSearchToolOutput>
}
interface ToolRegistryLike { register(tool: RegisteredToolLike): () => void }
interface WorkingDirectoryLike { ensure?(agent: unknown, signal?: AbortSignal): Promise<string> | string }

/**
 * Validate `skill_search` args: `query` required string, `limit` integer when present;
 * extra fields ignored (`allowedSkillKeys` is not model-controllable).
 * @param raw - unvalidated model arguments.
 * @returns normalized `{query, limit?}`.
 */
export function validateSkillSearchArgs(raw: unknown): { query: string; limit?: number } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new EvolutionError('PLAN_INVALID', { reason: 'args-shape' })
  const args = raw as Record<string, unknown>
  if (args.query === undefined || args.query === null) throw new EvolutionError('PLAN_INVALID', { reason: 'args-missing', field: 'query' })
  if (typeof args.query !== 'string') throw new EvolutionError('PLAN_INVALID', { reason: 'args-type', field: 'query' })
  if (args.limit !== undefined && (typeof args.limit !== 'number' || !Number.isInteger(args.limit))) throw new EvolutionError('PLAN_INVALID', { reason: 'args-type', field: 'limit' })
  return { query: args.query, ...(args.limit === undefined ? {} : { limit: args.limit as number }) }
}

/** Map one service result onto the old tool shape (unset optional fields omitted). */
export function toSkillSearchOutput(result: SkillSearchResult): SkillSearchToolOutput {
  return {
    results: result.results.map((hit) => ({ name: hit.name, description: hit.description, ...(hit.whenToUse === undefined ? {} : { whenToUse: hit.whenToUse }), ...(hit.matchedBy === undefined ? {} : { matchedBy: hit.matchedBy }) })),
    truncated: result.truncated,
    ...(result.fallback === undefined ? {} : { fallback: result.fallback }), ...(result.stale === undefined ? {} : { stale: result.stale }),
    ...(result.degraded === undefined ? {} : { degraded: result.degraded }), ...(result.hint === undefined ? {} : { hint: result.hint }),
  }
}

/** Environment the tool factory reads (resolved per call). */
export interface SkillSearchToolOptions {
  readonly service: Pick<SkillSearchService, 'search'>
  readonly get: (name: string) => unknown
}

async function resolveCwd(get: (name: string) => unknown, agent: ToolAgentLike | undefined, signal: AbortSignal | undefined): Promise<string> {
  if (agent === undefined) return ''
  try {
    const workingDirectory = get('workingDirectory') as WorkingDirectoryLike | undefined
    if (workingDirectory === undefined || typeof workingDirectory.ensure !== 'function') return ''
    const cwd = await workingDirectory.ensure(agent, signal)
    return typeof cwd === 'string' ? cwd : ''
  } catch {
    return ''
  }
}

/**
 * Build the `skill_search` tool definition (plain structural rc.2 `ToolDefinition`).
 * @param options - search service + lazy `workingDirectory` accessor.
 * @returns a tool registrable with `ctx.tools.register()`.
 */
export function createSkillSearchTool(options: SkillSearchToolOptions): RegisteredToolLike {
  const { service, get } = options
  return {
    name: 'skill_search',
    description: SKILL_SEARCH_DESCRIPTION,
    parameters: SKILL_SEARCH_PARAMETERS,
    output: {
      schema: SKILL_SEARCH_OUTPUT_SCHEMA,
      render: (_args, value) => [{
        type: 'text',
        text: value.degraded === true
          ? 'Skill search is degraded: ' + (value.hint ?? 'use the full catalog or skill(name).')
          : 'Found ' + value.results.length + ' skill result(s)' + (value.fallback === true ? ' (OR fallback).' : '.') + (value.stale === true ? ' (stale index).' : '') + '\n'
            + value.results.map((result) => '- ' + result.name + ': ' + result.description + (result.whenToUse === undefined ? '' : ' | when: ' + result.whenToUse)).join('\n'),
      }],
    },
    async execute(rawArgs: unknown, exec: SkillSearchToolExec): Promise<SkillSearchToolOutput> {
      const { query, limit } = validateSkillSearchArgs(rawArgs)
      const agent = exec?.agent
      const cwd = await resolveCwd(get, agent, exec?.signal)
      if (agent === undefined || cwd.trim() === '') return { results: [], truncated: false, degraded: true, hint: HINT_NO_CWD }
      const scopeKey = typeof agent.id === 'string' && agent.id !== '' ? agent.id : typeof agent.session?.id === 'string' && agent.session.id !== '' ? agent.session.id : null
      try {
        const result = await service.search({ query, ...(limit === undefined ? {} : { limit }) }, { cwd, ...(scopeKey === null ? {} : { scopeKey }) })
        return toSkillSearchOutput(result)
      } catch {
        return { results: [], truncated: false, degraded: true, hint: HINT_FAILED }
      }
    },
  }
}

function safeGet(ctx: RowContext): (name: string) => unknown {
  return (key: string): unknown => {
    try {
      return ctx.get(key)
    } catch {
      return undefined
    }
  }
}

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const service = new SkillSearchService(domainHost(host))
  ctx.provide('evolutionSearch', service)
  if (host.config.get<unknown>('skill-search.searchEnabled') === false) return
  ctx.inject?.(['tools'], (scope) => {
    const tools = scope.get('tools') as ToolRegistryLike | undefined
    if (tools === undefined || typeof tools.register !== 'function') return
    registerToolSafely(scope, host.diagnostics, 'skill_search', () => createSkillSearchTool({ service, get: safeGet(ctx) }), (tool) => tools.register(tool))
  })
}
