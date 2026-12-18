import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { EvolutionError } from '../shared/error.ts'
import { applyChanges, fromUtf8, utf8 } from '../shared/codec.ts'
import type { Actor, Change, ChangeSet, EntryAttrs } from '../shared/model.ts'
import { normalizeAttrs, normalizeLogicalPath } from '../shared/path-rules.ts'
import type { Vault } from '../vault/vault.ts'
import { importV1PendingProposals, type V1ProposalImportReport } from './v1-proposals.ts'
import { importV1State, type V1StateImportReport } from './v1-state.ts'
import { importV1Events, type V1EventsImportReport } from './v1-events.ts'
import { importV1Runtime, type V1RuntimeImportReport } from './v1-runtime.ts'
import { importV1History, type V1HistoryImportReport } from './v1-history.ts'

const OLD_APPLICATION_ID = 0x45564f4c // "EVOL"

export interface V1SourceItem {
  readonly path: string
  readonly bytes: Uint8Array
  readonly kind: string
  readonly mode?: number
}

export interface V1SourceReport {
  readonly counts: Readonly<Record<string, number>>
  readonly skipped: readonly { readonly path: string; readonly reason: string }[]
  readonly attributes: Readonly<Record<string, EntryAttrs>>
  /** Archive metadata (archivedAt/archiveReason + markers) keyed by destination skill id. */
  readonly archive: Readonly<Record<string, EntryAttrs>>
  readonly items: readonly V1SourceItem[]
}

const MARKER_ATTRS: Readonly<Record<string, keyof EntryAttrs>> = {
  '.pinned': 'pinned',
  '.hermes-managed': 'managed',
  '.bundled': 'bundled',
  '.hub-installed': 'hubInstalled',
}

interface V1PathRow {
  readonly path: string
  readonly kind: string
  readonly skill_id: string | null
  readonly content_hash: string
  readonly mode: number | null
}

interface ArchiveMeta {
  skillId?: string
  archivedAt?: number
  reason?: string
  markers?: string[]
}

function readArchiveMeta(rows: readonly V1PathRow[], readText: (hash: string) => string | null): Map<string, ArchiveMeta> {
  const archiveMeta = new Map<string, ArchiveMeta>()
  for (const row of rows) {
    if (row.kind !== 'archive') continue
    const match = /^archive\/([^/]+)\/(\.archive-name|\.archive-reason|\.archive-markers)$/.exec(row.path)
    if (match === null) continue
    const group = match[1]!
    const meta = archiveMeta.get(group) ?? {}
    const text = readText(row.content_hash)
    if (match[2] === '.archive-name') {
      const name = row.skill_id ?? (text === null ? null : text.trim() || null)
      if (name !== null) meta.skillId = name
    } else if (match[2] === '.archive-reason' && text !== null) {
      const line = text.trim()
      const separator = line.indexOf(': ')
      if (separator > 0) {
        const parsed = Date.parse(line.slice(0, separator))
        if (Number.isFinite(parsed)) meta.archivedAt = parsed
        const reason = line.slice(separator + 2).trim()
        if (reason !== '') meta.reason = reason
      } else if (line !== '') meta.reason = line
    } else if (match[2] === '.archive-markers' && text !== null) {
      meta.markers = text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
    }
    if (meta.skillId === undefined && row.skill_id !== null) meta.skillId = row.skill_id
    archiveMeta.set(group, meta)
  }
  return archiveMeta
}

function chooseArchiveGroups(rows: readonly V1PathRow[], archiveMeta: ReadonlyMap<string, ArchiveMeta>): Map<string, { group: string; at: number }> {
  const groupRank = new Map<string, { skillId: string; at: number }>()
  for (const row of rows) {
    if (row.kind !== 'archive') continue
    const group = row.path.split('/')[1]
    if (!group) continue
    const meta = archiveMeta.get(group)
    const skillId = meta?.skillId ?? row.skill_id ?? group
    const at = meta?.archivedAt ?? Number.NEGATIVE_INFINITY
    const existing = groupRank.get(group)
    if (existing === undefined || at > existing.at) groupRank.set(group, { skillId, at })
  }
  const chosen = new Map<string, { group: string; at: number }>()
  for (const [group, rank] of groupRank) {
    const existing = chosen.get(rank.skillId)
    if (existing === undefined || rank.at > existing.at || (rank.at === existing.at && group > existing.group)) {
      chosen.set(rank.skillId, { group, at: rank.at })
    }
  }
  return chosen
}

function assertNoDirty(db: DatabaseSync): void {
  const hasDirty = (db.prepare('PRAGMA table_info(dirty)').all() as Array<{ name?: string }>).length > 0
  if (!hasDirty) return
  const dirty = Number((db.prepare('SELECT COUNT(*) AS count FROM dirty').get() as { count?: number } | undefined)?.count ?? 0)
  if (dirty > 0) throw new EvolutionError('MIGRATION_SOURCE_INVALID', { reason: 'dirty-paths', count: dirty })
}

