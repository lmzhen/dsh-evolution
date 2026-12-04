import type { Context as CordisContext } from '@deepseek-ai/cordis'
import type { Context as HostContext } from '@deepseek-ai/cordis/src/context.ts'

type Context = CordisContext & HostContext
import { platformEvents, skillsPort, workingDirectoryPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { Agent } from '@deepseek-ai/dsh-evolution-platform/contract'

// platform-declaration anchor: this composition probes skills/workingDirectory/tools/evolutionIo; all are declared in core PLATFORM_SERVICE_PROBES.
import { authorityFrom, evolutionIoAdapter, type EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { newSkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import type { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import type { LlmTextService } from './domain-generation-llm.ts'
import type { DomainGenerationPort } from './domain-generation-service.ts'
import type { DomainMapSnapshot } from './domain-map.ts'
import type { DomainPolicyLayer } from './domain-policy.ts'
import { SkillIndex, type SkillIndexMarkerFacts, type SkillIndexQuery, type SkillIndexSource, type SkillIndexSourceSnapshot } from './skill-index.ts'
import { SkillSearchCache } from './search.ts'
import { registerSkillSearchTool } from './tool.ts'
import { resolveGenerationPort } from './generation-composition.ts'
import { skillKeyOf } from './identity.ts'
import { composeDiscoveryDomain, type DiscoveryDomainSeat } from './domain-composition.ts'

/** Main production config. */
export interface Config {
  readonly featureEpoch: string
  readonly mode?: 'off' | 'on' | undefined
  readonly searchEnabled?: boolean | undefined
  readonly domainMapPath?: string | undefined
  readonly projectionJournalPath?: string | undefined
  readonly viewSnapshotPath?: string | undefined
  readonly mapReferenceCwd?: string | undefined
  readonly mapReferenceScope?: string | undefined
  readonly generationProvider?: string | undefined
  readonly generationModel?: string | undefined
  readonly generationTimeoutMs?: number | undefined
  readonly generationMaxTokens?: number | undefined
  readonly generationAttempts?: number | undefined
  readonly maxCards?: number | undefined
  readonly tokenBudget?: number | undefined
  readonly pinDomains?: readonly string[] | undefined
  readonly disableDomains?: readonly string[] | undefined
  readonly staleAfterHours?: number | undefined
  readonly descriptionStaleAfterHours?: number | undefined
  readonly workspacePolicy?: DomainPolicyLayer | undefined
  readonly scopePolicy?: DomainPolicyLayer | undefined
  readonly workspacePolicyPath?: string | undefined
  readonly scopePolicyPath?: string | undefined
}

export const name = 'evolution-skill-discovery'
// G09/21-07: this static list IS the SEARCH face. The default bundles mount this row
// with `mode: off`, and that face only serves `skill_search`; it must not wait for the
// store row's activation answer or for generation. The generation/activation half
// lives in `domain-composition.ts` and is mounted below under its OWN static
// `inject = ['evolutionActivationReady']` wait, so `mode: on` still waits for the
// settled medium and `mode: off` no longer does. The old single static list required
// every service in both modes.
export const inject = ['skills', 'workingDirectory', 'tools', 'evolutionIo']

export class PlatformSource implements SkillIndexSource {
  private readonly ctx: Context
  private readonly library: SkillLibrary
  private markerCache: { readonly stamp: string; readonly facts: SkillIndexMarkerFacts } | undefined
  constructor(ctx: Context, library: SkillLibrary) { this.ctx = ctx; this.library = library }
  async snapshot(query: SkillIndexQuery): Promise<SkillIndexSourceSnapshot> {
    const skills = skillsPort(this.ctx)
    if (skills === undefined) throw new Error('evolution-skill-discovery: skills service is required for the catalog snapshot')
    const snapshot = await skills.snapshot({ cwd: query.cwd, ...query.scope === undefined ? {} : { scope: query.scope } })
    return { skills: snapshot.skills, complete: snapshot.complete }
  }
  async markerFacts(): Promise<SkillIndexMarkerFacts> {
    const names = (await this.library.treeNames()).slice().sort()
    const stamp = this.library.treeEpoch() + ':' + names.join('\0')
    if (this.markerCache?.stamp === stamp) return this.markerCache.facts
    const summaries = await this.library.list()
    const managed = new Set<string>()
    const protectedKeys = new Set<string>()
    const pinned = new Set<string>()
    for (const summary of summaries) {
      const key = skillKeyOf({ provider: 'dsh-evolution', source: 'user-dsh', name: summary.name })
      if (summary.managed) managed.add(key)
      if (summary.protectedBy !== null || summary.protectionUnknown) protectedKeys.add(key)
      if (summary.protectedBy === 'pinned') pinned.add(key)
    }
    const facts: SkillIndexMarkerFacts = { managed, protected: protectedKeys, pinned }
    this.markerCache = { stamp, facts }
    return facts
  }
}

function searchUnavailable() {
  return { results: [], truncated: false, degraded: true, hint: 'Skill search is unavailable without a session working directory.' }
}

/** `mode: on` before the domain face finished waiting for the store's activation answer. */
function searchWaitingForActivation() {
  return { results: [], truncated: false, degraded: true, hint: 'Skill search is waiting for the evolution state store to finish activation.' }
}

/** Apply the production discovery composition. */
export function apply(ctx: Context, config: Config): void {
  if (typeof config.featureEpoch !== 'string' || config.featureEpoch.length === 0) throw new Error('evolution-skill-discovery: featureEpoch is required')
  const mode: 'off' | 'on' = config.mode ?? 'off'
  // Resolve the generation port HERE, in the row's own apply: `mode: on` without an
  // llm must reject THIS mount (main-entry.spec "fails loud"), not surface later
  // inside the deferred activation wait.
  const generation: DomainGenerationPort | undefined = mode === 'off' ? undefined : resolveGenerationPort({
    mode,
    ...ctx.get('evolutionLlm') === undefined ? {} : { llm: ctx.get('evolutionLlm') as LlmTextService },
    provider: config.generationProvider ?? 'deepseek-official',
    model: config.generationModel ?? 'deepseek-flash',
    ...config.generationTimeoutMs === undefined ? {} : { timeoutMs: config.generationTimeoutMs },
    ...config.generationMaxTokens === undefined ? {} : { maxTokens: config.generationMaxTokens },
    ...config.generationAttempts === undefined ? {} : { attempts: config.generationAttempts },
  })
  const evolutionIo = (ctx as Context & { evolutionIo: { provider(): EvolutionIoLike } }).evolutionIo
  const io = evolutionIoAdapter(() => evolutionIo.provider())
  // Read-only construction: the search face lists the tree and reads marker files; it
  // never writes, so it does not bind the usage/suppressed sidecars (the store row owns
  // that medium and its activation answer). This is what keeps `mode: off` free of the
  // `evolutionActivationReady` wait.
  const library = newSkillLibrary({ config: {}, io, authority: authorityFrom({ origin: 'foreground' }) })
  const source = new PlatformSource(ctx, library)
  const index = new SkillIndex(source)
  const workingDirectory = workingDirectoryPort(ctx)
  if (workingDirectory === undefined) throw new Error('evolution-skill-discovery: workingDirectory service is required')
  const searchCache = new SkillSearchCache()
  // Fail open until the index proves it can serve: a session that never searches must not hide skills.
  let searchHealthy = false
  let domainSeat: DiscoveryDomainSeat | undefined
  const search = {
    async allowedSkillKeys(agent?: Agent | undefined, signal?: AbortSignal | undefined): Promise<ReadonlySet<string> | undefined> {
      if (mode === 'off' || agent === undefined) return undefined
      const seat = domainSeat
      // The domain face is still waiting out the store's activation answer; no policy
      // layers exist yet. Fail open, exactly like an unreadable map did before.
      if (seat === undefined) return undefined
      const cwd = await workingDirectory.ensure(agent, signal)
      const view = await index.read({ cwd, scopeKey: String(agent.id), scope: agent, signal })
      let snapshot: DomainMapSnapshot | undefined
      try { snapshot = await seat.map.read() } catch { return undefined }
      const known = new Set(snapshot.domains.map(node => node.id))
      const effective = (await seat.policyFor(cwd)).resolve(known)
      const blocked = new Set(snapshot.edges.filter(edge => edge.status === 'active' && effective.disabled.has(edge.domainId)).map(edge => edge.skillKey))
      return new Set(view.rows.filter(row => row.modelInvocable && !blocked.has(row.skillKey)).map(row => row.skillKey))
    },
    async search(query: { query: string; limit?: number | undefined }, options?: { readonly allowedSkillKeys?: ReadonlySet<string> | undefined }, agent?: Agent | undefined, signal?: AbortSignal | undefined) {
      if (agent === undefined) return searchUnavailable()
      const cwd = await workingDirectory.ensure(agent, signal)
      const view = await index.read({ cwd, scopeKey: String(agent.id), scope: agent, signal })
      let policyDigest = 'off'
      if (mode !== 'off') {
        const seat = domainSeat
        if (seat === undefined) { searchHealthy = false; return searchWaitingForActivation() }
        policyDigest = (await seat.policyFor(cwd)).digest()
      }
      const cached = await searchCache.get({ viewKey: view.viewKey, viewCatalogDigest: view.viewCatalogDigest, policyDigest, discoveryMode: mode }, view.rows)
      if (cached === undefined) { searchHealthy = false; return { results: [], truncated: false, degraded: true, hint: 'Skill search index is unavailable. Use the full catalog or skill(name).' } }
      searchHealthy = true
      const result = await cached.index.search(query, options)
      return result.stale || cached.stale ? { ...result, stale: true } : result
    },
  }
  if (config.searchEnabled !== false) ctx.effect(() => registerSkillSearchTool(ctx, search))
  platformEvents(ctx).on('evolution/skill-mutated', () => { searchCache.clear() })
  if (mode === 'off') return
  // GENERATION/ACTIVATION face: its own plugin with its own required-service wait. The
  // search face applies immediately; this child stays PENDING until the store row
  // provides the settled activation answer, then binds the domain medium (R-P1-1).
  ctx.plugin({
    name: 'evolution-skill-discovery/domain',
    inject: ['evolutionActivationReady'],
    apply(scope: Context) {
      domainSeat = composeDiscoveryDomain(scope, {
        config,
        mode,
        generation,
        source,
        index,
        io,
        searchHealthy: () => searchHealthy,
      })
    },
  })
}
