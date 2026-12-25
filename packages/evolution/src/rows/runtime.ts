/**
 * Runtime entry row (all + host): resolves roots, opens the single HomeKernel, registers G1b write + history
 * handlers, builds the shared API deps from the real domain services, provides `evolution`, and registers the
 * platform commands + the two exact routes. No business logic; G3 row services resolve lazily via `ctx.get`
 * (absent → typed error). Assembly/registration failure is fail-closed (diagnostic, home closed, error rethrown).
 */
import { HistoryService } from '../domain/history.ts'
import { MemoryService } from '../domain/memory/memory-service.ts'
import type { MemoryOperation } from '../domain/memory/memory-model.ts'
import { InMemoryDiagnostics } from '../domain/policy/ports.ts'
import { FeedbackService } from '../domain/skills/feedback-service.ts'
import { HealthService } from '../domain/skills/health/health.ts'
import { GraphService, parseGraphNodeId, readMemoryIndex, renderGraphDirectory, type GraphNodeId, type LearningGraph } from '../domain/skills/learning-graph.ts'
import type { WriteOrigin } from '../domain/skills/plan-common.ts'
import { ReplayService } from '../domain/skills/replay.ts'
import { displayBodyText } from '../shared/frontmatter-locate.ts'
import { SkillService } from '../domain/skills/skill-service.ts'
import { SkillWriteService, type SkillAction } from '../domain/skills/skill-write-service.ts'
import { UsageService } from '../domain/skills/usage-service.ts'
import { observeTxWrites } from '../domain/skills/write-shared.ts'
import { graphemeCount, truncateGraphemes } from '../domain/text-metrics.ts'
import type { HomeKernel } from '../kernel/home.ts'
import type { Actor, TxPlan } from '../kernel/plan.ts'
import type { RunStore } from '../jobs/types.ts'
import { registerCommands } from '../platform/commands.ts'
import { runtimeConfig } from '../platform/config-schema.ts'
import { resolveHomeRoots, type ConfigEditorLike, type ProfileContextLike } from '../platform/home-paths.ts'
import { createNodeVaultIo } from '../platform/node-io.ts'
import { registerEvolutionRoutes, type ApiDeps, type ReaderLike } from '../platform/routes.ts'
import { attachModelPolicyGate, ATTACH_FAILED_MESSAGE } from '../platform/model-policy.ts'
import { readWhitelist } from '../domain/model-whitelist/snapshot.ts'
import { evaluateToolGate } from '../domain/model-whitelist/policy.ts'
import { currentReviewModel } from '../domain/review/context.ts'
import { readLastUsed, readRequestHeader } from '../domain/review/tool-context.ts'
import { openVaultMemoryHome } from '../jobs/vault-home.ts'
import { createWhitelistReader, domainHost, liveConfigPort, unavailableConfirmPort, type RowContext, type RuntimeHost } from './row-kit.ts'

export const name = 'evolution-runtime'
/** configEditor guarantees profileContext (its own inject) before this row applies (V1). */
export const inject = ['configEditor']
export { runtimeConfig as Config }

/** `evolution` host plus a lazy lookup of the other rows' services (`ctx.get` at call time). */
export interface RuntimeHostWithServices extends RuntimeHost {
  readonly services: { get(name: string): unknown }
}

