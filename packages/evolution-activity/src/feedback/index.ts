/**
 * Feedback-to-quality scoring for self-evolution.
 *
 * Feedback is durable through `ctx.evolutionIo` (when mounted) and skill
 * feedback feeds the FEEDBACK-OWNED `feedback_score` / `feedback_warn` pair on
 * the usage record. P1-1 (v15): this package used to write
 * `quality_score`/`quality_warn` — but the curator's six-factor `scoreTree`
 * overwrote those fields on every run BEFORE the lifecycle engine read them,
 * so the advertised "curator decisions consume feedback deterministically"
 * channel was dead. The lifecycle engine and the scope view now read the
 * union `quality_warn || feedback_warn`, and the curator never writes the
 * feedback pair (field-ownership contract on `UsageRecord` in
 * evolution-core/usage.ts).
 *
 * Persistence (rc.68): the EVENTS LOG (`evolution/events.json`, via
 * `evolution-core/evolution-events.ts`) is the single source of truth —
 * every increment appends one event under the write lock. `feedback.json` is
 * a rebuildable BOOT CACHE (`{ version: 2, lastSeq, skills, sessions }`),
 * never the truth; the in-memory state is the optimistic aggregate.
 * @module @deepseek-ai/dsh-evolution-feedback
 */

import { liveHomeFence, guardLegacyActivation, isRecord, liveStoreService, isStoreV2Active, resolveStoreService, type DomainCodec, type StoreServiceSource } from '@deepseek-ai/dsh-evolution-core'
import type { Context as CordisContext } from '@deepseek-ai/cordis'
import type { Context as HostContext } from '@deepseek-ai/cordis/src/context.ts'

