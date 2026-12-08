/**
 * The family's ONE versioned-JSON-sidecar writer: the fence → transact carrier,
 * the future-version discipline, and the corrupt-body postures.
 *
 * Four writers used to copy the same branches — read inside the transact,
 * refuse a newer on-disk version, decide what a body this runtime cannot
 * interpret means, encode and write back. Those branches each have real
 * incident provenance (L-1, L-2, N14, S2-14, A2-11, F-338) and the postures are
 * deliberately different, so only the MECHANISM is shared here: a domain keeps
 * its own decode/encode and DECLARES its posture, and the layer executes it.
 *
 * Postures (one per writer, never a fallback default):
 * - `quarantine-heal` (usage): copy the original bytes to `<file>.corrupt`,
 *   report, and continue on the usable state. A FAILED copy refuses the write —
 *   the bytes on disk are the only recovery source, so they are never
 *   overwritten (v21 L-2; telemetry freezes rather than destroys).
 * - `preserve-freeze` (curator suppression RMW): keep the bytes, report, refuse
 *   this write. A suppression list cannot be healed from its own damaged file.
 * - `drop-append` (mutation audit): keep the bytes, report, drop this append.
 *   Auditing is best-effort: the record is lost, the file is not.
 * - `overwrite` (the plain suppression writer): the historical plain-writer
 *   posture, where a malformed body is replaced with the writer's own shape.
 *
 * Version discipline: a body declaring a version NEWER than the writer
 * understands is never downgraded — every posture preserves the bytes and
 * reports first. The report STAGE is domain-routed because the writers
 * disagree on the fallback (usage's future-version refusal must fall back to
 * `console.warn` when the caller supplied no callback; its healing messages are
 * observable only through that callback).
 *
 * The evolution event log is NOT routed through this policy: it has F-338's
 * stricter "any non-current version" rule, a THROW-based refusal, closure state
 * reset on a lock-retry, and rotation side effects inside the same transaction.
 * Memory's markdown store is not JSON either. Both use {@link transactFenced},
 * so the fence→transact order still has one owner.
 *
 * @module @deepseek-ai/dsh-evolution-core
 */

import { withWrite } from './concurrency/index.ts'
import { isRecord } from './guards.ts'
import { transactIo, type EvolutionIoLike } from './io.ts'

/** Structural fence port: the family HomeFence (and every test double) satisfies it. */
export interface SidecarFence {
  run<T>(body: () => Promise<T>): Promise<T>
}

/**
 * Run one durable write under the family's write order: the optional
 * cross-process fence OUTSIDE the backend transact (the process-local write
 * lock). Every sidecar writer and memory's text store open their write here, so
 * the fence→transact sequence has ONE owner.
 * @param io - the family IO seam.
 * @param path - the file this transaction owns.
 * @param fence - the optional family fence; absent only when the caller already holds one.
 * @param task - the in-transaction read-modify-write.
 * @returns the backend's committed-with-warning list, when it reports one.
 */
export async function transactFenced(
  io: EvolutionIoLike,
  path: string,
  fence: SidecarFence | undefined,
  task: (current: string | null) => string | null | Promise<string | null>,
): Promise<readonly string[] | undefined> {
  const run = async (): Promise<readonly string[] | undefined> => await transactIo(io, path, task)
  return fence === undefined ? await run() : await withWrite({ fence }, run)
}

/**
 * The future-version predicate (A2-11/F-338/S3-5): a parsed body whose
 * top-level `version` is a number ABOVE `supported` was written by a newer
 * runtime and must never be rewritten down by this one. An absent or
 * differently-typed version is the legacy shape each domain keeps tolerating
 * exactly as before.
 * @param parsed - the parsed sidecar body.
 * @param supported - the newest version this runtime understands.
 * @returns the declared version, or undefined when the body is not newer.
 */
export function newerThanSupported(parsed: unknown, supported: number): number | undefined {
  if (!isRecord(parsed)) return undefined
  const version = parsed.version
  return typeof version === 'number' && version > supported ? version : undefined
}

/** What a writer does with a body it cannot interpret. See the module doc. */
export type SidecarCorruptPosture = 'quarantine-heal' | 'preserve-freeze' | 'drop-append' | 'overwrite'

/** The stage a policy message belongs to; the domain routes each stage. */
export type SidecarStage = 'future-version' | 'refused' | 'quarantine-failed' | 'healed'

/**
 * Domain-routed reporting. This layer never calls console itself: usage hands
 * healing messages to its optional `onQuarantine` callback (and only the
 * future-version refusal falls back to console.warn), the other writers always
 * warn.
 */
export type SidecarReport = (stage: SidecarStage, message: string) => void

/**
 * Message templates. Each domain words its own refusals VERBATIM, so the
 * shared layer can never rewrite a user-visible message; an absent template
 * means that branch is silent for that writer (usage's healing paths are
 * silent when the caller has no callback).
 */
export interface SidecarMessages<C> {
  readonly futureVersion?: ((version: number) => string) | undefined
  readonly refused?: ((cause: C) => string) | undefined
  readonly quarantineFailed?: ((cause: C) => string) | undefined
  readonly healed?: ((cause: C) => string) | undefined
}

/**
 * What `decode` found in the current body. `cause` is domain data the domain's
 * message templates close over (the bad entry names, the parse error, …), so
 * the wording stays with the domain.
 */
