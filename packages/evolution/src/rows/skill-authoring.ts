/**
 * `skill-authoring` capability row (all-only): real `skill_manage` tool over
 * `SkillWriteService` (13 actions). Schema/required fields reuse the domain's
 * `SKILL_ACTIONS`/`SKILL_ACTION_REQUIRED_FIELDS`; `execute` validates the shape, derives
 * actor/origin/sessionPolicy from the live call, and routes to `SkillWriteService.execute`
 * (plans, confirmation, approval staging, evidence, read models stay in the service).
 * Confirmation is the real `platform/confirm.ts` port over `userQuestions.ask` (call
 * context via `runWithConfirmCall`; absent prompt → `unavailable` → domain proceeds +
 * `CONFIRM_UNAVAILABLE`, never a fake yes). Pending results pass through as
 * `pending`/`pending_id`/`proposal_id`; failures are typed `EvolutionError`s; success
 * keeps `{ok, message, skills}` + optional pending markers. The row also attaches the
 * single tool-event bridge (`platform/tool-events.ts` + `platform/tool-evidence.ts`):
 * `skill`/`/name` reads → `skill:<id>` evidence, file reads → `support:<id>:<rel>`
 * evidence, usage view/support bumps (review excluded, `sessionScoped` probe passed to
 * `UsageService`). Evidence stays in the kernel ledger; usage uses `home.state` B tx.
 */
import { ProviderRowsReader } from '../domain/skills/provider-rows.ts'
import { currentEditRound } from '../domain/skills/edit-round.ts'
import {
  SKILL_ACTIONS, SKILL_ACTION_REQUIRED_FIELDS, SkillWriteService,
  type SkillAction, type SkillManageRequest, type SkillManageResult,
} from '../domain/skills/skill-write-service.ts'
import { UsageService } from '../domain/skills/usage-service.ts'
import { isJobChildSession } from '../jobs/active-children.ts'
import type { Actor } from '../kernel/plan.ts'
import type { ConfigPort } from '../domain/policy/ports.ts'
import { EvolutionError } from '../shared/errors.ts'
import type { EditRoundContext } from '../shared/contract.ts'
import {
  attachToolEvents, createSessionAuditedProbe, DEFAULT_SUPPORT_READ_TOOL_NAMES, normalizeSessionFeedEvent,
  type ToolEventContextLike,
} from '../platform/tool-events.ts'
import { createToolEvents } from '../platform/tool-evidence.ts'
import { EditRoundTracker } from '../domain/skills/edit-round-tracker.ts'
import { createPlatformConfirmPort, runWithConfirmCall, type UserQuestionsPort } from '../platform/confirm.ts'
import { domainHost, registerToolSafely, reviewSessionProbe, runtimeOf, safeGet, type RowContext } from './row-kit.ts'

export const name = 'evolution-skill-authoring'
export const inject = ['evolution']
export { skillAuthoringConfig as Config } from '../platform/config-schema.ts'

/* ---------------- structural platform call/tool shapes ---------------- */

interface ToolSessionLike { readonly id?: unknown; readonly header?: { readonly origin?: unknown } }
interface ToolAgentLike { readonly id?: unknown; readonly session?: ToolSessionLike }
/** Structural `ToolRunContext` subset this tool reads. */
export interface SkillToolExec { readonly agent?: ToolAgentLike; readonly signal?: AbortSignal; readonly callId?: unknown; readonly rootCallId?: unknown }
interface RegisteredToolLike {
  name: string; description: string; parameters: Record<string, unknown>
  output: { schema: Record<string, unknown>; render(args: unknown, value: SkillManageToolOutput): Array<{ type: 'text'; text: string }> }
  isConcurrencySafe(args: unknown): boolean
  execute(args: unknown, exec: SkillToolExec): Promise<SkillManageToolOutput>
}
interface ToolRegistryLike { register(tool: RegisteredToolLike): () => void }

/** Canonical `skill_manage` tool output (old fields preserved; `pending` names the staged state). */
export interface SkillManageToolOutput { ok: boolean; message: string; skills: string[]; pending?: boolean; pending_id?: string; proposal_id?: string; warning?: 'CONFIRM_UNAVAILABLE'; warnings?: string[] }

