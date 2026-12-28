/** Pure platform request builder + stream assembler for the frozen-prefix aux review request (no IO). */
import { randomUUID } from 'node:crypto'

/** Parent tool schema replayed verbatim in the aux request. */
export interface AuxToolSpec { readonly name: string; readonly description: string; readonly parameters: Record<string, unknown> }
/** One historic tool-addition update carried by the parent tool history. */
export interface AuxToolHistoryUpdate { readonly messageId: string; readonly additions: readonly AuxToolSpec[] }
/** Parent tool history plus the review-tool addition update. */
export interface AuxToolHistory { readonly tools: readonly AuxToolSpec[]; readonly updates: readonly AuxToolHistoryUpdate[] }
/** Parent request header/prefix frozen synchronously at the completed-turn boundary. */
export interface AuxFrozenPrefix {
  readonly seq?: number
  readonly header: { readonly config: Record<string, unknown>; readonly tools?: readonly AuxToolSpec[] }
  readonly messages: readonly unknown[]
  readonly toolHistory: AuxToolHistory
}
/** One tool call returned by a review round. */
export interface AuxCall { readonly id: string; readonly name: string; readonly arguments: string }
/** One tool result paired with a call id. */
export interface AuxToolResult { readonly callId: string; readonly isError: boolean; readonly text: string }
/** One executed review round replayed after the instruction. */
export interface AuxTurn { readonly assistant?: unknown; readonly calls: readonly AuxCall[]; readonly results: readonly AuxToolResult[] }
/** Four-key token usage as exposed by platform usage chunks. */
export interface AuxUsage { inputTokens?: number; outputTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number }
/** One assembled assistant content block (text, reasoning or tool-call). */
export type AuxBlock = { readonly type: string } & Record<string, unknown>
/** Structural platform stream chunk consumed by the assembler. */
export interface AuxStreamChunk {
  readonly type?: string
  readonly index?: number
  readonly blockType?: string
  readonly text?: string
  readonly id?: string
  readonly name?: string
  readonly argumentsDelta?: string
  readonly block?: unknown
  readonly usage?: unknown
  readonly reason?: unknown
  readonly replayState?: unknown
}
/** One assembled review round: text, calls, and the assistant message replayed in later rounds. */
export interface AuxAssembledTurn {
  readonly text: string
  readonly toolCalls: readonly AuxCall[]
  readonly assistant: { readonly id: string; readonly role: 'assistant'; readonly content: readonly AuxBlock[]; readonly source: { readonly kind: 'model'; readonly provider: string; readonly model: string; readonly replayState?: unknown } }
}

interface PartialBlock {
  blockType: string
  text: string
  toolCallId?: string
  toolCallName?: string
  toolCallArguments: string
  block?: AuxBlock
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

/** Route named by a frozen parent header, when readable. */
export function auxRouteOf(prefix: AuxFrozenPrefix): { readonly provider: string; readonly model: string } | undefined {
  const provider = prefix.header.config.provider
  const model = prefix.header.config.model
  return typeof provider === 'string' && provider !== '' && typeof model === 'string' && model !== '' ? { provider, model } : undefined
}

function developerAddition(additions: readonly AuxToolSpec[]): { id: string; role: 'developer'; source: { kind: string }; content: ReadonlyArray<{ type: 'tool-addition'; toolName: string }> } {
  return {
    id: randomUUID(),
    role: 'developer',
    source: { kind: 'evolution-review' },
    content: additions.map((tool) => ({ type: 'tool-addition' as const, toolName: tool.name })),
  }
}

function instructionMessage(instruction: string): { id: string; role: 'user'; source: { kind: string }; content: ReadonlyArray<{ type: 'text'; text: string }> } {
  return { id: randomUUID(), role: 'user', source: { kind: 'evolution-review' }, content: [{ type: 'text', text: instruction }] }
}

function toolResultMessage(callId: string, result: AuxToolResult): Record<string, unknown> {
  return {
    id: randomUUID(),
    role: 'tool',
    source: { kind: 'tool', callId },
    toolCallId: callId,
    content: [{ type: 'text', text: result.text }],
    isError: result.isError,
  }
}

/** Build one platform model request over the frozen parent prefix, the review-tool addition and executed rounds. */
export function buildAuxRequest(input: {
  readonly prefix: AuxFrozenPrefix
  readonly instruction: string
  readonly additions: readonly AuxToolSpec[]
  readonly turns: readonly AuxTurn[]
  readonly sessionId?: string
  readonly signal?: AbortSignal
}): Record<string, unknown> {
  const addition = input.additions.length === 0 ? undefined : developerAddition(input.additions)
  const messages: unknown[] = [...input.prefix.messages, ...(addition === undefined ? [] : [addition]), instructionMessage(input.instruction)]
  for (const turn of input.turns) {
    if (turn.assistant !== undefined) messages.push(turn.assistant)
    for (const call of turn.calls) {
      const result = turn.results.find((item) => item.callId === call.id) ?? { callId: call.id, isError: true, text: 'tool returned no result' }
      messages.push(toolResultMessage(call.id, result))
    }
  }
  const tools = [...(input.prefix.header.tools ?? []), ...input.additions]
  const history = input.prefix.toolHistory
  const toolHistory: AuxToolHistory = {
    tools: [...history.tools],
    updates: addition === undefined ? [...history.updates] : [...history.updates, { messageId: addition.id, additions: [...input.additions] }],
  }
  return {
    ...input.prefix.header.config,
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    messages,
    tools,
    toolHistory,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  }
}

/** Accumulates platform stream chunks into the assistant message replayed in later rounds. */
export class AuxStreamAssembler {
  readonly #partials = new Map<number, PartialBlock>()
  readonly #order: number[] = []
  #finish: unknown
  #replayState: unknown

