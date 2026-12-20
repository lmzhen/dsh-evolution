/**
 * MemoryService: DB-backed MEMORY.md / USER.md read model + memory.write plan builder (28 §6.5).
 * Pure content rules live in memory-model; evidence/threat/budget checks run in WritePolicy when the
 * plan is applied/proposed; this service only reads through HomeKernel.read and builds TxPlans.
 */
import { sha256Hex } from '../../shared/content.ts'
import { ERROR_CODES, EvolutionError, type ErrorCode } from '../../shared/errors.ts'
import type { Actor, FileDiff, ProposalView, TxPlan, TxReceipt } from '../../kernel/plan.ts'
import type { HomeKernel } from '../../kernel/home.ts'
import { isModelActor, memoryResource } from '../policy/read-ledger.ts'
import type { ConfigPort } from '../policy/ports.ts'
import { scanMemoryThreats } from '../policy/threat.ts'
import {
  applyMemoryBatch, byteGuardFor, isOversized, judgedValue, limitFor, lockedState, memoryFileFor, memoryLogicalPath, normalizeEntries,
  readMemoryLimits, tokenLimitFor, usageOf, ENTRY_DELIMITER,
  type MemoryLimits, type MemoryOperation, type MemoryTarget, type LockedState,
} from './memory-model.ts'

