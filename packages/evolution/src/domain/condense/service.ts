/** Independent condense (skill body rewrite) service with the shared whitelist governance gate. */
import type { ModelRoute } from '../../shared/model-whitelist.ts'
import { curatorSkipMessage, type GovernanceGate } from '../model-whitelist/gate.ts'

export interface CondenseModelPort {
  available?(): boolean
  complete(input: { prompt: string; maxTokens: number; timeoutMs: number; signal?: AbortSignal }, route?: ModelRoute): Promise<{ text: string }>
  completeLegacy?(input: { prompt: string; maxTokens: number; timeoutMs: number; signal?: AbortSignal }): Promise<{ text: string }>
}
export interface CondenseWritePort { execute(request: { action: 'update'; args: { name: string; content: string; summary: string }; actor: { type: 'user' }; origin: 'command' }): Promise<unknown> }
export interface CondenseServiceDeps {
  readonly model?: CondenseModelPort | undefined
  readonly gate?: () => GovernanceGate
  readonly skill: { readDoc(name: string): unknown | null }
  readonly write: CondenseWritePort
  readonly settings: () => { maxTokens: number; timeoutMs: number }
  readonly formatResult: (value: unknown) => string
  readonly diagnostics?: (code: string, detail: string) => void
}
export interface CondenseInput { readonly name: string; readonly dryRun?: boolean; readonly signal?: AbortSignal }
export type CondenseOutcome =
  | { readonly ok: true; readonly text: string; readonly skipped?: true }
  | { readonly ok: false; readonly code: string; readonly message?: string; readonly params?: Record<string, unknown> }

function promptOf(name: string): string {
  return `Compress the following SKILL.md while preserving its YAML frontmatter (name/description), all operational instructions, examples and safety constraints. Return ONLY the complete SKILL.md markdown, no code fences and no commentary. The skill name is "${name}".`
}

export class CondenseService {
  readonly #deps: CondenseServiceDeps
  constructor(deps: CondenseServiceDeps) { this.#deps = deps }
  async condense(input: CondenseInput): Promise<CondenseOutcome> {
    const { model } = this.#deps
    if (model === undefined || model.available?.() === false) {
      return { ok: false, code: 'NOT_IMPLEMENTED', message: 'no platform llm route is mounted for the governance model', params: { command: 'condense', name: input.name, reason: 'no platform llm route is mounted for the governance model' } }
    }
    let settings: { maxTokens: number; timeoutMs: number }
    try { settings = this.#deps.settings() } catch (error) { return { ok: false, code: error instanceof Error && error.name === 'EvolutionError' ? (error as unknown as { code: string }).code : 'NOT_IMPLEMENTED', message: error instanceof Error ? error.message : String(error) } }
    if (this.#deps.skill.readDoc(input.name) === null) return { ok: false, code: 'SKILL_NOT_FOUND', params: { skillId: input.name } }
    const gate = this.#deps.gate?.()
    if (gate !== undefined && gate.allowed === false) {
      const message = curatorSkipMessage('condense', gate.reason, gate.route)
      try { this.#deps.diagnostics?.('curator.model-whitelist-skip', JSON.stringify({ op: 'condense', ...(gate.route === undefined ? {} : { route: `${gate.route.provider}/${gate.route.model}` }), reason: gate.reason })) } catch { /* advisory */ }
      return { ok: true, text: message, skipped: true }
    }
    try {
      const request = { prompt: promptOf(input.name), maxTokens: settings.maxTokens, timeoutMs: settings.timeoutMs, ...(input.signal === undefined ? {} : { signal: input.signal }) }
      let result: { text: string }
      if (gate !== undefined && gate.allowed === true && 'route' in gate) result = await model.complete(request, gate.route)
      else if (gate !== undefined && gate.allowed === true && model.completeLegacy !== undefined) result = await model.completeLegacy(request)
      else if (gate === undefined && model.completeLegacy !== undefined) result = await model.completeLegacy(request)
      else result = await model.complete(request)
      const content = result.text.trim()
      if (content === '') return { ok: false, code: 'INTERNAL_ERROR', params: { command: 'condense', reason: 'empty-model-output' } }
      if (input.dryRun === true) return { ok: true, text: content }
      const written = await this.#deps.write.execute({ action: 'update', args: { name: input.name, content, summary: `condense ${input.name}` }, actor: { type: 'user' }, origin: 'command' })
      return { ok: true, text: this.#deps.formatResult(written) }
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
        const e = error as { code: string; message?: string; params?: Record<string, unknown> }
        return { ok: false, code: e.code, ...(e.message === undefined ? {} : { message: e.message }), ...(e.params === undefined ? {} : { params: e.params }) }
      }
      return { ok: false, code: 'INTERNAL_ERROR', message: error instanceof Error ? error.message : String(error) }
    }
  }
}