type Context = CordisContext & HostContext
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-evolution-skill-discovery/usage'
import { appendEvolutionEvent, evolutionEventPayloadIssue, evolutionHome, evolutionIoAdapter, evolutionRoot, isPresent, isUnknown, listEventArchives, parseEvolutionEvents, probeText, readEvolutionTimeline, transactIo, clampedNumber, EVENT_LOG_VERSION, type EvolutionEvent, type EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { join } from 'node:path'

declare module '@deepseek-ai/cordis' {
  interface Context {
    evolutionFeedback: EvolutionFeedback
  }
}

export interface FeedbackRecord {
  positive: number
  negative: number
  lastNote?: string | undefined
}

/** One skill's negative report note inside a rolling window. */
export interface FeedbackNote {
  readonly at: string
  readonly note: string
}

/** One skill's feedback counts and bounded negative notes inside a rolling window. */
export interface FeedbackWindowRecord {
  readonly positive: number
  readonly negative: number
  readonly notes: readonly FeedbackNote[]
}

/** Keep the history compact; the UI shows the newest explanations first. */
export const MAX_FEEDBACK_NOTES = 10

export interface FeedbackState {
  skills: Record<string, FeedbackRecord>
  sessions: Record<string, FeedbackRecord>
}

type IoLike = EvolutionIoLike

const CACHE_VERSION = 2

/** The feedback domain carries the rebuild cache as the same { text } envelope the file used. */
const feedbackCacheCodec: DomainCodec<{ text: string | null }> = {
  decode: value => {
    if (!isRecord(value)) return { text: null }
    return { text: typeof value.text === 'string' ? value.text : null }
  },
  encode: value => ({ text: value.text }),
}

/** Cache snapshot cadence (rc.72 G-3): every N-th appended event refreshes the
 * boot cache, so `cache.lastSeq` always stays inside the retention window —
 * a hard crash between snapshots loses at most N events, all of which still
 * live in the ACTIVE log (bounded by `EVENT_LOG_ROTATE_AT`), so the next fold
 * is complete. Package-private tunable, not a config surface. */
const CACHE_SNAP_EVERY = 1024

/** C-events-dispatch-1 (v43 audit): the timeline read flags a DROPPED band — an
 * unreadable archive (EISDIR/EACCES) or a body this v1 reader cannot interpret
 * (damaged, or a future version). The boot cache stores the fold BASELINE
 * (`lastSeq`), and `foldWithDelta` only folds `seq > lastSeq`, so folding a
 * truncated read back into it would seal the dropped band against every later
 * boot — the loss becomes unrecoverable without deleting the cache by hand.
 * Both cache writers withhold the refresh when that flag is set (the cache is
 * disposable by contract, so the last COMPLETE fold simply stays) and say so
 * through this ONE message, deduped to a single warn per process (V5-32) because
 * `refold()` re-runs `restore()` before every quality push. */
const TRUNCATED_TIMELINE_WARN =
  'evolution-feedback: the evolution event timeline is TRUNCATED - at least one segment (an unreadable archive, or a body this v1'
  + ' reader cannot interpret, e.g. a future version) was dropped, so the folded counts are incomplete; the boot cache was NOT updated'
  + ' (a truncated lastSeq would seal the missing band against every later boot)'

export class EvolutionFeedback {
  private state: FeedbackState = { skills: {}, sessions: {} }
  private chain: Promise<unknown> = Promise.resolve()
  private readonly path?: string
  private readonly eventsPath?: string
  private io: IoLike | undefined
  private warn: (message: string) => void
  /** V4-41 (F-324): the last note per target CONFIRMED on the event log. The
   * in-memory `lastNote` is optimistic; a failed append must roll back to this,
   * never to the in-memory `previousNote` (an earlier failed call can leave an
   * unpersisted note there, and reverting to it resurrects a value the log
   * never held). Seeded from the fold truth, updated on successful appends. */
  private readonly durableNote = new Map<string, string | undefined>
  /** PLAN S1.4 (2026-09-16): targets with a feedback append still IN FLIGHT,
   * split by table, as a COUNT per target. record() increments before queueing
   * the append and the append task decrements when it settles (landed or rolled
   * back, finally), dropping the entry only at ZERO — the count covers exactly
   * the optimistic window rc.66 meant to protect, including two appends for the
   * same target in flight at once (review C-P2-1: a per-target boolean marker
   * was cleared by the first settle, so a merge between the two appends folded
   * the second append's increment away). restore() lets memory win ONLY for these targets — a settled
   * target folds from the log truth, so another process's feedback for the
   * same target (audit P1-3) is never overwritten by this process's stale
   * record. */
  private readonly pendingAppends: Readonly<Record<'skills' | 'sessions', Map<string, number>>> = {
    skills: new Map(),
    sessions: new Map(),
  }
  /** P2-32 (v11): process-level bound — every feedbacked session would
   * otherwise keep one entry for the whole process lifetime (a name + note
   * string per session); cap this map and drop the earliest-INSERTED entry on
   * overflow (Map iteration order is insertion order, and re-setting an
   * existing key does not refresh its position, so the eviction is FIFO rather
   * than least-recently-used). `warnedMessages` carries the same bound through
   * `WARNED_CAP` below. */
  private static readonly NOTE_CAP = 512
  /** V5-32 (0.3.31): fire-and-forget append failures are warn-once per unique
   * message — a persistent refusal (e.g. a future-version log) must not spam
   * the log on every user feedback entry (family posture: process-level once).
   * Bounded like `durableNote`, with the same FIFO eviction. */
  private readonly warnedMessages = new Set<string>()
  private readonly WARNED_CAP = 512
  /** V5-29 (0.3.31): invoked after a FAILED append rolled back, so a caller
   * holding derived state (skillUsage quality score) can re-push it instead of
   * keeping an optimistic value that never landed. */
  onRollback?: (target: string, kind: 'skill' | 'session') => void

  private readonly fence: { run<T>(body: () => Promise<T>): Promise<T> } | undefined
  private readonly evolutionBase: string
  private service: StoreServiceSource

  constructor(io?: IoLike, home = evolutionRoot(), pathOverride?: string, warn: (message: string) => void = () => {}, fence?: { run<T>(body: () => Promise<T>): Promise<T> } | undefined, service?: StoreServiceSource) {
    // rc.68 + K-6: BOTH paths derive from the constructor surface only —
    // record() takes no backend io, so path and io backend can never disagree.
    // They derive unconditionally so a late `attachIo` (S6.4) does not need to
    // repopulate them; methods no-op on `this.io` being absent.
    // `evolutionHome()` honors DSH_EVOLUTION_HOME; a caller-supplied root keeps
    // the historical `<root>/evolution` layout.
    this.evolutionBase = home === evolutionRoot() ? evolutionHome() : join(home, 'evolution')
    this.path = pathOverride ?? join(this.evolutionBase, 'feedback.json')
    this.eventsPath = join(this.evolutionBase, 'events.json')
    this.warn = warn
    this.fence = fence
    this.service = service
    this.io = this.bindIo(io)
  }

  /** R4: under the explicit v2 marker the rebuild cache is a domain, while the
   * events log stays append-only on the base IO. */
  private bindIo(io: IoLike | undefined): IoLike | undefined {
    if (io === undefined) return undefined
    const home = this.evolutionBase
    // R7: the cache is a StoreService domain under v2; only the events log
    // stays on the base IO. Legacy activation keeps the guard on the cache path.
    if (!isStoreV2Active(home)) {
      const feedbackPath = this.path
      if (feedbackPath === undefined) return io
      return guardLegacyActivation(io, home, { path: path => path === feedbackPath })
    }
    return io
  }

  /** The one cache read: service domain under v2, the legacy file otherwise. */
  private async readCacheText(): Promise<string | null> {
    const service = resolveStoreService(this.service)
    if (service !== undefined) return (await service.read('feedback', feedbackCacheCodec)).value.text
    if (isStoreV2Active(this.evolutionBase)) throw new Error('evolution-feedback: evolutionStore service is required while the v2 store is active')
    const io = this.io
    const path = this.path
    if (io === undefined || path === undefined) return null
    return await io.readText(path)
  }

  /** The one cache write: one feedback-domain commit under v2. */
  private async writeCacheText(body: string): Promise<void> {
    const service = resolveStoreService(this.service)
    if (service !== undefined) {
      await service.transact('feedback', feedbackCacheCodec, () => ({ text: body }))
      return
    }
    if (isStoreV2Active(this.evolutionBase)) throw new Error('evolution-feedback: evolutionStore service is required while the v2 store is active')
    const io = this.io
    const path = this.path
    if (io === undefined || path === undefined) return
    await io.writeText(path, body)
  }

  /** Bind the evolution IO backend after construction (S6.4 deferred binding). */
  attachIo(io: IoLike, service?: StoreServiceSource): void {
    if (service !== undefined) this.service = service
    this.io = this.bindIo(io)
  }

  /** Drop the deferred binding on unload; a later mount re-attaches. */
  detachIo(): void {
    this.io = undefined
  }

  /** PLAN S4.6 (2026-09-16): whether a durable backend is attached — the
   * plugin's quality push (`apply`) consults this before writing the
   * feedback pair into the skill-usage sidecar. Same no-io posture as
   * `record`/`refold`: without `ctx.evolutionIo` (when mounted) nothing may
   * turn the optimistic in-memory aggregate into a durable side effect. */
  get durable(): boolean {
    return this.io !== undefined && !!this.eventsPath
  }

  /** V5-32 posture applied to the read side (C-events-dispatch-1, v43): an
   * event a repeated read keeps reporting must not warn on each read —
   * `refold()` calls `restore()` before every quality push. Shares the bounded
   * `warnedMessages` set (and its FIFO eviction) with the append-failure warn.
   * @param message - the warn text; identical text warns once per process.
   */
  private warnOnce(message: string): void {
    if (this.warnedMessages.has(message)) return
    if (this.warnedMessages.size >= this.WARNED_CAP) {
      const oldest = this.warnedMessages.values().next().value
      if (oldest !== undefined) this.warnedMessages.delete(oldest)
    }
    this.warnedMessages.add(message)
    this.warn(message)
  }

  /** Durable-note map key (V4-41): a target shares one record per mode. */
  private noteKey(mode: 'skills' | 'sessions', target: string): string {
    return `${mode}\u0000${target}`
  }

  private mutate<T>(task: () => Promise<T>): Promise<T> {
    const run = this.chain.then(task, task)
    this.chain = run.then(() => undefined, () => undefined)
    return run
  }

  async restore(io: IoLike): Promise<void> {
    const path = this.path
    const eventsPath = this.eventsPath
    if (!path || !eventsPath) return
    await this.mutate(async () => {
      const rawEvents = await io.readText(eventsPath)
      // Migration (rc.68/rc.69, idempotent + race-safe): no event log AND no
      // archive yet — fold whatever aggregate exists (legacy v1 or v2 cache)
      // into synthetic events. rc.71: with archives present the truth lives in
      // the archive timeline, so a manually deleted active file must never be
      // re-synthesized from the cache. rc.69: a concurrent first writer that
      // created the log in the race window is handled by the merge in
      // migrateFeedbackEvents (append, never drop).
      const archiveNames = await listEventArchives(io, eventsPath)
      // C2 (v35): the cache file is read ONCE for both consumers below — the
      // migration branch's parseAggregate and the boot cache's parseCache (both
      // are pure; the migration writes only the event log, never this file).
      const rawCache = await this.readCacheText()
      const noLog = rawEvents === null || rawEvents.trim() === ''
      if (noLog && archiveNames.length === 0) {
        // V24-05 (v24): the migration path now consumes the SAME per-record
        // sanitizer as the boot cache reader (S6.4) — parseAggregate used to
        // cast `{skills,sessions}` unchecked, so a single corrupted
        // `positive: 1e9` count in a hand-edited/damaged feedback.json was
        // expanded by synthesizeFeedbackEvents into a billion-element event
        // array at boot (OOM / wedged event loop), and a non-string lastNote
        // flowed into the folded record as a type lie. Bad records are
        // dropped with a warn; surviving counts are clamped to the migration
        // budget below.
        const aggregate = parseAggregate(rawCache, this.warn)
        if (aggregate) {
          try {
            await migrateFeedbackEvents(io, eventsPath, aggregate, this.warn, this.fence)
          } catch {
            // Best-effort: a failed migration means the log stays absent and
            // history starts empty — the old aggregate is not re-booted.
          }
        }
      }
      // The archives listed above ride along (one directory scan). P2-1 (v37):
      // that list is a snapshot taken BEFORE the read, so a rotate landing in
      // between archives a band this read never sees — re-list and fold the union.
      const initial = await readEvolutionTimeline(io, eventsPath, archiveNames)
      // A repeated full read is idempotent: the merge dedupes by seq.
      const lateArchives = (await listEventArchives(io, eventsPath)).filter(name => !archiveNames.includes(name))
      const later = lateArchives.length === 0
        ? null
        : await readEvolutionTimeline(io, eventsPath, [...archiveNames, ...lateArchives])
      const events = later?.events ?? initial.events
      // C-events-dispatch-1 (v43): EITHER read can drop a seq band (an unreadable
      // archive, or a body this v1 reader cannot interpret) and the union is the
      // honest answer — a dropped band is missing from `events` while `malformed`
      // is the only signal that it ever existed.
      const truncated = initial.malformed || later?.malformed === true
      const cache = parseCache(rawCache, this.warn)
      const maxSeq = events.reduce((max, event) => Math.max(max, event.seq), 0)
      const floor = events[0]?.seq ?? 0
      // rc.72 G-3: a cache whose lastSeq fell below the timeline floor is out
      // of the retained window — using it would silently fabricate a partial
      // fold; fall back to the full fold (an unrecoverable band stays lost,
      // but the result is never WRONG).
      // P2-25: a cache AHEAD of the retained timeline (the log was cleared) is not
      // usable: its stale lastSeq would skip every new event <= that value.
      const usableCache = cache && cache.lastSeq >= floor - 1 && cache.lastSeq <= maxSeq ? cache : null
      const truth = usableCache ? foldWithDelta(usableCache, events, this.warn) : foldFeedbackState(events, this.warn)
      // PLAN S1.4 (2026-09-16), narrowing the rc.66 "memory wins per record"
      // rule: memory wins ONLY for targets whose append is still in flight —
      // the rc.66 intent ("a record() that landed optimistically before this
      // restore settled must survive") covers that window, not the target
      // forever. A settled target folds from the log truth, so another
      // process's feedback for the same target survives this refold instead of
      // being replaced by this process's stale record (audit P1-3: the stale
      // absolute pair used to be pushed into the usage sidecar by
      // setFeedbackQuality and read back by the curator).
      const pickPending = (mode: 'skills' | 'sessions'): Record<string, FeedbackRecord> => {
        const picked: Record<string, FeedbackRecord> = {}
        for (const [target, inFlight] of this.pendingAppends[mode]) {
          if (inFlight <= 0) continue
          const record = this.state[mode][target]
          if (record) picked[target] = record
        }
        return picked
      }
      this.state = {
        skills: { ...truth.skills, ...pickPending('skills') },
        sessions: { ...truth.sessions, ...pickPending('sessions') },
      }
      // V4-41: seed the durable-note map from the persisted fold (the TRUTH),
      // so a later failed append rolls back to what the log actually holds.
      // P3-3 (v13): interleave skills/sessions by kind — the old order seeded
      // all skills first, so the N7 oldest-dropped eviction beyond the cap
      // (insertion order) systematically evicted skill notes (the V5-29
      // quality-rollback channel) over session notes.
      const skillEntries = Object.entries(truth.skills)
      const sessionEntries = Object.entries(truth.sessions)
      const seedCount = Math.max(skillEntries.length, sessionEntries.length)
      for (let i = 0; i < seedCount; i += 1) {
        const skillEntry = skillEntries[i]
        if (skillEntry) this.durableNote.set(this.noteKey('skills', skillEntry[0]), skillEntry[1].lastNote)
        const sessionEntry = sessionEntries[i]
        if (sessionEntry) this.durableNote.set(this.noteKey('sessions', sessionEntry[0]), sessionEntry[1].lastNote)
      }
      // N7 (v12): the seed path had no cap — a >512 feedbacked-target
      // deployment stayed over the bound after every restore (the record
      // path's insert-time eviction cannot lower it). Same oldest-dropped
      // order as record().
      while (this.durableNote.size > EvolutionFeedback.NOTE_CAP) {
        const oldest = this.durableNote.keys().next().value
        if (oldest === undefined) break
        this.durableNote.delete(oldest)
      }
      // Refresh the boot cache from the TRUTH, never from the memory-merged
      // state — an optimistic record whose event is not yet on disk must not
      // double-count at the next boot.
      if (truncated) {
        // C-events-dispatch-1 (v43): the folded view is incomplete, and `lastSeq`
        // is the fold BASELINE for every later boot — writing it from a truncated
        // read would stamp the dropped band as already folded and `foldWithDelta`
        // would never revisit it (P1-3's unrecoverable loss). Withhold the write:
        // the cache is disposable, so the last COMPLETE fold stays in place and a
        // later boot with the archive repaired still folds the band it dropped.
        this.warnOnce(TRUNCATED_TIMELINE_WARN)
      } else if (maxSeq > 0 && (!cache || cache.lastSeq !== maxSeq)) {
        try {
          await this.writeCacheText(JSON.stringify({ version: CACHE_VERSION, lastSeq: maxSeq, ...truth }, null, 2))
        } catch {
          // Best-effort: the cache is disposable.
        }
      }
    })
  }

  /** External-producer contract (审计 B-4, v18): nothing inside the family
   * calls `record` — the upstream `/feedback` command only appends a
   * `feedback/record` session event carrying free text, which cannot be mapped
   * to a (target, rating) pair without inventing semantics. A host that wants
   * feedback-driven curation wires its own command/event to this method; the
   * curator's union read (`feedback_warn`) then shortens the stale window.
   * `feedback.spec.ts` pins that channel end to end.
   * @param target - skill name or session id the rating belongs to.
   * @param rating - `positive` or `negative`; other values are refused.
   * @param note - optional free-text note carried into the durable event.
   * @param kind - `skill` (default `session`) selects the score table.
   */
  /**
   * v30 FB-01: refold the shared event log into the in-process aggregate.
   * The aggregate only folds at mount, so a long-lived process computed the
   * ABSOLUTE feedback pair from a stale aggregate and overwrote the decision
   * relevant `feedback_warn` another process had recorded. The log is the
   * truth — re-reading it before each quality push shrinks the staleness
   * window to the refold-vs-append race (near-zero, serialized by mutate).
   */
  async refold(): Promise<void> {
    if (!this.io) return
    await this.restore(this.io)
  }

  record(target: string, rating: 'positive' | 'negative', note?: string, kind: 'skill' | 'session' = 'session'): void {
    const mode = kind === 'skill' ? 'skills' : 'sessions'
    // Optimistic in-memory update: score()/quality read it synchronously.
    const table = this.state[mode]
    const current = table[target] ?? { positive: 0, negative: 0 }
    current[rating] += 1
    if (note !== undefined) current.lastNote = note
    table[target] = current
    const recordIo = this.io
    const eventsPath = this.eventsPath
    if (!recordIo || !eventsPath) return
    // PLAN S1.4: mark the target in flight BEFORE queueing the append — a
    // restore merging before the append settles must keep this optimistic
    // record (the rc.66 window). The early return above is the no-io path:
    // no append is ever queued, so nothing stays pending.
    const pending = this.pendingAppends[mode]
    pending.set(target, (pending.get(target) ?? 0) + 1)
    // rc.68: the increment is an EVENT APPEND under the write lock — the log
    // is the truth, the aggregate is derived. A malformed log refuses the
    // append (rc.65 posture). S6.4 E-8: a failed append reclaims the optimistic
    // count — the log is the truth, so a count that never landed must not
    // linger in memory (it would silently diverge and be dropped next boot).
    void this.mutate(async () => {
      try {
        const seq = await appendEvolutionEvent(recordIo, eventsPath, { type: 'feedback', target, kind, rating, note }, undefined, this.fence)
        // A successfully persisted note becomes the durable truth for a later
        // failed append's rollback (V4-41).
        if (note !== undefined) {
          if (this.durableNote.size >= EvolutionFeedback.NOTE_CAP) {
            const oldest = this.durableNote.keys().next().value
            if (oldest !== undefined) this.durableNote.delete(oldest)
          }
          this.durableNote.set(this.noteKey(mode, target), note)
        }
        // rc.72 G-3: cadence snapshot keeps the boot cache inside the retention
        // window (see CACHE_SNAP_EVERY); best-effort inside the same task.
        // writeCacheNow swallows its own errors and never throws, so this catch
        // is reached only when the append itself failed.
        if (seq % CACHE_SNAP_EVERY === 0) await this.writeCacheNow()
      } catch (error: unknown) {
        const rollback = table[target]
        if (rollback) {
          rollback[rating] -= 1
          if (note !== undefined) {
            // F-324 / V4-41: revert the note only when THIS call's note is still
            // the current one — a concurrent record() that landed a newer note
            // must not be clobbered by this failed append's rollback. Revert to
            // the last CONFIRMED note (`durableNote`), never to the in-memory
            // `previousNote`: the old code captured the pre-call in-memory note,
            // and after an A/B double failure that value was itself an
            // unpersisted optimistic note ('A'), so it resurrected a note the
            // log never held. The log is the truth; since PLAN S1.4 a later
            // restore folds a settled target from the truth, so a stale
            // optimistic note self-heals there — but the rollback must still be
            // correct on its own (score()/quality read the live state before
            // any restore runs).
            if (rollback.lastNote === note) {
              const durable = this.durableNote.get(this.noteKey(mode, target))
              if (durable === undefined) delete rollback.lastNote
              else rollback.lastNote = durable
            }
          }
        }
        // Best-effort (V4-50): the rollback keeps memory aligned with the log
        // truth; a persistence failure must not throw, but the reject is no
        // longer SILENT — the injected warn channel observes it (V5-32: once
        // per unique message).
        const message = `evolution-feedback: failed to append feedback event for ${kind} "${target}": ${error instanceof Error ? error.message : String(error)}`
        // V5-32: dedupe by the FAILURE CAUSE (not the target-bearing message) —
        // a persistent refusal like a version mismatch must not spam on every
        // user entry, regardless of which target triggered it.
        const cause = error instanceof Error ? error.message : String(error)
        if (!this.warnedMessages.has(cause)) {
          if (this.warnedMessages.size >= this.WARNED_CAP) {
            const oldest = this.warnedMessages.values().next().value
            if (oldest !== undefined) this.warnedMessages.delete(oldest)
          }
          this.warnedMessages.add(cause)
          this.warn(message)
        }
        // V5-29: the rollback changed the score / note — derived state (the
        // skill-usage quality channel) must be re-pushed, else it keeps the
        // optimistic value indefinitely.
        if (rollback) this.onRollback?.(target, kind)
      } finally {
        // PLAN S1.4: THIS append has settled (landed, or rolled back to the
        // durable values). The protection ends only when the LAST in-flight
        // append for the target settles (review C-P2-1) — a merge between two
        // appends must still see the target pending. Later merges fold a settled
        // target from the truth, which is consistent with either outcome.
        const remaining = (pending.get(target) ?? 1) - 1
        if (remaining > 0) pending.set(target, remaining)
        else pending.delete(target)
      }
    })
  }

  score(target: string, kind: 'skill' | 'session' = 'session'): number {
    const table = kind === 'skill' ? this.state.skills : this.state.sessions
    const record = table[target]
    if (!record) return 0
    const total = record.positive + record.negative
    if (total === 0) return 0
    return (record.positive - record.negative) / total
  }

  /**
   * Fold skill feedback events inside a rolling window.
   *
   * The event timeline is the source of truth (the JSON cache is a boot cache), so this reads it
   * directly; a deployment without a durable backend answers null rather than fake zeros.
   * @param days - window length in days (default 30).
   * @param now - reference instant in epoch milliseconds (default now).
   * @returns per-skill positive/negative counts, or null when the durable read is unavailable.
   */
  async recent(days = 30, now = Date.now()): Promise<Map<string, FeedbackWindowRecord> | null> {
    const io = this.io
    const eventsPath = this.eventsPath
    if (io === undefined || eventsPath === undefined) return null
    try {
      const { events } = await readEvolutionTimeline(io, eventsPath)
      const since = now - days * 86_400_000
      const out = new Map<string, FeedbackWindowRecord>()
      for (const event of events) {
        if (event.type !== 'feedback' || event.kind !== 'skill' || event.target === undefined || event.rating === undefined) continue
        const at = Date.parse(event.at)
        if (!Number.isFinite(at) || at < since) continue
        const current = out.get(event.target) ?? { positive: 0, negative: 0, notes: [] }
        const negative = current.negative + (event.rating === 'negative' ? 1 : 0)
        const note = event.rating === 'negative' && typeof event.note === 'string' && event.note !== '' && event.note !== 'unspecified'
          ? [{ at: event.at, note: event.note }, ...current.notes].slice(0, MAX_FEEDBACK_NOTES)
          : current.notes
        out.set(event.target, {
          positive: current.positive + (event.rating === 'positive' ? 1 : 0),
          negative,
          notes: note,
        })
      }
      return out
    } catch {
      return null
    }
  }

  /**
   * Deep-copy view of the live aggregate.
   *
   * OPT-26 (2026-09): `@internal` — test-support API, NO production consumer
   * in the family (mirrors the explicit posture of evolution-replay's
   * `plansSnapshot()`). External consumers should read the rendered
   * score/warn surfaces instead of relying on this shape.
   */
  snapshot(): FeedbackState {
    // P3 (v15): deep-enough copy — the records themselves are copied too, so
    // a consumer mutating a snapshot record can no longer poison the live
    // state (the old shape shared record objects with the live aggregate).
    const copyRecords = (table: Record<string, FeedbackRecord>): Record<string, FeedbackRecord> => {
      const out: Record<string, FeedbackRecord> = {}
      for (const [key, record] of Object.entries(table)) out[key] = { ...record }
      return out
    }
    return { skills: copyRecords(this.state.skills), sessions: copyRecords(this.state.sessions) }
  }

  /** Await the pending record-task chain (unload safety; rc.66). */
  waitIdle(): Promise<unknown> {
    return this.chain
  }

  /** Snapshot the boot cache from the log truth (rc.68/rc.72); best-effort. */
  private async writeCacheNow(): Promise<void> {
    const path = this.path
    const eventsPath = this.eventsPath
    const recordIo = this.io
    if (!path || !eventsPath || !recordIo) return
    try {
      const { events, malformed } = await readEvolutionTimeline(recordIo, eventsPath)
      // P2-13 (audit): with archives present but the ACTIVE log transiently
      // absent (another process is inside its commitTmp rename on Windows),
      // the fold above answered clean-empty for the active band and `maxSeq`
      // below would advance past records this read never saw — the cache
      // then seals the loss until the next full refold. Withhold the write
      // for that window; the next tick refolds with the band back in place.
      // N36: three-state. Withholding the write is the SAFE answer for an unreadable ACTIVE log too
      // (the next tick refolds), so both non-present states withhold — and the unknown one says why
      // instead of reporting as the transient-absence window this guard exists for.
      if (events.length > 0) {
        const activeProbe = await probeText(recordIo, eventsPath)
        if (!isPresent(activeProbe)) {
          if (isUnknown(activeProbe)) this.warnOnce(`evolution-feedback: the active event log ${eventsPath} could not be read (${activeProbe.reason}); withholding the cache write until it can be read`)
          return
        }
      }
      // C-events-dispatch-1 (v43): this is the SECOND cache writer (cadence
      // snapshot + the unload `persistCache`), and a truncated read here advanced
      // `lastSeq` to the surviving max exactly like the restore write did — the
      // same withhold applies, with the same warn.
      if (malformed) {
        this.warnOnce(TRUNCATED_TIMELINE_WARN)
        return
      }
      const maxSeq = events.reduce((max, event) => Math.max(max, event.seq), 0)
      if (maxSeq === 0) return
      // P1-7 (v37): the read side accepts `lastSeq >= floor - 1` as "this cache
      // carries the band the log no longer holds", so a window-only fold stamped
      // with `maxSeq` would erase that band and seal the loss. Fold the delta.
      let rawCache: string | null
      try {
        rawCache = await this.readCacheText()
      } catch {
        // A failed cache read is NOT an absent cache — folding from zero would
        // erase the band it carries. Skip the refresh (fail-closed).
        return
      }
      const cache = parseCache(rawCache, this.warn)
      const floor = events[0]?.seq ?? 0
      const state = cache && cache.lastSeq >= floor - 1 ? foldWithDelta(cache, events, this.warn) : foldFeedbackState(events, this.warn)
      const body = JSON.stringify({ version: CACHE_VERSION, lastSeq: maxSeq, ...state }, null, 2)
      await this.writeCacheText(body)
    } catch {
      // Best-effort: the cache is disposable.
    }
  }

  /** Rebuild the boot cache from the log truth (rc.68); best-effort, queued
   * on the record chain so it runs after the pending appends. */
  persistCache(): Promise<void> {
    return this.mutate(async () => {
      await this.writeCacheNow()
    })
  }
}

/** Semantic identity of one event: `seq` and `at` are excluded (a merge
 * shifts seqs, a re-synthesis stamps a different `at`), so type/kind/target/
 * rating/note is everything a fold can see. */
function sameSemantics(a: EvolutionEvent, b: EvolutionEvent): boolean {
  return a.type === b.type && a.kind === b.kind && a.target === b.target && a.rating === b.rating && a.note === b.note
}

/** True when `existing` already carries the WHOLE legacy batch (the skip case).
 * P1-8 (v37): counted as a MULTISET, never as a contiguous run — the
 * synthesizer emits "all positives, then all negatives" per target while the
 * real log is in temporal order, so the run-based gate read an already-migrated
 * log as unmigrated and re-appended the whole history (3 events became 6, and
 * every further boot doubled it again). */
function containsLegacyMultiset(existing: EvolutionEvent[], expected: EvolutionEvent[]): boolean {
  if (expected.length === 0) return true
  const pool = [...existing]
  for (const event of expected) {
    const at = pool.findIndex(candidate => sameSemantics(candidate, event))
    if (at < 0) return false
    pool.splice(at, 1)
  }
  return true
}

/** True when the body the migration transact just read may be written over:
 * absent or blank (the append path's own "missing" definition), or a v1 body
 * this reader can actually interpret. `parseEvolutionEvents` maps a corrupt or
 * future-version body to an EMPTY timeline, so without this gate a read failure
 * would be folded as "nothing was ever migrated" and the synthesized log would
 * overwrite bytes the append path refuses to touch. */
function isReadableEventBody(current: string | null): boolean {
  if (current === null || current.trim() === '') return true
  try {
    const parsed: unknown = JSON.parse(current)
    if (!isRecord(parsed)) return false
    if (parsed.version !== undefined && parsed.version !== EVENT_LOG_VERSION) return false
    return Array.isArray(parsed.events)
  } catch {
    return false
  }
}

/**
 * Merge a legacy aggregate into the event log (rc.69): the expected synthetic
 * sequence is APPENDED (seq-shifted) when the log does not already contain it
 * — so a concurrent first writer's events AND the legacy history both
 * survive; when the sequence is already present the migration was completed
 * (by a first writer or by this path) and nothing is re-appended. Idempotent
 * and race-safe (the search runs inside the same transact). Exported for the
 * migration-race regression test.
 */
export async function migrateFeedbackEvents(
  io: IoLike,
  eventsPath: string,
  aggregate: FeedbackState,
  warn: (message: string) => void = () => {},
  fence?: { run<T>(body: () => Promise<T>): Promise<T> },
): Promise<void> {
  const expected = synthesizeFeedbackEvents(aggregate)
  // v35 R5: this is the event log's SECOND writer, and it used to serialize the
  // synthesized batch straight to disk — bypassing the durable-boundary payload
  // gate every live append runs (evolution-events: appendEvolutionEvent). The
  // synthesizer feeds off a sanitized aggregate, so a violation means the two
  // halves drifted apart; refuse the WHOLE batch (never a half-written log) and
  // say so, so the drift is visible instead of silently durable.
  const refused = expected.filter(event => evolutionEventPayloadIssue(event) !== null)
  if (refused.length > 0) {
    warn(`evolution-feedback: migration refused ${refused.length} synthesized event(s) that the event log's payload gate rejects (types: ${[...new Set(refused.map(event => event.type))].join(', ')}) — history starts empty instead of writing an unreadable log`)
    return
  }
  const write = async (): Promise<void> => {
    await transactIo(io, eventsPath, (current) => {
    // P1-8 (v37): the gate reads the content INSIDE the transact — a lockless
    // read outside it can report a just-committed log as missing, and the
    // migration must never translate that read into a write.
    if (!isReadableEventBody(current)) {
      warn('evolution-feedback: migration left unreadable event-log bytes untouched (neither migrated nor overwritten)')
      return Promise.resolve(current)
    }
    const existing = parseEvolutionEvents(current)
    // Skip = hand back `current` untouched: null means "no file" in the
    // transact contract, so an empty legacy aggregate never creates one
    // (rc.70 F-4).
    if (containsLegacyMultiset(existing, expected)) return Promise.resolve(current)
    const maxSeq = existing.reduce((max, event) => Math.max(max, event.seq), 0)
    const merged = [...existing, ...expected.map((event, index) => ({ ...event, seq: maxSeq + index + 1 }))]
      return Promise.resolve(JSON.stringify({ version: EVENT_LOG_VERSION, events: merged }, null, 2))
    })
  }
  if (fence !== undefined) await fence.run(write)
  else await write()
}

/** Parse a legacy aggregate (v1) or a v2 cache into a plain aggregate state.
 * V24-05 (v24): every record passes the shared per-record sanitizer (same
 * validation as `parseCache` — S6.4), and migrated counts are clamped so one
 * corrupted field cannot expand into an unbounded event array at boot. */
const MAX_MIGRATED_EVENTS_PER_RECORD = 10_000
function parseAggregate(raw: string | null, warn: (message: string) => void = () => {}): FeedbackState | null {
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as Partial<{ skills?: unknown; sessions?: unknown }>
    const clamp = (count: number, target: string, field: string): number => {
      if (count > MAX_MIGRATED_EVENTS_PER_RECORD) {
        warn(`evolution-feedback: migration clamps ${field}=${count} for "${target}" to ${MAX_MIGRATED_EVENTS_PER_RECORD} — the on-disk aggregate is not trustworthy at that scale`)
        return MAX_MIGRATED_EVENTS_PER_RECORD
      }
      return count
    }
    const sanitizeSection = (section: unknown, kind: 'skill' | 'session'): FeedbackState['skills'] | undefined => {
      if (!isRecord(section)) return undefined
      const cleaned = sanitizeCacheRecords(section, kind, warn)
      for (const [target, record] of Object.entries(cleaned)) {
        if (record.positive > MAX_MIGRATED_EVENTS_PER_RECORD || record.negative > MAX_MIGRATED_EVENTS_PER_RECORD) {
          cleaned[target] = {
            ...record,
            positive: clamp(record.positive, target, 'positive'),
            negative: clamp(record.negative, target, 'negative'),
          }
        }
      }
      return cleaned
    }
    const skills = sanitizeSection(parsed.skills, 'skill')
    const sessions = sanitizeSection(parsed.sessions, 'session')
    if (!skills && !sessions) return null
    return { skills: skills ?? {}, sessions: sessions ?? {} }
  } catch {
    return null
  }
}

