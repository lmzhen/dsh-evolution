/** Canonical JSON and digest helpers; the only place commit/object hashes are derived. */

import { createHash } from 'node:crypto'

export function canonicalJson(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('canonical JSON requires finite numbers')
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return '[' + value.map(item => item === undefined ? 'null' : canonicalJson(item)).join(',') + ']'
  }
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('canonical JSON requires plain objects')
    }
    const entries: string[] = []
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key]
      if (entry === undefined) continue
      entries.push(JSON.stringify(key) + ':' + canonicalJson(entry))
    }
    return '{' + entries.join(',') + '}'
  }
  throw new TypeError('canonical JSON requires JSON-serializable values')
}

export function sha256Hex(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

export function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Object.isFrozen(value)) return value
  for (const key of Object.keys(value)) deepFreeze((value as Record<string, unknown>)[key])
  return Object.freeze(value) as T
}
