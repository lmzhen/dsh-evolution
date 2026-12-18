export const MEMORY_DELIMITER = '\n§\n'
export const DEFAULT_MEMORY_CHARS = 2200
export const DEFAULT_USER_CHARS = 1375

export type MemoryTarget = 'memory' | 'user'

export interface MemoryOperation {
  readonly action: 'add' | 'replace' | 'remove'
  readonly facts?: string
  readonly content?: string
  readonly old_text?: string
}

export function parseMemoryEntries(raw: string): string[] {
  return raw.split(MEMORY_DELIMITER).map((entry) => entry.trim()).filter((entry) => entry.length > 0)
}

export function renderMemoryEntries(entries: readonly string[]): string {
  return entries.length === 0 ? '' : `${entries.join(MEMORY_DELIMITER)}\n`
}

export function memoryChars(content: string): number {
  return parseMemoryEntries(content).join(MEMORY_DELIMITER).length
}

export function stripMemoryDatePrefix(entry: string): string {
  return entry.replace(/^## \d{4}-\d{2}-\d{2}\n/, '')
}

export function payloadText(operation: Pick<MemoryOperation, 'facts' | 'content'>): string | null {
  const facts = typeof operation.facts === 'string' && operation.facts.length > 0 ? operation.facts : null
  const content = typeof operation.content === 'string' && operation.content.length > 0 ? operation.content : null
  if (facts !== null && content !== null && facts !== content) return null
  return facts ?? content
}
