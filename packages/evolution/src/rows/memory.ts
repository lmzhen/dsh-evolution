/**
 * `memory` capability row (all + host): MemoryService over the shared home + the real
 * `memory` tool (`memory.modelTool=false` → no tool; service stays for commands/reads).
 * Args `target`(memory|user), `action`(add|replace|remove), `facts`/`content` synonyms
 * (both non-empty and different → rejected), `old_text`, `operations[]` (atomic batch);
 * output `{ok,message,entries,chars,limit,tokens?,tokenLimit?,pending_id?}` with entries
 * previewed at `memory.entryPreviewChars` (default 200). `memory.files.enabled=false` →
 * `MEMORY_UNAVAILABLE`; non-empty `memory.provider` ≠ `memory.providerName` (`files`) →
 * diagnostics + `MEMORY_PROVIDER_UNAVAILABLE`. Approval via the domain ApprovalGate
 * (`requiresApproval`; staged → `home.propose` → `pending_id`). Actor/origin/sessionPolicy
 * from the live call; failures are typed `EvolutionError`s; no direct DB/file access here.
 */
import { MemoryService, type MemoryWriteResult } from '../domain/memory/memory-service.ts'
import type { MemoryOperation, MemoryTarget } from '../domain/memory/memory-model.ts'
import { evaluateApprovalGate } from '../domain/skills/write-shared.ts'
import { truncateGraphemes } from '../domain/text-metrics.ts'
import { isJobChildSession } from '../jobs/active-children.ts'
import type { Actor } from '../kernel/plan.ts'
import type { ConfigPort } from '../domain/policy/ports.ts'
import { EvolutionError } from '../shared/errors.ts'
import { registerToolSafely, runtimeOf, type RowContext } from './row-kit.ts'

export const name = 'evolution-memory'
export const inject = ['evolution']
export { memoryConfig as Config } from '../platform/config-schema.ts'
/** Old `MEMORY_ENTRY_PREVIEW_GRAPHEMES` default for tool-result entry previews. */
export const DEFAULT_ENTRY_PREVIEW_CHARS = 200
/** Default memory provider name (1.0 ships the built-in DB/file provider only). */
export const DEFAULT_MEMORY_PROVIDER_NAME = 'files'

const MEMORY_TOOL_DESCRIPTION = 'Save durable facts to persistent memory that survive across sessions. Memory is injected into future turns, so keep entries compact and high-signal.\n\nHOW: make all changes in ONE call via an `operations` array (each item {action, facts?|content?, old_text?}). The batch applies atomically and the char limit is checked on the final result — so one call can remove/replace stale entries to free room AND add new ones. Use bare action/content/old_text only for a single lone change.\n\nWHEN: save proactively when the user states a preference, correction, or personal detail, or you learn a stable fact about their environment, conventions, or workflow. Priority: user preferences & corrections > environment facts > procedures. The best memory stops the user repeating themselves.\n\nTARGETS: "user" = who the user is (name, role, preferences, style). "memory" = your notes (environment, conventions, tool quirks, lessons).\n\nSKIP: trivial/obvious info, easily re-discovered facts, task progress, completed-work logs, temporary TODO state. Those belong to the session log, not memory. Reusable procedures belong in a skill, not memory.'

const MEMORY_TOOL_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    target: { type: 'string', enum: ['memory', 'user'], description: '"user" = who the user is; "memory" = your notes.' },
    action: { type: 'string', enum: ['add', 'replace', 'remove'], description: 'Single-operation action (default add; omit when using operations[]).' },
    facts: { type: 'string', description: 'Entry text for add/replace (synonym of content).' },
    content: { type: 'string', description: 'Entry text for add/replace (synonym of facts).' },
    old_text: { type: 'string', description: 'Substring identifying the existing entry to replace/remove.' },
    operations: {
      type: 'array', description: 'Batch of operations applied atomically (each item has action plus facts/content or old_text).',
      items: { type: 'object', additionalProperties: false, required: ['action'], properties: { action: { type: 'string', enum: ['add', 'replace', 'remove'] }, facts: { type: 'string' }, content: { type: 'string' }, old_text: { type: 'string' } } },
    },
  },
  required: ['target'],
}

const MEMORY_TOOL_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object', additionalProperties: false,
  properties: {
    ok: { type: 'boolean' }, message: { type: 'string' }, entries: { type: 'array', items: { type: 'string' } },
    chars: { type: 'integer' }, limit: { type: 'integer' }, tokens: { type: 'integer' }, tokenLimit: { type: 'integer' }, pending_id: { type: 'string' },
  },
  required: ['ok', 'message', 'entries', 'chars', 'limit'],
}