function parseCache(raw: string | null, warn: (message: string) => void = () => {}): { lastSeq: number; state: FeedbackState } | null {
  if (raw === null) return null
  try {
    const parsed = JSON.parse(raw) as { version?: unknown; lastSeq?: unknown; skills?: unknown; sessions?: unknown }
    if (parsed.version !== CACHE_VERSION || typeof parsed.lastSeq !== 'number' || !Number.isFinite(parsed.lastSeq)) return null
    if (!isRecord(parsed.skills) || !isRecord(parsed.sessions)) return null
    return {
      lastSeq: parsed.lastSeq,
      state: {
        skills: sanitizeCacheRecords(parsed.skills, 'skill', warn),
        sessions: sanitizeCacheRecords(parsed.sessions, 'session', warn),
      },
    }
  } catch {
    return null
  }
}

/** Per-record numeric-domain validation (S6.4): a record whose `positive` or
 * `negative` is not a finite number >= 0, or whose `lastNote` is not a string,
 * would fold as NaN into the usage aggregate — skip it with a warn instead of
 * corrupting the state. A record with no valid count is dropped entirely.
 * OPT-25 (2026-09): a count ABOVE `MAX_MIGRATED_EVENTS_PER_RECORD` is now
 * CLAMPED here with a warn, symmetric with the migration reader's clamp (same
 * file, same threat model — V24-05 covered the migration side only). Before,
 * a poisoned boot-cache count folded as-is into every downstream decision;
 * the clamp bounds the skew to the same ceiling migration accepts. */
