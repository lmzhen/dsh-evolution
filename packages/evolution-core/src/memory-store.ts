/**
 * File-backed durable memory with Hermes-compatible semantics.
 * Stores are MEMORY.md and USER.md under $DSH_HOME/memories (~/.dsh/memories).
 */

import { basename, join } from 'node:path'
import { nodeEvolutionIo, TransactionNotInvokedError, type EvolutionIoLike } from './io.ts'
import { transactFenced } from './json-sidecar.ts'
import { resolveStoreService, type StoreService, type StoreServiceSource } from './store/service.ts'
import { evolutionRoot } from './state-store.ts'
import { makeSerialQueue } from './serial.ts'
import { payloadText } from './payload.ts'
import { checkMemoryOperation } from './memory-validation.ts'
import { scanMemoryThreats, type ScanOptions } from './threats.ts'
import { ENTRY_DELIMITER, DEFAULT_MEMORY_CHAR_LIMIT, DEFAULT_USER_CHAR_LIMIT, DEFAULT_CONSOLIDATION_FAILURES } from './constants.ts'
import { measureText, truncateGraphemes } from './text-metrics.ts'


/**
 * Read-guard factor: a memory file larger than this multiple of its target's
 * char limit is treated as externally corrupted and skipped instead of being
 * read whole (aligned with claw `tools/memory.ts` size guard, which uses the
 * same 10× bound around a file that should never exceed the store limit).
 */
const READ_GUARD_FACTOR = 10

/**
 * Consolidation-failure backoff window (package-private, rc.42 audit P2-1):
 * only failures inside the window count toward `maxConsolidationFailures`.
 * The store cannot observe turn boundaries, so the model-facing "this turn"
 * phrasing is approximated with ten minutes — generous enough to cover one
 * turn's retry loop, short enough that a failure yesterday never makes today's
 * first refusal say "stop retrying".
 */
const FAILURE_WINDOW_MS = 10 * 60_000

/**
 * Recoverable-error preview bounds (B-line G5, Hermes `_previews` parity):
 * failed replace/remove/batch calls echo the current entries so the model can
 * self-recover without re-reading the store. Bounded to five entries of eighty
 * characters each; package-private because it is an error-message shape, not a
 * behavior switch.
 */
const ERROR_PREVIEW_ENTRIES = 5
const ERROR_PREVIEW_WIDTH = 80

function previewEntries(entries: string[]): string {
  if (entries.length === 0) return ''
  const shown = entries.slice(0, ERROR_PREVIEW_ENTRIES).map((entry) => {
    const text = entry.length > ERROR_PREVIEW_WIDTH ? truncateGraphemes(entry, ERROR_PREVIEW_WIDTH) : entry
    return `- ${text}`
  })
  const more = entries.length > ERROR_PREVIEW_ENTRIES ? `\n  (+${entries.length - ERROR_PREVIEW_ENTRIES} more)` : ''
  return `\n\nCurrent entries (preview):\n${shown.join('\n')}${more}`
}

export type MemoryTarget = 'memory' | 'user'

/** What a batch may do to the file: grow (add/replace) or shrink (remove-only). */
type MemoryWriteCapability = 'grow' | 'shrink'

/** Shrink-only batches still refuse to load a pathologically large file (v33 R2-1). */
const SHRINK_LOAD_CEILING = 64 * 1024 * 1024

export interface MemoryOperation {
  action: 'add' | 'replace' | 'remove'
  facts?: string | undefined
  /** PLAN-R2 P2-6 (2026-09-16): the dsh-evolution-memory contract's alias. applyBatchCore
   * resolves the pair through core's `payloadText` (T3-06/A34), so a provider
   * reusing this store directly can write the tool-memory schema shape without
   * a normalization shim. */
  content?: string | undefined
  old_text?: string | undefined
}

export interface MemoryApplyResult {
  ok: boolean
  message: string
  entries: string[]
  /** Raw UTF-16 code units; the display/compat fact, never the token judgement. */
  chars: number
  /** Active limit: tokens when token mode is configured, otherwise the legacy char limit. */
  limit: number
  /** Estimated tokens for the same entries; present on public add/applyBatch results. */
  tokens?: number
  /** Token budget when token mode is configured; absent in legacy char mode. */
  tokenLimit?: number
}

interface MemoryUsage {
  readonly chars: number
  readonly tokens: number
}

/** Count one entry list in both units; empty is zero in both. */
function usageOf(entries: readonly string[]): MemoryUsage {
  const text = entries.join(ENTRY_DELIMITER)
  return { chars: text.length, tokens: text.length === 0 ? 0 : measureText(text).tokens.value }
}

export function memoryRoot(env: NodeJS.ProcessEnv = process.env): string {
  // V9-05 (0.3.51): single resolver — evolutionRoot() holds the ONLY
  // DSH_HOME empty/whitespace fallback; the old bare `||` here resolved
  // `DSH_HOME=" "` to a CWD-relative " /memories" sidecar.
  return join(evolutionRoot(env), 'memories')
}

function fileFor(root: string, target: MemoryTarget): string {
  return join(root, target === 'memory' ? 'MEMORY.md' : 'USER.md')
}

function normalizeEntries(raw: string): string[] {
  return raw.split(ENTRY_DELIMITER).map(entry => entry.trim()).filter(Boolean)
}

function render(entries: string[]): string {
  return entries.join(ENTRY_DELIMITER) + '\n'
}

