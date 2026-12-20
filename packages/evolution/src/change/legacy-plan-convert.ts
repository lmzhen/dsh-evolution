/** Pure old TxPlan → E2 ChangeSet conversion (markers/attrs/archive mapping and CAS discovery). */
import { decodeBase64Strict, sha256Hex } from '../shared/content.ts'
import { fromUtf8, makeEntry, utf8 } from '../shared/codec.ts'
import { isEventType } from '../shared/events.ts'
import type { Change, Entry, EntryAttrs } from '../shared/model.ts'
import { normalizeAttrs, normalizeLogicalPath } from '../shared/path-rules.ts'
import type { Vault } from '../vault/vault.ts'
import type { LegacyPlanOp, LegacyTxPlan } from './legacy-txplan.ts'

export interface LegacyConvertiblePlan extends LegacyTxPlan {
  readonly meta?: Record<string, unknown>
}

export interface LegacyPlanConversion {
  readonly changes: readonly Change[]
  readonly stale: ReadonlyArray<{ readonly path: string; readonly expected: string | null; readonly actual: string | null }>
}

export interface LegacyPlanInvalid {
  readonly error: string
  readonly path?: string
}

const MARKER_ATTR: Readonly<Record<string, keyof EntryAttrs>> = {
  '.pinned': 'pinned', '.bundled': 'bundled', '.hub-installed': 'hubInstalled', '.hermes-managed': 'managed',
}

interface ArchiveInfo {
  skillId: string
  archivedAt?: number
  reason?: string
  markers?: string[]
}

function plain(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function opText(op: LegacyPlanOp): string | null {
  if (op.op !== 'write' || op.content === undefined) return null
  if (typeof op.content.text === 'string') return op.content.text
  if (typeof op.content.bytesBase64 === 'string') {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(decodeBase64Strict(op.content.bytesBase64)) } catch { return null }
  }
  return null
}

function opBytes(op: LegacyPlanOp): Uint8Array | null {
  if (op.op !== 'write' || op.content === undefined) return null
  if (typeof op.content.text === 'string') return utf8(op.content.text)
  if (typeof op.content.bytesBase64 === 'string') return decodeBase64Strict(op.content.bytesBase64)
  return null
}

function markerFlags(attrs: EntryAttrs | undefined): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  if (attrs?.pinned === true) out['.pinned'] = true
  if (attrs?.bundled === true) out['.bundled'] = true
  if (attrs?.hubInstalled === true) out['.hub-installed'] = true
  if (attrs?.managed === true) out['.hermes-managed'] = true
  return out
}

function applyMarkers(attrs: EntryAttrs | undefined, flags: ReadonlyMap<string, boolean>): EntryAttrs | undefined {
  const next: Record<string, unknown> = { ...(attrs ?? {}) }
  for (const [file, on] of flags) {
    const key = MARKER_ATTR[file]
    if (key === undefined) continue
    if (on) next[key] = true
    else delete next[key]
  }
  return normalizeAttrs(next as EntryAttrs)
}

function attrsKey(attrs: EntryAttrs | undefined): string {
  return JSON.stringify(normalizeAttrs(attrs) ?? {})
}

function diffMaps(before: ReadonlyMap<string, Entry>, after: ReadonlyMap<string, Entry>): Change[] {
  const changes: Change[] = []
  for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    const b = before.get(path)
    const a = after.get(path)
    if (b === undefined && a !== undefined) {
      changes.push({ op: 'put', path, blob: a.blob, ...(a.attrs === undefined ? {} : { attrs: a.attrs }), ...(a.mode === undefined ? {} : { mode: a.mode }) })
    } else if (b !== undefined && a === undefined) {
      changes.push({ op: 'delete', path })
    } else if (b !== undefined && a !== undefined) {
      if (b.blob !== a.blob || b.mode !== a.mode) {
        changes.push({ op: 'put', path, blob: a.blob, ...(a.attrs === undefined ? {} : { attrs: a.attrs }), ...(a.mode === undefined ? {} : { mode: a.mode }) })
      } else if (attrsKey(b.attrs) !== attrsKey(a.attrs)) {
        changes.push({ op: 'setAttrs', path, attrs: a.attrs ?? {} })
      }
    }
  }
  return changes
}

