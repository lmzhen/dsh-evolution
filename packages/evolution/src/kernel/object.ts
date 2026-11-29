/** Text envelope for content-addressed objects; the only on-disk object format. */

import { sha256Hex } from './canonical.ts'
import { StoreCorruptError, StoreFailure } from './errors.ts'

const OBJECT_VERSION = 1
const OBJECT_ENCODING = 'base64'
export const MAX_OBJECT_BYTES = 8 * 1024 * 1024
export const MAX_ROOT_BYTES = 64 * 1024 * 1024
const MAX_ENVELOPE_CHARS = Math.ceil(MAX_ROOT_BYTES * 4 / 3) + 4096

interface StoredObject {
  readonly v: 1
  readonly encoding: 'base64'
  readonly bytes: number
  readonly sha256: string
  readonly data: string
}

function recordOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new StoreCorruptError('object envelope is not an object')
  }
  return value as Record<string, unknown>
}

/** Encode raw bytes as the one canonical text envelope. */
export function encodeObject(bytes: Uint8Array, maxBytes = MAX_OBJECT_BYTES): string {
  if (bytes.byteLength > maxBytes) {
    throw new StoreFailure('store-invalid-value', 'user', `object exceeds ${maxBytes} bytes`)
  }
  const envelope: StoredObject = {
    v: OBJECT_VERSION,
    encoding: OBJECT_ENCODING,
    bytes: bytes.byteLength,
    sha256: sha256Hex(bytes),
    data: Buffer.from(bytes).toString('base64'),
  }
  return JSON.stringify(envelope)
}

/** Decode and verify one envelope; hash must match the content address. */
export function decodeObject(text: string, expectedHash: string, maxBytes = MAX_ROOT_BYTES): Uint8Array {
  if (text.length > MAX_ENVELOPE_CHARS) throw new StoreCorruptError('object envelope is too large', { sha256: expectedHash })
  let parsed: unknown
  try {
    parsed = JSON.parse(text) as unknown
  } catch {
    throw new StoreCorruptError('object envelope is not valid JSON', { sha256: expectedHash })
  }
  const record = recordOf(parsed)
  if (record.v !== OBJECT_VERSION) throw new StoreCorruptError('object envelope version is unsupported', { sha256: expectedHash })
  if (record.encoding !== OBJECT_ENCODING) throw new StoreCorruptError('object envelope encoding is unsupported', { sha256: expectedHash })
  if (typeof record.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(record.sha256)) {
    throw new StoreCorruptError('object envelope hash is invalid', { sha256: expectedHash })
  }
  if (record.sha256 !== expectedHash) throw new StoreCorruptError('object envelope hash does not match its path', { sha256: expectedHash })
  if (!Number.isSafeInteger(record.bytes) || (record.bytes as number) < 0 || (record.bytes as number) > maxBytes) {
    throw new StoreCorruptError('object envelope size is invalid', { sha256: expectedHash })
  }
  if (typeof record.data !== 'string' || record.data.length > Math.ceil(maxBytes * 4 / 3) + 8 || record.data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(record.data)) {
    throw new StoreCorruptError('object envelope data is not base64', { sha256: expectedHash })
  }
  const bytes = Buffer.from(record.data, 'base64')
  if (bytes.toString('base64') !== record.data) throw new StoreCorruptError('object envelope data is not canonical base64', { sha256: expectedHash })
  if (bytes.byteLength !== record.bytes) throw new StoreCorruptError('object envelope size does not match data', { sha256: expectedHash })
  if (sha256Hex(bytes) !== expectedHash) throw new StoreCorruptError('object envelope content does not match its hash', { sha256: expectedHash })
  return new Uint8Array(bytes)
}