function sanitizeCacheRecords(input: Record<string, unknown>, kind: 'skill' | 'session', warn: (message: string) => void): Record<string, FeedbackRecord> {
  const out: Record<string, FeedbackRecord> = {}
  for (const [target, value] of Object.entries(input)) {
    const record = sanitizeFeedbackRecord(value, target, kind, warn)
    if (record) {
      let clamped: FeedbackRecord | undefined
      if (record.positive > MAX_MIGRATED_EVENTS_PER_RECORD || record.negative > MAX_MIGRATED_EVENTS_PER_RECORD) {
        warn(`evolution-feedback: cache record for ${kind} "${target}" exceeds the clamp ceiling (${MAX_MIGRATED_EVENTS_PER_RECORD}) — clamping like the migration reader`)
        clamped = {
          positive: Math.min(record.positive, MAX_MIGRATED_EVENTS_PER_RECORD),
          negative: Math.min(record.negative, MAX_MIGRATED_EVENTS_PER_RECORD),
          ...(record.lastNote !== undefined ? { lastNote: record.lastNote } : {}),
        }
      }
      out[target] = clamped ?? record
    }
  }
  return out
}

function sanitizeFeedbackRecord(value: unknown, target: string, kind: 'skill' | 'session', warn: (message: string) => void): FeedbackRecord | null {
  if (!isRecord(value)) {
    warn(`evolution-feedback: skipping cache record for ${kind} "${target}": not a record`)
    return null
  }
  const positive = value.positive
  const negative = value.negative
  const note = value.lastNote
  const validCount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
  if (!validCount(positive) || !validCount(negative)) {
    warn(`evolution-feedback: skipping cache record for ${kind} "${target}": positive/negative must be finite numbers >= 0`)
    return null
  }
  if (note !== undefined && typeof note !== 'string') {
    warn(`evolution-feedback: skipping cache record for ${kind} "${target}": lastNote must be a string`)
    return null
  }
  return { positive, negative, ...(note !== undefined ? { lastNote: note } : {}) }
}