function collectArchiveInfo(plan: LegacyConvertiblePlan): Map<string, ArchiveInfo> {
  const byDir = new Map<string, { skillId?: string; archivedAt?: number; reason?: string; markers?: string[] }>()
  const entry = (dir: string) => {
    const found = byDir.get(dir)
    if (found !== undefined) return found
    const made: { skillId?: string; archivedAt?: number; reason?: string; markers?: string[] } = {}
    byDir.set(dir, made)
    return made
  }
  const metaArchive = plain(plan.meta?.archive) ? plan.meta.archive : null
  if (metaArchive !== null && typeof metaArchive.archiveDir === 'string' && typeof metaArchive.skillId === 'string') {
    const item = entry(metaArchive.archiveDir)
    item.skillId = metaArchive.skillId
    if (typeof metaArchive.archivedAt === 'number') item.archivedAt = metaArchive.archivedAt
    if (typeof metaArchive.reason === 'string') item.reason = metaArchive.reason
  }
  const metaRestore = plain(plan.meta?.restore) ? plan.meta.restore : null
  if (metaRestore !== null && typeof metaRestore.archiveDir === 'string' && typeof metaRestore.skillId === 'string') {
    entry(metaRestore.archiveDir).skillId = metaRestore.skillId
  }
  for (const op of plan.ops) {
    const match = /^archive\/([^/]+)\/(\.archive-name|\.archive-reason|\.archive-markers)$/.exec(op.path)
    if (match === null) continue
    const item = entry(match[1]!)
    const text = opText(op)
    if (text === null) continue
    if (match[2] === '.archive-name') {
      const name = text.trim()
      if (name !== '') item.skillId = name
    } else if (match[2] === '.archive-reason') {
      const line = text.trim()
      const separator = line.indexOf(': ')
      if (separator > 0) {
        const at = Date.parse(line.slice(0, separator))
        if (Number.isFinite(at)) item.archivedAt = at
        const reason = line.slice(separator + 2).trim()
        if (reason !== '') item.reason = reason
      } else if (line !== '') item.reason = line
    } else if (match[2] === '.archive-markers') {
      item.markers = text.split('\n').map((value) => value.trim()).filter((value) => value !== '')
    }
  }
  const out = new Map<string, ArchiveInfo>()
  for (const [dir, info] of byDir) out.set(dir, { ...info, skillId: info.skillId ?? dir })
  return out
}

function mapOldPath(path: string): string | null {
  if (path.startsWith('markers/')) return null
  let mapped: string
  if (path.startsWith('skills/') || path.startsWith('memory/')) mapped = path
  else if (!path.startsWith('archive/')) return null
  else mapped = path
  try { return normalizeLogicalPath(mapped) } catch { return null }
}