function archiveAttrsFor(attributes: Readonly<Record<string, EntryAttrs>>, archiveMeta: ReadonlyMap<string, ArchiveMeta>, chosen: ReadonlyMap<string, { group: string; at: number }>): Record<string, EntryAttrs> {
  const archive: Record<string, EntryAttrs> = {}
  for (const [skillId, selection] of chosen) {
    const meta = archiveMeta.get(selection.group)
    const raw: Record<string, unknown> = { ...(attributes[skillId] ?? {}) }
    if (meta?.archivedAt !== undefined) raw.archivedAt = meta.archivedAt
    if (meta?.reason !== undefined) raw.archiveReason = meta.reason
    for (const marker of meta?.markers ?? []) {
      if (marker === '.pinned') raw.pinned = true
      else if (marker === '.bundled') raw.bundled = true
      else if (marker === '.hub-installed') raw.hubInstalled = true
      else if (marker === '.hermes-managed') raw.managed = true
    }
    archive[skillId] = normalizeAttrs(raw as EntryAttrs) ?? {}
  }
  return archive
}

/** Read the active tree/attributes of an Evolution 1.0 home.db without modifying it. */
export function readV1Home(sourceHome: string, hash: (bytes: Uint8Array) => string): V1SourceReport {
  const file = join(sourceHome, 'home.db')
  let db: DatabaseSync
  try {
    db = new DatabaseSync(file, { readOnly: true })
  } catch (error) {
    throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, cause: error instanceof Error ? error.message : String(error) })
  }
  try {
    const appId = Number((db.prepare('PRAGMA application_id').get() as Record<string, unknown> | undefined)?.application_id ?? 0)
    const version = Number((db.prepare('PRAGMA user_version').get() as Record<string, unknown> | undefined)?.user_version ?? 0)
    if (appId !== OLD_APPLICATION_ID || version !== 1) throw new EvolutionError('MIGRATION_SOURCE_INVALID', { file, applicationId: appId, version })
    assertNoDirty(db)
    const hasMode = (db.prepare('PRAGMA table_info(path)').all() as Array<{ name?: string }>).some((column) => column.name === 'mode')
    const rows = db.prepare(`SELECT path, kind, skill_id, content_hash, ${hasMode ? 'mode' : 'NULL AS mode'} FROM path WHERE deleted = 0 AND content_hash IS NOT NULL ORDER BY path`).all() as unknown as V1PathRow[]
    const contentStatement = db.prepare('SELECT text, bytes FROM content WHERE hash = ?')
    const readText = (contentHash: string): string | null => {
      const content = contentStatement.get(contentHash) as { text?: string | null; bytes?: Uint8Array | Buffer | null } | undefined
      if (content === undefined) return null
      if (typeof content.text === 'string') return content.text
      if (content.bytes != null) return fromUtf8(new Uint8Array(content.bytes))
      return null
    }
    const archiveMeta = readArchiveMeta(rows, readText)
    const chosenArchive = chooseArchiveGroups(rows, archiveMeta)
    const skipped: Array<{ path: string; reason: string }> = []
    const counts: Record<string, number> = {}
    const attributes: Record<string, EntryAttrs> = {}
    const items: V1SourceItem[] = []
    const deferredMarkers: Array<{ skillId: string; attr: keyof EntryAttrs }> = []
    for (const row of rows) {
      if (row.kind === 'marker') {
        const match = /^markers\/([^/]+)\/(\.[^/]+)$/.exec(row.path)
        const attr = match === null ? undefined : MARKER_ATTRS[match[2]!]
        if (match !== null && attr !== undefined) deferredMarkers.push({ skillId: match[1]!, attr })
        continue
      }
      if (row.kind === 'archive' && /^archive\/[^/]+\/\.archive-(?:name|reason|markers)$/.test(row.path)) continue
      if (!['skill', 'support', 'memory', 'archive'].includes(row.kind)) {
        skipped.push({ path: row.path, reason: 'kind' })
        continue
      }
      let path: string
      let sourcePath = row.path
      if (row.kind === 'archive') {
        const parts = row.path.split('/')
        const group = parts[1] ?? ''
        const skillId = archiveMeta.get(group)?.skillId ?? row.skill_id ?? group
        if (chosenArchive.get(skillId)?.group !== group) continue
        if (parts.length >= 3 && parts[0] === 'archive' && group !== skillId) sourcePath = ['archive', skillId, ...parts.slice(2)].join('/')
      }
      try {
        path = normalizeLogicalPath(sourcePath)
      } catch {
        skipped.push({ path: row.path, reason: 'path-invalid' })
        continue
      }
      if ((path.startsWith('memory/')) && path !== 'memory/MEMORY.md' && path !== 'memory/USER.md') {
        skipped.push({ path: row.path, reason: 'memory-path' })
        continue
      }
      if (path.includes('/._') || path.endsWith('/.archive-name') || path.endsWith('/.archive-reason') || path.endsWith('/.archive-markers')) {
        skipped.push({ path: row.path, reason: 'legacy-marker' })
        continue
      }
      const content = contentStatement.get(row.content_hash) as { text?: string | null; bytes?: Uint8Array | Buffer | null } | undefined
      if (content === undefined) {
        skipped.push({ path: row.path, reason: 'content-missing' })
        continue
      }
      let bytes: Uint8Array
      if (typeof content.text === 'string') bytes = utf8(content.text)
      else if (content.bytes != null) bytes = new Uint8Array(content.bytes)
      else {
        skipped.push({ path: row.path, reason: 'content-empty' })
        continue
      }
      if (hash(bytes) !== row.content_hash) {
        skipped.push({ path: row.path, reason: 'hash-mismatch' })
        continue
      }
      const rawMode = row.mode === null ? null : Number(row.mode)
      const mode = rawMode !== null && Number.isInteger(rawMode) && rawMode >= 0 && rawMode <= 0o777 && rawMode !== 0o644 ? rawMode : undefined
      items.push({ path, bytes, kind: row.kind, ...(mode === undefined ? {} : { mode }) })
      counts[row.kind] = (counts[row.kind] ?? 0) + 1
    }
    for (const marker of deferredMarkers) {
      const hasSkill = items.some((item) => item.path.startsWith(`skills/${marker.skillId}/`) || item.path.startsWith(`archive/${marker.skillId}/`))
      if (!hasSkill) continue
      attributes[marker.skillId] = { ...(attributes[marker.skillId] ?? {}), [marker.attr]: true }
    }
    const archive = archiveAttrsFor(attributes, archiveMeta, chosenArchive)
    return { counts, skipped, attributes, archive, items }
  } finally {
    db.close()
  }
}