/** Fold all feedback events from zero (the truth view). */
function foldFeedbackState(events: EvolutionEvent[], warn: (message: string) => void = () => {}): FeedbackState {
  const state: FeedbackState = { skills: {}, sessions: {} }
  for (const event of events) applyFeedbackEvent(state, event, warn)
  return state
}

/** Fold events after the cache's lastSeq onto the cached aggregates. */
function foldWithDelta(
  cache: { lastSeq: number; state: FeedbackState },
  events: EvolutionEvent[],
  warn: (message: string) => void = () => {},
): FeedbackState {
  const state: FeedbackState = {
    skills: { ...cache.state.skills },
    sessions: { ...cache.state.sessions },
  }
  for (const event of events) {
    if (event.seq > cache.lastSeq) applyFeedbackEvent(state, event, warn)
  }
  return state
}

function applyFeedbackEvent(state: FeedbackState, event: EvolutionEvent, warn: (message: string) => void = () => {}): void {
  if (event.type !== 'feedback') return
  // B-5 (v18): an invalid/missing kind used to fold into sessions. Skip it
  // with a warn so a malformed log cannot silently mis-attribute feedback.
  if (event.kind !== 'skill' && event.kind !== 'session') {
    warn(`evolution-feedback: skipping feedback event with invalid kind: ${String(event.kind)}`)
    return
  }
  // S6.4: only 'positive'/'negative' are valid ratings. Any other value
  // (NaN or an arbitrary string from a malformed log) would fold
  // `record[value] += 1` as NaN into the usage aggregate, so skip with a warn.
  if (event.rating !== 'positive' && event.rating !== 'negative') {
    warn(`evolution-feedback: skipping feedback event with invalid rating: ${String(event.rating)}`)
    return
  }
  const target = event.target
  if (target === undefined) return
  const table = event.kind === 'skill' ? state.skills : state.sessions
  const record = table[target] ?? { positive: 0, negative: 0 }
  record[event.rating] += 1
  if (event.note !== undefined) record.lastNote = event.note
  table[target] = record
}