const SKILL_MANAGE_PARAMETERS: Record<string, unknown> = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: [...SKILL_ACTIONS], description: 'The action to perform.' },
    name: { type: 'string', description: 'Skill name (its canonical directory name).' },
    content: { type: 'string', description: 'Full SKILL.md content for create/update; must start with YAML frontmatter.' },
    old_string: { type: 'string', description: 'patch: exact text to replace (first occurrence unless replace_all).' },
    new_string: { type: 'string', description: 'patch: replacement text.' },
    replace_all: { type: 'boolean', description: 'patch: replace every occurrence instead of only the first.' },
    file_path: { type: 'string', description: 'patch/write_file/remove_file: support file path such as "references/topic.md" (absent = SKILL.md for patch).' },
    file_content: { type: 'string', description: 'write_file: full content of the support file.' },
    absorbed_into: { type: 'string', description: 'delete: umbrella skill that absorbs this one (exempts the bare-delete confirmation).' },
    summary: { type: 'string', description: 'One-line change summary for the skill history. Required for model patch and for restructure/extract/delete in model-origin writes; max 50 Unicode characters by default.' },
    problem: { type: 'string', enum: ['wrong', 'outdated', 'incomplete', 'unsafe'], description: 'feedback only: why the loaded skill did not help.' },
    note: { type: 'string', description: 'feedback only: optional short explanation (max 20 Unicode characters).' },
    section: { type: 'object', additionalProperties: false, description: 'patch: replace one H2 section content (or an exact start/end sub-block) in place without resending old_string.', properties: { heading: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, content: { type: 'string' } } },
    restructure: { type: 'array', description: 'restructure: body sections to move into references/<file> with pointer blocks and rewritten citations.', items: { type: 'object', additionalProperties: false, properties: { heading: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, to_file: { type: 'string' } } } },
    extract: { type: 'array', description: 'extract (step 1): reusable part(s) to move into an existing class-level owner; returns a proposal_id and writes nothing.', items: { type: 'object', additionalProperties: false, properties: { heading: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, to_skill: { type: 'string' }, to_heading: { type: 'string' } } } },
    outcome: { type: 'string', enum: ['extract', 'mixed'], description: 'extract (step 1 only): outcome kind recorded in the staged plan; not accepted with proposal_id (step 2 resume takes only proposal_id).' },
    owner_covers: { type: 'boolean', description: 'extract (step 1): REQUIRED true — explicit assertion that the existing target owner covers the moved content; omitted/false is refused with EXTRACT_OWNER_GAP.' },
    proposal_id: { type: 'string', description: 'extract (step 2): the proposal_id returned by step 1.' },
  },
  required: ['action'],
}

const SKILL_MANAGE_OUTPUT_SCHEMA: Record<string, unknown> = {
  type: 'object', additionalProperties: false,
  properties: {
    ok: { type: 'boolean' }, message: { type: 'string' }, skills: { type: 'array', items: { type: 'string' } },
    pending: { type: 'boolean' }, pending_id: { type: 'string' }, proposal_id: { type: 'string' },
    warning: { type: 'string' }, warnings: { type: 'array', items: { type: 'string' } },
  },
  required: ['ok', 'message', 'skills'],
}

const SKILL_MANAGE_DESCRIPTION = 'Manage reusable skills. inspect returns the library summary or the doc and support files of one skill; review returns the library review text (state/usage/quality per skill); list returns names only; create/update take full SKILL.md content; patch applies old_string -> new_string; delete archives to .archive (absorbed_into names an umbrella skill); write_file/remove_file add or remove one support file under references/ or scripts/; pin protects a skill from deletion, background review, and the lifecycle (pin/unpin are never allowed from a background review — foreground and delegated subagents may). Per-action arguments: patch needs name + old_string + new_string and patches SKILL.md unless file_path names a support file (e.g. "references/topic.md"); patch replaces the FIRST occurrence only unless replace_all=true. patch also accepts section: {heading, start?, end?, content} to replace one H2 section content (or an exact sub-block) in place; the heading line is kept for a whole-section edit. write_file needs name + file_path + file_content; remove_file needs name + file_path; create/update need name + content; delete needs name. Protected bundled/hub skills reject any mutation; pinned skills reject deletion and are read-only to the background review. feedback records a negative report for a loaded skill; it may include note (max 20 Unicode characters). Prefer patching an umbrella over creating narrow skills. restructure moves entire body sections (by heading — the leading "## " is optional, the title is matched exactly — or an optional start/end sub-block, via restructure: [{heading, start?, end?, to_file: "references/<topic>.md"}]) into a references/ file and replaces each with a pointer block; citations inside the moved text are rewritten to the new file\'s relative paths. The skill name and directory never change. extract moves a reusable part (exact heading, optional start/end sub-block) into an existing class-level owner. It is ALWAYS two steps: call extract with extract: [{heading, start?, end?, to_skill}] to build and persist a proposal; the result carries proposal_id and nothing is written. Call extract again with that proposal_id to apply it; only the apply step can write (and can enter approval). An empty extract list is refused. Use owner_covers: true on extract step 1 as the required explicit assertion that the existing target class-level owner covers the moved content; omitting it is refused with EXTRACT_OWNER_GAP and an owner is never auto-created. Created/edited SKILL.md MUST start with YAML frontmatter (a name/description block), or creation is rejected.'