export interface ImportV1Options {
  readonly actor?: Actor
  readonly origin?: 'migration'
  readonly summary?: string
}

export interface ImportV1Result {
  readonly committed: boolean
  readonly changeSet: ChangeSet
  readonly report: { readonly counts: Readonly<Record<string, number>>; readonly skipped: readonly { path: string; reason: string }[]; readonly attributes: Readonly<Record<string, EntryAttrs>>; readonly archive: Readonly<Record<string, EntryAttrs>>; readonly history: V1HistoryImportReport; readonly proposals: V1ProposalImportReport; readonly state: V1StateImportReport; readonly events: V1EventsImportReport; readonly runtime: V1RuntimeImportReport }
}

/** Prototype offline import of a 1.0 home into an empty-or-current E2 Vault as one migration.import commit. */
export async function importV1Home(vault: Vault, sourceHome: string, options: ImportV1Options = {}): Promise<ImportV1Result> {
  const source = readV1Home(sourceHome, (bytes) => vault.io.hash(bytes))
  const changes: Change[] = []
  const seenActive = new Set<string>()
  const seenArchive = new Set<string>()
  for (const item of source.items) {
    const parts = item.path.split('/')
    const id = parts[1]!
    if (item.path.startsWith('skills/')) {
      if (seenArchive.has(id)) throw new EvolutionError('ALREADY_ARCHIVED', { skillId: id })
      seenActive.add(id)
    } else if (item.path.startsWith('archive/')) {
      if (seenActive.has(id)) throw new EvolutionError('ALREADY_ARCHIVED', { skillId: id })
      seenArchive.add(id)
    }
    const blob = vault.putBlob(item.bytes, 'blob')
    changes.push({ op: 'put', path: item.path, blob, ...(item.mode === undefined ? {} : { mode: item.mode }) })
  }
  for (const [skillId, attrs] of Object.entries(source.attributes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    for (const item of source.items) {
      if (item.path.startsWith(`skills/${skillId}/`)) changes.push({ op: 'setAttrs', path: item.path, attrs })
    }
  }
  for (const [skillId, attrs] of Object.entries(source.archive).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (Object.keys(attrs).length === 0) continue
    for (const item of source.items) {
      if (item.path.startsWith(`archive/${skillId}/`)) changes.push({ op: 'setAttrs', path: item.path, attrs })
    }
  }
  const changeSet: ChangeSet = {
    base: vault.headSeq(),
    intent: 'migration.import',
    changes,
    summary: options.summary ?? 'Import Evolution 1.0 home',
  }
  const finalManifest = applyChanges({ entries: [] }, changes)
  const history = changes.length > 0 && finalManifest.entries.length > 0
    ? await importV1History(vault, sourceHome, finalManifest)
    : { imported: false, commits: 0, reason: 'no-active-tree' }
  if (changes.length > 0 && !history.imported) {
    await vault.commit(changeSet, {
      actor: options.actor ?? { kind: 'system', id: 'migration' }, origin: options.origin ?? 'migration',
    })
  }
  const proposals = await importV1PendingProposals(vault, sourceHome)
  const state = await importV1State(vault, sourceHome)
  const events = await importV1Events(vault, sourceHome)
  const runtime = await importV1Runtime(vault, sourceHome)
  const report = { counts: source.counts, skipped: source.skipped, attributes: source.attributes, archive: source.archive, history, proposals, state, events, runtime }
  if (changes.length === 0) return { committed: false, changeSet, report }
  return { committed: true, changeSet, report }
}