interface ToolSessionLike { readonly id?: unknown; readonly header?: { readonly origin?: unknown } }
interface ToolAgentLike { readonly id?: unknown; readonly session?: ToolSessionLike }
/** Structural `ToolRunContext` subset this tool reads. */
export interface MemoryToolExec { readonly agent?: ToolAgentLike; readonly signal?: AbortSignal }
/** Canonical `memory` tool output (old shape; `pending_id` only when staged). */
export interface MemoryToolOutput { ok: boolean; message: string; entries: string[]; chars: number; limit: number; tokens?: number; tokenLimit?: number; pending_id?: string }
interface RegisteredToolLike {
  name: string; description: string; parameters: Record<string, unknown>
  output: { schema: Record<string, unknown>; render(args: unknown, value: MemoryToolOutput): Array<{ type: 'text'; text: string }> }
  isConcurrencySafe(args: unknown): boolean
  execute(args: unknown, exec: MemoryToolExec): Promise<MemoryToolOutput>
}
interface ToolRegistryLike { register(tool: RegisteredToolLike): () => void }
interface SystemPromptLike {
  section(definition: {
    name: string
    order: number
    interpolate?: boolean
    text: (context: { session?: { id?: unknown } | undefined }) => string
  }): (() => void) | void
}

/* ---------------- argument validation ---------------- */

function memoryPlanError(reason: string, extra: Record<string, unknown> = {}): EvolutionError { return new EvolutionError('PLAN_INVALID', { reason, ...extra }) }

/** `facts`/`content` synonym resolution: non-empty pair differing is a conflict; blank member carries no payload. */
function payloadInfo(op: { facts?: unknown; content?: unknown }): { conflict: boolean; payload: string } {
  const facts = typeof op.facts === 'string' && op.facts.length > 0 ? op.facts : null
  const content = typeof op.content === 'string' && op.content.length > 0 ? op.content : null
  return { conflict: facts !== null && content !== null && facts !== content, payload: facts ?? content ?? '' }
}

function validateOperation(raw: unknown, position: number): MemoryOperation {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw memoryPlanError('memory-operation-shape', { position })
  const op = raw as Record<string, unknown>
  for (const field of ['facts', 'content', 'old_text'] as const) {
    if (op[field] !== undefined && op[field] !== null && typeof op[field] !== 'string') throw memoryPlanError('memory-args-type', { position, field })
  }
  const action = op.action
  if (action !== 'add' && action !== 'replace' && action !== 'remove') throw memoryPlanError('memory-action', { position, action: typeof action === 'string' ? action : null })
  const info = payloadInfo(op)
  if (info.conflict) throw memoryPlanError('memory-facts-content-conflict', { position })
  const payload = info.payload
  const oldText = typeof op.old_text === 'string' ? op.old_text.trim() : ''
  if (action === 'add') {
    if (payload.trim() === '') throw memoryPlanError('memory-args-missing', { position, action, field: 'facts' })
    return { action, facts: payload }
  }
  if (oldText === '') throw memoryPlanError('memory-args-missing', { position, action, field: 'old_text' })
  if (action === 'remove') return { action, old_text: oldText }
  if (payload.trim() === '') throw memoryPlanError('memory-args-missing', { position, action, field: 'facts' })
  return { action, facts: payload, old_text: oldText }
}

/**
 * Validate one `memory` tool call's arguments and normalize it into `{target, operations}`.
 * Shape, the facts/content conflict rule and per-action required fields are checked here
 * with typed errors; batch rules (dedupe, budget, drift) stay in `MemoryService`.
 * @param raw - unvalidated model arguments.
 * @returns normalized target and operations.
 */
export function validateMemoryToolArgs(raw: unknown): { target: MemoryTarget; operations: MemoryOperation[] } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw memoryPlanError('memory-args-shape')
  const args = raw as Record<string, unknown>
  if (args.target !== 'memory' && args.target !== 'user') throw memoryPlanError('memory-target', { target: typeof args.target === 'string' ? args.target : null })
  for (const field of ['facts', 'content', 'old_text'] as const) {
    if (args[field] !== undefined && args[field] !== null && typeof args[field] !== 'string') throw memoryPlanError('memory-args-type', { field })
  }
  if (payloadInfo({ facts: args.facts, content: args.content }).conflict) throw memoryPlanError('memory-facts-content-conflict')
  if (args.operations === undefined) {
    const action = args.action ?? 'add'
    return { target: args.target, operations: [validateOperation({ action, facts: args.facts, content: args.content, old_text: args.old_text }, 1)] }
  }
  if (!Array.isArray(args.operations) || args.operations.length === 0 || args.operations.length > 64) throw memoryPlanError('memory-operations')
  return { target: args.target, operations: args.operations.map((item, index) => validateOperation(item, index + 1)) }
}

