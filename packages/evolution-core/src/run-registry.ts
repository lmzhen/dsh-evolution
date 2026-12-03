/**
 * 0.19.0 (S2) / 0.19.3 (restructure): the family's run-lifecycle owner.
 *
 * A "run" is work that can outlive one interaction — the maintenance scan and merge workflows.
 * Before this module the only record of such work was the requesting invocation:
 * `lastMaintainAt` / `lastMaintainRunId` / `maintainInFlightSince` were
 * module-scope globals in evolution-commands, and the plan text existed ONLY in
 * the command's return string. An interaction that ended (measured: the desktop
 * shell hangs up at ~305 s) therefore erased every trace of a still-running scan.
 *
 * This registry is the single owner of (a) what is in flight, (b) how a run
 * ended, and (c) WHERE its result lives (`resultRef` is a path, never the result
 * itself — the report file is the one result home).
 *
 * Three disciplines are structural, not stylistic:
 *
 *   - **One writer per row** (0.19.3). A run's row is authoritative in the memory of
 *     the process that STARTED it (`owned`) and in the shared index for everyone else
 *     (`foreign`, rebuilt from the file on every `load()`). The only write a non-owner
 *     may make is the orphan verdict for a row whose owner is gone, judged inside the
 *     very transaction that read the row. The two cross-plane bugs this family shipped
 *     were projections of that one missing rule: 0.19.0 froze a foreign run as
 *     `running` forever (a "known id" was never re-read), and 0.19.1 wrote a settled
 *     foreign row back as `running` (memory overwrote every row it knew).
 *   - **No timer.** A run whose process died is converged at READ time: the live rows
 *     are in memory, so a `running` row in the file whose owner is not alive is an
 *     orphan — the same "converge when read" posture the approval window uses.
 *   - **One terminal state, and it is monotone.** `settle()` refuses to overwrite a row
 *     that is already terminal (so a cancel that raced a failure cannot flip the answer
 *     the operator already read), and a row that reached a terminal state never reads as
 *     `running` again: only the owner that started it could make it running and
 *     `settle()` is terminal-once, so a `running` claim for a settled row can only be a
 *     stale writer's — refused on read, repaired on the next write.
 *
 * The store is PER INSTANCE (a factory, not module scope): one registry per
 * mounted row, disposed with its fiber. There is no module-scope mutable state
 * here to register under N12.
 * @module
 */

import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { clampedNumber } from './numeric.ts'
import { isProcessAlive, transactIo } from './io.ts'
import type { EvolutionIoLike } from './io.ts'
import type { RunOutcome } from './contract.ts'
import { guardLegacyActivation } from './store/activation-guard.ts'
import { type DomainCodec, type StoreService } from './store/service.ts'
import { isStoreV2Active } from './state/activation.ts'
export type { RunOutcome } from './contract.ts'

/** The kinds of long-running work the registry tracks. */
export type RunKind = 'maintain' | 'merge' | 'governance'

/** Which merge command opened a run. `kind` stays the work family; this is the command. */
export type RunCommand = 'scan' | 'pair' | 'approve' | 'resume'

/** Coarse, user-visible stage of a run. */
export type RunStage = 'screening' | 'decide' | 'author' | 'commit' | 'settle'

/** Progress of a run's current stage. */
export interface RunProgress {
  readonly done: number
  readonly total: number
}

/** The four terminal-or-live states of a run. */
export type RunState = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted'

/** Stable process identity for a run owner; pid alone cannot survive PID reuse. */
export interface RunOwner {
  readonly instanceId: string
  readonly pid: number
}

/** One tracked run. `resultRef` is a path to the run's report, never its content. */
export interface RunRecord {
  id: string
  kind: RunKind
  state: RunState
  startedAt: number
  /** The merge command that opened this run, when the kind is merge. */
  command?: RunCommand | undefined
  /** The stage the owner last reported. */
  stage?: RunStage | undefined
  progress?: RunProgress | undefined
  /** The process that owns a RUNNING record. Required to tell an in-flight run of
   * another plane (both planes share one DSH_HOME) from the orphan of a dead one;
   * absent means the owner cannot be named, which is treated as gone. */
  pid?: number | undefined
  /** The lease identity of the owner. New rows always carry it; legacy rows only
   * carry `pid` and keep the old liveness rule. */
  owner?: RunOwner | undefined
  endedAt?: number | undefined
  /** Absolute path of the run's report, written by the run owner at settle. */
  resultRef?: string | undefined
  /** Why the run did not succeed (an abort reason, a validation failure). */
  failure?: string | undefined
  /** Set when a tree restore made this run's effects un-undoable. */
  supersededAt?: number | undefined
  /** The run this run was spawned from (approve/resume after an earlier command). */
  parentRunId?: string | undefined
}

