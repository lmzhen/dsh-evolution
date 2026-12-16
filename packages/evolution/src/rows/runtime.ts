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
import { DomainMapReadModel } from '../domain/skills/domain-map.ts'
import { FeedbackService } from '../domain/skills/feedback-service.ts'
import { HealthService } from '../domain/skills/health/health.ts'
import { GraphService, parseGraphNodeId, readMemoryIndex, renderGraphDirectory, type GraphNodeId, type LearningGraph } from '../domain/skills/learning-graph.ts'
import type { WriteOrigin } from '../domain/skills/plan-common.ts'
import { ReplayService } from '../domain/skills/replay.ts'
import { readSkillDoc } from '../domain/skills/skill-doc.ts'
import { SkillService } from '../domain/skills/skill-service.ts'
import { SkillWriteService, type SkillAction } from '../domain/skills/skill-write-service.ts'
import { UsageService } from '../domain/skills/usage-service.ts'
import { observeTxWrites, registerWriteHandlers } from '../domain/skills/write-policy.ts'
import { graphemeCount, truncateGraphemes } from '../domain/text-metrics.ts'
import { HomeKernel } from '../kernel/home.ts'
import type { Actor, TxPlan } from '../kernel/plan.ts'
import { registerCommands } from '../platform/commands.ts'
import { resolveHomeRoots, type ConfigEditorLike, type ProfileContextLike } from '../platform/home-paths.ts'
import { createPlatformLockPort } from '../platform/lock.ts'
import { registerEvolutionRoutes, type ApiDeps, type ReaderLike } from '../platform/routes.ts'
import { domainHost, liveConfigPort, unavailableConfirmPort, type RowContext, type RuntimeHost } from './row-kit.ts'

export const name = 'evolution-runtime'
/** configEditor guarantees profileContext (its own inject) before this row applies (V1). */
export const inject = ['configEditor']

/** `evolution` host plus a lazy lookup of the other rows' services (`ctx.get` at call time). */
export interface RuntimeHostWithServices extends RuntimeHost {
  readonly services: { get(name: string): unknown }
}

/** Old `displayBodyOf` semantics on the 1.0 codec: drop the frontmatter block and one leading blank line. */
function displayBody(text: string): string {
  const doc = readSkillDoc(text)
  return doc === null || doc.body.trim() === '' ? text : doc.body.replace(/^\s*\n/, '')
}

export async function apply(ctx: RowContext): Promise<void> {
  const configEditor = ctx.get('configEditor') as ConfigEditorLike | undefined
  const profileContext = ctx.get('profileContext') as ProfileContextLike | undefined
  const roots = await resolveHomeRoots({
    ...(configEditor === undefined ? {} : { configEditor }),
    ...(profileContext === undefined ? {} : { profileContext }),
  })
  const home = new HomeKernel({ paths: roots.paths, lock: createPlatformLockPort() })
  await home.open()
  const config = liveConfigPort(configEditor)
  const diagnostics = new InMemoryDiagnostics()
  try {
    registerWriteHandlers(home, { config, diagnostics })
    const now = () => Date.now()
    const history = new HistoryService(home)
    const host: RuntimeHostWithServices = { home, paths: roots.paths, config, diagnostics, confirm: unavailableConfirmPort, now, history, services: { get: (serviceName) => ctx.get(serviceName) } }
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
    const domainMap = new DomainMapReadModel(home, diagnostics)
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
      feedback: { aggregate: () => feedback.aggregate(), quality: (skillId) => feedback.quality(skillId) },
      health: { rows: () => health.rows() },
      write: {
        execute: (request) => write.execute({ args: { ...request.args, action: request.action as SkillAction }, actor: request.actor as Actor, origin: request.origin as WriteOrigin }),
        archive: { planRestore: (input) => write.archive.planRestore({ skillId: input.skillId, actor: input.actor as Actor, origin: input.origin as WriteOrigin }) },
      },
      graph: {
        readGraph: () => graph.readGraph(),
        renderDirectory: (value) => renderGraphDirectory(value as LearningGraph),
        node: (id) => graph.node(id),
        parseNodeId: (id) => parseGraphNodeId(id),
        memoryCheck: (parsed, entries) => readMemoryIndex(parsed as Extract<GraphNodeId, { kind: 'memory' }>, entries),
      },
      replay: { replay: () => replayService.replay() },
      domainMap: { read: () => domainMap.read() },
      services: { get: (serviceName) => ctx.get(serviceName) },
      text: { count: (text) => graphemeCount(text), truncate: (text, max) => truncateGraphemes(text, max, ''), displayBody },
      // `/evolution skills refresh`: explicit external sync of both roots (28 §6.2), then invalidate any
      // refresh hooks on resolved row services and emit the legacy family event for listeners.
      refreshSkills: async () => {
        const report = await home.syncExternal({ scope: 'all', mode: 'hash', waitMs: 15000 })
        for (const serviceName of ['evolutionSearch', 'evolutionSkills']) {
          const service = ctx.get(serviceName) as { refresh?: () => void; invalidate?: () => void } | undefined
          try { service?.refresh?.(); service?.invalidate?.() } catch { /* cache hooks are best-effort; the sync report is the result */ }
        }
        try { (ctx as unknown as { emit?: (event: string) => void }).emit?.('evolution/skills-refresh') } catch { /* no listener is required */ }
        return { imported: report.imported.length, deleted: report.deleted.length, issues: report.issues.length, rev: report.rev }
      },
      observeWrites: (actor, txId, at) => observeTxWrites(home, actor as Actor, txId, at),
      commands: [],
      routes: [],
    }
    registerCommands(ctx, deps)
    registerEvolutionRoutes(ctx, deps)
    ctx.effect?.(() => () => { void home.close() })
  } catch (error) {
    diagnostics.record('runtime', { code: 'runtime.apply-failed', detail: error instanceof Error ? error.message : String(error) })
    await home.close()
    throw error
  }
}