/** Map one `MemoryService.write` result onto the old-shaped tool output. */
export function toMemoryOutput(result: MemoryWriteResult, previewChars: number): MemoryToolOutput {
  const output: MemoryToolOutput = {
    ok: result.ok, message: result.message, entries: result.entries.map((entry) => truncateGraphemes(entry, previewChars, '')), chars: result.chars, limit: result.limit,
    ...(result.tokens === undefined ? {} : { tokens: result.tokens }), ...(result.tokenLimit === undefined ? {} : { tokenLimit: result.tokenLimit }),
    ...(result.proposal === undefined ? {} : { pending_id: result.proposal.proposalId }),
  }
  return output
}

/** `memory.entryPreviewChars` (default 200, clamped to a positive integer; old preview clamp). */
export function readEntryPreviewChars(config: { get<T>(key: string): T }): number {
  const raw = config.get<unknown>('memory.entryPreviewChars')
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(1, Math.floor(raw)) : DEFAULT_ENTRY_PREVIEW_CHARS
}

/** `{providerName, provider}` for the provider diagnostic/refusal (`files` default; non-empty other = unsupported). */
export function readMemoryProvider(config: { get<T>(key: string): T }): { providerName: string; provider: string } {
  const rawName = config.get<unknown>('memory.providerName')
  const rawProvider = config.get<unknown>('memory.provider')
  return {
    providerName: typeof rawName === 'string' && rawName.trim() !== '' ? rawName.trim() : DEFAULT_MEMORY_PROVIDER_NAME,
    provider: typeof rawProvider === 'string' ? rawProvider.trim() : '',
  }
}

/* ---------------- call helpers ---------------- */

function sessionIdOfAgent(agent: ToolAgentLike | undefined): string | undefined {
  if (typeof agent?.session?.id === 'string' && agent.session.id !== '') return agent.session.id
  return typeof agent?.id === 'string' && agent.id !== '' ? agent.id : undefined
}

function sessionPolicyOf(get: (name: string) => unknown, session: unknown): 'never' | 'ask' | undefined {
  if (session === undefined || session === null) return undefined
  try {
    const approval = get('approval') as { overrideOf?: (s: unknown) => unknown; config?: { policy?: unknown } } | undefined
    if (approval === undefined || approval === null) return undefined
    const override = typeof approval.overrideOf === 'function' ? approval.overrideOf(session) : undefined
    if (override === 'never' || override === 'ask') return override
    const policy = approval.config?.policy
    return policy === 'never' || policy === 'ask' ? policy : 'ask'
  } catch { return undefined }
}

/* ---------------- tool factory ---------------- */

/** Environment the tool factory reads (resolved per call; no captured service values). */
export interface MemoryToolOptions {
  readonly service: Pick<MemoryService, 'write'>
  readonly config: ConfigPort
  readonly get: (name: string) => unknown
  readonly isReviewSession: (sessionId: string) => boolean
  readonly diagnostics?: { record(area: string, event: { code: string; detail?: string }): void }
}

