import { optionalPortFrom, settingsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
/**
 * Human commands for the evolution family: /evolution learn|pending|curator|restore|consolidate|skills refresh.
 * @module @deepseek-ai/dsh-evolution-commands
 */

// platform-declaration anchor: the optional platform seats this file probes (`settings`, `tools`,
// `hmr`, `skillUsage`) are declared by the platform, not by this family: settings by
// `packages/settings/settings/src/index.ts`, tools by `packages/core/tools/src/index.ts` and hmr
// by `vendor/hmr/src/index.ts`. The probes are capability checks — absence degrades a feature and
// `/evolution doctor` reports it.
import type { Context, Volatile } from '@deepseek-ai/cordis'
import { homeFenceFrom, isProcessAlive, isStoreV2Active, liveStoreService, newRunRegistry, createRunStorePort, evolutionHome, type EvolutionIo, type EvolutionErrorId, type RunRegistry } from '@deepseek-ai/dsh-evolution-core'
import { registerHostRoutes } from '@deepseek-ai/dsh-evolution-platform/http-routes'
import { assembleDoctorInputs } from './doctor-view.ts'
import { makeDiagnosticsRoutes } from './diagnostics-route.ts'
import z from '@deepseek-ai/schemastery'
import type { CommandInvocation, CommandResult, ContextFormed } from '@deepseek-ai/dsh-evolution-platform/contract'
import { effectiveSessionPolicy, type ApprovalContract } from '@deepseek-ai/dsh-evolution-approval'
import { commandsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
// 0.2.x replaced the shared `{ kind: 'plugin', plugin }` source with a merge-extensible
// map: each producer declares its own kind in its own module, and there is no shared
// catch-all plugin kind (llm/src/message.ts:103-115).
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'evolution-commands': { kind: 'evolution-commands' } & ContextFormed
  }
}
import { migrateFromContext, renderNamespaceMigration } from './migration.ts'
import { hostCommandText, hostErrorText, resolveHostLocale } from './host-locale.ts'
import type { HostCommandKey } from './generated/host-commands.ts'
import { renderHelpText, renderHint } from './registry.ts'
import { isParseFailure, parseSubcommand } from './parse.ts'
import { HOST_COMMAND_HANDLERS, type CommandConfigView, type CommandHandlerContext } from './host-commands/handlers.ts'
import { hostCommandDefForCommand } from './host-command-defs.ts'
import { assertSkillsRootAliasRetired, resolveRootConfig } from '@deepseek-ai/dsh-evolution-core/skills'

export const name = 'evolution-commands'

export interface Config {
  /** Skill-tree root for maintain/restructure; empty uses the default tree.
   * E-7 (v18): canonical key — the same `root` every other family row reads,
   * resolved through resolveSkillsRoot() so an empty/whitespace value falls
   * back to the default instead of a CWD-relative root. */
  root?: string | undefined
  /** V27 G2.4 (M-08): RETIRED alias of `root`. The field stays declared so the
   * loader can hand it to the load-time gate (which rejects it loudly) instead
   * of dropping it silently; the plugin never reads it as a root. */
  skillsRoot?: string | undefined
  /** Cooldown window for scan commands (ms) — misclick/rapid-trigger guard;
   * secondary calls inside the window are refused instead of spending another
   * model call. Default 30s (0.3.5). NOTE: the window starts AFTER a run settles
   * (0.19.0/S2: the run registry's newest terminal time) — it does NOT dedupe
   * in-flight runs; that refusal belongs to the registry's in-flight query, not
   * to this window (the old 130s ">= timeout" rationale was a comment bug).
   * Transient (per-process). */
  maintainCooldownMs?: number | undefined
  /** Subagent deadline for one maintenance scan (ms). Default 600s (0.3.10):
   * the real library's full audit (bodies + support files + judgment) needs
   * 4-8 min — the 13:38 successful run used --timeout 600000; the old 120s
   * default deadlined bare runs mid-analysis (14:37 run aborted at 119.94s). */
  maintainTimeoutMs?: number | undefined
  /** G2 (0.20.0): when a scan settles successfully, hand its report to the model
   * automatically (the same pointer+protocol injection `maintain handoff` performs).
   * Default false: the injection wakes a turn, which costs a model call.
   *
   * `.volatile()` (0.21.0, G3): the field carries a USER LAYER, so the loader hands the live
   * reference and the switch is read at every settle — a settings write turns it on or off without
   * a reload. A directly constructed plugin still passes a plain boolean (the schema's default is
   * the loader's face), so the reader accepts both. */
  maintainHandoffOnSettle?: boolean | Volatile<boolean> | undefined
  /** Threat-scan exemption labels for WRITE-path skill mutations (P2-18).
   * Threaded into the SkillLibrary this package constructs for `restructure`
   * (its only write path); the core-side constructor option carries the same
   * field name `threatExemptLabels` (P2-18 core batch — the field name is the
   * linkage contract, keep in sync). Default empty: strict-scan behavior is
   * unchanged; a deployment opts specific labels out explicitly. Read-only
   * paths (maintain / maintain --facts) never threat-scan, so this never
   * widens them. */
  threatExemptLabels?: string[] | undefined
}