export async function apply(ctx: RowContext): Promise<void> {
  const configEditor = ctx.get('configEditor') as ConfigEditorLike | undefined
  const profileContext = ctx.get('profileContext') as ProfileContextLike | undefined
  const roots = await resolveHomeRoots({
    ...(configEditor === undefined ? {} : { configEditor }),
    ...(profileContext === undefined ? {} : { profileContext }),
  })
  const config = liveConfigPort(configEditor)
  const commandsEnabled = config.get<boolean>('runtime.commands.enabled') !== false
  const diagnostics = new InMemoryDiagnostics()
  const home = await openVaultMemoryHome({
    root: roots.paths.homeDir,
    io: createNodeVaultIo(),
    heldRoot: `${roots.paths.homeDir}-held`,
    memoryRoot: roots.paths.memoryRoot,
    skillsRoot: roots.paths.skillsRoot,
    config,
    paths: roots.paths,
  }) as unknown as HomeKernel
  try {
    const now = () => Date.now()
    const history = new HistoryService(home)
    const vaultHome = home as unknown as { createJobRunStore?: () => RunStore }
    if (typeof vaultHome.createJobRunStore !== 'function') throw new Error('runtime home is missing the Job run store')
    const jobStore = vaultHome.createJobRunStore()
    const host: RuntimeHostWithServices = {
      home, paths: roots.paths, config, diagnostics, confirm: unavailableConfirmPort, now, history,
      jobStore,
      services: { get: (serviceName) => ctx.get(serviceName) },
    }
    try {
      attachModelPolicyGate(ctx, {
        evaluateToolGate: (call) => evaluateToolGate(readWhitelist(createWhitelistReader(ctx, config)), call),
        currentReviewModel,
        readLastUsed: (session) => readLastUsed((name) => ctx.get(name), session),
        readRequestHeader: (session) => readRequestHeader(session),
        recordDenial: (diagnostic) => { diagnostics.record('model-whitelist', { code: 'model-whitelist.tool-denied', detail: JSON.stringify(diagnostic) }) },
      })
    } catch (error) {
      try { diagnostics.record('model-whitelist', { code: 'model-whitelist.attach-failed', detail: error instanceof Error ? error.message : String(error) }) } catch { /* advisory */ }
      throw new Error(ATTACH_FAILED_MESSAGE, { cause: error })
    }
    ctx.provide('evolution', host)
    const domain = domainHost(host)
    // G1b services over the same kernel (stateless views). Rows may provide their own evolution* instances;
    // these are the fallbacks the op layer and CLI commands use when a row has not (or not yet) provided one.
    const skills = new SkillService(domain)
    const write = new SkillWriteService(domain)
    const memory = new MemoryService(home, { config, now })
    const usage = new UsageService(domain)
    const feedback = new FeedbackService(home, { config, now })
    const health = new HealthService(domain)
    const graph = new GraphService(domain)
    const replayService = new ReplayService(domain)
    const deps: ApiDeps = {
      now, config, diagnostics, skills, history,
      paths: { homeDir: roots.paths.homeDir, skillsRoot: roots.paths.skillsRoot, memoryRoot: roots.paths.memoryRoot },
      home: {
        read: (fn) => home.read((reader) => fn(reader as unknown as ReaderLike)),
        apply: (plan) => home.apply(plan as unknown as TxPlan),
        propose: (plan) => home.propose(plan as unknown as TxPlan),
        decide: (id, action, actor, opts) => home.decide(id, action, actor as Actor, opts),
        syncExternal: (opts) => home.syncExternal(opts),
        contentRevision: () => home.contentRevision(),
      },
      memory: {
        read: (target) => memory.read(target),
        write: (input) => memory.write({ target: input.target, operations: input.operations as unknown as MemoryOperation[], actor: input.actor as Actor, ...(input.origin === undefined ? {} : { origin: input.origin }), ...(input.requiresApproval === undefined ? {} : { requiresApproval: input.requiresApproval }) }),
      },
      usage: {
        allUsage: () => usage.allUsage(),
        usageObserved: () => usage.usageObserved(),
        usageOf: (skillId) => usage.usageOf(skillId),
        markRestored: async (skillId) => { await usage.markRestored(skillId, { actor: { type: 'user' } }) },
      },
      feedback: { aggregate: () => feedback.aggregate(), quality: (skillId) => feedback.quality(skillId), qualityRows: () => feedback.qualityRows() },
      health: { rows: () => health.rows(), assessHealth: () => health.assessHealth() },
      write: {
        execute: (request) => write.execute({ args: { ...request.args, action: request.action as SkillAction }, actor: request.actor as Actor, origin: request.origin as WriteOrigin }),
        restage: (request) => write.restage({
          args: { ...request.args, action: request.action as SkillAction }, actor: request.actor as Actor, origin: request.origin as WriteOrigin,
          ...(request.provenance === undefined ? {} : { provenance: request.provenance }),
          ...(request.restagedFrom === undefined ? {} : { restagedFrom: request.restagedFrom }),
        }),
        planRestructure: (input) => write.planRestructure({ actor: input.actor as Actor, origin: input.origin as WriteOrigin, name: input.name, moves: input.moves, ...(input.summary === undefined ? {} : { summary: input.summary }) }),
        archive: {
          planRestore: (input) => write.archive.planRestore({ skillId: input.skillId, actor: input.actor as Actor, origin: input.origin as WriteOrigin }),
          listArchived: () => write.archive.listArchived(),
          readArchived: (skillId) => write.archive.readArchived(skillId),
        },
      },
      graph: {
        readGraph: () => graph.readGraph(),
        renderDirectory: (value) => renderGraphDirectory(value as LearningGraph),
        node: (id) => graph.node(id),
        parseNodeId: (id) => parseGraphNodeId(id),
        memoryCheck: (parsed, entries) => readMemoryIndex(parsed as Extract<GraphNodeId, { kind: 'memory' }>, entries),
      },
      replay: { replay: () => replayService.replay() },
      services: { get: (serviceName) => ctx.get(serviceName) },
      text: { count: (text) => graphemeCount(text), truncate: (text, max) => truncateGraphemes(text, max, ''), displayBody: displayBodyText },
      // `/evolution skills refresh`: explicit external sync of both roots (28 §6.2); changes propagate
      // through the home revision/commit subscription, not through non-existent row refresh hooks.
      refreshSkills: async () => {
        const report = await home.syncExternal({ scope: 'all', mode: 'hash', waitMs: 15000 })
        return { imported: report.imported.length, deleted: report.deleted.length, issues: report.issues.length, rev: report.rev, ...(report.busy === true ? { busy: true } : {}) }
      },
      observeWrites: (actor, txId, at) => observeTxWrites(home, actor as Actor, txId, at),
      commands: [],
      routes: [],
    }
    if (commandsEnabled) registerCommands(ctx, deps)
    registerEvolutionRoutes(ctx, deps)
    ctx.effect?.(() => () => { void home.close() })
  } catch (error) {
    diagnostics.record('runtime', { code: 'runtime.apply-failed', detail: error instanceof Error ? error.message : String(error) })
    await home.close()
    throw error
  }
}