/** Build the `memory` tool definition (plain structural rc.2 `ToolDefinition`). */
export function createMemoryTool(options: MemoryToolOptions): RegisteredToolLike {
  const { service, config, get, isReviewSession, diagnostics } = options
  return {
    name: 'memory',
    description: MEMORY_TOOL_DESCRIPTION,
    parameters: MEMORY_TOOL_PARAMETERS,
    output: {
      schema: MEMORY_TOOL_OUTPUT_SCHEMA,
      render: (_args, value) => [{
        type: 'text',
        text: `${value.ok ? 'OK' : 'Error'}: ${value.message} (${value.tokenLimit !== undefined ? `${value.tokens ?? 0}/${value.tokenLimit} tokens` : `${value.chars}/${value.limit} chars`})`,
      }],
    },
    isConcurrencySafe: () => false,
    async execute(rawArgs: unknown, exec: MemoryToolExec): Promise<MemoryToolOutput> {
      if (config.get<unknown>('memory.files.enabled') === false) throw new EvolutionError('MEMORY_UNAVAILABLE', { reason: 'files-disabled' })
      const { providerName, provider } = readMemoryProvider(config)
      if (provider !== '' && provider !== providerName) {
        try {
          diagnostics?.record('memory', { code: 'memory.provider-unavailable', detail: `${provider} (expected ${providerName})` })
        } catch {
          // diagnostics are advisory
        }
        throw new EvolutionError('MEMORY_PROVIDER_UNAVAILABLE', { provider, providerName })
      }
      const { target, operations } = validateMemoryToolArgs(rawArgs)
      const agent = exec?.agent
      const sessionId = sessionIdOfAgent(agent)
      if (sessionId !== undefined && isJobChildSession(sessionId)) throw new EvolutionError('PROTECTED', { reason: 'job-child-read-only' })
      const isReview = sessionId !== undefined && isReviewSession(sessionId)
      const origin = isReview ? 'background_review' : agent?.session?.header?.origin === 'subagent' ? 'subagent' : 'foreground'
      const sessionPolicy = sessionPolicyOf(get, agent?.session)
      const actor: Actor = sessionId === undefined ? { type: 'agent', id: 'tool' } : { type: 'session', id: sessionId }
      const requiresApproval = evaluateApprovalGate(config, { origin, ...(sessionPolicy === undefined ? {} : { sessionPolicy }) })
      const result = await service.write({ target, operations, actor, origin, requiresApproval, pendingOnly: false })
      return toMemoryOutput(result, readEntryPreviewChars(config))
    },
  }
}

/* ---------------- row assembly ---------------- */

function safeGet(ctx: RowContext): (name: string) => unknown {
  return (key: string): unknown => { try { return ctx.get(key) } catch { return undefined } }
}

function reviewSessionProbe(get: (name: string) => unknown): (sessionId: string) => boolean {
  return (sessionId: string): boolean => {
    try {
      const review = get('evolutionReview') as { isReviewSession?: (id: string) => unknown } | undefined
      if (typeof review?.isReviewSession === 'function') return review.isReviewSession(sessionId) === true
    } catch { /* fall through to the actor-id convention */ }
    return sessionId.startsWith('review:')
  }
}

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const get = safeGet(ctx)
  const service = new MemoryService(host.home, { config: host.config, now: host.now })
  ctx.provide('evolutionMemory', service)
  const { providerName, provider } = readMemoryProvider(host.config)
  if (provider !== '' && provider !== providerName) {
    try {
      host.diagnostics.record('memory', { code: 'memory.provider-unavailable', detail: `${provider} (expected ${providerName})` })
    } catch {
      // advisory only
    }
  }
  // DCR-12: memory auto-injection (renderContext had no production caller). A normal section
  // is suppressed naturally by the platform's minimal/complete prompt preset.
  if (host.config.get<unknown>('memory.files.enabled') !== false) {
    ctx.inject?.(['systemPrompt'], (scope) => {
      const systemPrompt = scope.get('systemPrompt') as SystemPromptLike | undefined
      if (systemPrompt === undefined || typeof systemPrompt.section !== 'function') return
      let dispose: (() => void) | void
      try {
        dispose = systemPrompt.section({
          name: 'evolution-memory',
          order: 700,
          interpolate: false,
          text: (context) => {
            const sessionId = context?.session?.id
            const actor: Actor | undefined = typeof sessionId === 'string' && sessionId !== ''
              ? { type: 'session', id: sessionId }
              : undefined
            try {
              return service.renderContextNow(actor === undefined ? {} : { actor })
            } catch {
              return ''
            }
          },
        })
      } catch (error) {
        try {
          host.diagnostics.record('memory', { code: 'system-prompt-register-failed', detail: error instanceof Error ? error.message : String(error) })
        } catch { /* advisory */ }
        return
      }
      if (typeof dispose === 'function') scope.effect?.(() => dispose)
    })
  }
  if (host.config.get<unknown>('memory.modelTool') === false) return
  const isReviewSession = reviewSessionProbe(get)
  ctx.inject?.(['tools'], (scope) => {
    const tools = scope.get('tools') as ToolRegistryLike | undefined
    if (tools === undefined || typeof tools.register !== 'function') return
    registerToolSafely(scope, host.diagnostics, 'memory', () => createMemoryTool({ service, config: host.config, get, isReviewSession, diagnostics: host.diagnostics }), (tool) => tools.register(tool))
  })
}