function localDate(ms: number): string {
  const date = new Date(ms)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export interface MemoryReadView {
  target: MemoryTarget
  file: string
  path: string
  raw: string | null
  hash: string | null
  size: number | null
  entries: string[]
  chars: number
  tokens: number
  limit: number
  tokenLimit?: number
  state: LockedState | 'oversized'
}

export interface MemoryWriteInput {
  target: MemoryTarget
  operations: MemoryOperation[]
  actor: Actor
  origin?: string
  requiresApproval?: boolean
  pendingOnly?: boolean
  runId?: string
  reason?: string
}

export interface MemoryWriteResult {
  ok: boolean
  noop: boolean
  message: string
  target: MemoryTarget
  entries: string[]
  chars: number
  tokens: number
  limit: number
  tokenLimit?: number
  plan?: TxPlan
  receipt?: TxReceipt
  proposal?: ProposalView
}

export interface MemoryServiceOptions {
  config?: ConfigPort | undefined
  now?: (() => number) | undefined
  /** Optional override (rows can pass write-shared.readMemoryLimits); defaults to memory-model's reader. */
  readLimits?: ((config: ConfigPort | undefined) => MemoryLimits) | undefined
}

export interface RenderContextOptions {
  /** Actor session receiving the injected text; evidence is recorded only for non-filtered canonical content. */
  actor?: Actor | undefined
  /** Inactive/minimal presets receive no memory injection (old gate). */
  inactivePreset?: boolean | undefined
}

function memoryErr(code: string, params: Record<string, unknown>): EvolutionError {
  const known = (ERROR_CODES as readonly string[]).includes(code) ? (code as ErrorCode) : 'PLAN_INVALID'
  return new EvolutionError(known, params)
}

export class MemoryService {
  readonly #home: Pick<HomeKernel, 'read' | 'apply' | 'propose' | 'evidence' | 'revision'>
  readonly #config: ConfigPort | undefined
  readonly #now: () => number
  readonly #readLimits: (config: ConfigPort | undefined) => MemoryLimits

  constructor(home: Pick<HomeKernel, 'read' | 'apply' | 'propose' | 'evidence' | 'revision'>, opts: MemoryServiceOptions = {}) {
    this.#home = home
    this.#config = opts.config
    this.#now = opts.now ?? (() => Date.now())
    this.#readLimits = opts.readLimits ?? readMemoryLimits
  }

  #limits(): MemoryLimits {
    return this.#readLimits(this.#config)
  }

  /** Read one target (DB snapshot; never writes; does not record evidence). */
  read(target: MemoryTarget): MemoryReadView {
    if (target !== 'memory' && target !== 'user') throw memoryErr('PLAN_INVALID', { reason: 'memory-target' })
    const file = memoryFileFor(target)
    const path = memoryLogicalPath(target)
    const raw = this.#home.read((rd) => {
      const row = rd.getPath(path)
      if (!row || row.deleted || row.contentHash === null) return { raw: null as string | null, hash: null as string | null, size: null as number | null }
      const c = rd.getContent(row.contentHash)
      return { raw: c?.text ?? null, hash: row.contentHash, size: c?.size ?? null }
    })
    const limits = this.#limits()
    const limit = target === 'memory' ? (limits.memoryTokenLimit ?? limits.memoryCharLimit ?? 2200) : (limits.userTokenLimit ?? limits.userCharLimit ?? 1375)
    const tokenLimit = target === 'memory' ? limits.memoryTokenLimit : limits.userTokenLimit
    const entries = raw.raw === null ? [] : [...new Set(normalizeEntries(raw.raw))]
    const usage = usageOf(entries)
    const state = isOversized(target, raw.size, limits) ? ('oversized' as const) : lockedState(target, raw.raw, limits)
    const result: MemoryReadView = {
      target, file, path, raw: raw.raw, hash: raw.hash, size: raw.size, entries: state === 'oversized' ? [] : entries, chars: usage.chars, tokens: usage.tokens, limit, state,
      ...(tokenLimit === undefined ? {} : { tokenLimit }),
    }
    return result
  }

  #threatSettings(): { enabled: boolean; maxScanChars: number; exempt: string[] } {
    const raw = (key: string): unknown => this.#config?.get<unknown>(key)
    const enabledRaw = raw('review.analyzers.threat.enabled')
    const enabled = typeof enabledRaw === 'boolean' ? enabledRaw : raw('review.threat.enabled') !== false
    const maxRaw = raw('review.analyzers.threat.maxScanChars')
    const maxAlias = raw('review.threat.maxScanChars')
    const maxScanChars = typeof maxRaw === 'number' && Number.isFinite(maxRaw) && maxRaw > 0 ? Math.floor(maxRaw) : typeof maxAlias === 'number' && Number.isFinite(maxAlias) && maxAlias > 0 ? Math.floor(maxAlias) : 65_536
    const ex1 = raw('review.analyzers.threat.threatExemptLabels')
    const ex2 = raw('review.threat.threatExemptLabels')
    const exempt = (Array.isArray(ex1) ? ex1 : Array.isArray(ex2) ? ex2 : []).filter((v): v is string => typeof v === 'string')
    return { enabled, maxScanChars, exempt }
  }

  /**
   * Memory/User context injection (28 §6.5): two sections, old formatting, per-entry threat
   * filtering, explicit skipped/withheld lines. Synchronous for the live system-prompt section
   * provider; records `memory.inject` only when the rendered body equals canonical DB content.
   */
  renderContextNow(opts: RenderContextOptions = {}): string {
    if (opts.inactivePreset === true) return ''
    const limits = this.#limits()
    const threat = this.#threatSettings()
    const parts: string[] = []
    for (const [target, label] of [['memory', 'Memory'], ['user', 'User Profile']] as const) {
      const view = this.read(target)
      if (view.state === 'oversized') {
        parts.push(`## ${label} — file skipped: ${view.size ?? 0} bytes (limit ${byteGuardFor(target, limits)}); not read`)
        continue
      }
      const entries = view.entries
      const safe = threat.enabled ? entries.filter((e) => scanMemoryThreats(e, threat.maxScanChars, { excludeLabels: threat.exempt }) === null) : entries
      if (safe.length > 0) {
        const body = safe.join(ENTRY_DELIMITER)
        const limit = limitFor(target, limits)
        const usage = usageOf(safe)
        const judged = judgedValue(target, usage, limits)
        const filtered = entries.length - safe.length
        const note = filtered === 0 ? '' : ` (${filtered} threat-matched entries filtered)`
        const unit = tokenLimitFor(target, limits) !== undefined ? 'tokens' : 'chars'
        const usageText = limit > 0 ? ` [${Math.min(100, Math.floor((judged * 100) / limit))}% — ${judged}/${limit} ${unit}]` : ''
        parts.push(`## ${label} (${safe.length} entries)${usageText}${note}\n${body}`)
        if (opts.actor !== undefined && (view.state === 'canonical' || view.state === 'over-limit') && view.hash !== null && filtered === 0) {
          this.#home.evidence.record(opts.actor, memoryResource(view.file), view.hash, [view.path], 'memory.inject', this.#now())
        }
      } else if (entries.length > 0) {
        parts.push(`## ${label} — ${entries.length} entries withheld by the security scan; none injected`)
      }
    }
    return parts.join('\n\n')
  }

  /** Build the memory.write plan without executing it (pure read; used by tests/rows/previews). */
  buildPlan(input: MemoryWriteInput): { plan: TxPlan; nextContent: string; hash: string; current: MemoryReadView; noop: boolean } {
    if (input.target !== 'memory' && input.target !== 'user') throw memoryErr('PLAN_INVALID', { reason: 'memory-target' })
    if (!Array.isArray(input.operations) || input.operations.length === 0 || input.operations.length > 64) throw memoryErr('PLAN_INVALID', { reason: 'memory-operations' })
    const current = this.read(input.target)
    const limits = this.#limits()
    const now = this.#now()
    const batch = applyMemoryBatch({
      raw: current.raw,
      operations: input.operations,
      opts: { target: input.target, ...limits, date: localDate(now) },
      size: current.size,
    })
    if (!batch.ok) throw memoryErr(batch.code ?? 'PLAN_INVALID', { target: input.target, ...(batch.position === undefined ? {} : { position: batch.position }), limit: batch.limit })
    const nextContent = batch.nextContent ?? ''
    const hash = sha256Hex(nextContent)
    const noop = current.raw !== null && current.raw === nextContent
    const beforeHash = current.hash
    const origin = input.origin ?? (input.actor.type === 'session' || input.actor.type === 'agent' ? 'foreground' : input.actor.type === 'system' ? 'system' : 'user')
    const files: FileDiff[] = [{ path: current.path, kind: beforeHash === null ? 'added' : 'modified', ...(beforeHash === null ? {} : { beforeHash }), afterHash: hash, afterText: nextContent }]
    const plan: TxPlan = {
      kind: 'memory.write',
      actor: input.actor,
      title: `memory ${input.target}: ${noop ? 'no change' : `${input.operations.length} operation(s)`}`,
      rationale: input.reason ?? (noop ? 'memory batch produced no content change' : 'memory batch write'),
      baseRevision: this.#home.revision(),
      inputs: [{ resource: memoryResource(current.file), hash: beforeHash, paths: [current.path] }],
      ops: [{ op: 'write', path: current.path, pathKind: 'memory', content: { hash, kind: 'memory', text: nextContent, mode: 0o644 }, expectedBefore: beforeHash, mode: 0o644 }],
      events: noop ? [] : [{ type: 'memory.changed', payload: { action: beforeHash === null ? 'created' : 'updated', target: input.target, path: current.path, hash, chars: batch.chars } }],
      preview: { files },
      policy: { requiresApproval: input.requiresApproval === true, pendingOnly: input.pendingOnly === true, reasons: [] },
      meta: { target: input.target, operations: input.operations, origin },
    }
    return { plan, nextContent, hash, current, noop }
  }

  /**
   * Apply or propose one memory batch. `requiresApproval`/`pendingOnly` select the PROPOSAL path;
   * otherwise the plan is applied directly (WritePolicy evidence/threat/budget still gate it).
   */
  async write(input: MemoryWriteInput): Promise<MemoryWriteResult> {
    const built = this.buildPlan(input)
    const { plan, current, noop } = built
    const limits = this.#limits()
    const tokenLimit = input.target === 'memory' ? limits.memoryTokenLimit : limits.userTokenLimit
    const nextEntries = built.nextContent === '' ? [] : [...new Set(normalizeEntries(built.nextContent))]
    const nextUsage = usageOf(nextEntries)
    const base = { target: input.target, chars: nextUsage.chars, tokens: nextUsage.tokens, limit: current.limit, ...(tokenLimit === undefined ? {} : { tokenLimit }) }
    if (noop) {
      return { ok: true, noop: true, message: 'memory content unchanged (noop)', entries: current.entries, ...base }
    }
    const wantsProposal = plan.policy.requiresApproval || plan.policy.pendingOnly
    if (wantsProposal) {
      const proposal = await this.#home.propose(plan)
      return { ok: true, noop: false, message: `memory ${input.target} proposed`, entries: current.entries, ...base, plan, proposal }
    }
    const receipt = await this.#home.apply(plan, input.runId === undefined ? {} : { runId: input.runId })
    if (isModelActor(input.actor)) {
      this.#home.evidence.record(input.actor, memoryResource(current.file), built.hash, [current.path], 'write.observed', this.#now())
    }
    return { ok: true, noop: false, message: `memory ${input.target} updated`, entries: nextEntries, ...base, plan, receipt }
  }
}
