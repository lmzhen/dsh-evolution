/**
 * Skill usage telemetry service for the evolution family.
 * @module @deepseek-ai/dsh-skill-usage
 */

import type { } from '@deepseek-ai/dsh-evolution-core/io-registry'
import { platformEvents } from '@deepseek-ai/dsh-evolution-platform/ports'
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type Schema from '@deepseek-ai/schemastery'

import { evolutionHome, evolutionIoAdapter, evolutionRoot, homeFenceFrom, liveStoreService, makeSerialQueue, usageSidecarIoIfV2 } from '@deepseek-ai/dsh-evolution-core'
import { resolveSkillsRoot } from '@deepseek-ai/dsh-evolution-core/skills'
import { appendEvolutionEvent, eventsFile, usageObserved } from '@deepseek-ai/dsh-evolution-core'
import { DEFAULT_SUPPORT_READ_TOOL_NAMES, ToolDispatchNormalizer, classifySessionEvent, isReviewChannelSession, sessionAudited, skillReadNameOf, supportFileReadOf } from '@deepseek-ai/dsh-evolution-core'
import { bumpPatch, bumpSupportRead, bumpUse, bumpView, getRecord, loadUsage, markAgentCreated, mutateUsage, type UsageMap } from '@deepseek-ai/dsh-evolution-core'
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'

/** S2-P2-14 (0.3.80): bound for the live listener's dispatch ledger — it is
 * dedup state (a call/result pair spans one tool call), so 4096 tracked
 * dispatches is orders of magnitude above any real pairing window while the
 * ledger stops growing with the host process lifetime. */
const LIVE_DISPATCH_LEDGER_CAP = 4096

/**
 * Folds the session's dispatch events into one signal per READ (A2).
 *
 * The read tool table (only the real `skill` tool — the DSH catalog has no
 * `skill_load`/`skill_search` discovery pair, 0.3.18 E-59e) and the arguments
 * parse both live in evolution-core's `tool-dispatch` module: this sidecar used
 * to match `tool/call` itself, so every PTC session (`tool/ptc-dispatch*`)
 * counted zero views and never opened the observation window.
 */
/** Cumulative library-wide usage totals (C observation-window event counts). */
function usageTotals(map: UsageMap): { skills: number; views: number; use: number; patches: number } {
  let views = 0
  let use = 0
  let patches = 0
  for (const record of map.values()) {
    views += record.view_count
    use += record.use_count
    patches += record.patch_count
  }
  return { skills: map.size, views, use, patches }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    skillUsage: SkillUsageRegistry
  }
}

export interface Config {
  root?: string
  /** Home for the evolution event timeline (`<eventsHome>/evolution/events.json`); defaults to DSH_HOME or ~/.dsh. */
  eventsHome?: string
  /** Act only on sessions that carry the family's model tools (evolution-core's
   * per-session probe). The shipped bundles set it; false observes every session. */
  sessionScoped?: boolean
  /** Tool names whose dispatch reads one FILE (design §5.5). Demand for a
   * support file is attributed from these; a deployment whose file tool has a
   * different name configures it here instead of being mis-detected. */
  supportReadToolNames?: string[]
}

export class SkillUsageRegistry extends Service {
  // R-P1-1: the usage/suppressed sidecar medium is bound in this constructor;
  // wait for the store row's settled activation answer before applying.
  static inject = ['evolutionIo', 'evolutionActivationReady']
  static Config: Schema<Config> = z.object({
    root: z.string().default(''),
    eventsHome: z.string().default(''),
    sessionScoped: z.boolean().default(false),
    supportReadToolNames: z.array(z.string()).default([...DEFAULT_SUPPORT_READ_TOOL_NAMES]),
  })

