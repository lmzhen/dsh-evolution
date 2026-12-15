import { createHash } from 'node:crypto'
import { EvolutionError } from './errors.ts'
import { LIMITS } from './limits.ts'

export type ContentKind =
  | 'skill'
  | 'support'
  | 'memory'
  | 'archive'
  | 'marker'
  | 'artifact'
  | 'report'
  | 'llm'
  | 'backup'
  | 'legacy'
  | 'history'
  | 'migration'
  | 'other'

export interface ContentInput {
  kind: ContentKind | string
  /** Text content; mutually exclusive with bytesBase64. Stored as UTF-8 text (BOM/newlines preserved). */
  text?: string
  /** Binary content as standard base64; mutually exclusive with text. */
  bytesBase64?: string
  /** Expected sha256 hex; verified against the computed hash when present. */
  hash?: string
}

export interface PreparedContent {
  hash: string
  kind: string
  text: string | null
  bytes: Uint8Array | null
  size: number
}

export interface ContentRow {
  hash: string
  kind: string
  text: string | null
  bytes: Uint8Array | null
  size: number
  created_at: number
}

const HASH_RE = /^[0-9a-f]{64}$/

export function isValidHash(value: unknown): value is string {
  return typeof value === 'string' && HASH_RE.test(value)
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(typeof data === 'string' ? Buffer.from(data, 'utf8') : data).digest('hex')
}

export function decodeBase64Strict(value: string): Uint8Array {
  if (typeof value !== 'string' || value.length === 0) {
    throw new EvolutionError('PLAN_INVALID', { field: 'bytesBase64', reason: 'empty' })
  }
  // Reject whitespace/url-safe alphabets; only canonical standard base64 is accepted.
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4 !== 0) {
    throw new EvolutionError('PLAN_INVALID', { field: 'bytesBase64', reason: 'invalid-base64' })
  }
  const buf = Buffer.from(value, 'base64')
  if (buf.toString('base64') !== value) {
    throw new EvolutionError('PLAN_INVALID', { field: 'bytesBase64', reason: 'non-canonical-base64' })
  }
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

/** Validate + hash an inline content payload. At most one of text/bytesBase64 may be present. */
export function prepareContent(input: ContentInput, opts: { maxBytes?: number } = {}): PreparedContent {
  const maxBytes = opts.maxBytes ?? LIMITS.maxContentBytes
  if (!input || typeof input !== 'object') {
    throw new EvolutionError('PLAN_INVALID', { field: 'content', reason: 'missing' })
  }
  if (typeof input.kind !== 'string' || input.kind.length === 0 || input.kind.length > 64) {
    throw new EvolutionError('PLAN_INVALID', { field: 'content.kind', reason: 'invalid' })
  }
  const hasText = typeof input.text === 'string'
  const hasBytes = typeof input.bytesBase64 === 'string'
  if (hasText === hasBytes) {
    throw new EvolutionError('PLAN_INVALID', { field: 'content', reason: 'exactly-one-of-text-or-bytes' })
  }
  let bytes: Uint8Array
  let text: string | null = null
  let blob: Uint8Array | null = null
  if (hasText) {
    text = input.text as string
    bytes = new Uint8Array(Buffer.from(text, 'utf8'))
  } else {
    blob = decodeBase64Strict(input.bytesBase64 as string)
    bytes = blob
  }
  if (bytes.byteLength > maxBytes) {
    throw new EvolutionError('PLAN_TOO_LARGE', { field: 'content', size: bytes.byteLength, max: maxBytes })
  }
  const computed = sha256Hex(bytes)
  if (input.hash !== undefined) {
    if (!isValidHash(input.hash) || input.hash !== computed) {
      throw new EvolutionError('CONTENT_HASH_MISMATCH', { expected: input.hash, actual: computed })
    }
  }
  return { hash: computed, kind: input.kind, text, bytes: hasText ? null : blob, size: bytes.byteLength }
}

export function contentRowBytes(row: Pick<ContentRow, 'text' | 'bytes'>): Uint8Array {
  if (typeof row.text === 'string') {
    return new Uint8Array(Buffer.from(row.text, 'utf8'))
  }
  if (row.bytes) {
    return row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes as ArrayBufferLike)
  }
  return new Uint8Array(0)
}

export function contentRowText(row: Pick<ContentRow, 'text' | 'bytes'>): string | null {
  if (typeof row.text === 'string') return row.text
  return null
}

export function contentRowBytesBase64(row: Pick<ContentRow, 'text' | 'bytes'>): string {
  return Buffer.from(contentRowBytes(row)).toString('base64')
}