/** What a started run gets: its id and the signal its work must honour. */
export interface RunHandle {
  readonly id: string
  readonly kind: RunKind
  readonly signal: AbortSignal
  /** When the run was registered — the same instant the record carries. */
  readonly startedAt: number
  readonly command?: RunCommand | undefined
  readonly parentRunId?: string | undefined
}


/** The registry surface the commands row drives. */
export interface RunRegistry {
  /**
   * Converge the persisted index; the commands row calls it before answering any read.
   * The foreign view is rebuilt wholesale (0.19.3), so a row another plane settled is
   * re-read here instead of being frozen at whatever this process first saw.
   */
  load(): Promise<{ ok: boolean; note?: string }>
  /** Load and throw on unreadable/invalid index. */
  ensureLoaded(): Promise<void>
  /** The active run after ensureLoaded; explicit read entry. */
  findActive(kind?: RunKind): Promise<RunRecord | undefined>
  /** Whether this run id is currently owned by a live running process (RG0b). */
  hasOwner(id: string): Promise<boolean>
  /**
   * Register a new run, arm its cancellation, and return its handle.
   *
   * Resolves only once the row is in the shared index (0.19.1, review P2): the detached
   * lifetime starts when the caller answers "started", so a plane that reads that answer
   * must find the run. The cost is one local index write on the ack path (milliseconds).
   */
  begin(kind: RunKind, seed?: { command?: RunCommand; total?: number; parentRunId?: string; exclusive?: boolean }): Promise<RunHandle>
  /** Record a run's terminal state (first writer wins). */
  settle(id: string, outcome: RunOutcome): Promise<void>
  /**
   * Settle a run this process does not own: the controlled orphan upgrade.
   *
   * Startup recovery runs AFTER `load()` (which materializes the orphan verdict for a
   * dead owner). A committed unit then proves the run really succeeded, so the verdict
   * must be upgradeable — but ONLY from an explicit orphan stamp (or a still-running
   * row whose owner is gone). A run that is genuinely in flight elsewhere is refused.
   * @returns whether the index now carries the requested terminal state.
   */
  settleRecovered(id: string, outcome: RunOutcome): Promise<boolean>
  /** Record the current stage/progress of a running run. */
  stage(id: string, stage: RunStage, progress?: RunProgress): Promise<void>
  /** Mark runs as superseded by a tree restore; idempotent. */
  supersede(ids: readonly string[]): Promise<void>
  /** Mark every run of a kind in the SHARED index (including foreign rows); returns the count. */
  supersedeKind(kind: RunKind): Promise<number>
  /** The live run, optionally filtered by kind. */
  inFlight(kind?: RunKind): RunRecord | undefined
  /** When the newest terminal run of a kind ended (`undefined` when none). */
  lastSettledAt(kind?: RunKind): number | undefined
  /** Every tracked run, newest first (retained history: cap applied). */
  runs(kind?: RunKind): readonly RunRecord[]
  /** One run by id, converged view included. */
  find(id: string): RunRecord | undefined
  /** Settle a running run whose owner is gone as failed(orphan). @returns whether a run was running. */
  settleOrphan(id: string): Promise<boolean>
  /** Ask a running run to stop; it settles as `cancelled`. @returns whether it was running. */
  cancel(id: string): boolean
  /** Ask every running run to stop (fiber dispose). @returns how many were running. */
  cancelAll(): number
  /** Stop the owner heartbeat and remove this process's lease (fiber dispose). */
  dispose(): void
}

/** One complete run-index document, shared by the file and MVCC media. */
export interface RunIndexDocument {
  schemaVersion: number
  runs: RunRecord[]
  foreign: unknown[]
}

/** The optional MVCC port for the run index; absent means the legacy runs.json medium. */
export interface RunStorePort {
  read(): Promise<RunIndexDocument | null>
  write(task: (current: RunIndexDocument | null) => RunIndexDocument | null | Promise<RunIndexDocument | null>): Promise<void>
}

/** Empty index document; every field explicit so the first commit is complete. */
export function emptyRunIndex(): RunIndexDocument {
  return { schemaVersion: RUNS_SCHEMA_VERSION, runs: [], foreign: [] }
}

/** Codec for the run-index domain; a missing value is an empty index. */
const runIndexCodec: DomainCodec<RunIndexDocument | null> = {
  decode: value => value === undefined ? null : value as RunIndexDocument,
  encode: value => value,
}