// F1 (P2-18, v11): the family Config-schema convention — numeric config gets
// its `.min()` at the loader (the runtime clamp stays as the second layer for
// direct construction/NaN). The interface above stays as the static face.
export const Config = z.object({
  root: z.string().default(''),
  skillsRoot: z.string().default(''),
  maintainCooldownMs: z.number().min(0).default(30_000),
  maintainTimeoutMs: z.number().min(1).default(600_000),
  // `.volatile()` is what gives this field a USER LAYER (the platform's `volatileForm` projection
  // renders only volatile fields), so the registry's E3 row is a knob the operator can reach.
  maintainHandoffOnSettle: z.boolean().default(false).volatile(),
  threatExemptLabels: z.array(z.string()).default([]),
})

export function apply(ctx: Context, rawConfig: Config = {}): void {

  const config = rawConfig
  // E-7 (v18) → V27 G2.4 (M-08): one root key for the whole family. The
  // `skillsRoot` alias expired at 0.3.65; a config that still sets it fails the
  // load here instead of pointing at a root nobody reads.
  assertSkillsRootAliasRetired(rawConfig)
  const skillsRootValue = resolveRootConfig(rawConfig).root
  // 0.19.0 (S2): what is in flight, how a run ended and where its result lives
  // belong to core's run registry — ONE owner instead of three module globals
  // (lastMaintainAt / lastMaintainRunId / maintainInFlightSince), which also lost
  // every answer on a host restart. The registry is created with the io seam below
  // and cancelled with it: work this plugin started must not outlive the plugin.
  // G3 (0.21.0): this row now carries a user-writable field, so suppress the platform's own
  // auto-generated page for it — the family renders the card from the registry instead, and two
  // pages editing one row make a write on the wrong one look ignored. Probed, not assumed: a host
  // without the capability still loads.
  ctx.inject(['settings'], (scope) => {
    const settings = settingsPort(scope)
    if (settings?.configure === undefined) return
    const disposer = settings.configure({ auto: false }, ctx.fiber)
    if (typeof disposer === 'function') scope.effect(() => disposer as () => void, 'evolution-commands: settings presentation')
  })
  let runs: RunRegistry | undefined
  // R-P1-1: the run index medium (MVCC port vs. guarded legacy runs.json) is
  // decided here; wait for the store row's settled activation answer first.
  ctx.inject(['evolutionIo', 'evolutionActivationReady'], (ioCtx) => {
    const ioRegistry = ioCtx.get('evolutionIo') as { provider(name?: string): EvolutionIo } | undefined
    if (!ioRegistry) return
    const home = evolutionHome()
    const io = ioRegistry.provider()
    const storeService = liveStoreService(ioCtx)()
    if (isStoreV2Active(home) && storeService === undefined) throw new Error('run-registry: evolutionStore service is required while the v2 store is active')
    const store = storeService === undefined ? undefined : createRunStorePort(storeService)
    const registry = newRunRegistry({
      io,
      home,
      ...(store === undefined ? {} : { store }),
      warn: (message) => { ctx.logger.warn(message) },
      resolveFence: () => homeFenceFrom(ioCtx),
    })
    runs = registry
    void registry.load().then((loaded) => {
      // A run the previous process life left behind is reported, not hidden.
      if (!loaded.ok) ctx.logger.warn(`evolution-commands: the run index is not usable — ${loaded.note ?? hostCommandText(resolveHostLocale(ctx), 'common.reasonUnknown')}`)
      else if (loaded.note !== undefined) ctx.logger.warn(`evolution-commands: ${loaded.note}`)
    }).catch((error: unknown) => {
      ctx.logger.warn(`evolution-commands: could not read the run index (${error instanceof Error ? error.message : String(error)})`)
    })
    ioCtx.effect(() => () => {
      registry.cancelAll()
      registry.dispose()
      runs = undefined
    }, 'evolution-commands.run-registry')
  })
  /** G6/W8: the run-registry snapshot the diagnostics `runs` row reads (one owner: the registry). */
  const doctorRuns = (): { running: number; orphaned: number } => {
    try {
      const records = runs?.runs() ?? []
      const running = records.filter(record => (record as unknown as { state?: string }).state === 'running')
      // K1-02: an ACTIVE run owned by another plane (same DSH_HOME) is not an
      // orphan. Judge the recorded owner pid, not "running minus this process".
      const orphaned = running.filter(record => {
        const ownerPid = (record as unknown as { owner?: { pid?: unknown } }).owner?.pid
        const pid = typeof ownerPid === 'number' ? ownerPid : (record as unknown as { pid?: unknown }).pid
        return typeof pid !== 'number' || !isProcessAlive(pid)
      }).length
      return { running: running.length, orphaned }
    } catch {
      return { running: 0, orphaned: 0 }
    }
  }
  ctx.inject(['commands'], (commandCtx) => {
    // V27 G5.2: the platform's own `Context.commands` augmentation + its
    // `CommandDefinition` type are the contract here (previously a local
    // a `CommandRuntime`-shaped `{ register(definition: unknown) }` and a hand-written
    // `CommandInvocation`, which silenced every upstream shape change: adding a
    // required member to the definition or the invocation failed to compile
    // nowhere in this family). `@deepseek-ai/dsh-commands` is a declared peer,
    // so the types resolve through the same package the platform mounts.
    const commands = commandsPort(commandCtx)
    if (commands === undefined) return
    // M-11 (S6.2, E-29): bind the register disposer to the fiber — an unbound
    // registration survives reload/HMR and registers /evolution twice.
    // evolution-learning-graph is the aligned precedent
    // (commandCtx.effect(() => commands.register(...))).
    // v28 G0.3 (CMD-01): the definition is hoisted to a const so `handler` can
    // delegate to `run` — the wrapper is the ONE net for unexpected throws
    // (a corrupt state file's quarantine, a transient IO error) which used to
    // escape the async handler on every branch except maintain/preset. The
    // upstream dispatcher records such a throw as a bare command/done error
    // and rethrows; this surface's contract is a structured `{kind:'error'}`
    // with next-step guidance instead (doctor.ts already wraps the identical
    // `approval.list()` calls for the same reason).
    const commandBody = {
      run: async (invocation: CommandInvocation): Promise<CommandResult> => {
        // V24-12 (v24): collapse internal whitespace for DISPATCH. The grammar
        // matches are single-space exact forms (`pending --detail`, `skills
        // health`, `preset rows`, …), so a harmless double-space variant
        // (`pending  --detail`) used to miss every branch, fall through to
        // the help fallback, and return `kind:'success'` with the full help
        // text — indistinguishable from a real result (the exact failure
        // shape F-03 reported and P3-2 fixed for `maintain` only).
        // V25-08 (v25): the collapse applies to MATCHING ONLY — the
        // free-text branches (`learn <request>`, the quoted restructure
        // heading) read their arguments from `rawInputTrimmed` so the user's
        // original spacing reaches the prompt/disk untouched.
        // V27 G5.2: the platform's `CommandInvocation` declares `rawInput` as a
        // non-optional string (as the dispatcher always provides), so the
        // defensive `?? ''` went with the local structural view.
        const rawInputTrimmed = invocation.rawInput.trim()
        const input = rawInputTrimmed.replace(/\s+/g, ' ')
        const ok = (text: string) => ({ kind: 'success' as const, text })
        const err = (text: string) => ({ kind: 'error' as const, text })
        const hostLocale = resolveHostLocale(ctx)
        const hostError = (id: EvolutionErrorId, args: Record<string, string | number> = {}): string => hostErrorText(hostLocale, id, args)
        /** ONE exit for every human-facing command string: the generated command-output catalog. */
        const t = (key: HostCommandKey, values: Readonly<Record<string, string | number>> = {}): string => hostCommandText(hostLocale, key, values)
        const invocationAgent = invocation.agent as unknown as
          | (CommandInvocation['agent'] & { followup?: unknown; inject?: unknown })
          | undefined
        // v43 audit (P1-2): consolidate, the whole-tree `restore` and `skill
        // restore <name>` are destructive and had NO approval seam, while their
        // sibling `restructure` did — in an approval-enabled deployment they
        // wrote straight through the gate the operator configured. They are also
        // NOT replayable through the skill runner (its vocabulary is create /
        // update / patch / delete / write_file / remove_file / restructure /
        // pin / unpin), so there is nothing to stage: the honest answer is to
        // refuse and name the two ways out, never to bypass silently.
        const approval = (optionalPortFrom(ctx, 'evolutionApproval') as ApprovalContract | undefined)
        const unreplayableWriteRefusal = (what: string): CommandResult | undefined => {
          if (approval === undefined) return undefined
          const session = invocationAgent?.session
          const sessionPolicy = effectiveSessionPolicy(ctx, session)
          const wouldStage = approval.isEnabled !== false && sessionPolicy !== 'never' && approval.stageForeground !== false
          if (!wouldStage) return undefined
          return err(hostError('e-306-this-deployment-stages-foreground', { a1: what }))
        }
        // G7.4/C7: the ONE parser answers the shape.
        const command = parseSubcommand(input)
        const def = !isParseFailure(command) ? hostCommandDefForCommand(command) : undefined
        // SYS-G12-DISPATCH: ONE id→handler table. `args` is the positional tail
        // AFTER the declaration's `words` (curator → `run`, skill pin → name),
        // so a handler never re-parses the raw line.
        if (def !== undefined && !isParseFailure(command)) {
          const handler = HOST_COMMAND_HANDLERS[def.id]
          if (handler !== undefined) {
            const args = command.positionals.slice(def.words.length - 1)
            const context: CommandHandlerContext = {
              input,
              command,
              args,
              approval,
              locale: hostLocale,
              provider: settingsPort(ctx),
              ctx,
              runs: doctorRuns,
              refusal: unreplayableWriteRefusal,
              config: config as CommandConfigView,
              skillsRoot: skillsRootValue,
              invocation,
              host: ctx,
              registry: runs,
              ok,
              err,
              t,
              hostError,
            } as CommandHandlerContext
            const handled = await handler(context)
            if (handled !== undefined) return handled
          }
        }
        // The unknown-input tail: inputs that are NOT a declared id. It answers
        // the retired commands and syntax failures; it is not a second id table.
        if (input === 'consolidate' || input.startsWith('consolidate ')) {
          const plan = /--plan\s+(\S+)/.exec(input)?.[1]
          return err(t('command.consolidateRetired') + (plan === undefined ? '' : t('command.consolidatePlanKept', { plan })))
        }
        // 0.3.14 (P3-2): an input that STARTS with maintain but did not
        // resolve to a declared maintain id (unknown flags, a stray argument
        // shape the parser refused) used to silently fall into the help branch.
        // Review P2-5: the hint names every declared sub-form, `handoff`
        // included.
        if (/^maintain\b/.test(input)) {
          return err(t('command.maintainUnknownArgs', { input }))
        }
        if (input === '' || input === 'help') {
          return ok(hostCommandText(hostLocale, 'help.header') + '\n' + renderHelpText(hostLocale))
        }
        // K1-07: grammar failures are ANSWERED as such — an unknown option or a
        // value flag without its value used to fall through to "unknown command".
        if (isParseFailure(command)) {
          const key = command.kind === 'unknown-flag' ? 'help.unknownFlag' : command.kind === 'missing-value' ? 'help.missingValue' : 'help.unknown'
          const values = command.flag === undefined ? {} : { flag: '--' + command.flag }
          return err('/evolution ' + input + ' ' + hostCommandText(hostLocale, key, values) + '\n' + renderHint())
        }
        return err('/evolution ' + input + ' ' + hostCommandText(hostLocale, 'help.unknown') + '\n' + renderHint())
      },
    }
    /** The registered definition: declared members only (A46). */
    const evolutionCommand = {
      name: 'evolution',
      description: hostCommandText(resolveHostLocale(ctx), 'command.description'),
      // F-5 (0.23.0, owner decision): this surface used to declare `recordInput: false`, so the
      // command text never reached the durable record. The decision is the OPPOSITE — an operator
      // must be able to reconstruct what was run — so the platform default (record the input)
      // applies and the line is gone. A stray `false` here would silently reverse it.
      input: {
        // input declaration: the frontend treats a declared-input command as
        // args-tolerant (leading claim keeps the whole rest, spaces included) —
        // without it, multi-word subcommands (skills health, curator run, …)
        // submit as the bare `/evolution` and the handler only ever sees the
        // help branch (field report 2026-08-31; /goal is the working precedent).
        // F-03 + WD1 (0.3.55): the hint renders FROM the subcommand registry
        // (single source with the help output and the README command table —
        // T-WD2 pins the equality).
        hint: renderHint(),
      },
      handler: (invocation: CommandInvocation): Promise<CommandResult> =>
        commandBody.run(invocation).catch((error: unknown): CommandResult => ({
          kind: 'error',
          text: hostCommandText(resolveHostLocale(ctx), 'command.failed', { message: error instanceof Error ? error.message : String(error) }),
        })),
    }
    commandCtx.effect(() => commands.register(evolutionCommand))
  })
  // G3: the platform's own legacy import knows only ITS entries, so a family section left in
  // the old document is never picked up by it. Run the (idempotent) migration once per mount,
  // from whichever trigger first has every prerequisite: the settings seat arriving (`inject`
  // fires with the service mounted), or the loader settling (the boot composition, which is
  // where the settings document comes from). The measured reason for two: an attempt anchored
  // only to a boot-time moment found the seat missing and wrote nothing, while the same code
  // run later migrated the same document — so the trigger, not the logic, was wrong.
  // Nothing here may fail a boot: a missing seat, an unresolvable home or an IO error warns once.
  let migrationRunning = false
  /**
   * A trigger that arrived while an attempt was in flight (T4-12/A54).
   *
   * The guard used to SWALLOW it, and the comment above claimed a failed attempt "re-arms the
   * guard for the next trigger" — but both triggers are lifecycle moments that have already
   * passed by then, so there was no next trigger: one failed attempt (a slow or unreadable legacy
   * document is enough) ended the automatic migration for that boot, leaving only a warning that
   * suggests running the command by hand. The trigger is queued here and consumed at the attempt's
   * settle point instead.
   */
  let migrationQueued = false
  /** The attempt failed: re-arm the guard, and run the queued trigger NOW (its only chance left). */
  const settleFailure = (): void => {
    migrationRunning = false
    if (!migrationQueued) return
    migrationQueued = false
    runMigrationOnce()
  }
  const runMigrationOnce = (): void => {
    if (migrationRunning) {
      migrationQueued = true
      return
    }
    migrationRunning = true
    void (async () => {
      try {
        const attempt = await migrateFromContext(ctx)
        if (!attempt.ok) {
          ctx.logger.warn('evolution-commands: the legacy settings migration cannot run here (no %s) — it retries when that service mounts; if it still fails, run /evolution migrate manually', attempt.problem)
          settleFailure()
          return
        }
        const { outcome } = attempt
        if (outcome.source !== undefined && outcome.report !== undefined && outcome.report.written.length > 0) {
          ctx.logger.info('evolution-commands: migrated the legacy settings document (%s)', renderNamespaceMigration(outcome))
        }
        // A successful attempt keeps the guard closed and drops any queued trigger: the legacy
        // document is dealt with, so a second pass would be pointless work.
        migrationQueued = false
      } catch (error) {
        ctx.logger.warn('evolution-commands: the legacy settings migration did not run — %s', error instanceof Error ? error.message : String(error))
        settleFailure()
      }
    })()
  }
  // The settings service is what the migration writes through, so its availability IS the
  // trigger. Neither the service name nor the seat type is a declared edge of this plugin (the
  // family reads the settings surface through core's structural view), so the injection goes
  // through a narrow view of `inject`: one name, one callback, no new dependency edge.
  type SettingsSeatInjection = { inject: (names: readonly string[], callback: () => void) => unknown }
  const seatInjection = ctx as unknown as SettingsSeatInjection
  seatInjection.inject(['settings'], () => { runMigrationOnce() })
  // G6/W8: the diagnostics route is the browser face of the SAME view the CLI/--json renders.
  // registerHostRoutes waits on the platform's connection carrier and owns the route effect (W6);
  // a host without it stays inert (the command face keeps working).
  registerHostRoutes(ctx, () => [
    ...makeDiagnosticsRoutes(() => assembleDoctorInputs(ctx, {
      runs: doctorRuns(),
    }), { locale: () => resolveHostLocale(ctx) }),
  ])
  void (async () => {
    // Cordis 4.2 moved the root off `ctx.root` onto the `cordis.root` symbol;
    // reading the property directly throws before this plugin can activate.
    const root = (ctx as unknown as Record<symbol, unknown>)[Symbol.for('cordis.root')] as
      | { loader?: { await?(): Promise<unknown> } }
      | undefined
    const loader = root?.loader
    try { await loader?.await?.() } catch { /* the loader reports its own failure; ours only needs a moment to try */ }
    runMigrationOnce()
  })()
}

export * from './command-catalog.ts'