export function convertLegacyPlan(plan: LegacyConvertiblePlan, baseEntries: readonly Entry[]): LegacyPlanConversion | LegacyPlanInvalid {
  const archiveInfo = collectArchiveInfo(plan)
  const base = new Map(baseEntries.map((entry) => [entry.path, entry]))
  const target = new Map(base)
  const markerState = new Map<string, Map<string, boolean>>()
  const baseFlags = new Map<string, Map<string, boolean>>()
  const stale: Array<{ path: string; expected: string | null; actual: string | null }> = []
  const skillFlags = (skillId: string): Map<string, boolean> => {
    let flags = baseFlags.get(skillId)
    if (flags === undefined) {
      flags = new Map(Object.entries(markerFlags(base.get(`skills/${skillId}/SKILL.md`)?.attrs)))
      baseFlags.set(skillId, flags)
    }
    return flags
  }
  for (const raw of plan.ops) {
    const marker = /^markers\/([^/]+)\/(\.[^/]+)$/.exec(raw.path)
    if (marker !== null) {
      if (MARKER_ATTR[marker[2]!] === undefined) continue
      const flags = markerState.get(marker[1]!) ?? new Map<string, boolean>()
      flags.set(marker[2]!, raw.op === 'write')
      markerState.set(marker[1]!, flags)
      continue
    }
    if (/^archive\/[^/]+\/\.archive-(?:name|reason|markers)$/.test(raw.path)) continue
    const mapped = mapOldPath(raw.path)
    if (mapped === null) return { error: 'plan-path-unsupported', path: raw.path }
    if (raw.expectedBefore === null || typeof raw.expectedBefore === 'string') {
      const actual = base.get(mapped)?.blob ?? null
      if (raw.expectedBefore !== actual) stale.push({ path: mapped, expected: raw.expectedBefore, actual })
    }
    if (raw.op === 'delete') { target.delete(mapped); continue }
    const bytes = opBytes(raw)
    if (bytes === null) return { error: 'plan-content-invalid', path: raw.path }
    if (raw.content !== undefined && typeof raw.content.hash === 'string' && sha256Hex(bytes) !== raw.content.hash) {
      return { error: 'plan-content-hash', path: raw.path }
    }
    const blob = raw.content?.hash ?? sha256Hex(bytes)
    const previous = target.get(mapped) ?? base.get(mapped)
    const requestedMode = raw.mode ?? raw.content?.mode
    if (requestedMode !== undefined && (!Number.isInteger(requestedMode) || requestedMode < 0 || requestedMode > 0o777)) return { error: 'plan-mode-invalid', path: raw.path }
    const opSkillId = typeof (raw as { skillId?: unknown }).skillId === 'string' ? (raw as { skillId: string }).skillId : null
    const attrs = mapped.startsWith('archive/') && opSkillId !== null && opSkillId !== mapped.split('/')[1]
      ? normalizeAttrs({ ...(previous?.attrs ?? {}), archiveName: opSkillId } as EntryAttrs)
      : previous?.attrs
    target.set(mapped, makeEntry(mapped, blob, attrs, requestedMode ?? previous?.mode))
  }
  const applyForSkill = (flags: ReadonlyMap<string, boolean>, prefix: string): void => {
    for (const [path, entry] of [...target]) {
      if (!path.startsWith(prefix)) continue
      target.set(path, makeEntry(path, entry.blob, applyMarkers(entry.attrs, flags), entry.mode))
    }
  }
  for (const [skillId, flags] of markerState) applyForSkill(flags, `skills/${skillId}/`)
  for (const [dir, info] of archiveInfo) {
    if (info.archivedAt === undefined && info.reason === undefined && info.markers === undefined) continue
    const skillId = info.skillId
    const flags = new Map<string, boolean>()
    if (info.markers !== undefined) for (const marker of info.markers) flags.set(marker, true)
    else for (const [file, on] of skillFlags(skillId)) if (on) flags.set(file, true)
    const docPath = `archive/${dir}/SKILL.md`
    const doc = target.get(docPath)
    if (doc === undefined) continue
    const attrs: Record<string, unknown> = { ...(doc.attrs ?? {}), ...(applyMarkers(undefined, flags) ?? {}) }
    if (info.archivedAt !== undefined) attrs.archivedAt = info.archivedAt
    if (info.reason !== undefined) attrs.archiveReason = info.reason
    if (skillId !== dir) attrs.archiveName = skillId
    target.set(docPath, makeEntry(docPath, doc.blob, normalizeAttrs(attrs as EntryAttrs), doc.mode))
  }
  const restore = plain(plan.meta?.restore) ? plan.meta.restore : null
  if (restore !== null && typeof restore.skillId === 'string') {
    const dir = typeof restore.archiveDir === 'string' ? restore.archiveDir : restore.skillId
    const archiveDoc = base.get(`archive/${dir}/SKILL.md`)
    const flags = new Map(Object.entries(markerFlags(archiveDoc?.attrs)))
    if (flags.size > 0 && !markerState.has(restore.skillId)) applyForSkill(flags, `skills/${restore.skillId}/`)
  }
  return { changes: diffMaps(base, target), stale }
}