/** Synthesize one event per aggregate count unit, lastNote on the final event
 * (migration). A zero-count record still carrying a lastNote would otherwise
 * drop the note — emit a dedicated note event (S6.4) so it survives. */
function synthesizeFeedbackEvents(aggregate: FeedbackState): EvolutionEvent[] {
  const events: EvolutionEvent[] = []
  const at = new Date().toISOString()
  const emitTarget = (kind: 'skill' | 'session', target: string, record: FeedbackRecord): void => {
    const first = events.length + 1
    for (let index = 0; index < record.positive; index += 1) {
      events.push({ seq: events.length + 1, at, type: 'feedback', kind, target, rating: 'positive' })
    }
    for (let index = 0; index < record.negative; index += 1) {
      events.push({ seq: events.length + 1, at, type: 'feedback', kind, target, rating: 'negative' })
    }
    if (record.lastNote !== undefined) {
      if (events.length >= first) {
        const last = events.length - 1
        const final = events[last]
        if (final) events[last] = { ...final, note: record.lastNote }
      } else {
        // Zero-count record with a note (legacy migration, F-325). The event
        // model only folds a note via a rated feedback event, so the note is
        // preserved as a single `positive` event. DELIBERATE side effect: this
        // bumps the skill's positive count by one even though the record had no
        // count — the note is kept at the price of a synthetic positive. A
        // bare `note` event type has no aggregation semantics, so this is the
        // chosen tradeoff (the old changelog wording "independent note event"
        // understated that it changes count; the count change is intended).
        events.push({ seq: events.length + 1, at, type: 'feedback', kind, target, rating: 'positive', note: record.lastNote })
      }
    }
  }
  for (const [target, record] of Object.entries(aggregate.skills)) emitTarget('skill', target, record)
  for (const [target, record] of Object.entries(aggregate.sessions)) emitTarget('session', target, record)
  return events
}

