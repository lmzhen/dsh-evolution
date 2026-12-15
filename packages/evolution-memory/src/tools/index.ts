/**
 * Model-facing memory tool and runtime-context memory snapshot.
 * @module @deepseek-ai/dsh-evolution-memory/tools
 */

import { onEvent, optionalPort, spawnAdvisory, suppressAutoSettings, systemPromptPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { Context, Volatile } from '@deepseek-ai/cordis'
import { effectiveSessionPolicy, type ApprovalContract } from '@deepseek-ai/dsh-evolution-approval'
import z from '@deepseek-ai/schemastery'
import { registerEvolutionTool } from '@deepseek-ai/dsh-evolution-platform/ports'
import { defineTool } from '@deepseek-ai/dsh-evolution-platform/values'
import type {} from '../index.ts'
import { checkMemoryOperation, clampedNumber, unwrapLive, MEMORY_GUIDANCE_SECTION_ORDER, payloadText, truncateGraphemes, MEMORY_ENTRY_PREVIEW_GRAPHEMES } from '@deepseek-ai/dsh-evolution-core'
import { isInactivePresetSession } from '@deepseek-ai/dsh-evolution-core/runtime'
import { resolveExecOrigins } from '@deepseek-ai/dsh-evolution-core/skills'

export const name = 'tool-memory'

/** Max characters of each echoed memory entry (single source for the Config default and the runtime slice). */
const DEFAULT_ENTRY_PREVIEW_CHARS = MEMORY_ENTRY_PREVIEW_GRAPHEMES


export const inject = ['tools', 'memory']

/**
 * System-prompt memory guidance, aligned with Hermes `MEMORY_GUIDANCE`.
 * Reached by the model every turn, so it is the place to steer behavior: what
 * to save durably, what not to save, and how to phrase an entry. The tool
 * schema description (`MEMORY_TOOL_DESCRIPTION`) carries the complementary
 * operation-level guidance (add/replace/remove, batch, targets, when).
 */
export const MEMORY_GUIDANCE =
  'You have durable memory across sessions. Save stable user preferences, '
  + 'environment facts, conventions, and tool quirks with the `memory` tool. '
  + 'The most valuable memory is one that stops the user correcting or reminding '
  + 'you again, so user preferences and recurring corrections outrank procedural '
  + 'task details.\n'
  + 'Write entries as declarative facts, not instructions to yourself: '
  + '"User prefers concise responses" (good); "Always respond concisely" (bad). '
  + 'Imperative phrasing is re-read as a directive in later sessions and can '
  + 'override the user\u2019s current request.\n'
  + 'Do NOT save task progress, session outcomes, completed-work logs, PR/issue '
  + 'numbers, commit SHAs, or anything stale within a week — those belong to '
  + 'the session log, not memory. Reusable procedures belong in a skill, not memory.'

/**
 * Tool-schema description for `memory`, aligned with Hermes `MEMORY_SCHEMA`.
 * Carries the operation-level guidance: how to batch, when to save, the
 * priority order, the target semantics, and what to skip. Reached only when
 * the model is choosing/using the tool, so it complements the always-on
 * `MEMORY_GUIDANCE` system prompt.
 */
export const MEMORY_TOOL_DESCRIPTION =
  'Save durable facts to persistent memory that survive across sessions. '
  + 'Memory is injected into future turns, so keep entries compact and high-signal.\n\n'
  + 'HOW: make all changes in ONE call via an `operations` array (each item '
  + '{action, facts?|content?, old_text?}). The batch applies atomically and the char '
  + 'limit is checked on the final result — so one call can remove/replace stale '
  + 'entries to free room AND add new ones. Use bare action/content/old_text '
  + 'only for a single lone change.\n\n'
  + 'WHEN: save proactively when the user states a preference, correction, or '
  + 'personal detail, or you learn a stable fact about their environment, '
  + 'conventions, or workflow. Priority: user preferences & corrections > '
  + 'environment facts > procedures. The best memory stops the user repeating '
  + 'themselves.\n\n'
  + 'TARGETS: "user" = who the user is (name, role, preferences, style). '
  + '"memory" = your notes (environment, conventions, tool quirks, lessons).\n\n'
  + 'SKIP: trivial/obvious info, easily re-discovered facts, task progress, '
  + 'completed-work logs, temporary TODO state. Those belong to the session '
  + 'log, not memory. Reusable procedures belong in a skill, not memory.'

// 0.3.19 (W1.2): ApprovalContract is imported from evolution-approval (the one
// authoritative consumer shape) instead of this local view. 0.3.23 (G4.8,
// F-341): effectiveSessionPolicy is imported there too — the local copy is gone.

type MemoryAction = 'add' | 'replace' | 'remove'

interface MemoryWriteOperation {
  action: MemoryAction
  facts?: string | undefined
  content?: string | undefined
  old_text?: string | undefined
}

interface MemoryWriteArgs {
  target: 'memory' | 'user'
  action?: MemoryAction | undefined
  facts?: string | undefined
  old_text?: string | undefined
  operations?: MemoryWriteOperation[] | undefined
}

/** G3/S3.2: `memoryEnabled` stays a deployment switch on purpose — it decides whether the
 * tool and its prompt section are REGISTERED at all, so making it live would mean dynamic
 * registration with catalog-visible effects (registry tier E2). The display knob the user
 * may tune (`entryPreviewChars`) is a volatile row field instead (G1 §8.1). */
export interface Config {
  memoryEnabled?: boolean
  /** Maximum characters of each memory entry echoed back in tool results (live reference). */
  entryPreviewChars?: Volatile<number>
}

export const Config = z.object({
  memoryEnabled: z.boolean().default(true),
  // 0.3.18 (S4.6, T-13): lower bound 1 — `slice(0, negative)` returned the
  // entry TAIL (semantics inversion) instead of an empty/full preview.
  entryPreviewChars: z.number().min(1).default(DEFAULT_ENTRY_PREVIEW_CHARS).volatile(),
})

export async function apply(ctx: Context, rawConfig: Config = {}): Promise<void> {

  // G1: suppress the platform's auto-generated settings page for this row (the
  // family renders its own card from the registry). Probed, not assumed: a host
  // T1-08: one platform helper owns the auto-form suppression block.
  suppressAutoSettings(ctx, 'tool-memory')
  // S1-B3: with the tool disabled, prior staged memory writes used to become
  // permanently unreachable — approve fell through to "No replay runner
  // registered" and released the claim back to `pending` with no way forward.
  // The flag gates only the MODEL-FACING surface (tool + prompt injection);
  // the trailing approval-runner inject below runs in BOTH modes, so a staged
  // write from a pre-disable session is either replayed or EXPLICITLY refused
  // — never orphaned in the pending view.
  const memoryDisabled = rawConfig.memoryEnabled === false
  // V6-06 (0.3.35): assembly-time clamp — a 0/negative/NaN/±Infinity value
  // falls back to the default instead of turning every echoed entry into a
  // tail slice (`slice(0, negative)` inverted the preview) or an empty string
  // (`slice(0, NaN)`). The schema `.min(1)` rejects 0/negative at load; this
  // clamp also covers NaN/±Infinity.
  // G3/S3.2 + G1 §8.3: the preview length is a VOLATILE row field — its reference carries
  // the platform-resolved layers (schema default < bundle row < profile override) and is
  // read at USE time, so a committed change applies to the next tool result with no
  // restart and no watcher. The clamp covers NaN/±Infinity, which schemastery lets
  // through; `.min(1)` rejects 0/negative at load (`slice(0, negative)` used to return
  // the entry TAIL — the 0.3.18 inversion).
  let previewClampWarned = false
  const previewChars = (): number => {
    const value = unwrapLive(rawConfig.entryPreviewChars)
    const clamped = clampedNumber(value, DEFAULT_ENTRY_PREVIEW_CHARS, { min: 1 })
    if (!previewClampWarned && value !== undefined && clamped !== value) {
      previewClampWarned = true
      ctx.logger.warn(`tool-memory: entryPreviewChars=${String(value)} is invalid; falling back to the default ${DEFAULT_ENTRY_PREVIEW_CHARS}`)
    }
    return clamped
  }
  // 0.3.18 (S4.3, E-67): systemPrompt is an OPTIONAL service (soft probe, the
  // M-7 doctrine — align with tool-skill-manage). A host without it still boots
  // and gets the working memory tool; only guidance/snapshot are skipped.
  // The mount-time renderContext() is also failure-tolerant: without a
  // registered memory provider the snapshot degrades to empty (self-corrects
  // at the first successful write through the applied-event listener).
  // P2-13 (v15): the REAL upstream types (a zero-arg `text` closure satisfies
  // PromptContext's `(ctx) => string`) — upstream signature drift now fails
  // `tsc` at the mirror. (The hand-written shape was { section({name,order,
  // text}): () => void; context({name,order,text}): () => void } | undefined.)
  const systemPrompt = systemPromptPort(ctx)
  let snapshotText = ''
  if (!memoryDisabled) {
    try {
      snapshotText = await ctx.memory.renderContext()
    } catch (error) {
      ctx.logger.warn(`tool-memory: memory provider not ready at mount; snapshot starts empty until the first write: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  if (systemPrompt && !memoryDisabled) {
    // G6-S2/W8: the guidance and the snapshot are LITERAL text contributions — a memory entry may
    // contain the platform's `{{name}}` prompt syntax, and the platform throws on unknown references.
    // interpolate:false keeps every brace verbatim (no escaping, no substitution) for BOTH the static
    // guidance and the user-authored snapshot.
    ctx.effect(() => systemPrompt.section({
      name: 'evolution:memory-guidance',
      order: MEMORY_GUIDANCE_SECTION_ORDER,
      text: (context) => isInactivePresetSession(context.session) ? '' : MEMORY_GUIDANCE,
      interpolate: false,
    }), 'tool-memory.memory-guidance')
    if (systemPrompt.context !== undefined) {
      ctx.effect(() => systemPrompt.context!({
        name: 'evolution:memory-snapshot',
        order: 150,
        text: (context) => isInactivePresetSession(context.session) ? '' : snapshotText,
        interpolate: false,
      }), 'tool-memory.memory-snapshot')
    }
    // P2 fix: the snapshot refresh moved to the write sink (MemoryRegistry
    // emits evolution/memory-applied after ANY successful write). Bypass paths —
    // `/graph edit|delete memory:`, background review direct writes — refresh the
    // model-visible snapshot here, not only the foreground tool's own callback.
    const refreshSnapshot = async (): Promise<void> => {
      try {
        snapshotText = await ctx.memory.renderContext()
      } catch {
        // Snapshot refresh is best-effort; a stale snapshot self-corrects at the
        // next successful refresh (the write itself already landed).
      }
    }
    ctx.effect(() => onEvent(ctx, 'evolution/memory-applied', 'emit', () => { spawnAdvisory(ctx, 'tool-memory.snapshot-refresh', refreshSnapshot) }, 'advisory'), 'tool-memory.snapshot-refresh')
    // P2-07 (audit): cordis `inject` does not order sibling fibers — if the
    // memory PROVIDER row applies after this row, the mount-time render throws
    // (`memory: no provider registered`). The registry now announces the
    // registration, so the snapshot refreshes on that event instead of a 500 ms
    // retry that held a timer for up to 60 s.
    ctx.effect(() => onEvent(ctx, 'evolution/memory-provider-registered', 'emit', () => { spawnAdvisory(ctx, 'tool-memory.snapshot-ready', refreshSnapshot) }, 'advisory'), 'tool-memory.snapshot-ready')
  } else if (!memoryDisabled) {
    ctx.logger.warn('tool-memory: systemPrompt service not mounted; memory guidance and snapshot are not injected (the write tool still works)')
  }

  /**
   * P1-7: ONE shape/field/required-field validation for the tool path and the
   * approval replay path. The conflict rule (facts vs content) stays at the
   * tool path because it is input disambiguation, not payload shape.
   */
  function validateMemoryWrite(raw: {
    readonly target?: unknown
    readonly action?: unknown
    readonly facts?: unknown
    readonly content?: unknown
    readonly old_text?: unknown
    readonly operations?: unknown
  }, options: { readonly coerceTarget: boolean }): { readonly ok: true; readonly value: MemoryWriteArgs } | { readonly ok: false; readonly message: string } {
    if (raw.operations !== undefined && !Array.isArray(raw.operations)) {
      return { ok: false, message: '形状不合法：operations 必须是 {action, content?, old_text?} 对象的数组（单个操作时可省略 operations）。' }
    }
    if (Array.isArray(raw.operations)) {
      if (raw.operations.length === 0) return { ok: false, message: '没有提供任何操作（operations 数组为空）。' }
      for (const [index, operation] of raw.operations.entries()) {
        if (operation === null || typeof operation !== 'object') return { ok: false, message: 'operations 的每一项都必须是对象。' }
        for (const field of ['facts', 'content', 'old_text'] as const) {
          const value = (operation as Record<string, unknown>)[field]
          if (value === undefined || value === null || typeof value === 'string') continue
          return { ok: false, message: `memory：operations[${index}].${field} 必须是字符串（收到 ${typeof value}）；拒绝写入 —— 重新批准无法修复载荷缺陷，请驳回该记录。` }
        }
      }
    }
    const target = options.coerceTarget
      ? (raw.target === 'user' ? 'user' : 'memory')
      : raw.target
    if (target !== 'memory' && target !== 'user') {
      return { ok: false, message: `memory："target" 必须是 "memory" 或 "user"（收到 ${String(target)}）；拒绝写入。` }
    }
    for (const field of ['facts', 'old_text', 'content'] as const) {
      const value = raw[field]
      if (value !== undefined && value !== null && typeof value !== 'string') {
        return { ok: false, message: `memory："${field}" 必须是字符串（收到 ${typeof value}）；拒绝写入。` }
      }
    }
    const value: MemoryWriteArgs = Array.isArray(raw.operations)
      ? { target, operations: raw.operations as MemoryWriteArgs['operations'] }
      : { target, action: (raw.action ?? 'add') as MemoryWriteArgs['action'], facts: payloadText(raw), old_text: raw.old_text as string | undefined }
    if (value.operations !== undefined) {
      for (const [index, operation] of value.operations.entries()) {
        const rejection = requiredFieldRejection(operation, index + 1)
        if (rejection !== null) return { ok: false, message: rejection }
      }
    } else {
      const rejection = requiredFieldRejection(value, 1)
      if (rejection !== null) return { ok: false, message: rejection }
    }
    return { ok: true, value }
  }

  async function executeCore(normalized: MemoryWriteArgs): Promise<{
    ok: boolean
    message: string
    entries: string[]
    chars: number
    limit: number
    tokens?: number
    tokenLimit?: number
  }> {
    const validated = validateMemoryWrite(normalized, { coerceTarget: false })
    if (!validated.ok) return { ok: false, message: validated.message, entries: [], chars: 0, limit: 0 }
    const value = validated.value
    const result = value.operations
      ? await ctx.memory.applyBatch(value.target, value.operations)
      : await ctx.memory.applyBatch(value.target, [{ action: value.action ?? 'add', facts: value.facts, old_text: value.old_text }])
    // 0.3.18 (S4.2, E-20): the snapshot refresh happens ONLY in the
    // memory-applied listener (single sink — MemoryRegistry emits after every
    // successful write). A render here raced the listener's render and could
    // leave a stale snapshot in the prompt.
    return {
      ok: result.ok,
      message: result.message,
      entries: result.entries.map(entry => truncateGraphemes(entry, previewChars(), '')),
      chars: result.chars,
      limit: result.limit,
      ...(result.tokens === undefined ? {} : { tokens: result.tokens }),
      ...(result.tokenLimit === undefined ? {} : { tokenLimit: result.tokenLimit }),
    }
  }

  // PLAN-R2 P2-7 (2026-09-16): the store's per-action required-field contract,
  // mirrored field-for-field so this pre-check and the store's own rejection
  // cannot diverge. The effective judgment (memory-files and this file both
  // resolve the pair through core's `payloadText`, T3-06/A34, then
  // evolution-core's applyBatchCore enforces):
  // add needs non-blank facts; remove/replace need non-blank old_text;
  // replace additionally needs non-blank facts; an out-of-enum action is
  // rejected loud (V6-25). Rejections below reuse the store's exact message
  // text minus the on-disk entry preview (unknowable before the write).
  const requiredFieldRejection = (op: { action?: MemoryAction | undefined; facts?: string | undefined; content?: string | undefined; old_text?: string | undefined }, position: number): string | null => checkMemoryOperation(op, position)

  // S1-B3: gated on memoryDisabled — a disabled tool must not appear in the
  // catalog. (The approval runner below registers in both modes.)
  if (!memoryDisabled) {
    registerEvolutionTool(ctx, defineTool({
      name: 'memory',
      description: MEMORY_TOOL_DESCRIPTION,
      parameters: {
        target: { type: 'string', enum: ['memory', 'user'], required: true },
        action: { type: 'string', enum: ['add', 'replace', 'remove'] },
        facts: { type: 'string' },
        content: { type: 'string' },
        old_text: { type: 'string' },
        operations: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              action: { type: 'string', enum: ['add', 'replace', 'remove'], required: true },
              facts: { type: 'string' },
              content: { type: 'string' },
              old_text: { type: 'string' },
            },
          },
        },
      },
      output: {
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            message: { type: 'string', required: true },
            entries: { type: 'array', required: true, items: { type: 'string' } },
            chars: { type: 'integer', required: true },
            limit: { type: 'integer', required: true },
            tokens: { type: 'integer' },
            tokenLimit: { type: 'integer' },
            pending_id: { type: 'string' },
          },
        },
        render: (_args, value) => [{
          type: 'text',
          text: `${value.ok ? 'OK' : 'Error'}: ${value.message} (${value.tokenLimit !== undefined ? `${value.tokens ?? 0}/${value.tokenLimit} tokens` : `${value.chars}/${value.limit} chars`})`,
        }],
      },
      isConcurrencySafe: () => false,
      // F-06: `session` is optional in the exec contract too — the
      // defensive chaining below is only honest if the type says so.
      async execute(args, exec: { agent?: { session?: { id: string; header: { origin?: string }; events?: readonly unknown[] } } }) {
        // facts and content are the same field under two names; a differing pair
        // is ambiguous input, so fail loud instead of silently dropping one.
        // T3-06/A34: only TWO non-blank bodies can differ. A blank member
        // carries no payload, so `{facts: '', content: 'x'}` is one payload
        // (core's `payloadText`), not an ambiguous pair — refusing it here while
        // every other channel lands 'x' was the half-changed form of the same
        // rule. Read through `payloadText` so a non-string member is skipped
        // rather than trimmed (the replay channel passes stored args with no
        // schema, and the field gate below owns that refusal).
        const conflict = (a: { facts?: unknown; content?: unknown }): boolean => {
          const facts = payloadText({ facts: a.facts })
          const content = payloadText({ content: a.content })
          return facts !== '' && content !== '' && facts !== content
        }
        // P1-7: conflict stays here (input disambiguation); shape/field/required
        // checks are the ONE validator shared with the replay path.
        if (Array.isArray(args.operations)) {
          for (const op of args.operations as readonly unknown[]) {
            if (op !== null && typeof op === 'object' && conflict(op as { facts?: unknown; content?: unknown })) return { ok: false, message: '每个操作只能提供 facts 或 content 之一（同一字段）：两者给了不同的值。', entries: [], chars: 0, limit: 0 }
          }
        } else if (conflict(args)) {
          return { ok: false, message: '只能提供 facts 或 content 之一（同一字段）：两者给了不同的值。', entries: [], chars: 0, limit: 0 }
        }
        const validated = validateMemoryWrite(args, { coerceTarget: true })
        if (!validated.ok) return { ok: false, message: validated.message, entries: [], chars: 0, limit: 0 }
        const normalized = validated.value
        const target = normalized.target
        // F-329 parity for single operations (V4-15): only qualify the summary's
        // target when it differs from the default 'memory', so a lone add to the
        // default target reads "memory add" instead of the redundant "memory
        // memory add". The batch form already gets this through normalizeSummary
        // (evolution-approval, only for operations.length > 1) — apply the same
        // single-word rule here for the single-op summary.
        const targetLabel = target === 'memory' ? '' : `${target} `
        // Single-source origin resolution (S1-B1, on the rc.44 M2-2.3 table):
        // core's resolveExecOrigins reads the session header origin AND the v37
        // S2.2 review-channel session mark. This tool used to skip the mark
        // half, so an inject-mode review's memory writes resolved as
        // `foreground` — mislabeled in the approval queue and, under
        // `stageForeground: false`, executing without staging at all.
        const origin = resolveExecOrigins(exec).approval
        const sessionPolicy = effectiveSessionPolicy(ctx, exec.agent?.session)
        const approval = optionalPort(ctx, 'evolutionApproval') as ApprovalContract | undefined
        if (approval) {
          const decision = await approval.request({
            kind: 'memory',
            summary: `memory ${targetLabel}${Array.isArray(args.operations) ? `${args.operations.length} ops` : (args.action ?? 'add')}`,
            args: normalized,
            origin,
            // 0.3.20 (N-1): the session id rides along so the approval service can
            // DERIVE the platform override ('never' for unattended sessions); the
            // tool previously sent only the self-reported policy, which the
            // mounted platform approval service discards in favour of its own
            // derivation — leaving CI/cron writes stuck in staging.
            // F-06: full-depth optional chaining (see above).
            ...exec.agent?.session?.id ? { sessionId: exec.agent.session.id } : {},
            // V6-27 (0.3.40): the platform overrideOf resolves the policy from the
            // session's log view — the session OBJECT, not the id, is what it can probe.
            // F-06: full-depth optional chaining (see above).
            ...exec.agent?.session ? { session: exec.agent.session } : {},
            ...sessionPolicy !== undefined ? { sessionPolicy } : {},
          })
          if (decision.action === 'staged') {
            // 0.3.20 (N-1-followup): no `pending_id ?? ''` — absent stays absent
            // (mirrors the tool-skill-manage E-70 shape).
            return {
              ok: true,
              message: decision.message,
              entries: [],
              chars: 0,
              limit: 0,
              ...decision.pendingId !== undefined ? { pending_id: decision.pendingId } : {},
            }
          }
        }
        return await executeCore(normalized)
      },
    }))
  }

  ctx.inject(['evolutionApproval'], (approvalCtx) => {
    const approval = (approvalCtx as unknown as { evolutionApproval: ApprovalContract }).evolutionApproval
    // S1-B3: the runner exists in BOTH modes — replay when enabled, an explicit
    // refusal when disabled — so a staged write can never become an unresolvable
    // pending record ("No replay runner registered" bounce).
    const dispose = memoryDisabled
      ? approval.registerRunner('memory', () => Promise.resolve({
        ok: false,
        message: '拒绝：记忆工具已禁用（tool-memory memoryEnabled:false）—— 它的回放运行器无法执行这条暂存写入。请驳回该记录；若仍需要该写入，请在重新启用该工具后再暂存。',
      }))
      : approval.registerRunner('memory', args => executeCore(args as MemoryWriteArgs))
    approvalCtx.effect(() => dispose, memoryDisabled ? 'tool-memory.approval-runner-disabled' : 'tool-memory.approval-runner')
  })
}