  readonly root: string
  private readonly eventsHome: string
  private readonly io: EvolutionIoLike
  private readonly supportReadToolNames: readonly string[]
  /** Process-local RMW queue (v34 B14 / v35 R6: the same factory the other sidecars use). */
  private readonly serial = makeSerialQueue()

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'skillUsage')
    // `||` not `??`: schemastery's `default('')` yields '' which is NOT nullish,
    // so a config-driven '' must fall back to the real default path (P0-3).
    // 0.3.18 (S4.1, E-30): single root resolution shared with the other three
    // members that read the skills tree.
    this.root = resolveSkillsRoot(config)
    // Configured, never guessed: a deployment whose file tool has another name
    // declares it, and the schema default covers the direct-construction path.
    this.supportReadToolNames = config.supportReadToolNames ?? DEFAULT_SUPPORT_READ_TOOL_NAMES
    // 0.3.23 (G7.1 N1): DSH_HOME resolution routes through core's single
    // source (evolutionRoot, `||` empty-string fallback) — a raw probe here
    // would let an empty DSH_HOME mint a CWD-relative events home.
    // P3-17 (v14): trim like resolveSkillsRoot/evolutionRoot — a whitespace-only
    // value is truthy and used to become a CWD-relative path.
    this.eventsHome = config.eventsHome?.trim() || evolutionRoot()
    const baseIo = evolutionIoAdapter(() => ctx.evolutionIo.provider())
    // R3/P1-2: under the explicit v2 marker this registry's own RMW must write
    // the usage/suppressed domains, not a second copy of the files. The
    // SkillLibrary wrapper alone covered only its private reads/writes.
    this.io = usageSidecarIoIfV2(ctx, baseIo, this.root, {
      home: evolutionHome(),
      fence: homeFenceFrom(ctx),
      service: liveStoreService(ctx),
    }) ?? baseIo
    // A2 observation: `session/event` DISPATCH records are the read-side
    // signal, on the same bus seam evolution-review already listens to. This
    // makes the sidecar's view counters live; names without a usage record are
    // skipped so unrelated reads never mint entries (records are authored by
    // creation / patch / seed, never by observation).
    //
    // v37 P7a: the records are read through evolution-core's `tool-dispatch`
    // normalizer, never by matching an event type here — the two platform
    // dispatch vocabularies are its business. One normalizer per sidecar,
    // because a dispatch's start and settle are two events and the pair must
    // count as ONE view.
    // V6-43 (0.3.37): registered through ctx.effect for symmetry with
    // tool-memory/skill-catalog. Note `ctx.on` already ties the listener to the
    // current fiber (vendor/cordis events.ts: "Register an event listener owned
    // by the current fiber"), so the wrapper is symmetry/explicitness, not a
    // leak fix.
    ctx.effect(() => {
      // S2-P2-14: the ledger is pure dedup state on the live path — bounded, so
      // a long-lived host stops accumulating one entry per tool call forever.
      // A call/result pair spans a single tool call, so oldest-first eviction
      // at this cap cannot re-pair a real pair.
      const reads = new ToolDispatchNormalizer({ maxTracked: LIVE_DISPATCH_LEDGER_CAP })
      const dispose = platformEvents(ctx).on('session/event', (session, event) => {
        // C axis (v41): a session that does not carry the family's model rows
        // is not observed — view counts and the observation window belong to the
        // sessions that mounted the family (a deployment without session scoping
        // is unchanged: sessionScoped stays false there).
        if (!sessionAudited(ctx, session.id, config.sessionScoped)) return
        // G6-S2/W8 fold: plugin records are tolerated READ-ONLY — never interpreted as a read, never
        // counted. `classifySessionEvent` is the ONE classifier (core session-fold); this consumer
        // does not grow a second vocabulary (unknown frames fall through to the normalizer, which
        // answers null for anything that is not a dispatch).
        if (classifySessionEvent(event) === 'plugin-record') return
        // E-65: an external emitter can inject a malformed dispatch — `data`
        // absent, `name` missing, or `name` not a string. None of these is a
        // read this listener can attribute, so the normalizer answers `null`
        // and the event is skipped instead of throwing.
        // v43 audit (FLOW4-4): this ledger is process-wide while its events are
        // per-session — scope every key by the session so two sessions cannot
        // share a call id.
        reads.advance(event, session.id)
        // S2-P2-12: count at SETTLE, not at reveal — a failed load (typo'd
        // name, unreadable file) is not a view of the skill, and view_count
        // feeding the write-ghost/stale signals should not grow on failures.
        // A dispatch that never settles is never counted (conservative), and
        // the settle channel answers exactly once per dispatch, so a replayed
        // result event (or a PTC end event that itself reveals a sub-dispatch
        // whose start was dropped) cannot double-count.
        const settled = reads.settledSignalOf(event, session.id)
        if (settled === null || settled.ok === false) return
        const settledName = skillReadNameOf(settled)
        // Review-leg sessions read skills to JUDGE them; that is not user demand.
        // Support-file reads below already exclude the channel; the body read must
        // use the same rule or review traffic inflates view_count and distorts the
        // write-ghost/stale signals.
        if (settledName !== undefined && !isReviewChannelSession(session.id)) {
          void this.observeRead(settledName).catch(() => {
            // Best-effort, as above.
          })
        }
        // Design §5.5: a read of one support FILE is demand evidence for that
        // file, the way a `skill` load is demand for the whole body. Review-leg
        // sessions are excluded — that leg reads skills to JUDGE them, which is
        // not a user's demand.
        const supportHit = supportFileReadOf(settled, { toolNames: this.supportReadToolNames, root: this.root })
        if (supportHit !== null && !isReviewChannelSession(session.id)) {
          void this.recordSupportRead(supportHit.skill, supportHit.rel).catch(() => {
            // Best-effort, as above.
          })
        }
      })
      return dispose
    }, 'skill-usage.telemetry')
  }

  /**
   * Read-side telemetry (A2): bump the view counter for an EXISTING record
   * only. Creation-free by design — otherwise an arbitrary read mints a
   * record, and "patched many times, reads zero" (the write-ghost signal)
   * stays computable only while records exist from authorship paths.
   *
   * Observation window (C): the FIRST observed read library-wide opens the
   * window — one `type:'usage'` event is appended to the evolution timeline
   * (best-effort; the usage sidecar stays the truth and never fails the read
   * path). Post-A2 deployments treat `view_count` as trustworthy only after
   * that anchor exists (curator gates churn on `usageObserved()`).
   */
  private observeRead(name: string): Promise<void> {
    // N5 (v12): trim at THIS entry too — the four authoring entries trim
    // (P1-4 single source), so a whitespace-y read would otherwise miss the
    // trimmed key on disk (view silently not counted, no ghost key).
    const normalized = name.trim()
    return this.mutate(async (map) => {
      if (!map.has(normalized)) return
      // C7 (v35): the anchor fires on the FIRST observed read anywhere in the
      // sidecar — usageObserved() answers that with an early exit instead of
      // summing every record (the totals are still needed for the event payload
      // below). Cardinality counters are normalized to >= 0, so
      // "sum(views) === 0" and "no record viewed" are the same predicate.
      const windowOpening = !usageObserved(map)
      bumpView(map, normalized, new Date())
      if (windowOpening) {
        await this.appendUsageWindowEvent(map)
      }
    })
  }

  /**
   * Demand telemetry (design §5.5): count one observed support-file read on an
   * EXISTING record only — the same creation-free discipline as `observeRead`,
   * so a read can never mint a usage record.
   */
  private recordSupportRead(name: string, rel: string): Promise<void> {
    const normalized = name.trim()
    return this.mutate((map) => {
      if (!map.has(normalized)) return
      bumpSupportRead(map, normalized, rel, new Date())
    })
  }

  /**
   * Append the observation-window anchor event; best-effort, never fails the
   * observation.
   *
   * Lock-order contract (E-66): this acquires the evolution-events lock while
   * the caller holds the usage lock (usage → events one-way nesting — see
   * `mutate`). Never take the usage lock from inside a block that holds the
   * events lock; that reverse nesting is a deadlock.
   */
  private async appendUsageWindowEvent(map: UsageMap): Promise<void> {
    try {
      const at = new Date().toISOString()
      await appendEvolutionEvent(this.io, eventsFile(this.eventsHome), {
        type: 'usage',
        kind: 'skill',
        source: 'observation',
        note: '观测窗口已开启',
        counts: usageTotals(map),
        window: { opened: at },
      })
    } catch (error) {
      // Best-effort anchor: a failed timeline append must never surface in the
      // conversation that just read a skill. The anchor is NOT retried — it
      // fires exactly once (on the view 0→1 read), and once the sidecar's
      // view is ≥1 later reads never re-trigger it. The timeline may therefore
      // miss the anchor; the usage sidecar (and the curator's usageObserved()
      // gate, which reads it) stays the truth. The warn keeps the miss audible
      // outside the conversation.
      this.ctx.logger.warn(`dsh-skill-usage: failed to append observation-window anchor: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * Serialize read-modify-write cycles so concurrent record calls never lose
   * updates, then run each cycle as ONE atomic transact (rc.50 P2-2): the map
   * is read from disk inside the lock, so a second process that shares
   * DSH_HOME cannot interleave its own RMW between our read and write.
   *
   * Lock-order contract (E-66): this holds the usage (`.usage.json`) lock. A
   * usage-locked `task` MAY acquire the evolution-events lock one-way
   * (usage → events, e.g. via `appendUsageWindowEvent`); it must NEVER acquire
   * it in the reverse direction. Two writers taking the two locks in opposite
   * order would deadlock, so the one-way order is a binding invariant.
   */
  private currentHomeFence(): ReturnType<typeof homeFenceFrom> {
    return homeFenceFrom(this.ctx)
  }

  private mutate<T>(task: (map: UsageMap) => T | Promise<T>): Promise<T> {
    return this.serial(async () => {
      let outcome = undefined as T | undefined
      await mutateUsage(this.root, this.io, async (map) => {
        outcome = await task(map)
      }, {
        // P2-9 (v19): a quarantined sidecar keeps working but must be visible.
        onQuarantine: (message) => { this.ctx.logger.warn(`skill-usage: ${message}`) },
        ...(this.currentHomeFence() === undefined ? {} : { fence: this.currentHomeFence() }),
      })
      return outcome as T
    })
  }

  async record(name: string, kind: 'use' | 'view' | 'patch', at = new Date()): Promise<void> {
    // P1-4 (v11): the sidecar key is trimmed at the SERVICE boundary — the
    // SkillLibrary trims every entry too, so an untrimmed args.name wrote the
    // usage record under a ghost key (" foo ") that review/curator could never
    // see (P1-4: sidecar key divergence). All callers (tool / graph / commands)
    // now land on the same key.
    const normalized = name.trim()
    await this.mutate((map) => {
      // E-4 (v18): an unknown kind used to fall into the patch branch. A
      // closed-union switch keeps the three arms exhaustive and makes a
      // JavaScript caller's bad kind fail loud instead of mis-recording a patch.
      switch (kind) {
        case 'use': bumpUse(map, normalized, at); break
        case 'view': bumpView(map, normalized, at); break
        case 'patch': bumpPatch(map, normalized, at); break
        default: throw new Error(`skill-usage: unknown record kind ${String(kind)}`)
      }
    })
  }

  /** Read-only snapshot of the sidecar (no disk write — reading never mutates).
   * P3-18 (v14): unlike `mutate()` this takes no cross-process transact lock.
   * That is safe by construction: every writer commits through tmp+rename, so a
   * reader observes a complete generation (old or new), never a torn file, and
   * the lock exists for the read-modify-write cycle this method does not do. */
  async report(): Promise<UsageMap> {
    return this.serial(async () => new Map(await loadUsage(this.root, this.io)))
  }

  async markAgentCreated(name: string): Promise<void> {
    await this.mutate((map) => {
      markAgentCreated(map, name.trim())
    })
  }

  /**
   * 0.3.18 (E-70): ensure a usage record exists in ONE atomic read-modify-write,
   * picking the authorship marking at the same commit point where the record is
   * created. The former prepare→markAgentCreated pair ran two full transacts
   * (doubled lock traffic) and left a window where `created_by=null` was on disk
   * between them. `agentCreated=false` creates the record without authorship
   * (the plain "record exists from birth" path).
   */
  async ensureRecordCreated(name: string, agentCreated: boolean): Promise<void> {
    await this.mutate((map) => {
      if (agentCreated) markAgentCreated(map, name.trim())
      else getRecord(map, name.trim())
    })
  }

  /**
   * Mark a skill's usage record as archived (delete / curator archive paths).
   * Unlike `record('patch')` this never bumps the patch counter — archiving is
   * a state transition, not a content mutation.
   */
  async markArchived(name: string, at = new Date()): Promise<void> {
    await this.mutate((map) => {
      const record = map.get(name.trim())
      if (record) {
        record.state = 'archived'
        record.archived_at = at.toISOString()
      }
    })
  }

  /**
   * Barrier for external writers: every mutate reads the sidecar fresh from
   * disk (rc.50 P2-2 transact), so a curator direct-write is visible on the
   * next call without a cache flush; this waits for queued work to drain.
   * V6-44 (0.3.37): test-support API — no production consumer uses it
   * (tests use it as a drain barrier); kept by declaration.
   * @internal Exported for this package's own tests only.
   */
  async invalidate(): Promise<void> {
    // A no-op task is the barrier: it settles only after everything queued
    // before it has settled, which is what the drain means here.
    await this.serial(async () => {})
  }

  /** P1-1 (v15): write the FEEDBACK-owned quality signal onto the usage
   * sidecar. Renamed from `setQuality` (it no longer writes the fields the
   * name claims): the curator's six-factor `scoreTree` overwrites
   * `quality_score`/`quality_warn` on every run BEFORE the lifecycle engine
   * reads them, so feedback written to those fields was a dead channel — the
   * value never survived to a decision. The lifecycle engine and the scope
   * view now read the union `quality_warn || feedback_warn`, so a negative
   * feedback is decision-relevant again. Field-ownership contract: see
   * `UsageRecord` in evolution-core/usage.ts. */
  async setFeedbackQuality(name: string, score: number, warn: boolean): Promise<void> {
    // N5 (v12): trim — feedback calls this with the raw target; an untrimmed
    // key used to silently miss the trimmed record (quality_score never
    // persisted, no ghost key, no error).
    const normalized = name.trim()
    await this.mutate((map) => {
      const record = map.get(normalized)
      if (!record) return
      record.feedback_score = score
      record.feedback_warn = warn
    })
  }
}

export default SkillUsageRegistry