export function legacyPathKind(path: string): string {
  if (path.startsWith('skills/')) return path.split('/')[2] === 'SKILL.md' ? 'skill' : 'support'
  if (path.startsWith('memory/')) return 'memory'
  if (path.startsWith('archive/')) return 'archive'
  if (path.startsWith('markers/')) return 'marker'
  return 'support'
}

export function memoryEventsFor(vault: Vault, base: number, changes: readonly { readonly op: string; readonly path?: string | undefined; readonly blob?: string | undefined }[]): Array<{ kind: 'memory.write'; payload: Record<string, unknown> }> {
  const before = new Map(vault.snapshot(base).manifest.entries.map((entry) => [entry.path, entry]))
  const out: Array<{ kind: 'memory.write'; payload: Record<string, unknown> }> = []
  for (const change of changes) {
    if (change.op !== 'put' || change.path === undefined || change.blob === undefined) continue
    if (change.path !== 'memory/MEMORY.md' && change.path !== 'memory/USER.md') continue
    const bytes = vault.readBlob(change.blob)
    const text = bytes === null ? null : (() => { try { return fromUtf8(bytes) } catch { return null } })()
    out.push({
      kind: 'memory.write',
      payload: {
        action: before.has(change.path) ? 'updated' : 'created',
        target: change.path.endsWith('USER.md') ? 'user' : 'memory',
        path: change.path, hash: change.blob, chars: text?.length ?? 0,
      },
    })
  }
  return out
}

export function legacyEventsToE2(events: readonly { readonly type: string; readonly payload: Record<string, unknown> }[]): Array<{ kind: string; payload: Record<string, unknown> }> {
  return events.map((event) => {
    if (event.type === 'memory.changed') return { kind: 'memory.write', payload: event.payload }
    if (event.type === 'skill.changed') return { kind: 'skill.write', payload: event.payload }
    if (event.type === 'feedback.recorded') return { kind: 'feedback', payload: event.payload }
    return { kind: 'migration.record', payload: { legacyEventType: isEventType(event.type) ? event.type : 'skill.changed', legacyPayload: event.payload } }
  })
}

export function skillEventsFor(vault: Vault, base: number, changes: readonly { readonly op: string; readonly path?: string; readonly from?: string; readonly to?: string; readonly blob?: string }[]): Array<{ kind: 'skill.write'; payload: Record<string, unknown> }> {
  const before = new Map(vault.snapshot(base).manifest.entries.map((entry) => [entry.path, entry]))
  const out: Array<{ kind: 'skill.write'; payload: Record<string, unknown> }> = []
  const push = (path: string | undefined, created: boolean, deleted: boolean, blob: string | undefined): void => {
    if (path === undefined) return
    const match = /^skills\/([^/]+)\/SKILL\.md$/.exec(path)
    if (match === null) return
    const old = before.get(path)?.blob
    out.push({ kind: 'skill.write', payload: { action: deleted ? 'deleted' : created ? 'created' : 'updated', skillId: match[1]!, path, hash: blob ?? old ?? null } })
  }
  for (const change of changes) {
    if (change.op === 'put') push(change.path, !before.has(change.path ?? ''), false, change.blob)
    else if (change.op === 'delete') push(change.path, false, true, before.get(change.path ?? '')?.blob)
    else if (change.op === 'move') {
      push(change.from, false, true, before.get(change.from ?? '')?.blob)
      push(change.to, true, false, change.blob)
    }
  }
  return out
}