/** Adapt one StoreService to the run-index port (S3b: service is the only business write entry). */
export function createRunStorePort(service: StoreService): RunStorePort {
  return {
    async read() {
      return (await service.read('runs', runIndexCodec)).value
    },
    async write(task) {
      await service.transact('runs', runIndexCodec, task)
    },
  }
}

/** Parse an index document from its file bytes; null text is an empty index. */
export function parseRunIndexDocument(text: string | null): RunIndexDocument {
  const parsed = parseIndex(text)
  if (!parsed.ok) throw new Error('run-registry: index is not a run document')
  return { schemaVersion: RUNS_SCHEMA_VERSION, runs: parsed.records, foreign: parsed.foreign }
}

/** Select the MVCC run port only after the explicit v2 marker exists; otherwise the file stays the medium. */
export function runStorePortIfV2(
  ctx: { get?(name: string): unknown } | undefined,
  _io: EvolutionIoLike,
  home: string,
  _fence?: { run<T>(body: () => Promise<T>): Promise<T> } | undefined,
): RunStorePort | undefined {
  if (!isStoreV2Active(home)) return undefined
  // R7e: when the composition mounted the one surface service, the run index
  // uses its declared maintain.* commands instead of opening a second kernel.
  // Resolve it per operation: HMR may replace the service after this port exists.
  type RunService = {
    query?(commandId: string, domains?: readonly string[]): Promise<{ snapshot: { domains: { runs?: unknown } } }>
    transact?(domain: string, codec: unknown, change: (current: never) => unknown): Promise<unknown>
  }
  const resolveService = (): RunService | undefined => ctx?.get?.('evolutionStore') as RunService | undefined
  // S3b-2: v2 is explicit — a run port without the mounted store service must
  // fail loud, never open a second kernel and write a parallel commit graph.
  const noService = (): never => {
    throw new Error('run-registry: evolutionStore service is required while the v2 store is active')
  }
  return {
    async read() {
      const service = resolveService()
      if (service?.query === undefined) return noService()
      const result = await service.query('maintain.status', ['runs'])
      return result.snapshot.domains.runs === undefined ? null : result.snapshot.domains.runs as RunIndexDocument
    },
    async write(task) {
      const service = resolveService()
      if (service?.transact === undefined) return noService()
      await service.transact('runs', runIndexCodec, task)
    },
  }
}

/** Options for {@link newRunRegistry}. */
export interface RunRegistryOptions {
  io: EvolutionIoLike
  /** Evolution home (`evolutionHome()`); the index lives at `<home>/runs.json`. */
  home: string
  /** Warn channel for a failed index write (the run itself is unaffected). */
  warn?: (message: string) => void
  /** Optional family fence; when set, every index RMW runs inside it. */
  fence?: { run<T>(body: () => Promise<T>): Promise<T> } | undefined
  /** Resolve the fence at operation time; preferred over the construction-time snapshot. */
  resolveFence?: () => { run<T>(body: () => Promise<T>): Promise<T> } | undefined
  /** Optional MVCC port; absent keeps the legacy runs.json medium. */
  store?: RunStorePort | undefined
  /** Clock seam for tests. */
  now?: () => number
  /** Retained records (N3-clamped). */
  maxRecords?: number
  /** Owner lease time-to-live; a stale lease means the owner process is gone. */
  ownerTtlMs?: number
  /** Heartbeat cadence for this process's owner lease; 0 disables the timer (tests). */
  heartbeatMs?: number
  /** Test seam for the process identity; defaults to a random UUID. */
  instanceId?: string
}

/** Current index schema. Bump only for a structural change. */
export const RUNS_SCHEMA_VERSION = 2

/** Retained run records, newest first. */
export const DEFAULT_RUN_RECORDS = 50

/** Index path for a home. */
export function runsFile(home: string): string {
  return join(home, 'runs.json')
}

const TERMINAL: ReadonlySet<RunState> = new Set<RunState>(['succeeded', 'failed', 'cancelled', 'interrupted'])

/**
 * Parse an index body into records.
 *
 * `ok: false` means the body could not be read as an index at all — the caller
 * decides what to say (`load()` reports it; `persist()` merges with what it can).
 * @param raw - the file's text, or null when it does not exist.
 * @returns the parsed records and whether the body was an index.
 */
