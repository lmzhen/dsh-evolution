import { join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import type { Context as CordisContext, Fiber } from '@deepseek-ai/cordis'
import type { Context as HostContext } from '@deepseek-ai/cordis/src/context.ts'

type Context = Omit<CordisContext, 'logger'> & HostContext
import { screen as engineScreen } from '@deepseek-ai/dsh-evolution-merge-engine'
import { createEngineScreening, createProcessEngineScreen, type EngineScreenPort } from './adapters/engine-screen.ts'
import { createEngineRunner, type EvolutionLlmLike } from './adapters/model-runner.ts'
import { resolveRetrievalCredentials } from './domain/retrieval-credentials.ts'
import { commandsPort, settingsPort, toolsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import { authorityFrom, createSubagentChannel, evolutionHome, evolutionIoAdapter, homeFenceFrom, liveHomeFence, liveStoreService, mergeIoIfV2, newRunRegistry, reportsSweepLockTarget, runStorePortIfV2, sweepReports, transactIo, type EvolutionIoLike, type PolicyStageFields } from '@deepseek-ai/dsh-evolution-core'
import { type SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { newSkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { registerHostRoutes } from '@deepseek-ai/dsh-evolution-platform/http-routes'
import { loadMergeState } from './state.ts'
import { pairLedger } from './domain/pair-ledger.ts'
import { legacyToV3 } from './domain/row-v3-bridge.ts'
import { readV4Readiness } from './domain/schema4.ts'
import { readMergeSnapshot } from './domain/merge-snapshot.ts'
import type { HistoryItem } from './domain/merge-snapshot.ts'
import { readCommitReceipts } from './commit-receipt.ts'
import { readUndoReceipt } from './domain/undo-receipt.ts'
import { MergeUnitTransactions } from './unit-protocol.ts'
import { skillLibraryUnitBackend } from './skill-library-unit-backend.ts'
import { targetClaimUnitPort } from './unit-claim.ts'
import { resolveLimitsSnapshot } from './domain/merge-limits.ts'
import { resolveEngineInput } from './domain/engine-input.ts'
import { readReconcileReport, reconcileMergeState } from './domain/reconcile.ts'
import { readRunMeta, writeRunMeta } from './domain/run-coordinator.ts'
import { liveRowFactsOf } from './domain/live-facts.ts'
import { filterSelection } from './domain/selection-policy.ts'
import type { BodyRef } from './domain/merge-snapshot.ts'
import { cleanupStage } from './domain/stage-aggregate.ts'
import { buildDoctorView } from './surface/merge-view.ts'
import { mergeDoctorFact, type MergeDoctorFact } from './doctor.ts'
import { commandError, formatMergeError } from './domain/errors.ts'
import { resolveBody } from './surface/body.ts'
import { migrateMergeStateToV4 } from './domain/state-migrate.ts'
import { recoverCommitUnits } from './recovery-coordinator.ts'
import { pairKey, rowIdOf } from './contracts.ts'
import { makeMergeRoutes, type MergeRouteSource } from './merge-routes.ts'
import { createMergeCommand, runMergeCommand, type MergeCommandResult } from './merge-command.ts'
import { createMergeRuntime } from './runtime.ts'
import { createHostCapabilities } from './host-capabilities.ts'
import { resolveMergeParams } from './params.ts'
import { subagentChannelAdapter } from './adapters/channel.ts'
import { StageToolRegistry } from './stage-tool-registry.ts'
import type { StageToolContext } from './stage-tool.ts'
import { createMergeStageTool } from './merge-tool.ts'
import { supersedeMergeRuns } from './supersede.ts'
import type { SkillCard } from './skill-card.ts'

/**
 * One library read used by both the runtime card port and the read-time convergence
 * facts. Read-only: the snapshot/doctor consumers must never write.
 * @param skills - the mounted skill store.
 * @returns every live skill as a merge card (body + support files).
 */
async function readSkillCards(skills: SkillLibrary): Promise<readonly SkillCard[]> {
  const listed = await skills.list({ withContent: true })
  return await Promise.all(listed.map(async (item) => {
    const probe = await skills.listSupportFiles(item.name)
    const paths = probe.kind === 'present' ? probe.value : []
    const files = await Promise.all(paths.map(async path => ({ path, content: await skills.readSupportFile(item.name, path) ?? '' })))
    return { name: item.name, description: item.description, body: item.content ?? '', files, protectedBy: item.protectedBy, protectionUnknown: item.protectionUnknown, managed: item.managed }
  }))
}

/** E3 knobs are volatile (user layer); the E2 pair timeout is deployment-only. */
export const Config = z.object({
  mergeApproval: z.boolean().default(false).volatile(),
  mergeSkippedTtlDays: z.number().min(0).default(0).volatile(),
  mergeRunTimeoutMinutes: z.number().min(0).default(0).volatile(),
  mergePairTimeoutMinutes: z.number().min(1).default(15),
  mergeModelsRoot: z.string().default(''),
})

export interface MergePresentationScope {
  effect(run: () => () => void, label?: string): unknown
  settings?: { configure?: (presentation: { auto?: boolean }, owner?: unknown) => unknown }
}

export interface EngineModelConfig {
  readonly embedder_model: string
  readonly embedder_model_last: string
}

export function engineConfigFromRoot(configuredRoot?: string): EngineModelConfig | undefined {
  const root = configuredRoot?.trim() ?? ''
  if (root === '') return undefined
  // Only the two documented artifact directories belong to the user root.
  // models_dir would flip the engine to managed mode and demand the full
  // f32/f16/proj set, which the merge README/doctor do not promise.
  return {
    embedder_model: join(root, 'potion-multilingual-128M-int8'),
    embedder_model_last: join(root, 'potion-multilingual-128M-pca64-int8'),
  }
}

export interface MergePresentationContext {
  inject(names: string[], run: (scope: MergePresentationScope) => void): void
  readonly fiber?: Fiber
}

/** Suppress the platform auto form; the registry renders the merge card instead. */
export function configureMergePresentation(ctx: MergePresentationContext): void {
  ctx.inject(['settings'], (scope) => {
    const settings = settingsPort(scope as unknown as Context)
    if (settings?.configure === undefined || ctx.fiber === undefined) return
    const disposer = settings.configure({ auto: false }, ctx.fiber)
    if (typeof disposer === 'function') scope.effect(() => disposer as () => void, 'evolution-merge: settings presentation')
  })
}

export * from './contracts.ts'
export * from './skill-card.ts'
export * from './state.ts'
export * from './report.ts'
export * from './staging.ts'
export * from './staging-files.ts'
export * from './rules.ts'
export * from './commit-plan.ts'
export * from './stage-tool.ts'
export * from './stage-tool-registry.ts'
export * from './staged-tree.ts'
export * from './commit-assembly.ts'
export * from './commit-receipt.ts'
export * from './commit-execute.ts'
export * from './undo-merge.ts'
export * from './adapters/library.ts'
export * from './adapters/model-runner.ts'
export * from './adapters/channel.ts'
export * from './adapters/engine-screen.ts'
export * from './adapters/undo.ts'
export * from './run-shell.ts'
export * from './scan-run.ts'
export * from './pending-actions.ts'
export * from './scan-command.ts'
export * from './round2-outcome.ts'
export * from './approve-command.ts'
export * from './pair-command.ts'
export * from './resume-command.ts'
export * from './decision.ts'
export * from './prompts.ts'
export * from './channel-port.ts'
export * from './authoring-flow.ts'
export * from './merge-tool.ts'
export * from './commands.ts'
export * from './scan-ports.ts'
export * from './new-child-authoring.ts'
export * from './domain/authoring-manifest.ts'
export * from './domain/live-facts.ts'
export * from './status.ts'
export * from './skipped.ts'
export * from './read-commands.ts'
export * from './merge-routes.ts'
export * from './merge-command.ts'
export * from './params.ts'
export * from './doctor.ts'
export * from './supersede.ts'
export * from './runtime.ts'

/** Not-yet-mounted command face: three lines so a script can read code/hint/next. */
function formatUnreadyError(): string {
  return formatMergeError(commandError('merge', 'merge-not-ready', 'evolutionIo 尚未挂载', '等待插件加载完成后重试；运行 /evolution doctor 查看挂载状态'))
}

export const inject: string[] = []

export function apply(ctx: Context, rawConfig: Record<string, unknown> = {}): void {

  configureMergePresentation(ctx as unknown as MergePresentationContext)
  let mergeRun: ((rawInput: string, invocation?: { readonly agent?: unknown }) => Promise<MergeCommandResult>) | undefined
  let decide: ((request: { rowId: string; verb: 'approve' | 'reject'; sessionId: string }) => Promise<{ ok: boolean; message: string; code?: string; runId?: string }>) | undefined
  let source: MergeRouteSource | undefined
  let doctorFact: (() => Promise<MergeDoctorFact>) | undefined
  const mergeService = {
    async run(rawInput: string, invocation?: { readonly agent?: unknown }): Promise<MergeCommandResult> {
      return mergeRun === undefined ? { ok: false, text: formatUnreadyError() } : mergeRun(rawInput, invocation)
    },
    /** Global-doctor consumer: merges buildDoctorView over the shared snapshot with the reconcile report. */
    async doctorFact(): Promise<MergeDoctorFact> {
      if (doctorFact === undefined) return { status: 'unknown', detail: '合并服务尚未完成挂载', remedy: '稍后重新运行 /evolution doctor' }
      return await doctorFact()
    },
  }
  const mergeContext = ctx as unknown as { provide?: (name: string, value: unknown) => void }
  if (typeof mergeContext.provide === 'function') {
    ;(mergeContext as unknown as { provide(name: string, value: unknown): void }).provide('evolutionMerge', mergeService)
  }
  registerHostRoutes(ctx, audit => makeMergeRoutes({
    getSource: () => source,
    retrievalStatus: async () => {
      const credentials = await resolveRetrievalCredentials(ctx as unknown as { get(name: string): unknown })
      return { embedding: credentials.embedding !== undefined, ranker: credentials.ranker !== undefined }
    },
    decide: async (request, _audit) => {
      if (decide === undefined) return { ok: false, code: 'E-305', message: '合并服务尚未完成挂载' }
      return await decide(request)
    },
  }, audit))
  // R-P1-1: merge-state/reports/run-meta and the run store are bound here; the
  // settled activation answer must exist first or the legacy guard fails the
  // first merge write after a staged promotion.
  ctx.inject(['commands', 'evolutionIo', 'evolutionActivationReady'], (scope) => {
    const registry = scope.get('evolutionIo') as { provider(name?: string): EvolutionIoLike } | undefined
    if (registry === undefined) return
    const baseIo = evolutionIoAdapter(() => registry.provider())
    const home = evolutionHome()
    const homeFence = liveHomeFence(ctx as unknown as { get(name: string): unknown }, home)
    const io = mergeIoIfV2(ctx, baseIo, home, homeFence, liveStoreService(ctx)) ?? baseIo
    const ready = (async () => {
      const migration = await migrateMergeStateToV4(io, home, homeFence)
      if (!migration.ok) return migration
      const loaded = await loadMergeState(io, home)
      return { ok: true as const, schema: 3 as const, migrated: migration.migrated, state: { schemaVersion: 3 as const, rows: loaded.state.rows.map(legacyToV3).filter((row): row is NonNullable<typeof row> => row !== null) }, quarantine: [], report: null }
    })().catch(error => ({ ok: false as const, code: 'merge-state-migration-blocked' as const, message: error instanceof Error ? error.message : String(error) }))
    const runStore = runStorePortIfV2(ctx, io, home, homeFence)
    const runs = newRunRegistry({ io, home, ...(runStore === undefined ? {} : { store: runStore }), warn: (message) => { ctx.logger.warn(message) }, ...(homeFence === undefined ? {} : { fence: homeFence }) })
    ctx.effect(() => {
      const host = ctx as unknown as { on(name: string, listener: (event: { action?: string }) => void): () => void }
      if (typeof host.on !== 'function') return () => {}
      return host.on('evolution/skill-mutated', (event) => {
        if (event.action === 'restore') {
          // A corrupt run index now refuses the write (C6-05); that refusal must
          // not become an unhandled rejection inside an event listener.
          void supersedeMergeRuns(runs).catch(error => {
            ctx.logger.warn('evolution-merge: supersede after restore failed: ' + (error instanceof Error ? error.message : String(error)))
          })
        }
      })
    }, 'evolution-merge: restore supersede')
    const policySnapshot = (ctx as unknown as { get(name: string): unknown }).get('evolutionPolicy') as { get?(): PolicyStageFields } | undefined
    const limitsSnapshot = resolveLimitsSnapshot(policySnapshot?.get?.())
    const getPlatformWrite = (): boolean => {
      const hostApproval = (ctx as unknown as { get(name: string): unknown }).get('evolutionApproval') as { readonly platformWrite?: boolean } | undefined
      return typeof hostApproval?.platformWrite === 'boolean' ? hostApproval.platformWrite : (resolveMergeParams(rawConfig).platformWrite ?? false)
    }
    const getParams = () => ({ ...resolveMergeParams(rawConfig), limitsSnapshot, platformWrite: getPlatformWrite() })
    const skills = newSkillLibrary({
      io, ctx, authority: authorityFrom({ origin: 'subagent' }),
      limits: limitsSnapshot.skillLimits,
    })
    // One UnitTransaction for recovery and every authoring commit; runtime must not new its own.
    const unit = new MergeUnitTransactions({ io, home, backend: skillLibraryUnitBackend(skills), claim: targetClaimUnitPort(io, home, () => Date.now()), now: () => Date.now(), isActive: async runId => await runs.hasOwner(runId), serial: async task => await skills.runSerial(task), resolveFence: () => homeFenceFrom(ctx as unknown as { get(name: string): unknown }) })
    void ready.then(value => {
      if (!value.ok) { ctx.logger.warn('merge state is not ready: ' + value.code + ': ' + value.message); return }
        const cards = async () => await readSkillCards(skills)
      void (async () => {
        // NFR-05: load the shared run index BEFORE recovery. Recovery settles through the
        // registry's controlled orphan upgrade (settleRecovered), which is the only way a
        // committed unit can turn an orphan-stamped run back into succeeded.
        const loaded = await runs.load()
        if (!loaded.ok) ctx.logger.warn('merge run index: ' + (loaded.note ?? 'unreadable'))
        const activeRuns = new Set<string>()
        for (const record of runs.runs().filter(record => record.state === 'running')) {
          if (await runs.hasOwner(record.id)) activeRuns.add(record.id)
        }
        const reports = await recoverCommitUnits({ io, home, unit, now: () => Date.now(), isActive: (runId) => activeRuns.has(runId), runs })
        if (reports.length > 0) ctx.logger.info('merge unit recovery: ' + reports.map(report => report.runId + '/' + report.unitId + '=' + report.action).join(', '))
        const v4 = await readV4Readiness(io, home)
        if (v4.ok) {
          const cleanup = await cleanupStage(io, home, Date.now(), new Map(v4.state.rows.map(row => [row.id, { state: row.state }])))
          if (cleanup.expired.length > 0 || cleanup.removed.length > 0) ctx.logger.info('merge stage cleanup: ' + String(cleanup.expired.length) + ' expired, ' + String(cleanup.removed.length) + ' removed, ' + String(cleanup.orphans.length) + ' orphan(s)') 
          if (cleanup.failures.length > 0) ctx.logger.warn('merge stage cleanup failed for ' + String(cleanup.failures.length) + ' path(s): ' + cleanup.failures.map(item => item.path + '=' + item.message).join('; '))
          // Reconcile is the one row-state convergence writer; startup simply invokes it.
          // A live library is only supplied when it is non-empty (an empty/unreadable list
          // must never authorize source-gone removal).
          const pending = v4.state.rows.some(row => row.state === 'pending')
          const library = pending ? await cards().catch(() => []) : []
          const live = library.length === 0 ? undefined : liveRowFactsOf(library)
          const reconciled = await reconcileMergeState({ io, home, now: () => Date.now(), ttlDays: getParams().mergeSkippedTtlDays, ...(live === undefined ? {} : { live }) })
          if (reconciled.actions.length > 0) ctx.logger?.info?.('merge reconcile: ' + String(reconciled.actions.length) + ' action(s)')
          await transactIo(io, reportsSweepLockTarget(), async () => {
            await sweepReports({ io, dir: join(home, 'reports'), buckets: [{ prefix: 'merge-', keep: 20 }], owner: 'evolution-merge', warn: message => ctx.logger.warn(message) })
            return null
          })
        }
      })().catch((error: unknown) => { ctx.logger.warn('merge recovery failed: ' + (error instanceof Error ? error.message : String(error))) })
    }).catch((error: unknown) => { ctx.logger.warn('merge state readiness failed: ' + (error instanceof Error ? error.message : String(error))) })
    const platformChannel = createSubagentChannel(ctx)
    const channel = subagentChannelAdapter(platformChannel)
    const hostCapabilities = createHostCapabilities(async () => {
      const state = await platformChannel.prepare({ kind: 'reviewer', allow: ['skill'] })
      return state.kind === 'unavailable' ? { code: 'E-323' as const, detail: state.reason } : undefined
    })
    const stage = new StageToolRegistry()
    const liveEngineConfig = (): Record<string, unknown> | undefined => {
      const engineInput = resolveEngineInput({ modelsRoot: getParams().mergeModelsRoot })
      const engineConfig = engineConfigFromRoot(engineInput.modelsRoot)
      if (engineConfig === undefined) return undefined
      return { ...engineConfig, judge: runner === undefined ? 'stub' : 'deepseek', ...(engineInput.maxTokens === 0 ? {} : { maxTokens: engineInput.maxTokens }), ...(engineInput.timeoutMs === 0 ? {} : { timeoutMs: engineInput.timeoutMs }) }
    }
    const llm = (ctx as unknown as { get(name: string): unknown }).get('evolutionLlm') as EvolutionLlmLike | undefined
    // Through the one port table: no second, hand-written `agentDefaultModel`
    // shape in this package (API-4-01).
    const platform = (ctx as unknown as { get(name: string): unknown }).get('evolutionPlatform') as
      | { ports?: { agentDefaultModel?: { currentSelection(): { provider: string; model: string } | undefined } } }
      | undefined
    const defaultModel = platform?.ports?.agentDefaultModel
    const runner = llm === undefined || defaultModel === undefined
      ? undefined
      : createEngineRunner(llm, () => {
        const selection = defaultModel.currentSelection()
        // The seat existed at apply time but may report no selection later; fail
        // with a named error instead of dereferencing undefined (API-4-01).
        if (selection === undefined) throw new Error('agentDefaultModel has no current selection')
        return selection
      })
    const engineScreening = createEngineScreening({
      io,
      home,
      engine: { screen: createProcessEngineScreen(engineScreen as unknown as EngineScreenPort['screen']) },
      cfg: liveEngineConfig,
      credentials: async () => await resolveRetrievalCredentials(ctx as unknown as { get(name: string): unknown }),
      ...(runner === undefined ? {} : { runner }),
      async onSelection(selection, _runId, cards) {
        try {
        const byName = new Map(cards.map(card => [card.name, card]))
        const filtered = filterSelection(selection, name => byName.get(name)?.managed === true, name => { const card = byName.get(name); return card?.protectionUnknown === true || card?.protectedBy != null })
        const loaded = await loadMergeState(io, home)
        const at = new Date().toISOString()
        for (const skipped of filtered.skipped) {
          if (loaded.state.rows.some(row => row.pairKey === skipped.pairKey)) continue
          const key = pairKey(skipped.a, skipped.b)
          await pairLedger(io, home).transact(tx => tx.createSkipped({
            id: rowIdOf(key), pairKey: key, a: skipped.a, b: skipped.b, version: 0,
            createdAt: at, updatedAt: at, origin: 'agent',
            state: 'skipped', reason: skipped.reason ?? 'gate-keep', attempts: 0,
          }).ok)
        }
        } catch (error) {
          const meta = await readRunMeta(io, home, _runId)
          if (meta !== null) await writeRunMeta(io, home, { ...meta, degraded: true, updatedAt: new Date().toISOString() })
          ctx.logger.warn('merge selection reportOnly write failed (degraded): ' + (error instanceof Error ? error.message : String(error)))
        }
      },
    })
    source = {
      async snapshot() {
        const current = getParams()
        return await readMergeSnapshot({ io, home, runs: runs.runs('merge'), approval: current.mergeApproval, platformWrite: getPlatformWrite(), hostOnly: hostCapabilities.hostOnly, live: async () => liveRowFactsOf(await readSkillCards(skills)), history: async (): Promise<readonly HistoryItem[]> => {
          const items = new Map<string, HistoryItem>()
          const receipts = [...await readCommitReceipts(io, home)].sort((a, b) => a.at - b.at)
          const generationOf = new Map(receipts.map((receipt, index) => [receipt.runId, index + 1]))
          // A committed unit with an undo receipt is restored, not merged. The
          // history read model must follow the settlement receipt, not the
          // commit receipt alone (P2-09).
          const undoneUnits = new Set<string>()
          for (const receipt of receipts) {
            const undone = await readUndoReceipt(io, home, receipt.runId, receipt.pairKey ?? receipt.unitId)
            if (undone !== null) undoneUnits.add(receipt.unitId)
          }
          for (const receipt of receipts) {
            const undone = undoneUnits.has(receipt.unitId)
            for (const name of receipt.sources) {
              items.set(name, undone
                ? { name, kind: 'other', reason: '合并已撤销，源技能已恢复。', reasonCode: 'undone', lastVersion: 1, archivedAt: null, sourceRunId: receipt.runId, runId: receipt.runId, generation: generationOf.get(receipt.runId) ?? 1 }
                : { name, kind: 'merged', reason: '已合并进「' + receipt.target + '」，最后一版保留可查。', reasonCode: 'merged', lastVersion: 1, archivedAt: receipt.at, sourceRunId: receipt.runId, runId: receipt.runId, absorbedInto: receipt.target, generation: generationOf.get(receipt.runId) ?? 1 })
            }
          }
          const archived = await (skills as unknown as { archivedNames?: () => Promise<string[] | null> }).archivedNames?.() ?? []
          const reasonOf = (skills as unknown as { readArchiveReason?: (name: string) => Promise<string | null> }).readArchiveReason
          const archivedAtOf = (skills as unknown as { readArchivedAt?: (name: string) => Promise<number | null> }).readArchivedAt
          for (const name of archived) {
            if (items.has(name)) continue
            const rawReason = reasonOf === undefined ? null : await reasonOf.call(skills, name).catch(() => null)
            const lower = (rawReason ?? '').toLowerCase()
            const kind = lower.includes('split') ? 'split' as const : lower.includes('delet') || lower.includes('remove') ? 'deleted' as const : 'other' as const
            const archivedAt = archivedAtOf === undefined ? null : await archivedAtOf.call(skills, name).catch(() => null)
            items.set(name, { name, kind, reason: rawReason ?? '技能已归档，最后一版保留可查。', reasonCode: kind === 'other' ? 'archived' : kind, lastVersion: 1, archivedAt })
          }
          const out: HistoryItem[] = []
          for (const item of items.values()) {
            const versions = await skills.listVersions(item.name).catch(() => [])
            const lastVersion = versions.at(-1)?.v ?? item.lastVersion
            out.push({ ...item, lastVersion, generation: item.generation ?? lastVersion })
          }
          return out
        } })
      },
      async bodyRef(ref: BodyRef) { return await resolveBody(io, home, ref, async () => ref.side === 'archive' ? await skills.readArchived(ref.name) : await skills.read(ref.name)) },
    }
    doctorFact = async () => {
      const current = source
      if (current?.snapshot === undefined) return { status: 'unknown', detail: '合并快照来源尚未挂载', remedy: '稍后重新运行 /evolution doctor' }
      const view = buildDoctorView(await current.snapshot())
      return mergeDoctorFact(view, await readReconcileReport(io, home))
    }
    const commands = commandsPort(scope)
    if (commands === undefined) return
    const runtime = createMergeRuntime({
      io, home, registry: runs, skills, unit, now: () => Date.now(), getParams, getPlatformWrite,
      fence: homeFence,
      // Both are read per operation, not frozen at apply time (M2-13).
      model: () => defaultModel?.currentSelection()?.model,
      timeoutMinutes: () => getParams().mergeRunTimeoutMinutes,
      channel, parent: undefined, allow: ['merge_stage'],
      hostCapabilities,
      isBlocked: async (name) => {
        const curator = (ctx as unknown as { get(key: string): unknown }).get('evolutionCurator') as { isBlocked?: (name: string) => Promise<boolean> } | undefined
        return (await curator?.isBlocked?.(name)) === true
      },
      // C3: cross-face owner truth is the shared runs index + pid liveness, not this
      // process's foreign cache (which only refreshes on load()). hasOwner() re-reads.
      isOwnerActive: async (runId) => await runs.hasOwner(runId),
      async cards(signal) {
        if (signal.aborted) return []
        return await readSkillCards(skills)
      },
      screeningForRun: engineScreening,
      stage: {
        bind: (context: StageToolContext) => { stage.bind(context.childId, context) },
        unbind: (childId) => { stage.unbind(childId) },
      },
    })
    mergeRun = async (rawInput, invocation) => {
      const state = await ready
      // These verbs answer usefully on a blocked state; reconcile reports the block without writing.
      const allowedWhenBlocked = /(?:^|\s)(doctor|status|pending|skipped|report|runs|reconcile)(?:\s|$)/.test(rawInput)
      if (!state.ok && !allowedWhenBlocked) return { ok: false, text: formatMergeError(commandError('merge', state.code, state.message, '先修复合并状态（/evolution merge doctor），再重试')) }
      return runMergeCommand(runtime, rawInput, invocation)
    }
    const agents = (ctx as unknown as { get(name: string): unknown }).get('agents') as { get(id: string): unknown } | undefined
    decide = async ({ rowId, verb, sessionId }) => {
      const agent = agents?.get(sessionId)
      if (agent === undefined || agent === null) {
        return { ok: false, code: 'E-305', message: '当前会话没有可用的 Agent；请在会话打开时操作，或复制命令到 CLI 执行' }
      }
      const result = await mergeService.run('/evolution merge ' + verb + ' ' + rowId, { agent })
      return { ok: result.ok, message: result.text, ...(result.code === undefined ? {} : { code: result.code }) }
    }
    const command = createMergeCommand(runtime)
    if (command !== null) scope.effect(() => commands.register(command), 'evolution-merge: command')
    ctx.inject(['tools'], (toolScope) => {
      const tools = toolsPort(toolScope as unknown as Context)
      if (tools === undefined) return
      const tool = createMergeStageTool(io, home, exec => stage.resolve(exec), exec => stage.snapshot(exec))
      toolScope.effect(() => tools.register(tool as never), 'evolution-merge: merge_stage')
    })
    scope.effect(() => () => { runs.cancelAll(); runs.dispose() }, 'evolution-merge: runs')
  })
}

export { MergeUnitTransactions, unitEvidenceDigest, type UnitBackend, type UnitPlan } from './unit-protocol.ts'
export { skillLibraryUnitBackend } from './skill-library-unit-backend.ts'
