/**
 * Pure MEMORY.md / USER.md content model (28 §6.5; semantics preserved from old memory-store).
 * File I/O / DB / threats / evidence live in MemoryService/WritePolicy; this module only computes.
 */
import { measureText } from '../text-metrics.ts'
import type { ConfigPort } from '../policy/ports.ts'

export const ENTRY_DELIMITER = '\n§\n'
export const DEFAULT_MEMORY_CHAR_LIMIT = 2200
export const DEFAULT_USER_CHAR_LIMIT = 1375
export const DEFAULT_MEMORY_TOKENS = 800
export const DEFAULT_USER_TOKENS = 500
export const DEFAULT_CONSOLIDATION_FAILURES = 3
export const READ_GUARD_FACTOR = 10
export const SHRINK_LOAD_CEILING = 64 * 1024 * 1024

export type MemoryTarget = 'memory' | 'user'
export type MemoryAction = 'add' | 'replace' | 'remove'

export interface MemoryOperation {
  action: MemoryAction | string
  facts?: string | undefined
  content?: string | undefined
  old_text?: string | undefined
}
export interface MemoryLimits {
  memoryCharLimit?: number
  userCharLimit?: number
  memoryTokenLimit?: number
  userTokenLimit?: number
  addDatePrefix?: boolean
}
export interface MemoryUsage { chars: number; tokens: number }
export type LockedState = 'empty' | 'canonical' | 'external' | 'over-limit'

export function normalizeEntries(raw: string): string[] {
  return raw.split(ENTRY_DELIMITER).map((entry) => entry.trim()).filter(Boolean)
}

export function renderEntries(entries: readonly string[]): string {
  return entries.join(ENTRY_DELIMITER) + '\n'
}

export function usageOf(entries: readonly string[]): MemoryUsage {
  const text = entries.join(ENTRY_DELIMITER)
  return { chars: text.length, tokens: text.length === 0 ? 0 : measureText(text).tokens.value }
}