function parseIndex(raw: string | null): { ok: boolean; records: RunRecord[]; foreign: unknown[]; note?: string } {
  if (raw === null) return { ok: true, records: [], foreign: [] }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, records: [], foreign: [] }
  }
  const rows = (parsed as { runs?: unknown }).runs
  if (!Array.isArray(rows)) return { ok: false, records: [], foreign: [] }
  const notes: string[] = []
  const version = (parsed as { schemaVersion?: unknown }).schemaVersion
  if (typeof version === 'number' && version !== RUNS_SCHEMA_VERSION) {
    notes.push(`the index declares schemaVersion ${version} while this build writes ${RUNS_SCHEMA_VERSION}`)
  }
  const records: RunRecord[] = []
  const foreign: unknown[] = []
  for (const row of rows) {
    const record = row as Partial<RunRecord>
    if (typeof record.id !== 'string' || typeof record.startedAt !== 'number') { foreign.push(row); continue }
    if (typeof record.kind !== 'string' || typeof record.state !== 'string') { foreign.push(row); continue }
    if (record.state !== 'running' && !TERMINAL.has(record.state)) {
      // A state this build does not know (a newer writer, or a hand-edited file):
      // it is KEPT as it is — dropping it would silently erase another writer's record.
      foreign.push(row)
      continue
    }
    records.push({
      id: record.id,
      kind: record.kind,
      state: record.state,
      startedAt: record.startedAt,
      ...(record.command === undefined ? {} : { command: record.command }),
      ...(record.stage === undefined ? {} : { stage: record.stage }),
      ...(record.progress === undefined
        ? {}
        : typeof record.progress === 'object' && record.progress !== null
          && typeof record.progress.done === 'number' && typeof record.progress.total === 'number'
          ? { progress: { done: record.progress.done, total: record.progress.total } }
          : {}),
      ...(typeof record.pid === 'number' ? { pid: record.pid } : {}),
      ...(typeof record.owner?.instanceId === 'string' && typeof record.owner.pid === 'number'
        ? { owner: { instanceId: record.owner.instanceId, pid: record.owner.pid } }
        : {}),
      ...(typeof record.endedAt === 'number' ? { endedAt: record.endedAt } : {}),
      ...(typeof record.resultRef === 'string' ? { resultRef: record.resultRef } : {}),
      ...(typeof record.failure === 'string' ? { failure: record.failure } : {}),
      ...(typeof record.supersededAt === 'number' ? { supersededAt: record.supersededAt } : {}),
      ...(typeof record.parentRunId === 'string' ? { parentRunId: record.parentRunId } : {}),
    })
  }
  return { ok: true, records, foreign, ...(notes.length > 0 ? { note: notes.join('; ') } : {}) }
}

/**
 * A write must never treat an unreadable index as empty. If the bytes cannot be
 * parsed, merging into an empty record set would erase every foreign row and the
 * whole history; refuse the write instead (C6-05).
 * @param raw - the file's current text.
 * @returns the parsed index.
 */
function writableIndex(raw: string | null): { ok: boolean; records: RunRecord[]; foreign: unknown[]; note?: string } {
  const parsed = parseIndex(raw)
  if (!parsed.ok) throw new Error('run-registry: runs.json is unreadable; refusing to overwrite it')
  return parsed
}

/**
 * Create the run registry for one mounted row.
 * @param options - io seam, evolution home, warn channel, clock and record cap.
 * @returns the registry; call {@link RunRegistry.load} once before answering reads.
 */