export const name = 'evolution-feedback'

export interface Config {
  /** Score below which the FEEDBACK pair flips to warned (P1-1, v15: written
   * to `feedback_score`/`feedback_warn`; the lifecycle engine reads the union
   * with the curator-owned `quality_warn`). */
  qualityWarnThreshold?: number
  /** Explicit boot-cache file path; empty derives $DSH_HOME/evolution/feedback.json.
   * The event log always stays at $DSH_HOME/evolution/events.json (derived from
   * home, never from this override). */
  path?: string
}

export const Config: z<Config> = z.object({
  qualityWarnThreshold: z.number().min(-1).max(1).default(-0.25),
  path: z.string().default(''),
})

/** Resolve the effective quality warn threshold, clamped to its [-1, 1] domain
 * (G3.1). 0 and negative values are legal (a lower threshold is stricter); NaN,
 * ±Infinity and out-of-range values fall back to the default -0.25. Exported so
 * the clamp is directly testable; `apply` warns when a value was corrected. */
export function resolveQualityWarnThreshold(config: Config): number {
  return clampedNumber(config.qualityWarnThreshold ?? -0.25, -0.25, { min: -1, max: 1 })
}

interface SkillUsageLike {
  /** P1-1 (v15): renamed from `setQuality` — writes the feedback-owned
   * `feedback_score`/`feedback_warn` pair, not the curator-owned
   * `quality_score`/`quality_warn` (which scoreTree overwrote before the
   * lifecycle engine ever read them). */
  setFeedbackQuality(name: string, score: number, warn: boolean): Promise<void>
}