  /** Feed one chunk in stream order. */
  push(chunk: AuxStreamChunk): void {
    switch (chunk.type) {
      case 'block-start': this.#start(chunk); return
      case 'text-delta': this.#delta(chunk, 'text', chunk.text); return
      case 'reasoning-delta': this.#delta(chunk, 'reasoning', chunk.text); return
      case 'tool-call-delta': this.#toolDelta(chunk); return
      case 'block-end': this.#end(chunk); return
      case 'finish': this.#finish = chunk.reason; this.#replayState = chunk.replayState; return
      default: return
    }
  }

  #start(chunk: AuxStreamChunk): void {
    if (typeof chunk.index !== 'number' || this.#partials.has(chunk.index)) return
    this.#order.push(chunk.index)
    this.#partials.set(chunk.index, { blockType: typeof chunk.blockType === 'string' ? chunk.blockType : 'text', text: '', toolCallArguments: '' })
  }

  #ensure(index: number, blockType: string): PartialBlock {
    const existing = this.#partials.get(index)
    if (existing !== undefined) return existing
    const created: PartialBlock = { blockType, text: '', toolCallArguments: '' }
    this.#partials.set(index, created)
    this.#order.push(index)
    return created
  }

  #delta(chunk: AuxStreamChunk, blockType: string, text: unknown): void {
    if (typeof chunk.index !== 'number') return
    const partial = this.#ensure(chunk.index, blockType)
    if (partial.block !== undefined || typeof text !== 'string') return
    partial.text += text
  }

  #toolDelta(chunk: AuxStreamChunk): void {
    if (typeof chunk.index !== 'number') return
    const partial = this.#ensure(chunk.index, 'tool-call')
    if (partial.block !== undefined) return
    if (typeof chunk.id === 'string') partial.toolCallId = chunk.id
    if (typeof chunk.name === 'string' && chunk.name !== '') partial.toolCallName = chunk.name
    if (typeof chunk.argumentsDelta === 'string') partial.toolCallArguments += chunk.argumentsDelta
  }

  #end(chunk: AuxStreamChunk): void {
    if (typeof chunk.index !== 'number') return
    const block = recordOf(chunk.block)
    const type = block?.type
    if (block === undefined || typeof type !== 'string') return
    const partial = this.#ensure(chunk.index, type)
    if (partial.block === undefined) partial.block = { ...block, type }
  }

  #assemble(index: number): AuxBlock {
    const partial = this.#partials.get(index)
    if (partial === undefined) throw new Error(`missing review stream block ${index}`)
    if (partial.block !== undefined) return partial.block
    switch (partial.blockType) {
      case 'text': return { type: 'text', text: partial.text }
      case 'reasoning': return { type: 'reasoning', text: partial.text }
      case 'tool-call': return { type: 'tool-call', id: partial.toolCallId ?? `call-${index}`, name: partial.toolCallName ?? '', arguments: partial.toolCallArguments }
      default: throw new Error(`cannot assemble incomplete review block of type "${partial.blockType}"`)
    }
  }

  #finishKind(): string {
    const finish = recordOf(this.#finish)
    return typeof finish?.kind === 'string' ? finish.kind : 'stop'
  }

  #blocks(): { readonly blocks: readonly AuxBlock[]; readonly kept: readonly boolean[] | undefined } {
    const all = this.#order.map((index) => this.#assemble(index))
    if (this.#finishKind() !== 'max-tokens') return { blocks: all, kept: undefined }
    const kept = all.map((block) => block.type !== 'tool-call')
    return { blocks: all.filter((_, position) => kept[position]), kept }
  }

  #replayStateFor(allCount: number, kept: readonly boolean[] | undefined): unknown {
    const envelope = recordOf(this.#replayState)
    const entries = envelope?.blocks
    if (envelope === undefined || !Array.isArray(entries)) return this.#replayState
    if (entries.length !== allCount) return undefined
    if (kept === undefined || kept.every(Boolean)) return envelope
    return { response: envelope.response, blocks: entries.filter((_, position) => kept[position] === true) }
  }

  /** Assemble the final blocks and the assistant message attributed to the live route. */
  finalize(provider: string, model: string): AuxAssembledTurn {
    const { blocks, kept } = this.#blocks()
    let text = ''
    for (const block of blocks) if (block.type === 'text' && typeof block.text === 'string') text += block.text
    const toolCalls: AuxCall[] = []
    for (const block of blocks) {
      if (block.type !== 'tool-call' || typeof block.id !== 'string' || typeof block.name !== 'string' || typeof block.arguments !== 'string') continue
      toolCalls.push({ id: block.id, name: block.name, arguments: block.arguments })
    }
    const replayState = this.#replayStateFor(this.#order.length, kept)
    return {
      text,
      toolCalls,
      assistant: {
        id: randomUUID(),
        role: 'assistant',
        content: blocks,
        source: { kind: 'model', provider, model, ...(replayState === undefined ? {} : { replayState }) },
      },
    }
  }
}

/** Add one usage chunk's numeric counters to the round usage total. */
export function addAuxUsage(total: AuxUsage, raw: unknown): AuxUsage {
  const usage = recordOf(raw)
  if (usage === undefined) return total
  const next: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number } = {
    inputTokens: total.inputTokens ?? 0,
    outputTokens: total.outputTokens ?? 0,
    cacheReadTokens: total.cacheReadTokens ?? 0,
    cacheWriteTokens: total.cacheWriteTokens ?? 0,
  }
  for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const) {
    const value = usage[key]
    if (typeof value === 'number' && Number.isFinite(value)) next[key] += value
  }
  return next
}