function stripDatePrefix(entry: string): string {
  return entry.replace(/^## \d{4}-\d{2}-\d{2}\n/, '')
}

/** F-201: does `content` carry the on-disk entry delimiter or a trailing
 * `\n§` fragment that would combine with the render terminator into a real
 * delimiter boundary? Both split the fact into multiple entries on read-back
 * (and a delimiter-ending fact is permanent drift — `render(entries)!==raw`
 * bricks every later write). A leading/plain `§` is safe and round-trips. */
function hasEntryDelimiter(content: string): boolean {
  return content.includes(ENTRY_DELIMITER) || content.endsWith('\n§')
}

export interface MemoryFence {
  run<T>(body: () => Promise<T>): Promise<T>
}

/**
 * SYS-G4-R7: one memory document as a DOMAIN medium.
 *
 * The memory store used to receive an `EvolutionIoLike` wrapper that mapped
 * `MEMORY.md`/`USER.md` into MVCC domains — a second thirteen-method IO
 * implementation. It only needs these five operations, so it takes them
 * explicitly: the file medium (legacy homes, the default) and the v2
 * store-domain medium are the only two implementations.
 */
export interface MemoryDocumentMedium {
  /** Path the messages and backups name (the document's canonical file path). */
  readonly label: string
  /** Byte size of the stored document, null when absent/unknown. */
  size(): Promise<number | null>
  /** Read the raw document, null when absent. */
  read(): Promise<string | null>
  /** Fence→transaction read-modify-write of the raw document. */
  transact(task: (current: string | null) => string | null | Promise<string | null>): Promise<void>
  /** Best-effort raw copy beside the document, null when no file exists (v2). */
  backup(): Promise<string | null>
}

/** The file medium: the historical document file through the family IO seam. */
export function fileMemoryMedium(io: EvolutionIoLike, path: string, fence?: MemoryFence | undefined): MemoryDocumentMedium {
  return {
    label: path,
    size: async () => io.size === undefined ? null : await io.size(path),
    read: async () => await io.readText(path),
    transact: async task => { await transactFenced(io, path, fence, task) },
    backup: async () => {
      const backup = `${path}.bak`
      // P3-13 (v14): stage the copy under a transient name and only then replace
      // the fixed `.bak`, so a FAILED copy leaves the previous backup intact.
      const staging = `${backup}.${process.pid}.${Date.now().toString(36)}.tmp`
      try {
        await io.remove(staging).catch(() => { /* harmless: the copy overwrites */ })
        await io.copy(path, staging)
        await io.rename(staging, backup)
        return backup
      } catch {
        await io.remove(staging).catch(() => { /* both names are best-effort */ })
        return null
      }
    },
  }
}

/**
 * The v2 store-domain medium (SYS-G4-R7). The value shape is the migrated
 * `{text}` document; the oversize guard measures the VALUE bytes (there is no
 * file to stat), and the pre-refusal backup is unavailable — a store refusal
 * keeps the committed value recoverable through its own snapshot history, so
 * `backup()` answers null exactly like a failed file copy does.
 */
export function storeMemoryMedium(service: StoreServiceSource, domain: 'memoryFile' | 'userFile', label: string): MemoryDocumentMedium {
  const serviceOf = (): StoreService => {
    const resolved = resolveStoreService(service)
    if (resolved === undefined) throw new Error('memory-store: evolutionStore service is required while the v2 store is active')
    return resolved
  }
  const textOf = (value: unknown): string | null => {
    if (value === null || value === undefined) return null
    const text = (value as { text?: unknown }).text
    if (typeof text !== 'string') throw new Error('memory-store: the domain value is not a {text} document')
    return text
  }
  return {
    label,
    size: async () => {
      const text = textOf((await serviceOf().query('memory.rw', [domain])).snapshot.domains[domain])
      return text === null ? null : Buffer.byteLength(text, 'utf8')
    },
    read: async () => textOf((await serviceOf().query('memory.rw', [domain])).snapshot.domains[domain]),
    transact: async task => {
      await serviceOf().command({
        commandId: 'memory.rw',
        domains: [domain],
        source: 'command',
        change: async current => {
          const next = await task(textOf(current.domains[domain]))
          return { [domain]: next === null ? null : { text: next } }
        },
      })
    },
    backup: async () => null,
  }
}

/** The two memory documents' media (the constructor's default: both files). */
export function fileMemoryMediums(io: EvolutionIoLike, root: string, fence?: MemoryFence | undefined): { memory: MemoryDocumentMedium; user: MemoryDocumentMedium } {
  return {
    memory: fileMemoryMedium(io, fileFor(root, 'memory'), fence),
    user: fileMemoryMedium(io, fileFor(root, 'user'), fence),
  }
}

/** The two memory documents' media under the v2 marker (one domain each). */
export function storeMemoryMediums(root: string, service: StoreServiceSource): { memory: MemoryDocumentMedium; user: MemoryDocumentMedium } {
  return {
    memory: storeMemoryMedium(service, 'memoryFile', fileFor(root, 'memory')),
    user: storeMemoryMedium(service, 'userFile', fileFor(root, 'user')),
  }
}

export interface MemoryStoreOptions {
  /** Legacy character budgets; converted once when no token budget is supplied. */
  memoryCharLimit?: number
  userCharLimit?: number
  /** Token budgets; the judged unit when present. */
  memoryTokenLimit?: number
  userTokenLimit?: number
  addDatePrefix?: boolean
  root?: string
  maxConsolidationFailures?: number
  io?: EvolutionIoLike
  /** SYS-G4-R7: the two documents' media; omitted builds the file medium. */
  mediums?: { readonly memory?: MemoryDocumentMedium | undefined; readonly user?: MemoryDocumentMedium | undefined } | undefined
  /** Optional shared family fence; all single-file RMWs run inside it. */
  fence?: MemoryFence
  /** V10-03 (P2-18): deployment-declared benign pattern labels (ScanOptions.
   * excludeLabels) applied to every threat check of this store (writes and
   * the renderContext filter). Default empty — the strict ANY-hit-blocks
   * policy is unchanged; deploy configs opt in. */
  threatExemptLabels?: readonly string[]
}

export type { EvolutionIoLike }

export class MemoryStore {
  readonly memoryLimit: number
  readonly userLimit: number
  private readonly memoryTokenLimit: number | undefined
  private readonly userTokenLimit: number | undefined
  readonly addDatePrefix: boolean
  readonly root: string
  private readonly maxFailures: number
  private readonly io: EvolutionIoLike
  /** SYS-G4-R7: the two documents' domain media (file by default, store under v2). */
  private readonly mediums: { readonly memory: MemoryDocumentMedium; readonly user: MemoryDocumentMedium }
  /** V10-03 (P2-18): see MemoryStoreOptions.threatExemptLabels. */
  private readonly threatExemptLabels: readonly string[]
  /** V6-16 (0.3.37): same-process RMW serialization (the SkillLibrary queue) —
   * on a backend WITHOUT a transact lock two concurrent callers compute on the
   * same old content and the last rename wins, silently dropping one op's
   * update. The node backend's cross-process lock already serializes; this
   * chain covers the no-transact custom backends. */
  private readonly serial = makeSerialQueue()
  private failureCount = 0
  private lastFailureAt = 0

  constructor(options: MemoryStoreOptions = {}) {
    this.io = options.io ?? nodeEvolutionIo()
    this.root = options.root ?? memoryRoot()
    const files = fileMemoryMediums(this.io, this.root, options.fence)
    this.mediums = {
      memory: options.mediums?.memory ?? files.memory,
      user: options.mediums?.user ?? files.user,
    }
    this.memoryTokenLimit = options.memoryTokenLimit
    this.userTokenLimit = options.userTokenLimit
    this.memoryLimit = options.memoryTokenLimit ?? options.memoryCharLimit ?? DEFAULT_MEMORY_CHAR_LIMIT
    this.userLimit = options.userTokenLimit ?? options.userCharLimit ?? DEFAULT_USER_CHAR_LIMIT
    this.addDatePrefix = options.addDatePrefix ?? false
    this.maxFailures = options.maxConsolidationFailures ?? DEFAULT_CONSOLIDATION_FAILURES
    this.threatExemptLabels = options.threatExemptLabels ?? []
  }

  /** V10-03 (P2-18): ScanOptions shared by every threat check of this store —
   * the constructor's exempt labels, empty by default (behavior unchanged). */
  private threatScanOptions(): ScanOptions {
    return this.threatExemptLabels.length > 0 ? { excludeLabels: this.threatExemptLabels } : {}
  }

  /** V10-03 (P2-18): the strict-scan write gate. A block message names the hit
   * label (scanMemoryThreats already embeds it) plus the self-heal hint. */
  private memoryThreatBlock(text: string): string | null {
    // A2-16 (v18): scanMemoryThreats already appends its exemption hint;
    // a store-side append duplicated the sentence (the old THREAT_EXEMPT_HINT
    // export was removed in v21 — see threats.ts THREAT_EXEMPTION_HINT).
    return scanMemoryThreats(text, undefined, this.threatScanOptions())
  }

  limitFor(target: MemoryTarget): number {
    return target === 'memory' ? this.memoryLimit : this.userLimit
  }

  /** The document medium of one target (SYS-G4-R7: file or v2 store domain). */
  private medium(target: MemoryTarget): MemoryDocumentMedium {
    return target === 'memory' ? this.mediums.memory : this.mediums.user
  }

  /** Token budget when the target opted into token mode; undefined keeps legacy chars. */
  private tokenLimitFor(target: MemoryTarget): number | undefined {
    return target === 'memory' ? this.memoryTokenLimit : this.userTokenLimit
  }

  /** The value the active gate compares: tokens in token mode, UTF-16 chars otherwise. */
  private judgedValue(target: MemoryTarget, usage: MemoryUsage): number {
    return this.tokenLimitFor(target) === undefined ? usage.chars : usage.tokens
  }

  /** Unit noun for model-facing messages; legacy mode keeps its old wording. */
  private unitFor(target: MemoryTarget): 'tokens' | 'chars' {
    return this.tokenLimitFor(target) === undefined ? 'chars' : 'tokens'
  }

  /**
   * Byte ceiling for the oversized-read guard. It is NOT the token budget:
   * a token cannot be compared to bytes. Token mode uses a conservative byte
   * envelope so a canonical English/CJK file is never mistaken for corruption.
   */
  private byteGuardFor(target: MemoryTarget): number {
    const tokenLimit = this.tokenLimitFor(target)
    if (tokenLimit === undefined) return this.limitFor(target) * READ_GUARD_FACTOR
    return Math.max(16 * 1024, tokenLimit * 4 * READ_GUARD_FACTOR)
  }

  /** Add the public dual-unit facts to one internal result. */
  private decorateResult(target: MemoryTarget, result: MemoryApplyResult): MemoryApplyResult {
    const usage = usageOf(result.entries)
    const tokenLimit = this.tokenLimitFor(target)
    return {
      ...result,
      chars: usage.chars,
      tokens: usage.tokens,
      ...(tokenLimit === undefined ? {} : { tokenLimit }),
    }
  }

  /** P2-1 (v18): the generated date prefix participates in duplicate detection
   * only when THIS store writes it. With addDatePrefix=false a fact's own
   * leading `## YYYY-MM-DD\n` is content, not a generated prefix. */
  private dedupeKey(entry: string): string {
    return this.addDatePrefix ? stripDatePrefix(entry) : entry
  }

  /**
   * Read-guard probe: `{ size, byteLimit }` when the on-disk file exceeds the
   * target's byte ceiling, `null` when it is absent, unknown, under the bound,
   * or the target has no limit configured. The ceiling is bytes, never the
   * token/char budget itself.
   */
  private async oversizedFile(target: MemoryTarget): Promise<{ size: number; byteLimit: number } | null> {
    const size = await this.medium(target).size()
    if (size === null || size === undefined) return null
    const limit = this.limitFor(target)
    if (limit <= 0) return null
    const byteLimit = this.byteGuardFor(target)
    return size > byteLimit ? { size, byteLimit } : null
  }

  async read(target: MemoryTarget): Promise<string[]> {
    return (await this.readProbe(target)).entries
  }

  /**
   * One read observation for callers that need the oversized verdict too.
   * `renderContext` used to re-stat an empty target to decide whether it was
   * empty or skipped; the same call now carries both facts.
   */
  private async readProbe(target: MemoryTarget): Promise<{ entries: string[]; oversized: { size: number; byteLimit: number } | null }> {
    // Oversized files are skipped whole (claw alignment); a later write to the
    // same target is refused via `oversizedRefusal` instead of overwriting.
    const oversized = await this.oversizedFile(target)
    if (oversized !== null) return { entries: [], oversized }
    const raw = await this.medium(target).read()
    return { entries: raw === null ? [] : [...new Set(normalizeEntries(raw))], oversized: null }
  }

  // 0.3.16 (S1.10, D-2): `write()` was a bare public write path bypassing
  // transact/threat-scan/drift checks, with ZERO callers in the family —
  // removed. Memory mutations go through `applyBatch` only.

  resetFailures(): void {
    this.failureCount = 0
  }

  private failure(target: MemoryTarget, message: string, entries: string[]): MemoryApplyResult {
    // Rolling-window decay (rc.42 audit P2-1): the backoff counter used to be
    // process-lifetime, so three failures EVER — across turns and sessions —
    // made every later failure say "stop retrying" even though the model had
    // moved on. The store cannot see turn boundaries, so "this turn" is
    // approximated with a window: failures older than it stop counting and
    // the counter restarts from one.
    if (Date.now() - this.lastFailureAt > FAILURE_WINDOW_MS) this.failureCount = 0
    this.lastFailureAt = Date.now()
    this.failureCount += 1
    const chars = entries.join(ENTRY_DELIMITER).length
    if (this.failureCount > this.maxFailures) {
      return {
        ok: false,
        message: `本轮记忆整理已失败 ${this.failureCount} 次。请停止重试记忆调用，继续处理用户的任务。${previewEntries(entries)}`,
        entries, chars, limit: this.limitFor(target),
      }
    }
    return { ok: false, message: `${message}${previewEntries(entries)}`, entries, chars, limit: this.limitFor(target) }
  }

  /**
   * StorageHint percentage must clamp at 100 like the render header: a drifted
   * entry can push usage past the limit, and "Storage at 125%" contradicts the
   * clamped usage indicator. The percentage is computed in the ACTIVE unit.
   */
  private storageHint(target: MemoryTarget, usage: MemoryUsage): string {
    const limit = this.limitFor(target)
    if (limit <= 0) return ''
    const value = this.judgedValue(target, usage)
    const percent = Math.min(100, Math.floor((value * 100) / limit))
    return percent >= 80 ? ` ⚠️ Storage at ${percent}% (${value}/${limit} ${this.unitFor(target)}).` : ''
  }

  /**
   * Best-effort raw-copy backup of the on-disk file to `<file>.bak` before a
   * refusal, so an externally modified (or oversized) file stays recoverable.
   * Copies bytes instead of reading them so a pathologically large file is
   * never loaded just to back it up. Failure to back up does not change the
   * refusal semantics. V8-23⑫ (0.3.49): ONE fixed backup name per target —
   * a fresh refusal overwrites it (the previous timestamped names accumulated
   * per drift incident with no retention policy). V9-08 (0.3.51) declares the
   * two failure shapes: (1) the pre-copy remove of the previous `.bak` fails —
   * harmless, because the copy contract is overwrite (`cp force`);
   * (2) the copy itself fails (disk/backend) — returns `null` and the refusal
   * message simply carries no backup suffix; the refusal semantics and the
   * on-disk file are untouched either way.
   */
  private async backupFile(target: MemoryTarget): Promise<string | null> {
    return await this.medium(target).backup()
  }

  /**
   * Read-guard refusal for write paths. Returns the refusal result when the
   * target file is oversized, `null` otherwise. The file is skipped for
   * reading (never loaded), backed up by raw copy, and the model is told to
   * fix it manually — mirroring the drift refusal so corrupted state is never
   * silently overwritten.
   */
  private async oversizedRefusal(target: MemoryTarget): Promise<MemoryApplyResult | null> {
    const oversized = await this.oversizedFile(target)
    if (!oversized) return null
    const backup = await this.backupFile(target)
    const suffix = backup ? ` 已把备份保存到 ${basename(backup)}。` : ''
    return {
      ok: false,
      message: `记忆文件为 ${oversized.size} 字节（上限 ${oversized.byteLimit}）—— 跳过读取。${suffix} 请手动修复该文件后重试。`,
      entries: [], chars: 0, limit: this.limitFor(target),
    }
  }

  /**
   * The ONE memory write skeleton (V27 G2.5): oversized read-guard pre-transact,
   * one transaction over the target path, and the C-01 structured refusal when a
   * backend never invokes the task. `addChained` and `applyBatchChained` supply
   * only their own in-transaction core, so the two write paths cannot drift in
   * their guard order, their missing-file handling or their error text.
   *
   * P1-10: the fence→transact half is the shared sidecar carrier
   * ({@link transactFenced}). The memory-only strategy stays here — the
   * oversized pre-read guard, the canonical-drift refusal (a structured
   * refusal the model can recover from, the OPPOSITE posture to usage's
   * quarantine-heal) and the result contract.
   *
   * @param target - memory target being written
   * @param core - the in-transaction read-modify-write for the locked body
   * @param capability - v29 MEM-02: "shrink" means every queued operation REMOVES an entry
   *   (the recovery path for a limit lowered under existing content). The
   *   oversized read-guard is skipped for these batches: a canonical file
   *   written under a ≥10× higher limit trips the `limit × 10` byte bound, and
   *   the guard's "fix the file manually" refusal would pre-empt exactly the
   *   shrink recovery MEM-01 advertises. The load is bounded by what the store
   *   itself wrote under the old limit.
   * @returns the core's result, or the oversized / contract-violation refusal
   */
  private async chainedWrite(
    target: MemoryTarget,
    core: (raw: string) => Promise<{ result: MemoryApplyResult; write: string | null }>,
    capability: MemoryWriteCapability,
  ): Promise<MemoryApplyResult> {
    // M-7 (v3 audit): the oversized read-guard must run BEFORE the transact —
    // inside it, node transact has already loaded the whole file, so the
    // "skipped for reading (never loaded)" contract only holds pre-lock.
    // v33 R2-1: the shrink capability keeps a hard ceiling — a pathological
    // (externally corrupted) file must not be loaded whole just because the
    // batch is remove-only.
    if (capability === 'grow') {
      const refusal = await this.oversizedRefusal(target)
      if (refusal) return refusal
    } else {
      const size = await this.medium(target).size()
      if (typeof size === 'number' && size > SHRINK_LOAD_CEILING) {
        return {
          ok: false,
          message: `记忆文件为 ${size} 字节 —— 即使只做删除批处理也过大、无法加载。请手动修复该文件后重试。`,
          entries: [], chars: 0, limit: this.limitFor(target),
        }
      }
    }
    let outcome: MemoryApplyResult | undefined
    try {
      // P1-10: the fence→transact order is the shared sidecar carrier, so the
      // in-process serial chain (`this.serial`, held by the public entry
      // points) → fence → backend transact sequence has one owner.
      await this.medium(target).transact(async (current) => {
        const step = await core(current ?? '')
        outcome = step.result
        // M-4 (v3 audit): a failure on a MISSING file must keep it missing —
        // returning '' would fabricate an empty file. `null` (DELETE) is safe
        // here: the file does not exist, so the remove is a no-op.
        return step.write ?? (current ?? null)
      })
    } catch (error) {
      // C-01: the transact seam now reports a contract-violating backend with a
      // typed error; memory's contract is a structured refusal, not a throw.
      if (!(error instanceof TransactionNotInvokedError)) throw error
    }
    // C-01: a transact backend that violates the contract (never invokes the
    // task) leaves `outcome` undefined — the old `undefined as
    // MemoryApplyResult` cast handed callers an object whose `.ok` dereference
    // raised a raw TypeError. Structured refusal instead, mirroring
    // skill-store's V6-19 guard.
    return outcome ?? {
      ok: false,
      message: '内部错误：记忆写事务没有调用任务；未执行任何写入',
      entries: [], chars: 0, limit: this.limitFor(target),
    }
  }

  async add(target: MemoryTarget, facts: string): Promise<MemoryApplyResult> {
    return await this.serial(async () => this.decorateResult(target, await this.addChained(target, facts)))
  }

  private async addChained(target: MemoryTarget, facts: string): Promise<MemoryApplyResult> {
    if (!facts.trim()) return { ok: false, message: '内容不能为空。', entries: [], chars: 0, limit: this.limitFor(target) }
    return await this.chainedWrite(target, async raw => await this.addCore(target, facts, raw), 'grow')
  }

  /**
   * Single-entry add inside the transaction: shared checks (oversized,
   * drift, threat) and the content computation. `raw` is the locked view
   * (`current`) — never a second IO read. `write: null` means "no change".
   */
  private async addCore(target: MemoryTarget, facts: string, raw: string): Promise<{ result: MemoryApplyResult; write: string | null }> {
    const content = facts.trim()
    // P3 (v15): structured rejection, NOT `this.failure()` — failure() feeds
    // the consolidation-failure backoff counter, and an empty-facts validation
    // error is not a write failure (same discipline as applyBatchCore's
    // inline empty-facts rejection). Unreachable via the public entries
    // (addChained pre-trims), kept as a defence against future callers.
    if (!content) return { result: { ok: false, message: '内容不能为空。', entries: [], chars: 0, limit: this.limitFor(target) }, write: null }
    // The oversized guard runs pre-transact in add(); drift is derived from
    // the locked view below.
    const refusal = await this.driftRefusal(target, raw)
    if (refusal) return { result: refusal, write: null }
    const threat = this.memoryThreatBlock(content)
    if (threat) return { result: { ok: false, message: threat, entries: [], chars: 0, limit: this.limitFor(target) }, write: null }
    // V8-02 (0.3.47): the delimiter guard must inspect the FINAL on-disk entry
    // — with addDatePrefix the prefix+content seam can SYNTHESIZE `\n§\n`
    // (`§\nfoo` passes the pre-prefix check but becomes `## date\n§\nfoo`).
    // C-03: the prefix is computed ONCE — the delimiter check and the
    // appended entry below must see the same string (a midnight rollover
    // between two computations made the checked string ≠ the written string).
    const prefixed = this.addDatePrefix ? `## ${new Date().toISOString().slice(0, 10)}\n${content}` : content
    if (hasEntryDelimiter(prefixed)) {
      // F-201: a fact carrying the delimiter (or ending in `\n§`) would split
      // into multiple entries on read-back, and a delimiter-ending fact is
      // permanent drift. Refuse up front with the position so the model can
      // rewrite it as separate facts. V4-49: no batch-style `Operation N`
      // prefix here — this is a single add, and addCore's other rejections
      // (drift/threat/limit) are likewise prefix-free.
      return { result: { ok: false, message: '该条目含有分隔符（§），会被拆成多条；请改写为多条独立的事实。', entries: [], chars: 0, limit: this.limitFor(target) }, write: null }
    }

    const entries = [...new Set(normalizeEntries(raw))]
    // P2-1 (v18): only strip the generated date prefix when THIS store writes
    // one (see dedupeKey). With addDatePrefix=false a user fact may
    // legitimately start with `## YYYY-MM-DD\n`; stripping it made
    // `add('alpha')` a false duplicate of a stored `## 2020-01-01\nalpha`.
    if (entries.some(entry => this.dedupeKey(entry) === content)) {
      this.resetFailures()
      const usage = usageOf(entries)
      return { result: { ok: true, message: `该条目已存在（未重复添加）。${this.storageHint(target, usage)}`, entries, chars: usage.chars, tokens: usage.tokens, limit: this.limitFor(target) }, write: null }
    }
    const next = [...entries, prefixed]
    const usage = usageOf(next)
    const total = this.judgedValue(target, usage)
    const addLimit = this.limitFor(target)
    if (addLimit > 0 && total > addLimit) {
      return { result: this.failure(target, `添加该条目会超过 ${addLimit} ${this.unitFor(target)} 上限。请先合并或删除过期条目，再重试。`, entries), write: null }
    }
    this.resetFailures()
    return { result: { ok: true, message: `已添加条目。${this.storageHint(target, usage)}`, entries: next, chars: usage.chars, tokens: usage.tokens, limit: this.limitFor(target) }, write: render(next) }
  }

  /**
   * The single drift evaluation. `raw` is in canonical form when it byte-matches
   * `render(normalizeEntries(raw))`; anything else means it was edited outside
   * MemoryStore (empty/`§`-only entries, stray blank lines, leading or trailing
   * delimiters — structural anomalies the writer would quietly normalize away).
   * Both write paths derive this from their locked view and `detectDrift` from
   * a fresh read, so a write and a later read can never disagree about the same
   * bytes.
   *
   * An absent, empty, or whitespace-only body is the "never written" state
   * (rc.42 audit P1-6): it parses to zero entries, and the canonical form
   * `'\n'` can never byte-match it, so flagging it would permanently refuse
   * every write path — including the repairs the model would need to make.
   * Such files are adopted instead of flagged.
   *
   * Returns one of:
   * - `'external'` — non-canonical body, i.e. real external modification. This
   *   includes the Hermes-parity signal #2 (an entry larger than the whole-file
   *   limit): that shape is only meaningful as external evidence on a
   *   NON-canonical body, because free-form external appends never render
   *   canonically.
   * - `'over-limit'` — v28 MEM-01: a CANONICAL body whose entries exceed the
   *   CURRENT configured limit. Those bytes were written by this store under a
   *   previous (higher) limit, so they are not external drift; treating them as
   *   such misattributed a config change to an "external editor" and bricked
   *   every write path (the advertised recovery — remove/consolidate — is
   *   exactly what the drift gate refused). Callers route this state to a
   *   config-naming refusal and let shrink-only batches through.
   * - `null` — no drift: writable as-is.
   *
   * @param target - memory target whose char limit bounds one parsed entry
   * @param raw - on-disk body, or `null` when the file does not exist
   */
  private lockedState(target: MemoryTarget, raw: string | null): 'empty' | 'canonical' | 'external' | 'over-limit' {
    if (raw === null || raw.trim() === '') return 'empty'
    const entries = normalizeEntries(raw)
    if (render(entries) !== raw) return 'external'
    const limit = this.limitFor(target)
    // A zero/negative limit means "unbounded". The limit bounds the WHOLE body,
    // not one entry (C8-12): a file of individually-small entries can still
    // exceed it after a limit change.
    if (limit > 0 && this.judgedValue(target, usageOf(entries)) > limit) return 'over-limit'
    return 'canonical'
  }

  /** External-drift predicate: canonical-form violations only (see
   * {@link lockedState}). `detectDrift` and the write paths share it, so a write
   * and a later read never disagree about the same bytes. */
  private drifted(target: MemoryTarget, raw: string | null): boolean {
    return this.lockedState(target, raw) === 'external'
  }

  /**
   * Drift refusal for a body already read under the write lock, or `null` when
   * writing may proceed. Both write paths return this unchanged, so their
   * refusals stay byte-identical and each carries the same backup.
   *
   * The `'over-limit'` state never refuses shrink-capability batches:
   * removing entries is the advertised recovery for a limit lowered under
   * existing content, and the batch's own final limit check still gates the
   * result.
   *
   * @param target - memory target that owns the drifted file
   * @param raw - locked file body
   * @param capability - "grow" or "shrink" (every queued operation removes an entry)
   * @returns the refusal to hand back, or `null` to continue writing
   */
  private async driftRefusal(target: MemoryTarget, raw: string, capability: MemoryWriteCapability = 'grow'): Promise<MemoryApplyResult | null> {
    const state = this.lockedState(target, raw)
    if (state !== 'external' && state !== 'over-limit') return null
    if (state === 'over-limit') {
      if (capability === 'shrink') return null
      const limit = this.limitFor(target)
      const entries = normalizeEntries(raw)
      const usage = usageOf(entries)
      const value = this.judgedValue(target, usage)
      const limitName = this.tokenLimitFor(target) === undefined
        ? (target === 'memory' ? 'memoryCharLimit' : 'userCharLimit')
        : `${target} tokens`
      return {
        ok: false,
        message: `当前记忆内容（${value} ${this.unitFor(target)}）超过了配置的 ${limitName}（${limit}）；它是在更高上限下写入的。请提高上限或删除条目 —— 删除类操作仍然可用。`,
        entries,
        chars: usage.chars,
        tokens: usage.tokens,
        limit,
      }
    }
    const backup = await this.backupFile(target)
    const suffix = backup ? ` 已把备份保存到 ${basename(backup)}。` : ''
    return { ok: false, message: `检测到记忆文件被外部改动。${suffix} 请先处理该漂移再重试。`, entries: [], chars: 0, limit: this.limitFor(target) }
  }

  async applyBatch(target: MemoryTarget, operations: MemoryOperation[]): Promise<MemoryApplyResult> {
    return await this.serial(async () => this.decorateResult(target, await this.applyBatchChained(target, operations)))
  }

  private async applyBatchChained(target: MemoryTarget, operations: MemoryOperation[]): Promise<MemoryApplyResult> {
    if (operations.length === 0) return { ok: false, message: 'operations 列表为空。', entries: [], chars: 0, limit: this.limitFor(target) }
    // v28 MEM-01: remove-only batches are the recovery path for the
    // 'over-limit' state (canonical body under a lowered limit) — the drift
    // gate lets them through; grows still refuse with the config-naming text.
    // v29 MEM-02: they also bypass the oversized read-guard (see chainedWrite).
    const capability: MemoryWriteCapability = operations.every(op => op.action === 'remove') ? 'shrink' : 'grow'
    return await this.chainedWrite(target, async raw => await this.applyBatchCore(target, operations, raw, capability), capability)
  }

  /** Batch RMW inside the transaction. `write: null` = failure/no-op, disk untouched. */
  private async applyBatchCore(
    target: MemoryTarget,
    operations: MemoryOperation[],
    raw: string,
    capability: MemoryWriteCapability = 'grow',
  ): Promise<{ result: MemoryApplyResult; write: string | null }> {
    // The oversized guard runs pre-transact in applyBatch(); drift is derived
    // from the locked view below.
    const refusal = await this.driftRefusal(target, raw, capability)
    if (refusal) return { result: refusal, write: null }
    const entries = [...new Set(normalizeEntries(raw))]
    const working = [...entries]
    // C-02: one date prefix per batch — the replace branch gains the
    // same addDatePrefix treatment as add, and every op in the batch shares a
    // single computation (no midnight seam between ops).
    const datePrefix = this.addDatePrefix ? `## ${new Date().toISOString().slice(0, 10)}\n` : ''
    for (const [index, op] of operations.entries()) {
      const position = index + 1
      const operationRefusal = checkMemoryOperation(op, position)
      if (operationRefusal !== null) {
        return { result: { ok: false, message: operationRefusal + previewEntries(entries), entries, chars: entries.join(ENTRY_DELIMITER).length, limit: this.limitFor(target) }, write: null }
      }
      if (op.action === 'add') {
        // PLAN-R2 P2-6 (2026-09-16): `content` is the schema alias for the new
        // body. T3-06/A34: precedence goes to the first NON-BLANK of the two
        // (core's `payloadText`), not to a blank `facts` that shadows a body the
        // op does carry.
        const body = payloadText(op)
        const threat = this.memoryThreatBlock(body)
        if (threat) return { result: { ok: false, message: `第 ${position} 个操作：${threat}${previewEntries(entries)}`, entries, chars: entries.join(ENTRY_DELIMITER).length, limit: this.limitFor(target) }, write: null }
        // V8-02 (0.3.47): same post-prefix inspection as addCore — the
        // `## date\n${body}` seam must not synthesize the delimiter.
        const entryBody = `${datePrefix}${body}`
        if (hasEntryDelimiter(entryBody)) {
          return { result: { ok: false, message: `第 ${position} 个操作（add）：该条目含有分隔符（§），会被拆成多条；请改写为多条独立的事实。${previewEntries(entries)}`, entries, chars: entries.join(ENTRY_DELIMITER).length, limit: this.limitFor(target) }, write: null }
        }
        if (!working.some(entry => this.dedupeKey(entry) === body)) {
          working.push(entryBody)
        }
        continue
      }
      // V6-25 (0.3.37): an enum-outside action (e.g. 'Add'/'upsert') used to
      // silently fall into the REPLACE branch — a semantic drift that passed
      // as ok:true. Fail loud on the contract violation instead. The action is
      // inspected through unknown (the caller's type can lie).
      const needle = (op.old_text ?? '').trim()
      const matches = working.map((entry, matchIndex) => ({ entry, matchIndex })).filter(({ entry }) => entry.includes(needle))
      if (matches.length === 0) {
        return { result: this.failure(target, `第 ${position} 个操作：找不到匹配 "${needle}" 的条目。未应用任何操作。`, entries), write: null }
      }
      if (new Set(matches.map(m => m.entry)).size > 1) {
        return { result: { ok: false, message: `第 ${position} 个操作：「${needle}」匹配到多条不同条目。未应用任何操作。${previewEntries(entries)}`, entries, chars: entries.join(ENTRY_DELIMITER).length, limit: this.limitFor(target) }, write: null }
      }
      const matchIndex = matches[0]?.matchIndex ?? -1
      if (op.action === 'remove') {
        working.splice(matchIndex, 1)
      } else {
        // PLAN-R2 P2-6 (2026-09-16): same `content` alias as the add branch —
        // this is the replacement body slot, not a facts-only field.
        const body = payloadText(op)
        const threat = this.memoryThreatBlock(body)
        if (threat) return { result: { ok: false, message: `第 ${position} 个操作：${threat}${previewEntries(entries)}`, entries, chars: entries.join(ENTRY_DELIMITER).length, limit: this.limitFor(target) }, write: null }
        // C-02: the replaced entry carries the date prefix like an
        // added one, and the delimiter guard inspects the FINAL on-disk entry
        // (the V8-02 seam rule — a leading-§ body would synthesize `\n§\n`).
        const entryBody = `${datePrefix}${body}`
        if (hasEntryDelimiter(entryBody)) {
          return { result: { ok: false, message: `第 ${position} 个操作（replace）：该条目含有分隔符（§），会被拆成多条；请改写为多条独立的事实。${previewEntries(entries)}`, entries, chars: entries.join(ENTRY_DELIMITER).length, limit: this.limitFor(target) }, write: null }
        }
        working[matchIndex] = entryBody
      }
    }
    const usage = usageOf(working)
    const total = this.judgedValue(target, usage)
    const batchLimit = this.limitFor(target)
    if (batchLimit > 0 && total > batchLimit) {
      return { result: this.failure(target, `批处理结果（${total} ${this.unitFor(target)}）超过 ${batchLimit} 上限。请在同一个批里再删除或缩短一些条目。`, entries), write: null }
    }
    this.resetFailures()
    return { result: { ok: true, message: `已应用 ${operations.length} 个操作。${this.storageHint(target, usage)}`, entries: working, chars: usage.chars, tokens: usage.tokens, limit: this.limitFor(target) }, write: render(working) }
  }

  async renderContext(): Promise<string> {
    const memory = await this.readProbe('memory')
    const user = await this.readProbe('user')
    const parts: string[] = []
    for (const [target, label, probe] of [['memory', 'Memory', memory], ['user', 'User Profile', user]] as const) {
      const entries = probe.entries
      // The oversized verdict travels with the read; no second stat.
      const oversized = probe.oversized
      if (oversized) {
        parts.push(`## ${label} — file skipped: ${oversized.size} bytes (limit ${oversized.byteLimit}); not read`)
        continue
      }
      // V10-03 (P2-18): the same exempt labels apply on render — an entry the
      // deployment allowed into the store must not silently vanish from the
      // injected context.
      const safe = entries.filter(entry => !scanMemoryThreats(entry, undefined, this.threatScanOptions()))
      if (safe.length > 0) {
        const body = safe.join(ENTRY_DELIMITER)
        const limit = this.limitFor(target)
        const usage = usageOf(safe)
        const judged = this.judgedValue(target, usage)
        const note = safe.length === entries.length ? '' : ` (${entries.length - safe.length} threat-matched entries filtered)`
        // Usage indicator aligned with Hermes `_render_block`: floor percentage clamped at 100.
        // C-04: with no limit (limit <= 0) the whole usage segment is
        // omitted — the old form rendered a bogus "[0% — N/0 chars]".
        const usageText = limit > 0
          ? ` [${Math.min(100, Math.floor((judged * 100) / limit))}% — ${judged}/${limit} ${this.unitFor(target)}]`
          : ''
        parts.push(`## ${label} (${safe.length} entries)${usageText}${note}\n${body}`)
      } else if (entries.length > 0) {
        // P3-14 (v14): every entry was threat-matched. The block used to
        // vanish with no trace, so the model (and an operator reading the
        // transcript) could not tell "no memories" from "all filtered" — the
        // oversized branch above already states its skip explicitly.
        parts.push(`## ${label} — ${entries.length} entries withheld by the security scan; none injected`)
      }
    }
    // G6-S2/W8: the injected docs are registered with `interpolate: false` by their consumer
    // (tool-memory), so stored entries keep literal `{{...}}`: the platform never resolves them and
    // never throws on one. MemoryStore no longer rewrites the text — the escape belonged to the
    // consumer's registration flag, not to the stored knowledge (two homes would drift).
    return parts.join('\n\n')
  }

  /**
   * Detect on-disk drift for a caller that holds no locked view: `true` when the
   * file is not in canonical form, or when its size trips the read guard. The
   * write paths apply the same predicate (`drifted`) to the body they read under
   * the lock, so a write and a follow-up read agree about the same bytes.
   *
   * @param target - memory target to inspect
   * @returns whether the file on disk counts as externally drifted
   */
  async detectDrift(target: MemoryTarget): Promise<boolean> {
    // Oversized files are an external-modification signal by the read guard;
    // report drift so a write followed by a read never loads them.
    if (await this.oversizedFile(target)) return true
    return this.drifted(target, await this.medium(target).read())
  }
}

export { checkMemoryOperation, type MemoryOperationLike } from './memory-validation.ts'