export function stripDatePrefix(entry: string): string {
  return entry.replace(/^## \d{4}-\d{2}-\d{2}\n/, '')
}

export function hasEntryDelimiter(content: string): boolean {
  return content.includes(ENTRY_DELIMITER) || content.endsWith('\n§')
}

/** old payload.ts: facts/content aliases; both non-empty and different is a contract error. */
export function payloadText(op: { facts?: string | undefined; content?: string | undefined }): string | null {
  const facts = typeof op.facts === 'string' && op.facts.length > 0 ? op.facts : null
  const content = typeof op.content === 'string' && op.content.length > 0 ? op.content : null
  if (facts !== null && content !== null && facts !== content) return null
  return facts ?? content
}

export function tokenLimitFor(target: MemoryTarget, limits: MemoryLimits): number | undefined {
  return target === 'memory' ? limits.memoryTokenLimit : limits.userTokenLimit
}

export function limitFor(target: MemoryTarget, limits: MemoryLimits): number {
  if (target === 'memory') return limits.memoryTokenLimit ?? limits.memoryCharLimit ?? DEFAULT_MEMORY_CHAR_LIMIT
  return limits.userTokenLimit ?? limits.userCharLimit ?? DEFAULT_USER_CHAR_LIMIT
}

export function judgedValue(target: MemoryTarget, usage: MemoryUsage, limits: MemoryLimits): number {
  return tokenLimitFor(target, limits) === undefined ? usage.chars : usage.tokens
}

/** Byte ceiling for the oversized read guard (old: charLimit*10; token mode max(16KiB, token*4*10)). */
export function byteGuardFor(target: MemoryTarget, limits: MemoryLimits): number {
  const tokenLimit = tokenLimitFor(target, limits)
  if (tokenLimit === undefined) return limitFor(target, limits) * READ_GUARD_FACTOR
  return Math.max(16 * 1024, tokenLimit * 4 * READ_GUARD_FACTOR)
}

export function isOversized(target: MemoryTarget, size: number | null, limits: MemoryLimits): boolean {
  if (size === null) return false
  return size > byteGuardFor(target, limits)
}

export function lockedState(target: MemoryTarget, raw: string | null, limits: MemoryLimits): LockedState {
  if (raw === null || raw.trim() === '') return 'empty'
  const entries = normalizeEntries(raw)
  if (renderEntries(entries) !== raw) return 'external'
  const limit = limitFor(target, limits)
  if (limit > 0 && judgedValue(target, usageOf(entries), limits) > limit) return 'over-limit'
  return 'canonical'
}

export function dedupeKey(entry: string, addDatePrefix: boolean): string {
  return addDatePrefix ? stripDatePrefix(entry) : entry
}

export interface BatchOptions extends MemoryLimits {
  target: MemoryTarget
  /** Local date for optional `## YYYY-MM-DD\n` prefixes (YYYY-MM-DD); used only when addDatePrefix. */
  date: string
  /** Whether the batch may grow (add/replace) or is remove-only (over-limit recovery). */
  capability?: 'grow' | 'shrink'
}

export interface BatchResult {
  ok: boolean
  entries: string[]
  nextContent: string | null
  chars: number
  tokens: number
  limit: number
  tokenLimit?: number
  /** Stable failure code (when !ok): MEMORY_LIMIT / MEMORY_DRIFT / MEMORY_OVERSIZE / SKILL_EDIT_NOT_FOUND / SKILL_AMBIGUOUS_EDIT / PLAN_INVALID. */
  code?: string
  /** Index of the failing operation (1-based), when applicable. */
  position?: number
  /** True when add was skipped because the same entry already exists. */
  duplicate?: boolean
}

export interface BatchInput {
  /** Current on-disk body (null/absent = empty); raw is used for drift/over-limit state checks. */
  raw: string | null
  operations: MemoryOperation[]
  opts: BatchOptions
  /** Current byte size for oversize guard (null/absent = unknown). */
  size?: number | null
}

/**
 * Pure batch application: drift/oversize checks, per-op add/replace/remove, final budget gate.
 * The service builds `raw` from DB content and `size` from stored content size; nothing is written here.
 */
export function applyMemoryBatch(input: BatchInput): BatchResult {
  const { raw, operations, opts } = input
  const target = opts.target
  const limit = limitFor(target, opts)
  const tokenLimit = tokenLimitFor(target, opts)
  const currentEntries = raw === null ? [] : [...new Set(normalizeEntries(raw))]
  const fail = (code: string, position?: number, entries: readonly string[] = currentEntries): BatchResult => {
    const u = usageOf(entries)
    return { ok: false, entries: [...entries], nextContent: null, chars: u.chars, tokens: u.tokens, limit, ...(tokenLimit !== undefined ? { tokenLimit } : {}), code, ...(position !== undefined ? { position } : {}) }
  }
  if (isOversized(target, input.size ?? null, opts)) return fail('MEMORY_OVERSIZE')
  const state = lockedState(target, raw, opts)
  const capability = opts.capability ?? (operations.length > 0 && operations.every((o) => o.action === 'remove') ? 'shrink' : 'grow')
  if (state === 'external') return fail('MEMORY_DRIFT')
  if (state === 'over-limit' && capability !== 'shrink') return fail('MEMORY_LIMIT')
  if (state === 'over-limit' && raw !== null && Buffer.byteLength(raw, 'utf8') > SHRINK_LOAD_CEILING) return fail('MEMORY_OVERSIZE')

  if (!Array.isArray(operations) || operations.length === 0) return fail('PLAN_INVALID')
  const working = [...currentEntries]
  const datePrefix = opts.addDatePrefix ? `## ${opts.date}\n` : ''
  let duplicate = false
  for (let i = 0; i < operations.length; i++) {
    const op = operations[i]!
    const position = i + 1
    const action = op.action
    if (action !== 'add' && action !== 'replace' && action !== 'remove') return fail('PLAN_INVALID', position)
    if (action === 'add') {
      const body = payloadText(op)
      if (body === null || body.trim().length === 0) return fail('PLAN_INVALID', position)
      if (hasEntryDelimiter(body)) return fail('PLAN_INVALID', position)
      if (working.some((e) => dedupeKey(e, opts.addDatePrefix === true) === body)) {
        duplicate = true
        continue
      }
      const entryBody = `${datePrefix}${body}`
      if (hasEntryDelimiter(entryBody)) return fail('PLAN_INVALID', position)
      working.push(entryBody)
      continue
    }
    const needle = (op.old_text ?? '').trim()
    if (needle.length === 0) return fail('PLAN_INVALID', position)
    const matches = working.map((entry, matchIndex) => ({ entry, matchIndex })).filter(({ entry }) => entry.includes(needle))
    if (matches.length === 0) return fail('SKILL_EDIT_NOT_FOUND', position)
    if (new Set(matches.map((m) => m.entry)).size > 1) return fail('SKILL_AMBIGUOUS_EDIT', position)
    const matchIndex = matches[0]!.matchIndex
    if (action === 'remove') {
      working.splice(matchIndex, 1)
      continue
    }
    const body = payloadText(op)
    if (body === null || body.trim().length === 0) return fail('PLAN_INVALID', position)
    const entryBody = `${datePrefix}${body}`
    if (hasEntryDelimiter(entryBody)) return fail('PLAN_INVALID', position)
    working[matchIndex] = entryBody
  }
  const usage = usageOf(working)
  const total = judgedValue(target, usage, opts)
  if (limit > 0 && total > limit) return fail('MEMORY_LIMIT')
  return {
    ok: true,
    entries: working,
    nextContent: renderEntries(working),
    chars: usage.chars,
    tokens: usage.tokens,
    limit,
    ...(tokenLimit !== undefined ? { tokenLimit } : {}),
    ...(duplicate ? { duplicate: true } : {}),
  }
}

/** Preview helper for diagnostics/errors (bounded entries). */
export function previewEntries(entries: readonly string[], maxEntries = 5, maxWidth = 80): string {
  if (entries.length === 0) return ''
  const shown = entries.slice(0, maxEntries).map((e) => `- ${measureText(e).graphemes > maxWidth ? [...e].slice(0, maxWidth).join('') : e}`)
  const more = entries.length > maxEntries ? `\n  (+${entries.length - maxEntries} more)` : ''
  return `\n\nCurrent entries (preview):\n${shown.join('\n')}${more}`
}

/** File name for a memory target; logical path is `memory/<file>`. */
export function memoryFileFor(target: MemoryTarget): string {
  return target === 'memory' ? 'MEMORY.md' : 'USER.md'
}
export function memoryLogicalPath(target: MemoryTarget): string {
  return `memory/${memoryFileFor(target)}`
}

export const MEMORY_CONFIG_DEFAULTS = {
  'memory.memoryChars': DEFAULT_MEMORY_CHAR_LIMIT,
  'memory.userChars': DEFAULT_USER_CHAR_LIMIT,
  'memory.addDatePrefix': false,
} as const

export function readMemoryLimits(config: ConfigPort | undefined): MemoryLimits {
  const raw = (key: string): unknown => config?.get<unknown>(key)
  const num = (key: string, fallback: number): number => {
    const v = raw(key)
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback
  }
  const flag = (key: string, fallback: boolean): boolean => {
    const v = raw(key)
    return typeof v === 'boolean' ? v : fallback
  }
  const memoryTokenLimit = typeof raw('memory.memoryTokens') === 'number' ? raw('memory.memoryTokens') as number : undefined
  const userTokenLimit = typeof raw('memory.userTokens') === 'number' ? raw('memory.userTokens') as number : undefined
  return {
    memoryCharLimit: num('memory.memoryChars', DEFAULT_MEMORY_CHAR_LIMIT),
    userCharLimit: num('memory.userChars', DEFAULT_USER_CHAR_LIMIT),
    ...(memoryTokenLimit === undefined ? {} : { memoryTokenLimit }),
    ...(userTokenLimit === undefined ? {} : { userTokenLimit }),
    addDatePrefix: flag('memory.addDatePrefix', false),
  }
}
