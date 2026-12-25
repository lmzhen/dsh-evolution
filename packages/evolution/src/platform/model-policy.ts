/** Platform write-gate adapter (model whitelist): collects tool-call route evidence and delegates to the injected domain evaluator; no domain/rows imports. */
import type { ModelRoute, ReviewModel } from '../shared/model-whitelist.ts'
import { normalizeRoute } from '../shared/model-whitelist.ts'

export interface ToolCallEvidence {
  readonly tool: string
  readonly args: unknown
  readonly pinned: ReviewModel | undefined
  readonly lastUsed: ModelRoute | undefined
  readonly requestHeader: ModelRoute | undefined
}
export interface ToolGateResult {
  readonly allow: boolean
  readonly reason?: string
  readonly reasonCode?: string
  readonly diagnostic?: { readonly tool: string; readonly action?: string; readonly model: string; readonly reason: string }
}
export interface ModelPolicyDeps {
  readonly evaluateToolGate: (call: ToolCallEvidence) => ToolGateResult
  readonly currentReviewModel: () => ReviewModel | undefined
  readonly readLastUsed: (session: unknown) => ModelRoute | undefined
  readonly readRequestHeader: (session: unknown) => ModelRoute | undefined
  readonly recordDenial: (diagnostic: { readonly tool: string; readonly action?: string; readonly model: string; readonly reason: string }) => void
}
interface ExecLike { readonly name?: unknown; readonly arguments?: unknown; readonly agent?: { readonly session?: unknown } }
interface NextLike { (): Promise<{ readonly kind?: string }> | { readonly kind?: string } }
interface PolicyContext {
  on?(name: 'tools/pre-execute', listener: (exec: unknown, next: NextLike) => Promise<unknown> | unknown, options?: { prepend?: boolean }): unknown
  effect?(execute: () => (() => void) | void): unknown
}

export const ATTACH_FAILED_MESSAGE = '白名单写入保护未能启动；为避免无保护运行，相关功能未启动。请重启或查看启动错误日志。'

/** Register the prepended write gate; throws when on/effect/registration are unavailable (fail-closed). */
export function attachModelPolicyGate(ctx: PolicyContext, deps: ModelPolicyDeps): () => void {
  if (typeof ctx?.on !== 'function' || typeof ctx?.effect !== 'function') throw new Error('model-policy: tools/pre-execute or effect is unavailable')
  let dispose: (() => void) | undefined
  const handler = async (exec: unknown, next: NextLike): Promise<unknown> => {
    const call = (typeof exec === 'object' && exec !== null ? exec : {}) as ExecLike
    const session = call.agent?.session
    let decision: ToolGateResult
    try {
      decision = deps.evaluateToolGate({
        tool: typeof call.name === 'string' ? call.name : '',
        args: call.arguments,
        pinned: deps.currentReviewModel(),
        lastUsed: deps.readLastUsed(session),
        requestHeader: deps.readRequestHeader(session),
      })
    } catch {
      // A broken evaluator must not silently allow a write.
      return { kind: 'deny', reason: 'model whitelist evaluation failed; do not retry', info: { name: 'EvolutionError', code: 'PROTECTED', reason: 'model-whitelist' } }
    }
    if (decision.allow === true) return await next()
    if (decision.diagnostic !== undefined) {
      try { deps.recordDenial(decision.diagnostic) } catch { /* advisory */ }
    }
    return { kind: 'deny', reason: decision.reason ?? 'model write blocked by Evolution whitelist', info: { name: 'EvolutionError', code: 'PROTECTED', reason: 'model-whitelist' } }
  }
  const register = (): (() => void) => {
    const off = ctx.on!.call(ctx, 'tools/pre-execute', handler, { prepend: true })
    return () => { if (typeof off === 'function') { try { off() } catch { /* teardown best-effort */ } } }
  }
  try {
    const result = ctx.effect!.call(ctx, () => {
      dispose = register()
      return dispose
    })
    void result
  } catch (error) {
    try { if (typeof dispose === 'function') dispose() } catch { /* best-effort */ }
    throw error
  }
  return () => { if (typeof dispose === 'function') { try { dispose() } catch { /* best-effort */ } } }
}

export { normalizeRoute }