/** Tool-layer argument checks (shape + per-action required fields from the ONE domain table); typed errors here, semantic rules in the service. */
export function validateSkillManageArgs(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new EvolutionError('PLAN_INVALID', { reason: 'args-shape' })
  const args = raw as Record<string, unknown>
  const action = args.action
  if (typeof action !== 'string' || !(SKILL_ACTIONS as readonly string[]).includes(action)) {
    throw new EvolutionError('UNKNOWN_ACTION', { action: typeof action === 'string' ? action : null })
  }
  const typed = action as SkillAction
  // `extract` step 2 carries proposal_id only; step 1 (no proposal_id) requires name.
  const resumeExtract = typed === 'extract' && typeof args.proposal_id === 'string' && args.proposal_id.trim() !== ''
  for (const field of resumeExtract ? [] : SKILL_ACTION_REQUIRED_FIELDS[typed]) {
    const value = args[field]
    const missing = value === undefined || value === null || (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.length === 0)
    if (missing) throw new EvolutionError('PLAN_INVALID', { reason: 'args-missing', field, action: typed })
  }
  const stringFields = ['name', 'content', 'old_string', 'new_string', 'file_path', 'file_content', 'absorbed_into', 'summary', 'problem', 'note', 'outcome', 'proposal_id']
  for (const field of stringFields) if (args[field] !== undefined && typeof args[field] !== 'string') throw new EvolutionError('PLAN_INVALID', { reason: 'args-type', field, action: typed })
  for (const field of ['replace_all', 'owner_covers']) if (args[field] !== undefined && typeof args[field] !== 'boolean') throw new EvolutionError('PLAN_INVALID', { reason: 'args-type', field, action: typed })
  for (const field of ['section', 'restructure', 'extract']) if (args[field] !== undefined && (typeof args[field] !== 'object' || args[field] === null)) throw new EvolutionError('PLAN_INVALID', { reason: 'args-type', field, action: typed })
  return args
}

/** Map one service result onto the old-shaped tool output (+ explicit pending marker). */
export function toSkillManageOutput(result: SkillManageResult): SkillManageToolOutput {
  const proposalId = result.proposalId ?? result.proposal_id
  return {
    ok: true, message: result.message, skills: [...result.skills],
    ...(result.pending === true ? { pending: true } : {}),
    ...(proposalId === undefined ? {} : { proposal_id: proposalId }),
    ...(result.pending === true && proposalId !== undefined ? { pending_id: proposalId } : {}),
    ...(result.warning === undefined ? {} : { warning: result.warning }),
    ...(result.warnings === undefined ? {} : { warnings: result.warnings }),
  }
}

/* ---------------- call -> actor/origin/session policy ---------------- */

function sessionIdOfAgent(agent: ToolAgentLike | undefined): string | undefined {
  if (typeof agent?.session?.id === 'string' && agent.session.id !== '') return agent.session.id
  return typeof agent?.id === 'string' && agent.id !== '' ? agent.id : undefined
}

/** Origin for one tool call: review channel → `background_review`, subagent session → `subagent`, else `foreground` (old `resolveExecOrigins`). */
export function skillToolOrigin(agent: ToolAgentLike | undefined, isReviewSession: (sessionId: string) => boolean): 'foreground' | 'subagent' | 'background_review' {
  const sessionId = sessionIdOfAgent(agent)
  if (sessionId !== undefined && isReviewSession(sessionId)) return 'background_review'
  return agent?.session?.header?.origin === 'subagent' ? 'subagent' : 'foreground'
}

