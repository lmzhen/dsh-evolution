import type { Context } from '@deepseek-ai/cordis'
import { optionalPort, commandsPort, platformEvents, workingDirectoryPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import { isAbsolute, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { evolutionRoot, isStoreV2Active, liveHomeFence, liveStoreService, type EvolutionIo, type EvolutionProjectionHistoryState } from '@deepseek-ai/dsh-evolution-core'
import { fileDiscoveryMedium, storeDiscoveryMedium } from './discovery-medium.ts'
import { DomainGenerationCoordinator } from './domain-generation-coordinator.ts'
import { DomainPolicyStore } from './domain-policy-store.ts'
import type { DomainPolicyLayer } from './domain-policy.ts'
import { DomainMapFileStore } from './domain-map-store.ts'
import { ProjectionJournal } from './projection-journal.ts'
import { ProjectionRuntime } from './projection-runtime.ts'
import { ViewSnapshotStore } from './view-snapshot-store.ts'
import { refreshAgedDescriptions } from './description-refresh.ts'
import { buildGenerationRequest } from './generation-composition.ts'
import { DOMAIN_GENERATION_PROMPT_VERSION, buildDomainGenerationPrompt } from './domain-generation-prompt.ts'
import type { DomainGenerationPort } from './domain-generation-service.ts'
import { installDiscoveryAwareness } from './awareness.ts'
import type { SkillIndex, SkillIndexSource } from './skill-index.ts'
import type { Config } from './main-entry.ts'

/**
 * G09/21-07: the GENERATION + ACTIVATION face of skill discovery, split out of the
 * search face.
 *
 * Why a separate face: the default bundles mount `evolution-skill-discovery` with
 * `mode: off`, where only `skill_search` is served. That face must not wait for the
 * store row's activation answer (or for generation), otherwise the closed row parks
 * every session on a service it never uses. This face is the half that DOES need the
 * answer: it picks the v2/legacy discovery medium from the settled activation (R-P1-1)
 * and it registers the projection listeners and the generation command. The search
 * face mounts it only for `mode: on`, under its own static
 * `inject = ['evolutionActivationReady']` wait.
 */
export interface DiscoveryDomainInput {
  readonly config: Config
  readonly mode: 'on'
  /** Resolved by the search face before mounting: `mode: on` without an llm throws there. */
  readonly generation: DomainGenerationPort | undefined
  readonly source: SkillIndexSource
  readonly index: SkillIndex
  readonly io: EvolutionIo
  readonly searchHealthy: () => boolean
}

/** The policy reads the search face needs once the domain face is active. */
export interface DiscoveryDomainSeat {
  readonly map: DomainMapFileStore
  policyFor(cwd: string): Promise<DomainPolicyStore>
}

/**
 * Compose the domain face. Runs only after the store row settled its activation answer;
 * all constructions below bind the discovery medium, so they must not run earlier.
 * @param ctx - the domain face's own plugin context (scoped to the activation wait).
 * @param input - the search face's shared index/source/io and the resolved generation port.
 * @returns the seat the search face consults for policy filtering.
 */
export function composeDiscoveryDomain(ctx: Context, input: DiscoveryDomainInput): DiscoveryDomainSeat {
  const { config, mode, generation, source, index, io } = input
  const workingDirectory = workingDirectoryPort(ctx)
  if (workingDirectory === undefined) throw new Error('evolution-skill-discovery: workingDirectory service is required')
  const root = evolutionRoot()
  const fence = liveHomeFence(ctx, join(root, 'evolution'))
  const domainMapPath = config.domainMapPath ?? join(root, 'evolution', 'domain-map.json')
  const projectionJournalPath = config.projectionJournalPath ?? join(root, 'evolution', 'projection-journal.json')
  const viewSnapshotPath = config.viewSnapshotPath ?? join(root, 'evolution', 'view-snapshots.json')
  // SYS-G4-R7: each discovery document takes its medium directly — the file pair
  // for a legacy home, the domain map/journal/snapshot domains under v2. No
  // path-mapping IO wrapper is built here any more.
  const v2 = isStoreV2Active(join(root, 'evolution'))
  const mediumFor = (domain: 'domainMap' | 'projectionJournal' | 'viewSnapshots', path: string) => v2
    ? storeDiscoveryMedium(liveStoreService(ctx), domain)
    : fileDiscoveryMedium(io, path)
  const map = new DomainMapFileStore(io, domainMapPath, undefined, fence, mediumFor('domainMap', domainMapPath))
  const descriptionStaleAfterHours = config.descriptionStaleAfterHours ?? 24 * 7
  const journal = new ProjectionJournal(io, projectionJournalPath, { fence, medium: mediumFor('projectionJournal', projectionJournalPath) })
  const snapshots = new ViewSnapshotStore(io, viewSnapshotPath, fence, 1024, mediumFor('viewSnapshots', viewSnapshotPath))
  const globalPolicy: DomainPolicyLayer = { mode, pinDomains: config.pinDomains, disableDomains: config.disableDomains }
  const policy = new DomainPolicyStore({ global: globalPolicy, ...config.workspacePolicy === undefined ? {} : { workspace: config.workspacePolicy }, ...config.scopePolicy === undefined ? {} : { scope: config.scopePolicy } })
  const readLayer = async (cwd: string, path: string | undefined): Promise<DomainPolicyLayer | undefined> => {
    if (path === undefined) return undefined
    try {
      const text = await io.readText(isAbsolute(path) ? path : resolve(cwd, path))
      return text === null ? undefined : JSON.parse(text) as DomainPolicyLayer
    } catch (error) {
      ctx.logger.warn('evolution-skill-discovery: policy layer unreadable: ' + (error instanceof Error ? error.message : String(error)))
      return undefined
    }
  }
  const policyFor = async (cwd: string): Promise<DomainPolicyStore> => {
    const workspace = await readLayer(cwd, config.workspacePolicyPath) ?? config.workspacePolicy
    const scope = await readLayer(cwd, config.scopePolicyPath) ?? config.scopePolicy
    return new DomainPolicyStore({ global: globalPolicy, ...workspace === undefined ? {} : { workspace }, ...scope === undefined ? {} : { scope } })
  }
  const runtime = new ProjectionRuntime({
    skillIndexSource: source, map, policy, policyFor, journal, workingDirectory,
    // Read at call time: the projections service may mount after this row (S1-08).
    history: agent => (optionalPort(ctx, 'evolutionProjections') as { history(session: unknown): EvolutionProjectionHistoryState | undefined } | undefined)?.history(agent.session),
    warn: message => { ctx.logger.warn(message) },
    featureEpoch: config.featureEpoch, codecVersion: '1', adapterVersion: '1', projectionSchemaVersion: '1', mode,
    ...config.maxCards === undefined ? {} : { maxCards: config.maxCards },
    ...config.tokenBudget === undefined ? {} : { tokenBudget: config.tokenBudget },
    searchAvailable: () => input.searchHealthy() && config.searchEnabled !== false,
    ...config.staleAfterHours === undefined ? {} : { staleAfterHours: config.staleAfterHours },
    descriptionStaleAfterHours,
    isFrozen: async agent => snapshots.isFrozen(String(agent.session.id), config.featureEpoch),
  })
  platformEvents(ctx).on('agent/created', async ({ agent, source: start }) => {
    try { installDiscoveryAwareness(agent.ctx, agent.session) } catch (error) { ctx.logger.warn('evolution-skill-discovery: awareness install failed: ' + (error instanceof Error ? error.message : String(error))) }
    if (start !== 'startup') return
    try {
      const cwd = await workingDirectory.ensure(agent)
      const view = await index.read({ cwd, scopeKey: String(agent.id), scope: agent })
      await snapshots.put({ sessionId: String(agent.session.id), viewKey: view.viewKey, cwd, viewCatalogDigest: view.viewCatalogDigest, mapVersion: '0', configDigest: 'production', featureEpoch: config.featureEpoch, createdAt: Date.now() })
      // ONE read/commit for the two description producers (P2-14): two calls
      // bumped mapVersion on every session start, even when only marking ran.
      const aged = await refreshAgedDescriptions(map, descriptionStaleAfterHours)
      if (aged.marked > 0) ctx.logger.info(`evolution-skill-discovery: marked ${aged.marked} aged domain descriptions stale`)
      if (aged.refreshed > 0) ctx.logger.info(`evolution-skill-discovery: refreshed ${aged.refreshed} stale domain descriptions`)
    } catch (error) {
      ctx.logger.warn('evolution-skill-discovery: initial view snapshot failed: ' + (error instanceof Error ? error.message : String(error)))
    }
  })
  platformEvents(ctx).on('agent/pre-step', async ({ agent, signal }, next) => {
    const decision = await next()
    try { return await runtime.project(agent, decision, signal) } catch (error) {
      ctx.logger.warn('evolution-skill-discovery: projection failed open: ' + (error instanceof Error ? error.message : String(error)))
      return decision
    }
  }, { prepend: true })
  const coordinator = generation === undefined ? undefined : new DomainGenerationCoordinator(map, generation)
  const commandRuntime = commandsPort(ctx)
  if (commandRuntime !== undefined) {
    ctx.effect(() => commandRuntime.register({
      name: 'skill-domain',
      description: 'Generate or inspect the skill domain map.',
      async handler({ rawInput, agent }) {
        const [action] = rawInput.trim().split(/\s+/)
        if (action === 'status') {
          const statusCwd = await workingDirectory.ensure(agent)
          const view = await index.read({ cwd: statusCwd, scopeKey: String(agent.id), scope: agent })
          const rows = view.rows.slice(0, 12).map(row => row.name + ' | provider=' + row.provider + ' source=' + row.source + ' managed=' + String(row.managed) + ' invocable=' + String(row.modelInvocable) + ' protected=' + String(row.protected) + ' pinned=' + String(row.pinned) + ' key=' + row.skillKey + ' hash=' + row.threeFieldHash)
          const state = await runtime.inspect(agent)
          const report = runtime.report(agent)
          return { kind: 'success' as const, text: 'discovery mode=' + mode + '; view=' + view.viewKey + '; phase=' + state.phase + ' map=' + state.map + ' search=' + state.search + ' policy=' + state.policy + ' last=' + report.action + (state.reasons.length === 0 ? '' : ' reasons=' + state.reasons.join(',')) + '\n' + rows.join('\n') }
        }
        if (action !== 'generate') return { kind: 'error' as const, text: 'Usage: /skill-domain status | generate' }
        if (coordinator === undefined) return { kind: 'error' as const, text: 'Generation is unavailable: no llm/generation port is mounted.' }
        if (config.mapReferenceCwd === undefined) return { kind: 'error' as const, text: 'No mapReferenceCwd configured; refusing to generate a global map from the caller view.' }
        const view = await index.read({ cwd: config.mapReferenceCwd, scopeKey: config.mapReferenceScope ?? String(agent.id), scope: agent })
        const request = buildGenerationRequest({ mapScope: 'global', sourceDigest: view.viewCatalogDigest, mapVersion: (await map.read()).mapVersion, rows: view.rows, prompt: buildDomainGenerationPrompt({ minDomains: 8, maxDomains: 8 }), promptVersion: DOMAIN_GENERATION_PROMPT_VERSION, model: config.generationModel ?? 'deepseek-flash', runId: randomUUID() })
        const result = await coordinator.ensure(request)
        return { kind: 'success' as const, text: `Domain map generated: ${result.domains.length} domains, mapVersion=${result.mapVersion}` }
      },
    }))
  }
  return { map, policyFor }
}