export function apply(ctx: Context, rawConfig: Config = {}): void {
  // G3.1 (0.3.23): clamp the quality threshold to its [-1, 1] domain. A NaN or
  // ±Infinity (which `z.number()` lets through) would make every `warn`
  // comparison wrong; a value outside [-1, 1] is out of domain. 0 is valid
  // (a neutral/lenient threshold) — only out-of-range/non-finite falls back.
  const configuredThreshold = rawConfig.qualityWarnThreshold ?? -0.25
  const qualityWarnThreshold = resolveQualityWarnThreshold(rawConfig)
  if (qualityWarnThreshold !== configuredThreshold) {
    ctx.logger.warn(`evolution-feedback: qualityWarnThreshold=${String(configuredThreshold)} is invalid; falling back to the default -0.25`)
  }
  // Deferred binding (S6.4, tool-* pattern): the feedback service is provided
  // with no backend first; evolutionIo/skillUsage wire themselves once the
  // providers mount. Apply-time `ctx.get` probes were startup-order sensitive —
  // a provider registered after this plugin was skipped entirely.
  const feedback = new EvolutionFeedback(
    undefined,
    evolutionRoot(),
    // V6-39 (0.3.35): a whitespace-only `path` was truthy and resolved to a
    // CWD-relative file — trim like resolveSkillsRoot/state-json (V5-11);
    // empty/whitespace both fall through to the default path.
    (rawConfig.path ?? '').trim() || undefined,
    (message) => {
      ctx.logger.warn(message)
    },
    liveHomeFence(ctx as unknown as { get(name: string): unknown }, evolutionHome()),
  )
  // Make the service available first; restoration settles in the background.
  ctx.provide('evolutionFeedback', feedback)

  // R-P1-1: the medium bind (guard vs. feedback domain) must not run before the
  // store row promoted a staged v2 migration; required inject keeps this callback
  // parked until `evolutionActivationReady` exists.
  ctx.inject(['evolutionIo', 'evolutionActivationReady'], (ioCtx) => {
    // G2 S3 migration: prefer the platform backend when the deployment mounts one (this consumer both
    // reads on restore and writes through transact), else the default backend.
    const ioRegistry = (ioCtx as unknown as { evolutionIo: { provider(name?: string): EvolutionIoLike } }).evolutionIo
    const io = evolutionIoAdapter(() => ioRegistry.provider())
    feedback.attachIo(io, liveStoreService(ioCtx))
    ioCtx.effect(() => () => { feedback.detachIo() }, 'evolution-feedback.io')
    void feedback.restore(io).catch((error: unknown) => {
      ioCtx.logger.warn(error)
    })
  })

  const baseRecord = feedback.record.bind(feedback)
  // V6-40 (0.3.35): no one-time flag. `ctx.inject` re-runs this callback
  // whenever the skillUsage dependency is REPLACED (its provider fiber id
  // changes — e.g. an unload/re-mount), so a stale pushQuality bound to an
  // unloaded instance must re-wire to the new one. Re-wrapping
  // `feedback.record` over `baseRecord` (and reassigning `onRollback`) is
  // idempotent — assignments replace, never stack.
  ctx.inject(['skillUsage'], (skillCtx) => {
    const skillUsage = (skillCtx as unknown as { skillUsage: SkillUsageLike }).skillUsage
    const previousRecord = feedback.record
    const previousRollback = feedback.onRollback
    const pushQuality = (target: string, kind: 'skill' | 'session'): void => {
      if (kind !== 'skill') return
      // PLAN S4.6 (2026-09-16, audit P2-20): no mounted io → no durable push.
      // Without this gate the optimistic in-memory score flowed into the
      // PERSISTENT usage sidecar (`setFeedbackQuality`) even though no event
      // append could ever confirm it, and nothing reconciled the sidecar
      // field after a restart — against the file-header contract "Feedback is
      // durable through ctx.evolutionIo (when mounted)". The onRollback
      // re-push below rides the same gate harmlessly: without io no append
      // can happen, so a rollback never fires.
      if (!feedback.durable) return
      // v30 FB-01: refold the shared log first so the absolute pair is
      // computed from the CURRENT truth, not this process's mount-time
      // aggregate (multi-process DSH_HOME overwrote a live warn with a stale
      // value). Failures degrade to the previous behavior with a warn.
      void feedback.refold()
        .then(() => {
          const score = feedback.score(target, 'skill')
          const warn = score < qualityWarnThreshold
          return skillUsage.setFeedbackQuality(target, score, warn)
        })
        .catch((error: unknown) => {
          skillCtx.logger.warn(error)
        })
    }
    // V5-29: a failed append rolls the memory count/note back — re-push the
    // derived quality so the usage side never keeps an unpersisted score.
    feedback.onRollback = (target, kind) => { pushQuality(target, kind) }
    feedback.record = (target, rating, note, kind) => {
      baseRecord(target, rating, note, kind ?? 'session')
      pushQuality(target, kind ?? 'session')
    }
    // A dependency replacement or unload must put the unpatched methods back;
    // keeping the stale wrapper alive after the skillUsage instance is gone is
    // the A1-04 unload window.
    skillCtx.effect(() => () => {
      feedback.record = previousRecord
      if (previousRollback === undefined) delete feedback.onRollback
      else feedback.onRollback = previousRollback
    }, 'evolution-feedback.quality-push')
  })

  ctx.effect(() => () => {
    // rc.68: the event log is the only durable write, but the boot cache is
    // refreshed from the log truth at unload — plus the rc.66 waitIdle for
    // pending appends so a slow CI cannot remove a file mid-write.
    return Promise.all([feedback.persistCache(), feedback.waitIdle()])
  }, 'evolution-feedback.records')
}