/** Session policy for the platform `approval` service (28 §5.5): `overrideOf(session)` ?? `config.policy` ?? `'ask'`; absent service/session → undefined. */
export function sessionPolicyOf(get: (name: string) => unknown, session: unknown): 'never' | 'ask' | undefined {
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
export interface SkillManageToolOptions {
  readonly service: Pick<SkillWriteService, 'execute'>
  readonly get: (name: string) => unknown
  readonly isReviewSession: (sessionId: string) => boolean
  readonly editRounds?: EditRoundTracker | undefined
  /** Write telemetry (view/support reads live in the tool-event bridge; this is the patch/create/archive side). */
  readonly usage?: Pick<UsageService, 'markCreated' | 'markArchived' | 'bumpPatch'>
  readonly diagnostics?: { record(area: string, event: { code: string; detail?: string }): void }
}

const PATCH_USAGE_ACTIONS: ReadonlySet<string> = new Set(['update', 'patch', 'write_file', 'remove_file', 'restructure', 'extract'])

/**
 * Write telemetry after a COMMITTED skill write (old `tool-skill-manage` usage stage):
 * create → `markCreated` (agent-authored when origin ≠ foreground; never a patch count),
 * delete → `markArchived`, other content mutations → `bumpPatch`. Noop/pending/proposal-only
 * results never bump; a telemetry failure is diagnostic-only and never fails the write.
 */
async function recordWriteUsage(
  options: Pick<SkillManageToolOptions, 'usage' | 'diagnostics'>,
  input: { readonly action: string; readonly name: string; readonly actor: Actor; readonly origin: string; readonly sessionId?: string; readonly result: SkillManageResult },
): Promise<void> {
  const { usage, diagnostics } = options
  const { result } = input
  if (usage === undefined || result.txId === undefined || result.noop === true || result.pending === true) return
  const name = input.name !== '' ? input.name : result.source ?? ''
  if (name === '') return
  const bump = { actor: input.actor, ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }) }
  try {
    if (input.action === 'create') await usage.markCreated(name, { ...bump, agentCreated: input.origin !== 'foreground', origin: input.origin })
    else if (input.action === 'delete') await usage.markArchived(name, bump)
    else if (PATCH_USAGE_ACTIONS.has(input.action)) await usage.bumpPatch(name, bump)
  } catch (error) {
    try {
      diagnostics?.record('usage', { code: 'usage.write-telemetry-failed', detail: `${name}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 160) })
    } catch {
      // advisory only
    }
  }
}

/** Build the `skill_manage` tool definition (plain structural 0.3.0-rc.4 `ToolDefinition`). */
export function createSkillManageTool(options: SkillManageToolOptions): RegisteredToolLike {
  const { service, get, isReviewSession, usage, diagnostics, editRounds } = options
  return {
    name: 'skill_manage',
    description: SKILL_MANAGE_DESCRIPTION,
    parameters: SKILL_MANAGE_PARAMETERS,
    output: {
      schema: SKILL_MANAGE_OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: `${value.ok ? 'OK' : 'Error'}: ${value.message}${value.warning === undefined ? '' : ` (warning: ${value.warning})`}` }],
    },
    isConcurrencySafe: () => false,
    async execute(rawArgs: unknown, exec: SkillToolExec): Promise<SkillManageToolOutput> {
      const args = validateSkillManageArgs(rawArgs)
      const agent = exec?.agent
      const sessionId = sessionIdOfAgent(agent)
      if (sessionId !== undefined && isJobChildSession(sessionId)) throw new EvolutionError('PROTECTED', { reason: 'job-child-read-only' })
      const actor: Actor = sessionId === undefined ? { type: 'agent', id: 'tool' } : { type: 'session', id: sessionId }
      const origin = skillToolOrigin(agent, isReviewSession)
      const callId = typeof exec?.callId === 'string' ? exec.callId : undefined
      const rootCallId = typeof exec?.rootCallId === 'string' ? exec.rootCallId : undefined
      // ALS is bound narrowly around the aux review tool loop; it wins over the platform
      // call map so a reused model callId cannot pull an aux write into a foreground turn.
      const round: EditRoundContext | undefined = currentEditRound() ?? editRounds?.resolve(sessionId, rootCallId, callId)
      const sessionPolicy = sessionPolicyOf(get, agent?.session)
      const request: SkillManageRequest = {
        args, actor, origin,
        ...(sessionPolicy === undefined ? {} : { sessionPolicy }),
        ...(exec?.signal === undefined ? {} : { signal: exec.signal }),
        ...(round === undefined ? {} : { provenance: round }),
      }
      const call = { ...(agent === undefined ? {} : { agent }), ...(sessionId === undefined ? {} : { sessionId }), ...(exec?.signal === undefined ? {} : { signal: exec.signal }) }
      const result = await runWithConfirmCall(call, () => service.execute(request))
      await recordWriteUsage({ ...(usage === undefined ? {} : { usage }), ...(diagnostics === undefined ? {} : { diagnostics }) }, {
        action: typeof args.action === 'string' ? args.action : '',
        name: typeof args.name === 'string' ? args.name.trim() : '',
        actor, origin, ...(sessionId === undefined ? {} : { sessionId }), result,
      })
      return toSkillManageOutput(result)
    },
  }
}

/* ---------------- row assembly ---------------- */

function supportReadToolNamesOf(config: ConfigPort): readonly string[] {
  const raw = config.get<unknown>('skills.usage.supportReadToolNames')
  return Array.isArray(raw) ? raw.filter((value): value is string => typeof value === 'string' && value !== '') : DEFAULT_SUPPORT_READ_TOOL_NAMES
}

/** Tool-event bridge ports over the shared home (DB reads + memory ledger + usage B tx). */
function buildToolEvents(host: ReturnType<typeof runtimeOf>, usage: UsageService, isReviewSession: (id: string) => boolean, sessionAudited: (id: string) => boolean, supportToolNames: readonly string[]) {
  const rowsReader = new ProviderRowsReader(domainHost(host))
  return createToolEvents({
    skillsRoot: host.paths.skillsRoot,
    supportReadToolNames: supportToolNames,
    readSkill: (skillName) => rowsReader.readSkillForEvidence(skillName),
    readSupport: (skillId, rel) => host.home.read((reader) => {
      const row = reader.getPath(`skills/${skillId}/${rel}`)
      if (row === null || row.deleted || row.kind !== 'support' || row.contentHash === null) return null
      const content = reader.getContent(row.contentHash)
      return content === null || content.text === null ? null : { hash: row.contentHash, text: content.text }
    }),
    recordEvidence: (actor, resource, hash, paths, source) => { host.home.evidence.record(actor, resource, hash, paths, source, host.now()) },
    usage: { bumpView: (skillId, bump) => usage.bumpView(skillId, bump), bumpSupportRead: (skillId, rel, bump) => usage.bumpSupportRead(skillId, rel, bump) },
    isReviewSession,
    sessionAudited,
    diagnostics: host.diagnostics,
  })
}

export function apply(ctx: RowContext): void {
  const host = runtimeOf(ctx)
  const domain = domainHost(host)
  const get = safeGet(ctx)
  const isReviewSession = reviewSessionProbe(get)
  const editRounds = new EditRoundTracker()

  // Real confirmation port over userQuestions.ask; the call context rides runWithConfirmCall.
  const confirm = createPlatformConfirmPort({
    userQuestions: () => {
      const candidate = get('userQuestions') as { ask?: unknown } | undefined
      return candidate !== undefined && typeof candidate.ask === 'function' ? candidate as unknown as UserQuestionsPort : undefined
    },
    liveAgent: (sessionId) => (get('agents') as { get?: (id: string) => unknown } | undefined)?.get?.(sessionId),
    diagnostics: host.diagnostics,
  })
  const service = new SkillWriteService({ ...domain, confirm })
  ctx.provide('evolutionSkillAuthoring', service)

  // Tool-event bridge (all-install model surface): evidence + usage for skill/support reads.
  const supportToolNames = supportReadToolNamesOf(host.config)
  const sessionScoped = host.config.get<unknown>('skills.usage.sessionScoped') === true
  const sessionAudited = createSessionAuditedProbe(get, {
    sessionScoped,
    onScopedMiss: () => {
      try {
        host.diagnostics.record('usage', { code: 'usage.scoped-probe-miss' })
      } catch {
        // advisory only
      }
    },
  })
  const usage = new UsageService(domain, { sessionScoped, supportReadToolNames: [...supportToolNames], sessionAudited })
  const toolEvents = buildToolEvents(host, usage, isReviewSession, sessionAudited, supportToolNames)
  attachToolEvents(ctx as unknown as ToolEventContextLike, {
    handleEvent: (session, event) => {
      const feed = normalizeSessionFeedEvent(event)
      if (feed !== null) editRounds.handleFeed(session, feed)
      toolEvents.handleEvent(session, event)
    },
  })

  ctx.inject?.(['tools'], (scope) => {
    const tools = scope.get('tools') as ToolRegistryLike | undefined
    if (tools === undefined || typeof tools.register !== 'function') return
    registerToolSafely(scope, host.diagnostics, 'skill_manage', () => createSkillManageTool({ service, get, isReviewSession, usage, diagnostics: host.diagnostics, editRounds }), (tool) => tools.register(tool))
  })
}
