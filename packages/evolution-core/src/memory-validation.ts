/**
 * The memory operation's business rules, in ONE place.
 *
 * The tool pre-check (approval staging) and the store's in-transaction gate used
 * to mirror each other field-for-field, kept in step by a comment. The shape
 * gates stay at the unknown boundary; this function owns only the per-action
 * required fields and the closed action set, so both callers return the same
 * message without a second copy.
 *
 * @module @deepseek-ai/dsh-evolution-core
 */
import { payloadText } from './payload.ts'

/** Anything the replay channel may hand us in place of a typed operation. */
export interface MemoryOperationInput {
  readonly action?: unknown
  readonly facts?: unknown
  readonly content?: unknown
  readonly old_text?: unknown
}

/**
 * Reject one memory operation whose action/required fields are invalid.
 * @param op - the raw operation (unknown at the approval replay boundary).
 * @param position - 1-based position used in the message.
 * @returns the refusal message, or null when the operation's fields are valid.
 */
export function checkMemoryOperation(op: MemoryOperationInput, position: number): string | null {
  const action: unknown = op.action
  if (action === 'add') {
    return payloadText(op) === '' ? `第 ${position} 个操作（add）：必须提供 facts。未应用任何操作。` : null
  }
  if (action !== 'remove' && action !== 'replace') {
    return `第 ${position} 个操作：未知动作「${String(action)}」（应为 add/remove/replace）。未应用任何操作。`
  }
  const oldText = typeof op.old_text === 'string' ? op.old_text.trim() : ''
  if (oldText === '') return `第 ${position} 个操作（${action}）：必须提供 old_text。未应用任何操作。`
  if (action === 'replace' && payloadText(op) === '') return `第 ${position} 个操作（replace）：必须提供 facts。`
  return null
}