export function newRunRegistry(options: RunRegistryOptions): RunRegistry {
  const now = options.now ?? (() => Date.now())
  const maxRecords = clampedNumber(options.maxRecords ?? DEFAULT_RUN_RECORDS, DEFAULT_RUN_RECORDS, { min: 1 })
  const warn = options.warn ?? (() => {})
  const path = runsFile(options.home)
  const io = options.store === undefined
    ? guardLegacyActivation(options.io, options.home, { path: candidate => resolve(candidate) === resolve(path) })
    : options.io
  const readIndexText = async (): Promise<string | null> => {
    if (options.store === undefined) return await io.readText(path)
    const document = await options.store.read()
    return document === null ? null : JSON.stringify(document)
  }
  const writeIndex = async (task: (current: string | null) => string | null | Promise<string | null>): Promise<void> => {
    if (options.store !== undefined) {
      await options.store.write(async (current) => {
        const raw = current === null ? null : JSON.stringify(current)
        const next = await task(raw)
        if (next === null) return null
        return JSON.parse(next) as RunIndexDocument
      })
      return
    }
    const run = async (): Promise<void> => { await transactIo(io, path, task) }
    const fence = options.resolveFence?.() ?? options.fence
  if (fence !== undefined) await fence.run(run)
    else await run()
  }

  /** Rows THIS process started: its memory is the only truth for them. */
  const owned = new Map<string, RunRecord>()
  /** Rows read from the shared index: the file is the only truth for them. */
  const foreign = new Map<string, RunRecord>()
  /** Cancellation handles — "can this still be stopped", NOT ownership (`settle` drops one). */
  const controllers = new Map<string, AbortController>()

  const instanceId = options.instanceId ?? randomUUID()
  const ownerTtlMs = options.ownerTtlMs ?? 90_000
  const heartbeatMs = options.heartbeatMs ?? 20_000
  const ownersDir = join(options.home, 'merge', 'run-owners')
  const ownerLeasePath = join(ownersDir, instanceId + '.json')
  const writeOwnerLease = async (): Promise<void> => {
    await options.io.writeText(ownerLeasePath, JSON.stringify({ instanceId, pid: process.pid, heartbeatAt: now() }) + '\n')
  }
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined
  if (heartbeatMs > 0) {
    heartbeatTimer = setInterval(() => { void writeOwnerLease().catch(() => {}) }, heartbeatMs)
    heartbeatTimer.unref?.()
  }
  /** Instances whose lease is fresh; `proven:false` means the lease set is unknown. */
  type LiveView = { readonly live: ReadonlySet<string>; readonly proven: boolean }
  const liveInstances = async (): Promise<LiveView> => {
    const live = new Set<string>([instanceId])
    let proven = true
    try {
      if (!(await options.io.exists(ownersDir))) return { live, proven: true }
      for (const entry of await options.io.list(ownersDir)) {
        if (!entry.endsWith('.json')) continue
        let raw: string | null
        try {
          raw = await options.io.readText(join(ownersDir, entry))
        } catch {
          proven = false
          continue
        }
        if (raw === null) continue
        let parsed: { instanceId?: unknown; heartbeatAt?: unknown }
        try {
          parsed = JSON.parse(raw) as { instanceId?: unknown; heartbeatAt?: unknown }
        } catch {
          proven = false
          continue
        }
        if (typeof parsed.instanceId !== 'string' || typeof parsed.heartbeatAt !== 'number') {
          proven = false
          continue
        }
        if (now() - parsed.heartbeatAt <= ownerTtlMs) live.add(parsed.instanceId)
      }
    } catch {
      // A lease directory we could not enumerate is UNKNOWN, not empty.
      proven = false
    }
    return { live, proven }
  }

  /** The ONE wording of the orphan verdict. */
  const ORPHAN_FAILURE = 'no live owner process — the run was interrupted before it settled (orphan)'
  /** A row whose owner cannot be reached: no lease identity (legacy) falls back to
   * pid; a lease identity is judged by its heartbeat, never by pid. An unknown
   * lease set never proves a foreign owner gone (fail closed). */
  const ownerIsGone = (row: RunRecord, view: LiveView): boolean => row.owner !== undefined
    ? view.proven && !view.live.has(row.owner.instanceId)
    : row.pid === undefined || !isProcessAlive(row.pid)
  /** The verdict is materialized ONCE, so its `endedAt` (and the duration a reader sees) is stable. */
  const orphanOf = (row: RunRecord): RunRecord => ({ ...row, state: 'failed', endedAt: now(), failure: ORPHAN_FAILURE })

  /** Every row this process knows, newest first. ALL reads go through here. */
  const view = (): RunRecord[] => [...owned.values(), ...foreign.values()].sort((a, b) => b.startedAt - a.startedAt)

  /** Retained history: every running row plus the newest terminal rows per kind. */
  const capped = (rows: readonly RunRecord[]): RunRecord[] => {
    const live = rows.filter(row => row.state === 'running')
    const done = rows
      .filter(row => TERMINAL.has(row.state))
      .sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt))
    const perKind = new Map<RunKind, RunRecord[]>()
    for (const row of done) {
      const kept = perKind.get(row.kind) ?? []
      if (kept.length < maxRecords) kept.push(row)
      perKind.set(row.kind, kept)
    }
    return [...live, ...[...perKind.values()].flat()].sort((a, b) => b.startedAt - a.startedAt)
  }

  /** One serialization for every run-index write (live first, then terminal, then foreign rows). */
  const serializeIndex = (records: readonly unknown[], foreignRows: readonly unknown[]): string => {
    const kept = capped(records as readonly RunRecord[])
    const live = kept.filter(row => row.state === 'running')
    const done = kept.filter(row => TERMINAL.has(row.state))
    return JSON.stringify({ schemaVersion: RUNS_SCHEMA_VERSION, runs: [...live, ...done, ...foreignRows] }, null, 2)
  }

  /**
   * Update a surviving foreign row in place (identity stable), or add it.
   *
   * Monotone states (0.19.3): a row already known TERMINAL is never shown as `running`
   * again. Only the owner that started a run could make it running, and `settle()` is
   * terminal-once — so a `running` claim for a settled row can only come from a stale
   * writer (an older plane holding an outdated view), and adopting it would propagate the
   * resurrection to every other plane.
   * @returns true when the row was refused as exactly that regression.
   */
  const adopt = (row: RunRecord): boolean => {
    const existing = foreign.get(row.id)
    if (existing === undefined) {
      foreign.set(row.id, row)
      return false
    }
    if (TERMINAL.has(existing.state) && !TERMINAL.has(row.state)) return true
    // Clear what the new row dropped, so nothing is inherited from the previous view.
    delete existing.command
    delete existing.stage
    delete existing.progress
    delete existing.endedAt
    delete existing.resultRef
    delete existing.failure
    delete existing.supersededAt
    delete existing.parentRunId
    Object.assign(existing, row)
    return false
  }

  const persistRequired = async (): Promise<void> => {
    try {
      const live = await liveInstances()
      // Read-modify-write under io.transact when the backend provides it; the node
      // backend serializes in-process only. The file is the
      // BASE and only THIS process's rows are laid over it ("one writer per row"); the
      // single write a non-owner may make is the orphan verdict for a row whose owner is
      // gone. The row read inside this transaction IS the compare-and-swap: if its owner
      // settled it in between, it no longer reads as `running` and is left alone.
      await writeIndex((current) => {
        const onDisk = writableIndex(current)
        const merged = new Map<string, RunRecord>()
        for (const row of onDisk.records) merged.set(row.id, row)
        for (const [id, row] of owned) merged.set(id, row)
        // Repair a stale writer's regression: this process READ the owner's terminal
        // verdict, so re-asserting it is not authoring state — it refuses to propagate a
        // stale overwrite. Without this, a fresh plane would see the resurrected `running`
        // row and hold its in-flight guard (the 0.19.0 symptom, one plane later).
        for (const [id, row] of foreign) {
          const onDiskRow = merged.get(id)
          if (TERMINAL.has(row.state) && onDiskRow !== undefined && !TERMINAL.has(onDiskRow.state)) merged.set(id, row)
        }
        for (const [id, row] of merged) {
          if (row.state === 'running' && !owned.has(id) && ownerIsGone(row, live)) merged.set(id, orphanOf(row))
        }
        // Rows this build does not understand ride along untouched (P2-5): it cannot
        // judge them, and dropping them would erase another writer's record.
        return serializeIndex([...merged.values()], onDisk.foreign)
      })
    } catch (error) {
      const failure = new Error('run-index-persist-failed: ' + (error instanceof Error ? error.message : String(error)))
      ;(failure as { code?: string }).code = 'run-index-persist-failed'
      throw failure
    }
  }

  /** Diagnostic path: a failed index write is warned, never silently treated as success. */
  const persist = async (): Promise<void> => {
    try {
      await persistRequired()
    } catch (error) {
      warn(`evolution-core: could not persist the run index (${error instanceof Error ? error.message : String(error)})`)
    }
  }

  return {
    async load() {
      let raw: string | null
      try {
        raw = await readIndexText()
      } catch (error) {
        // A read FAILURE is not "no runs": say so instead of presenting an empty
        // registry as a clean history (the same three-state rule the probe files use).
        return { ok: false, note: `run index unreadable: ${error instanceof Error ? error.message : String(error)}` }
      }
      const parsed = parseIndex(raw)
      if (!parsed.ok) {
        return { ok: false, note: '运行索引读不出来（不是 JSON，或没有 runs 数组）—— 上一次的运行历史未知（报告不受影响）' }
      }
      // The foreign view is REBUILT wholesale: a row this process does not own is whatever
      // the index says it is, every time. (0.19.0 kept "known" ids frozen, which is how a
      // settled foreign run answered `running` until the observing process restarted.)
      // Surviving rows are updated in place so a reader that held one across the load
      // keeps a live view; rows that vanished from the index are dropped.
      const wasRunning = new Set([...foreign.values()].filter(row => row.state === 'running').map(row => row.id))
      const live = await liveInstances()
      const seen = new Set<string>()
      let converged = 0
      let liveElsewhere = 0
      let followed = 0
      let regressed = 0
      for (const row of parsed.records) {
        if (owned.has(row.id)) continue
        seen.add(row.id)
        if (row.state !== 'running') {
          if (wasRunning.has(row.id)) followed++
          if (adopt(row)) regressed++
          continue
        }
        // A running row whose OWNER is alive belongs to another process sharing this home:
        // genuinely in flight, never rewritten here (review P1-1). A row that cannot name
        // its owner is treated as gone — the conservative side, and what a row written by
        // an older build looks like.
        if (ownerIsGone(row, live)) {
          converged++
          adopt(orphanOf(row))
          continue
        }
        liveElsewhere++
        if (adopt(row)) regressed++
      }
      for (const id of [...foreign.keys()]) {
        if (!seen.has(id)) foreign.delete(id)
      }
      if (converged > 0 || regressed > 0) await persist()
      const notes = [
        parsed.note,
        converged > 0 ? `${converged} run(s) with no live owner were recorded as failed(orphan)` : undefined,
        liveElsewhere > 0 ? `${liveElsewhere} run(s) are in flight in another process sharing this home` : undefined,
        followed > 0 ? `${followed} run(s) settled by their owner were re-read from the index` : undefined,
        regressed > 0 ? `${regressed} settled run(s) stayed settled although the index claimed they were running` : undefined,
      ].filter((note): note is string => note !== undefined)
      return { ok: true, ...(notes.length > 0 ? { note: notes.join('; ') } : {}) }
    },

    async ensureLoaded() {
      const loaded = await this.load()
      if (!loaded.ok) throw new Error(loaded.note ?? 'runs-unreadable')
    },

    async findActive(kind) {
      await this.ensureLoaded()
      return this.inFlight(kind)
    },

    async hasOwner(id) {
      await this.ensureLoaded()
      return this.find(id)?.state === 'running'
    },

    async settleOrphan(id) {
      const run = this.find(id)
      if (run?.state !== 'running') return false
      // Only a row whose owner is gone may be settled by a non-owner. A live
      // owner (this process or another plane) keeps the row; the caller must
      // cancel/wait instead of authoring a terminal verdict.
      if (owned.has(id)) {
        await this.settle(id, { state: 'failed', failure: 'orphan' })
        return this.find(id)?.state !== 'running'
      }
      const live = await liveInstances()
      if (!ownerIsGone(run, live)) return false
      return await this.settleRecovered(id, { state: 'failed', failure: 'orphan' })
    },

    async begin(kind, seed) {
      // The owner lease is written before the row becomes visible to another
      // plane; a row must never point at an instance that has no lease yet.
      await writeOwnerLease()
      // Ask-then-begin has a window; a kind that must be single-flight is
      // checked again at the mutation point, before this process owns a row.
      if (seed?.exclusive === true) {
        for (const record of owned.values()) {
          if (record.kind === kind && record.state === 'running') throw new Error(`run-kind-active:${kind}`)
        }
      }
      const id = randomUUID()
      const startedAt = now()
      const controller = new AbortController()
      controllers.set(id, controller)
      const record: RunRecord = {
        id,
        kind,
        state: 'running',
        startedAt,
        pid: process.pid,
        owner: { instanceId, pid: process.pid },
        ...(seed?.command !== undefined ? { command: seed.command } : {}),
        ...(seed?.parentRunId !== undefined ? { parentRunId: seed.parentRunId } : {}),
        ...(seed?.total !== undefined ? { progress: { done: 0, total: seed.total } } : {}),
      }
      if (seed?.exclusive === true) {
        // Cross-process single-flight: the shared index is read INSIDE the
        // transaction that writes the new row. A live owner of the same kind
        // (including another plane) refuses; a dead owner is an orphan and
        // does not block. Ask-then-begin alone could not see the other plane.
        const live = await liveInstances()
        try {
          await writeIndex((current) => {
            const onDisk = writableIndex(current)
            const busy = [...onDisk.records, ...owned.values()].some(row =>
              row.kind === kind && row.state === 'running' && !ownerIsGone(row, live))
            if (busy) throw new Error(`run-kind-active:${kind}`)
            return serializeIndex([...onDisk.records, record], onDisk.foreign)
          })
        } catch (error) {
          controllers.delete(id)
          throw error
        }
        owned.set(id, record)
      } else {
        // Write-through: answering "started" promises a run another plane can read.
        // The index write is required; a failed write must not yield a phantom handle.
        owned.set(id, record)
        try {
          await persistRequired()
        } catch (error) {
          owned.delete(id)
          controllers.delete(id)
          throw error
        }
      }
      return {
        id,
        kind,
        signal: controller.signal,
        startedAt,
        ...(seed?.command !== undefined ? { command: seed.command } : {}),
        ...(seed?.parentRunId !== undefined ? { parentRunId: seed.parentRunId } : {}),
      }
    },

    async stage(id, stage, progress) {
      const row = owned.get(id)
      if (row === undefined || row.state !== 'running') return
      await writeOwnerLease().catch(() => {})
      row.stage = stage
      if (progress !== undefined) row.progress = { done: progress.done, total: progress.total }
      await persist()
    },

    async supersede(ids) {
      let changed = false
      for (const id of new Set(ids)) {
        const row = owned.get(id)
        if (row === undefined || row.supersededAt !== undefined) continue
        row.supersededAt = now()
        changed = true
      }
      if (changed) await persist()
    },

    async supersedeKind(kind) {
      let marked = 0
      await writeIndex((current) => {
        const onDisk = writableIndex(current)
        const merged = new Map<string, RunRecord>()
        for (const row of onDisk.records) merged.set(row.id, row)
        for (const [id, row] of owned) merged.set(id, row)
        for (const row of merged.values()) {
          if (row.kind !== kind || row.supersededAt !== undefined) continue
          row.supersededAt = now()
          marked += 1
        }
        return serializeIndex([...merged.values()], onDisk.foreign)
      })
      return marked
    },

    async settle(id, outcome) {
      const row = owned.get(id)
      // Terminal-once: a cancel that raced the run's own failure must not flip the
      // answer the operator already read.
      if (row === undefined || TERMINAL.has(row.state)) return
      const previous = { state: row.state, endedAt: row.endedAt, resultRef: row.resultRef, failure: row.failure }
      row.state = outcome.state
      row.endedAt = now()
      if (outcome.resultRef !== undefined) row.resultRef = outcome.resultRef
      if (outcome.failure !== undefined) row.failure = outcome.failure
      try {
        await persistRequired()
      } catch (error) {
        // A failed persist must not consume the only terminal-once attempt: restore
        // the running row so the caller can retry the same settle.
        Object.assign(row, previous)
        throw error
      }
      controllers.delete(id)
    },

    async settleRecovered(id, outcome) {
      const local = owned.get(id)
      if (local !== undefined) {
        await this.settle(id, outcome)
        return owned.get(id)?.state === outcome.state
      }
      let changed = false
      const live = await liveInstances()
      await writeIndex((current) => {
        const onDisk = writableIndex(current)
        const row = onDisk.records.find(item => item.id === id)
        if (row === undefined) return current
        // The two admissible sources: an unresolved running row with a dead owner, or
        // the orphan verdict load() already materialized. Anything else is a real
        // terminal answer (someone's cancel/success) and stays put.
        const recoverable = (row.state === 'running' && ownerIsGone(row, live))
          || (row.state === 'failed' && row.failure === ORPHAN_FAILURE)
        if (!recoverable) return current
        changed = true
        const next: RunRecord = {
          ...row,
          state: outcome.state,
          endedAt: now(),
          ...(outcome.resultRef === undefined ? {} : { resultRef: outcome.resultRef }),
          ...(outcome.failure === undefined ? {} : { failure: outcome.failure }),
        }
        return serializeIndex(onDisk.records.map(item => item.id === id ? next : item), onDisk.foreign)
      })
      // Rebuild the foreign view so this process answers the upgraded verdict at once.
      if (changed) await this.load()
      return changed
    },

    inFlight(kind) {
      return view().find(row => row.state === 'running' && (kind === undefined || row.kind === kind))
    },

    lastSettledAt(kind) {
      return view().find(row => TERMINAL.has(row.state) && (kind === undefined || row.kind === kind))?.endedAt
    },

    runs(kind) {
      return kind === undefined ? capped(view()) : capped(view().filter(row => row.kind === kind))
    },

    find(id) {
      return owned.get(id) ?? foreign.get(id)
    },

    cancel(id) {
      // Only work THIS process started can be stopped. A running row loaded from the
      // index belongs to another process sharing this home (review P1-1), and marking it
      // cancelled here would fabricate a terminal state for work that is still running
      // there — so an unowned id is refused, not "cancelled". (`controllers` is the
      // right test here precisely because it is about stopping, not about authority.)
      const controller = controllers.get(id)
      if (controller === undefined) return false
      const row = owned.get(id)
      if (row === undefined || row.state !== 'running') return false
      controller.abort()
      controllers.delete(id)
      row.state = 'cancelled'
      row.endedAt = now()
      row.failure = 'cancelled by operator'
      void persist()
      return true
    },

    cancelAll() {
      let count = 0
      for (const id of [...controllers.keys()]) {
        if (this.cancel(id)) count++
      }
      return count
    },

    dispose() {
      if (heartbeatTimer !== undefined) {
        clearInterval(heartbeatTimer)
        heartbeatTimer = undefined
      }
      void options.io.remove(ownerLeasePath).catch(() => {})
    },
  }
}
