export const MEMORY_DELIMITER = '\n§\n'
export const DEFAULT_MEMORY_CHARS = 2200
export const DEFAULT_USER_CHARS = 1375
export const DEFAULT_MEMORY_TOKENS = 800
export const DEFAULT_USER_TOKENS = 500

export interface MemoryBudgetLimits {
  memoryCharLimit?: number
  userCharLimit?: number
  memoryTokenLimit?: number
  userTokenLimit?: number
  addDatePrefix?: boolean
}

export interface MemoryConfigReader {
  get<T = unknown>(key: string): T | undefined
}

/** Single memory budget resolver shared by domain planning, authorizer and approval revalidation. */
export function resolveMemoryLimits(config: MemoryConfigReader | undefined): MemoryBudgetLimits {
  const raw = (key: string): unknown => config?.get<unknown>(key)
  const flag = (key: string, fallback: boolean): boolean => {
    const value = raw(key)
    return typeof value === 'boolean' ? value : fallback
  }
  const memoryTokensRaw = raw('memory.memoryTokens'), userTokensRaw = raw('memory.userTokens')
  const memoryCharsRaw = raw('memory.memoryChars'), userCharsRaw = raw('memory.userChars')
  const memoryTokenLimit = typeof memoryTokensRaw === 'number'
    ? memoryTokensRaw
    : (typeof memoryCharsRaw === 'number' ? undefined : DEFAULT_MEMORY_TOKENS)
  const userTokenLimit = typeof userTokensRaw === 'number'
    ? userTokensRaw
    : (typeof userCharsRaw === 'number' ? undefined : DEFAULT_USER_TOKENS)
  return {
    memoryCharLimit: typeof memoryCharsRaw === 'number' ? memoryCharsRaw : DEFAULT_MEMORY_CHARS,
    userCharLimit: typeof userCharsRaw === 'number' ? userCharsRaw : DEFAULT_USER_CHARS,
    ...(memoryTokenLimit === undefined ? {} : { memoryTokenLimit }),
    ...(userTokenLimit === undefined ? {} : { userTokenLimit }),
    addDatePrefix: flag('memory.addDatePrefix', false),
  }
}

export function memoryUsage(content: string): { chars: number; tokens: number } {
  const text = parseMemoryEntries(content).join(MEMORY_DELIMITER)
  if (text.length === 0) return { chars: 0, tokens: 0 }
  const tokens = Math.max(Math.ceil([...text].length / 4), Math.ceil(new TextEncoder().encode(text).length / 3))
  return { chars: text.length, tokens }
}

export function memoryBudget(config: { memoryChars: number; userChars: number; memoryTokenLimit?: number; userTokenLimit?: number }, target: MemoryTarget, content: string): { value: number; limit: number; unit: 'chars' | 'tokens' } {
  const tokenLimit = target === 'memory' ? config.memoryTokenLimit : config.userTokenLimit
  const usage = memoryUsage(content)
  if (tokenLimit !== undefined) return { value: usage.tokens, limit: tokenLimit, unit: 'tokens' }
  return { value: usage.chars, limit: target === 'memory' ? config.memoryChars : config.userChars, unit: 'chars' }
}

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