export type SidecarDecode<T, C> =
  | { readonly kind: 'ok'; readonly state: T }
  | { readonly kind: 'salvage'; readonly state: T; readonly cause: C }
  | { readonly kind: 'corrupt'; readonly cause: C }
  | { readonly kind: 'future'; readonly version: number }

/** One sidecar writer and the policy it declares. */
export interface SidecarWriter<T, C = undefined> {
  readonly io: EvolutionIoLike
  readonly path: string
  readonly fence?: SidecarFence | undefined
  readonly posture: SidecarCorruptPosture
  /** The state a MISSING — or, under `overwrite`, an unusable — body starts from. */
  readonly fresh: () => T
  readonly decode: (raw: string) => SidecarDecode<T, C>
  readonly encode: (state: T) => string
  readonly messages?: SidecarMessages<C> | undefined
  readonly report?: SidecarReport | undefined
}

/**
 * SYS-G4-R7: the body of the write is carried over a medium, not a file path, so
 * a v2 store domain can be the medium without a second `EvolutionIoLike` bridge.
 * The file medium is one implementation; the store domain medium another (both
 * live with their domain, not here).
 */
export interface SidecarMedium {
  /** Readable identity used in messages and as the `<label>.corrupt` sibling. */
  readonly label: string
  /** Read the current body; a MISSING body is null (an unreadable medium must throw). */
  read(): Promise<string | null>
  /** Run the write inside the medium's own lock/transaction (a file transact, a store commit). */
  transact(task: (current: string | null) => string | null | Promise<string | null>): Promise<void>
  /** Recovery copy for `quarantine-heal`; true when the bytes were preserved. */
  quarantine(bytes: string): Promise<boolean>
}

/** The file medium: read/transact through the family IO seam, copy the sibling file. */
export function fileSidecarMedium(io: EvolutionIoLike, path: string, fence?: SidecarFence | undefined): SidecarMedium {
  return {
    label: path,
    read: async () => await io.readText(path),
    transact: async task => { await transactFenced(io, path, fence, task) },
    quarantine: async bytes => await io.writeText(`${path}.corrupt`, bytes).then(() => true, () => false),
  }
}

/**
 * One read-modify-write of a versioned JSON sidecar.
 *
 * `body` receives the state decoded from the current body (or `fresh()` when
 * the medium has none, or when an `overwrite` writer replaces an unusable one)
 * and returns the next state; `null` keeps the on-disk bytes (a refusal/no-op).
 * A corrupt body never throws — the declared posture decides and the report
 * carries the message. A READ failure still surfaces from the medium: an
 * unreadable body must never be treated as a missing one (S2-14).
 * @param writer - the sidecar, its decode/encode and its corrupt-body posture.
 * @param body - the domain's in-transaction mutation.
 */
export async function transactSidecar<T, C>(
  writer: SidecarWriter<T, C>,
  body: (state: T) => T | null | Promise<T | null>,
): Promise<void> {
  await transactSidecarOn(fileSidecarMedium(writer.io, writer.path, writer.fence), writer, body)
}

/**
 * The medium form of {@link transactSidecar}: one implementation for every
 * carrier (the file writer above and the v2 store domains, SYS-G4-R7).
 * @param medium - where the body lives.
 * @param writer - the sidecar, its decode/encode and its corrupt-body posture.
 * @param body - the domain's in-transaction mutation.
 */
export async function transactSidecarOn<T, C>(
  medium: SidecarMedium,
  writer: Omit<SidecarWriter<T, C>, 'io' | 'path' | 'fence'>,
  body: (state: T) => T | null | Promise<T | null>,
): Promise<void> {
  const report = (stage: SidecarStage, message: string | undefined): void => {
    if (message !== undefined) writer.report?.(stage, message)
  }
  await medium.transact(async (current) => {
    let state: T
    if (current === null) {
      state = writer.fresh()
    } else {
      const decoded = writer.decode(current)
      if (decoded.kind === 'future') {
        // A2-11/L-1: a newer on-disk schema is never downgraded, and the freeze
        // is never silent where the domain's template exists.
        report('future-version', writer.messages?.futureVersion?.(decoded.version))
        return current
      }
      if (decoded.kind === 'ok') {
        state = decoded.state
      } else if (writer.posture === 'preserve-freeze' || writer.posture === 'drop-append') {
        // Both keep the whole body; only the wording differs. A salvaged state
        // is deliberately ignored here: healing is the quarantine posture's
        // decision, and a non-healing writer must not silently adopt a subset.
        report('refused', writer.messages?.refused?.(decoded.cause))
        return current
      } else if (writer.posture === 'overwrite') {
        // The historical plain-writer posture: replace the unusable body with
        // this writer's own shape.
        state = writer.fresh()
      } else {
        // quarantine-heal: the rescue copy is attempted BEFORE anything is
        // written. Its failure keeps the freeze (and says so where the domain
        // has a message) because the on-disk bytes are the only recovery source.
        const copied = await medium.quarantine(current)
        if (!copied) {
          report('quarantine-failed', writer.messages?.quarantineFailed?.(decoded.cause))
          return current
        }
        report('healed', writer.messages?.healed?.(decoded.cause))
        state = decoded.kind === 'salvage' ? decoded.state : writer.fresh()
      }
    }
    const next = await body(state)
    return next === null ? current : writer.encode(next)
  })
}
