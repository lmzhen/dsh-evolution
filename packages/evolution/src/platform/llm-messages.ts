/**
 * Request message constructors for structural LLM ports. Platform rc.4 request inputs are either
 * a request-only user input (no durable id/source) or a full assistant message (fresh id plus the
 * live model source, without replay state because the text is a flattened review prefix).
 */
import { randomUUID } from 'node:crypto'

export interface TextRequestContent { readonly type: 'text'; readonly text: string }
export interface UserRequestInput { readonly role: 'user'; readonly content: readonly TextRequestContent[] }
export interface AssistantRequestMessage {
  readonly id: string
  readonly role: 'assistant'
  readonly content: readonly TextRequestContent[]
  readonly source: { readonly kind: 'model'; readonly provider: string; readonly model: string }
}

/** Request-only user text: deliberately no durable id or source. */
export function userRequestInput(text: string): UserRequestInput {
  return { role: 'user', content: [{ type: 'text', text }] }
}

/** Flattened assistant text sent under the live route; never carries an inherited replay state. */
export function assistantRequestText(text: string, provider: string, model: string): AssistantRequestMessage {
  return {
    id: randomUUID(),
    role: 'assistant',
    content: [{ type: 'text', text }],
    source: { kind: 'model', provider, model },
  }
}
