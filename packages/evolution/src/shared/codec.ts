import { EvolutionError } from './error.ts'
import type { Change, Entry, EntryAttrs, Manifest } from './model.ts'
import { kindForPath, normalizeAttrs, normalizeLogicalPath } from './path-rules.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: false })

export function utf8(text: string): Uint8Array {
  return encoder.encode(text)
}

export function fromUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes)
}

export function canonicalJson(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (input === null || typeof input !== 'object') return input
    if (Array.isArray(input)) return input.map(normalize)
    const record = input as Record<string, unknown>
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort()) {
      const item = record[key]
      if (item !== undefined) out[key] = normalize(item)
    }
    return out
  }
  return JSON.stringify(normalize(value))
}

function normalizeMode(mode: number | undefined): number | undefined {
  if (mode === undefined) return undefined
  if (!Number.isInteger(mode) || mode < 0 || mode > 0o777) throw new EvolutionError('PLAN_INVALID', { reason: 'entry-mode', mode })
  return mode
}

export function makeEntry(path: string, blob: string, attrs?: EntryAttrs, mode?: number): Entry {
  const normalizedPath = normalizeLogicalPath(path)
  const normalizedAttrs = normalizeAttrs(attrs)
  const normalizedMode = normalizeMode(mode)
  const entry: Entry = { path: normalizedPath, blob, kind: kindForPath(normalizedPath) }
  return {
    ...entry,
    ...(normalizedAttrs === undefined ? {} : { attrs: normalizedAttrs }),
    ...(normalizedMode === undefined ? {} : { mode: normalizedMode }),
  }
}

export function assertManifest(manifest: Manifest): Manifest {
  const seen = new Set<string>()
  let previous = ''
  for (const entry of manifest.entries) {
    const normalized = makeEntry(entry.path, entry.blob, entry.attrs, entry.mode)
    if (normalized.path !== entry.path) throw new EvolutionError('PLAN_INVALID', { reason: 'manifest-path', path: entry.path })
    if (seen.has(entry.path)) throw new EvolutionError('PLAN_INVALID', { reason: 'manifest-duplicate', path: entry.path })
    if (entry.path < previous) throw new EvolutionError('PLAN_INVALID', { reason: 'manifest-order', path: entry.path })
    if (!/^[a-f0-9]{64}$/.test(entry.blob)) throw new EvolutionError('PLAN_INVALID', { reason: 'blob-id', path: entry.path })
    if (entry.kind !== normalized.kind) throw new EvolutionError('PLAN_INVALID', { reason: 'entry-kind', path: entry.path })
    if (entry.mode !== normalized.mode) throw new EvolutionError('PLAN_INVALID', { reason: 'entry-mode', path: entry.path })
    previous = entry.path
    seen.add(entry.path)
  }
  return manifest
}

export function manifestFromEntries(entries: readonly Entry[]): Manifest {
  return assertManifest({ entries: [...entries].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) })
}

export function manifestMap(manifest: Manifest): Map<string, Entry> {
  return new Map(manifest.entries.map((entry) => [entry.path, entry]))
}

export function decodeManifest(json: string): Manifest {
  const parsed: unknown = JSON.parse(json)
  if (parsed === null || typeof parsed !== 'object') throw new EvolutionError('VAULT_CORRUPT', { reason: 'manifest-json' })
  const entries = (parsed as { entries?: unknown }).entries
  if (!Array.isArray(entries)) throw new EvolutionError('VAULT_CORRUPT', { reason: 'manifest-shape' })
  return assertManifest({ entries: entries as Entry[] })
}

export function encodeManifest(manifest: Manifest): string {
  return canonicalJson(assertManifest(manifest))
}

/** Apply an ordered ChangeSet to a manifest. Pure: callers validate blobs and policy first. */
export function applyChanges(manifest: Manifest, changes: readonly Change[]): Manifest {
  const current = new Map(manifestMap(manifest))
  for (const change of changes) {
    if (change.op === 'put') {
      const path = normalizeLogicalPath(change.path)
      const old = current.get(path)
      current.set(path, makeEntry(path, change.blob, change.attrs !== undefined ? change.attrs : old?.attrs, change.mode !== undefined ? change.mode : old?.mode))
    } else if (change.op === 'delete') {
      const path = normalizeLogicalPath(change.path)
      if (!current.has(path)) throw new EvolutionError('NOT_FOUND', { path })
      current.delete(path)
    } else if (change.op === 'move') {
      const from = normalizeLogicalPath(change.from)
      const to = normalizeLogicalPath(change.to)
      const old = current.get(from)
      if (old === undefined) throw new EvolutionError('NOT_FOUND', { path: from })
      if (current.has(to) && to !== from) throw new EvolutionError('PATH_EXISTS', { path: to })
      current.delete(from)
      current.set(to, makeEntry(to, change.blob ?? old.blob, change.attrs !== undefined ? change.attrs : old.attrs, change.mode !== undefined ? change.mode : old.mode))
    } else if (change.op === 'setAttrs') {
      const path = normalizeLogicalPath(change.path)
      const old = current.get(path)
      if (old === undefined) throw new EvolutionError('NOT_FOUND', { path })
      if (typeof change.attrs !== 'object' || change.attrs === null || Array.isArray(change.attrs)) throw new EvolutionError('PLAN_INVALID', { reason: 'change-attrs', path })
      const entry = makeEntry(path, old.blob, change.attrs, old.mode)
      current.set(path, entry)
    } else {
      throw new EvolutionError('PLAN_INVALID', { reason: 'change-op', op: String((change as { op?: unknown }).op) })
    }
  }
  return manifestFromEntries([...current.values()])
}
