/** Pure delivery/foreground/tool-write policies for whitelist mode. */
import { routeKey, type ModelRoute, UNKNOWN, type ReviewModel } from '../../shared/model-whitelist.ts'
import type { WhitelistSnapshot } from './snapshot.ts'

export interface DeliveryContext {
  readonly started: boolean
  readonly routes: readonly ModelRoute[]
  readonly last?: ModelRoute | undefined
  readonly routeUnknown: boolean
  readonly foreground: boolean
  readonly audited: boolean
  readonly reviewEnabled: boolean
  readonly reviewMode: 'aux' | 'inject'
}
export type DeliveryDecision =
  | { readonly kind: 'legacy' }
  | { readonly kind: 'allow'; readonly pinned: ModelRoute }
  | { readonly kind: 'skip'; readonly reason: string; readonly disallowed?: readonly ModelRoute[] }
  | { readonly kind: 'off-by-switch' }

export function evaluateDelivery(snapshot: WhitelistSnapshot, ctx: DeliveryContext): DeliveryDecision {
  if (ctx.audited !== true) return { kind: 'skip', reason: 'not-audited' }
  if (snapshot.state === 'off') return { kind: 'legacy' }
  if (ctx.foreground !== true) return { kind: 'skip', reason: 'not-foreground' }
  if (snapshot.readError) return { kind: 'skip', reason: 'read-error' }
  if (ctx.reviewEnabled === false) return { kind: 'off-by-switch' }
  if (ctx.reviewMode === 'inject') return { kind: 'skip', reason: 'requires-aux' }
  if (!ctx.started || ctx.routes.length === 0 || ctx.last === undefined || ctx.routeUnknown) return { kind: 'skip', reason: 'model-unknown' }
  if (snapshot.state === 'on-invalid') return { kind: 'skip', reason: 'config-invalid' }
  if (snapshot.state === 'on-empty') return { kind: 'skip', reason: 'empty-list' }
  const allowed = new Set(snapshot.models.map(routeKey))
  const disallowed = ctx.routes.filter((route) => !allowed.has(routeKey(route)))
  if (disallowed.length > 0) return { kind: 'skip', reason: 'not-allowed', disallowed }
  return { kind: 'allow', pinned: ctx.last }
}

export function isForeground(session: { header?: { origin?: unknown } } | undefined, isJobChild: boolean): boolean {
  return session?.header?.origin !== 'subagent' && !isJobChild
}

export interface ToolCallContext {
  readonly tool: string
  readonly args: unknown
  readonly pinned: ReviewModel | undefined
  readonly lastUsed: ModelRoute | undefined
  readonly requestHeader: ModelRoute | undefined
}
export type ToolGateReason = 'not-allowed' | 'model-unknown' | 'empty-list' | 'config-invalid' | 'read-error'
export type ToolGateDecision =
  | { readonly allow: true }
  | { readonly allow: false; readonly reasonCode: ToolGateReason; readonly reason: string; readonly diagnostic: { readonly tool: string; readonly action?: string; readonly model: string; readonly reason: ToolGateReason } }

const SETTINGS_PATH = 'Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式'
const WRITE_ACTIONS = new Set(['inspect', 'list', 'review'])

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** Managed tools: memory (write), skill_manage (all except inspect/list/review are writes). */
export function managedWriteAction(tool: string, args: unknown): { managed: boolean; action?: string } {
  if (tool === 'memory') return { managed: true }
  if (tool !== 'skill_manage') return { managed: false }
  const action = typeof args === 'object' && args !== null && !Array.isArray(args) ? stringValue((args as { action?: unknown }).action) : undefined
  return { managed: !(action !== undefined && WRITE_ACTIONS.has(action)), ...(action === undefined ? {} : { action }) }
}

export function toolRoute(call: Pick<ToolCallContext, 'pinned' | 'lastUsed' | 'requestHeader'>): ModelRoute | undefined {
  if (call.pinned === UNKNOWN) return undefined
  if (call.pinned !== undefined) return call.pinned.provider !== undefined ? call.pinned : undefined
  return call.lastUsed ?? call.requestHeader
}

function routeText(route: ModelRoute | undefined): string { return route === undefined ? 'unknown' : `${route.provider}/${route.model}` }

/** Tool denial text (exact templates in COPY-DECK §5; English is the model-facing contract). */
export function toolDenyReason(reason: ToolGateReason, tool: string, action: string | undefined, model: string): string {
  const toolTail = tool === 'skill_manage' ? `(tool=skill_manage, action=${action ?? 'unknown'}, model=${model})` : `(tool=memory, model=${model})`
  const subject = tool === 'memory' ? 'this memory write' : `this skill write (action=${action ?? 'unknown'})`
  if (reason === 'not-allowed') return `[PROTECTED] Current model "${model}" is not in the Evolution whitelist; ${subject} was blocked. Open ${SETTINGS_PATH} to add the model or switch to a whitelisted model; do not retry. ${toolTail}`
  if (reason === 'model-unknown') return `[PROTECTED] Could not determine the model of this call; the Evolution whitelist mode blocked ${subject}. Open ${SETTINGS_PATH} to repair the configuration or switch to a whitelisted model; do not retry. ${toolTail}`
  if (reason === 'empty-list') return `[PROTECTED] The Evolution model whitelist is empty; ${subject} was blocked. Open ${SETTINGS_PATH} to select at least one model; do not retry. ${toolTail}`
  if (reason === 'config-invalid') return `[PROTECTED] The Evolution model whitelist is invalid; ${subject} was blocked. Open ${SETTINGS_PATH} to repair it; do not retry. ${toolTail}`
  return `[PROTECTED] The Evolution model whitelist configuration could not be read; ${subject} was blocked. Open ${SETTINGS_PATH} after checking the configuration; do not retry. ${toolTail}`
}

function deny(reason: ToolGateReason, tool: string, action: string | undefined, model: string, _models: readonly ModelRoute[]): ToolGateDecision {
  const text = toolDenyReason(reason, tool, action, model)
  return {
    allow: false, reasonCode: reason, reason: text,
    diagnostic: { tool, ...(action === undefined ? {} : { action }), model, reason },
  }
}

export function evaluateToolGate(snapshot: WhitelistSnapshot, call: ToolCallContext): ToolGateDecision {
  if (snapshot.state === 'off' && !snapshot.readError) return { allow: true }
  const managed = managedWriteAction(call.tool, call.args)
  if (!managed.managed) return { allow: true }
  const model = routeText(toolRoute(call))
  if (snapshot.readError || snapshot.state === 'off') return deny(snapshot.readError ? 'read-error' : 'config-invalid', call.tool, managed.action, model, snapshot.models)
  if (snapshot.state === 'on-invalid') return deny('config-invalid', call.tool, managed.action, model, snapshot.models)
  if (snapshot.state === 'on-empty') return deny('empty-list', call.tool, managed.action, model, snapshot.models)
  const route = toolRoute(call)
  if (route === undefined) return deny('model-unknown', call.tool, managed.action, model, snapshot.models)
  const allowed = new Set(snapshot.models.map(routeKey))
  if (!allowed.has(routeKey(route))) return deny('not-allowed', call.tool, managed.action, model, snapshot.models)
  return { allow: true }
}
