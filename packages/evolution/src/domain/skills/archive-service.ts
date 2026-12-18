/**
 * ArchiveService — plan builders for `skill.archive` (the `delete` action and
 * curator lifecycle) and `skill.restoreFromArchive` (un-archive) — 28 §4.3-4.4.
 *
 * Archive is one TxPlan: every live skill/support/marker path participates, the
 * content is copied to `archive/<dir>/...` with `path.skillId` pinned to the
 * original id, `.archive-name` / `.archive-reason` (+ `.archive-markers` when
 * markers exist) land in the same tx, and the live paths are deleted. Restore is
 * the exact inverse for one archive directory. The WritePolicy rules recompute
 * these ops from current state at apply/decide time.
 *
 * No fs/DB writes happen here: reads go through `host.home.read`, writes through
 * the returned plan.
 */
import { contentRowBytesBase64, sha256Hex } from '../../shared/content.ts'
import { EvolutionError } from '../../shared/errors.ts'
import { readSkillDoc } from '../../shared/skilldoc.ts'
import type { Actor, ContentOp, FileDiff, TxPlan } from '../../kernel/plan.ts'
import type { HomeReader, PathRecord } from '../../kernel/read.ts'
import type { DomainHost } from '../policy/ports.ts'
import { archiveResource, inputRef, skillPath, skillResource, supportResource } from '../policy/read-ledger.ts'
import { archiveDirectoryFor, isMarkerName, isSkillName } from './skill-identity.ts'
import {
  ARCHIVE_MARKERS_FILE,
  archiveMarkersContent,
  clipSummary,
  contentDiff,
  makePlan,
  parseArchiveMarkers,
  skillChanged,
  type DiffSide,
  type PlanBuild,
  type WriteOrigin,
} from './plan-common.ts'
import { planInvalid, readSummaryLimit, evaluateApprovalGate } from './write-shared.ts'

export const DEFAULT_ARCHIVE_REASON = 'Archived by self-evolution curator'

export interface ArchiveBuildContext {
  actor: Actor
  origin: WriteOrigin
  sessionPolicy?: 'never' | 'ask' | undefined
}

export interface PlanArchiveInput extends ArchiveBuildContext {
  skillId: string
  absorbedInto?: string | undefined
  reason?: string | undefined
  allowBundled?: boolean | undefined
  summary?: string | undefined
}

export interface PlanRestoreInput extends ArchiveBuildContext {
  skillId: string
  archiveDir?: string | undefined
  summary?: string | undefined
}

export interface ArchivedSkillInfo {
  readonly skillId: string
  readonly archiveDir: string
  readonly description: string
  readonly whenToUse?: string | undefined
  readonly body: string
  readonly support: readonly string[]
  readonly archivedAt: number | null
  readonly content: string
  readonly hash: string
  readonly reason: string | null
  readonly markers: readonly string[]
  readonly files: readonly string[]
}

interface LiveFile {
  row: PathRecord
  text: string | null
  bytesBase64: string | null
}

interface ArchiveGroup {
  archiveDir: string
  maxRev: number
}

function requireId(id: string): string {
  if (!isSkillName(id)) throw planInvalid('args-name', { name: id })
  return id
}

function sideOf(text: string | null, hash: string): DiffSide {
  return text !== null ? { hash, text } : { hash, text: null }
}

/** Read the content side of one live row (text or base64 bytes). */
function liveFileOf(reader: HomeReader, row: PathRecord): LiveFile {
  if (row.contentHash === null) throw new EvolutionError('CONTENT_MISSING', { path: row.path })
  const content = reader.getContent(row.contentHash)
  if (content === null) throw new EvolutionError('CONTENT_MISSING', { hash: row.contentHash, path: row.path })
  return {
    row,
    text: content.text,
    bytesBase64: content.text === null ? contentRowBytesBase64(content) : null,
  }
}

function contentOf(file: LiveFile, kind: 'archive' | 'support' | 'skill'): { kind: string; hash: string; text?: string; bytesBase64?: string } {
  return {
    kind,
    hash: file.row.contentHash as string,
    ...(file.text !== null ? { text: file.text } : { bytesBase64: file.bytesBase64 as string }),
  }
}

function groupArchives(rows: readonly PathRecord[]): ArchiveGroup[] {
  const groups = new Map<string, number>()
  for (const row of rows) {
    const dir = row.path.split('/')[1] ?? ''
    if (dir === '') continue
    groups.set(dir, Math.max(groups.get(dir) ?? 0, row.updatedRev))
  }
  return [...groups.entries()].map(([archiveDir, maxRev]) => ({ archiveDir, maxRev }))
}

function pickGroup(groups: readonly ArchiveGroup[], wanted?: string): ArchiveGroup | undefined {
  if (wanted !== undefined) return groups.find((group) => group.archiveDir === wanted)
  return [...groups].sort((a, b) => b.maxRev - a.maxRev || (a.archiveDir < b.archiveDir ? 1 : a.archiveDir > b.archiveDir ? -1 : 0))[0]
}

export class ArchiveService {
  readonly #host: DomainHost

  constructor(host: DomainHost) {
    this.#host = host
  }

  /** Latest archived package per original skill id, read-only (Web archived filter/detail). */
  listArchived(): ArchivedSkillInfo[] {
    return this.#host.home.read((reader) => {
      const groups = groupArchives(reader.listPaths({ prefix: 'archive/' }))
        .sort((a, b) => b.maxRev - a.maxRev || a.archiveDir.localeCompare(b.archiveDir))
      const out: ArchivedSkillInfo[] = []
      const seen = new Set<string>()
      for (const group of groups) {
        const prefix = `archive/${group.archiveDir}/`
        const rows = reader.listPaths({ prefix })
        const skillRow = rows.find((row) => row.path === `${prefix}SKILL.md`)
        const skillId = rows.find((row) => row.skillId !== null)?.skillId ?? null
        if (skillRow === undefined || skillRow.contentHash === null || skillId === null || seen.has(skillId)) continue
        const content = reader.getContent(skillRow.contentHash)
        const doc = content?.text === null || content?.text === undefined ? null : readSkillDoc(content.text)
        if (doc === null) continue
        seen.add(skillId)
        const support = rows.filter((row) => {
          if (row.kind !== 'archive' || row.path === skillRow.path) return false
          const rel = row.path.slice(prefix.length)
          return !rel.split('/').some((part) => part.startsWith('.archive'))
        }).map((row) => row.path.slice(prefix.length)).sort()
        const description = typeof doc.frontmatter.description === 'string' ? doc.frontmatter.description : ''
        const whenToUse = typeof doc.frontmatter.whenToUse === 'string' && doc.frontmatter.whenToUse.trim() !== '' ? doc.frontmatter.whenToUse : undefined
        const reasonRow = reader.getPath(`${prefix}.archive-reason`)
        const reasonText = reasonRow === null || reasonRow.contentHash === null ? null : reader.getContent(reasonRow.contentHash)?.text ?? null
        const separator = reasonText?.indexOf(': ') ?? -1
        const parsedAt = reasonText !== null && separator > 0 ? Date.parse(reasonText.slice(0, separator)) : Number.NaN
        const metaPaths = new Set(['.archive-name', '.archive-reason', ARCHIVE_MARKERS_FILE])
        const files = rows.filter((row) => !metaPaths.has(row.path.slice(prefix.length))).map((row) => row.path.slice(prefix.length)).sort()
        const markersRow = rows.find((row) => row.path === `${prefix}${ARCHIVE_MARKERS_FILE}`)
        const markers = markersRow === undefined || markersRow.contentHash === null ? [] : parseArchiveMarkers(reader.getContent(markersRow.contentHash)?.text)
        out.push({ skillId, archiveDir: group.archiveDir, description, ...(whenToUse === undefined ? {} : { whenToUse }), body: doc.body, support, archivedAt: Number.isFinite(parsedAt) ? parsedAt : null, content: content?.text ?? '', hash: skillRow.contentHash, reason: reasonText === null ? null : reasonText.trim() || null, markers, files })
      }
      return out
    })
  }

  /** The latest archived package for one original skill id, or null. */
  readArchived(skillId: string): ArchivedSkillInfo | null {
    return this.listArchived().find((entry) => entry.skillId === skillId) ?? null
  }

  /**
   * Build the `skill.archive` plan for one live skill (28 §4.3).
   * @param input - actor/origin, skill id, optional absorbed target/reason/allowBundled/summary.
   * @returns a plan, or an explicit refusal (missing skill/target, bad name).
   */
  planArchive(input: PlanArchiveInput): PlanBuild {
    const id = requireId(input.skillId)
    const absorbed = input.absorbedInto
    if (absorbed !== undefined) {
      if (typeof absorbed !== 'string' || !isSkillName(absorbed)) throw planInvalid('absorbed-into', { absorbedInto: absorbed })
      if (absorbed === id) throw planInvalid('absorbed-into-self', { skillId: id })
    }
    const now = this.#host.now()
    const archive = this.#host.home.read((reader) => {
      const prefix = `skills/${id}/`
      const rows = reader.listPaths({ prefix })
      const skillRow = rows.find((row) => row.path === skillPath(id))
      if (skillRow === undefined || skillRow.contentHash === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id })
      if (absorbed !== undefined) {
        const target = reader.getPath(skillPath(absorbed))
        if (target === null || target.deleted || target.contentHash === null) {
          throw new EvolutionError('SKILL_NOT_FOUND', { skillId: absorbed, reason: 'absorbed-into-missing' })
        }
      }
      const supportRows = rows.filter((row) => row.kind === 'support' && row.path !== skillPath(id)).sort((a, b) => a.path.localeCompare(b.path))
      const markerRows = reader.listPaths({ prefix: `markers/${id}/`, kind: 'marker' }).sort((a, b) => a.path.localeCompare(b.path))
      const taken = reader.listPaths({ kind: 'archive', includeDeleted: true }).map((row) => row.path.split('/')[1] ?? '').filter((dir) => dir !== '')
      const archiveDir = archiveDirectoryFor(id, now, taken)
      const files = [liveFileOf(reader, skillRow), ...supportRows.map((row) => liveFileOf(reader, row))]
      const markers = markerRows.map((row) => row.path.slice(`markers/${id}/`.length)).filter((name) => isMarkerName(name))
      return { skillRow, supportRows, markerRows, archiveDir, files, markers }
    })
    const reason = absorbed !== undefined ? `Consolidated into ${absorbed}` : (input.reason?.trim() || DEFAULT_ARCHIVE_REASON)
    const summaryLimit = readSummaryLimit(this.#host.config)
    const summary = input.summary ?? clipSummary(reason, summaryLimit)
    const requiresApproval = evaluateApprovalGate(this.#host.config, { origin: input.origin, sessionPolicy: input.sessionPolicy })
    const dirPrefix = `archive/${archive.archiveDir}/`
    const iso = new Date(now).toISOString()
    const ops: ContentOp[] = []
    const preview: FileDiff[] = []
    const inputs = [inputRef(skillResource(id), archive.skillRow.contentHash as string, [skillPath(id)])]
    for (const file of archive.files) {
      const rest = file.row.path === skillPath(id) ? 'SKILL.md' : file.row.path.slice(`skills/${id}/`.length)
      const payload = contentOf(file, 'archive')
      ops.push({ op: 'write', path: `${dirPrefix}${rest}`, pathKind: 'archive', skillId: id, content: payload, expectedBefore: null, mode: file.row.mode })
      preview.push(contentDiff(`${dirPrefix}${rest}`, null, sideOf(file.text, payload.hash)))
    }
    const nameText = `${id}\n`
    const reasonText = `${iso}: ${reason}\n`
    const metaWrites: Array<[string, string]> = [
      ['.archive-name', nameText],
      ['.archive-reason', reasonText],
    ]
    if (archive.markers.length > 0) metaWrites.push([ARCHIVE_MARKERS_FILE, archiveMarkersContent(archive.markers)])
    for (const [name, text] of metaWrites) {
      const hash = sha256Hex(text)
      ops.push({ op: 'write', path: `${dirPrefix}${name}`, pathKind: 'archive', skillId: id, content: { kind: 'archive', hash, text }, expectedBefore: null })
      preview.push(contentDiff(`${dirPrefix}${name}`, null, { hash, text }))
    }
    for (const file of archive.files) {
      ops.push({ op: 'delete', path: file.row.path, pathKind: file.row.kind, expectedBefore: file.row.contentHash as string })
      preview.push(contentDiff(file.row.path, sideOf(file.text, file.row.contentHash as string), null))
    }
    for (const row of archive.markerRows) {
      const content = row.contentHash === null ? null : this.#host.home.read((reader) => reader.getContent(row.contentHash as string))
      const text = content?.text ?? null
      ops.push({ op: 'delete', path: row.path, pathKind: 'marker', expectedBefore: row.contentHash as string })
      preview.push(contentDiff(row.path, sideOf(text, row.contentHash as string), null))
    }
    for (const row of archive.supportRows) {
      const rel = row.path.slice(`skills/${id}/`.length)
      inputs.push(inputRef(supportResource(id, rel), row.contentHash as string, [row.path]))
    }
    const plan = makePlan({
      kind: 'skill.archive',
      actor: input.actor,
      origin: input.origin,
      title: `archive ${id}`,
      rationale: reason,
      baseRevision: this.#host.home.revision(),
      inputs,
      ops,
      events: [skillChanged('archived', id, skillPath(id), archive.skillRow.contentHash as string)],
      preview,
      summary,
      requiresApproval,
      pendingOnly: false,
      meta: {
        archive: {
          skillId: id,
          archiveDir: archive.archiveDir,
          archivedAt: now,
          reason,
          ...(absorbed === undefined ? {} : { absorbedInto: absorbed }),
          ...(input.allowBundled === true ? { allowBundled: true } : {}),
        },
      },
    })
    return { plan, message: `已归档技能「${id}」到 archive/${archive.archiveDir}。`, extra: { archiveDir: archive.archiveDir } }
  }

  /**
   * Build the `skill.restoreFromArchive` plan for one archived skill (28 §4.4).
   * @param input - actor/origin, exact skill id and optional archive dir (defaults to the newest archive).
   * @returns a plan, or an explicit refusal (no archive, target already live).
   */
  planRestore(input: PlanRestoreInput): PlanBuild {
    const id = requireId(input.skillId)
    const summaryLimit = readSummaryLimit(this.#host.config)
    const summary = input.summary ?? clipSummary(`restored ${id}`, summaryLimit)
    const snapshot = this.#host.home.read((reader) => {
      const all = reader.listPaths({ kind: 'archive', skillId: id })
      const group = pickGroup(groupArchives(all), input.archiveDir)
      if (group === undefined) throw new EvolutionError('ARCHIVE_MISSING', { skillId: id, ...(input.archiveDir === undefined ? {} : { archiveDir: input.archiveDir }) })
      const prefix = `archive/${group.archiveDir}/`
      const rows = reader.listPaths({ prefix, kind: 'archive' }).sort((a, b) => a.path.localeCompare(b.path))
      if (rows.length === 0 || rows.some((row) => row.skillId !== id)) throw new EvolutionError('ARCHIVE_MISSING', { skillId: id, archiveDir: group.archiveDir })
      const skillRow = rows.find((row) => row.path === `${prefix}SKILL.md`)
      if (skillRow === undefined || skillRow.contentHash === null) throw new EvolutionError('ARCHIVE_MISSING', { skillId: id, archiveDir: group.archiveDir, reason: 'skill-md' })
      const skillContent = reader.getContent(skillRow.contentHash)
      if (skillContent === null || skillContent.text === null) throw new EvolutionError('ARCHIVE_MISSING', { skillId: id, archiveDir: group.archiveDir, reason: 'skill-md-unreadable' })
      const live = reader.listPaths({ prefix: `skills/${id}/` }).length > 0 || reader.listPaths({ prefix: `markers/${id}/`, kind: 'marker' }).length > 0
      const variant = reader.listPaths({ kind: 'skill' }).find((row) => row.skillId !== null && row.skillId.toLowerCase() === id.toLowerCase())
      if (live || variant !== undefined) throw new EvolutionError('SKILL_ALREADY_EXISTS', { skillId: id, ...(variant?.skillId ? { conflict: variant.skillId } : {}) })
      const metaPaths = new Set(['.archive-name', '.archive-reason', ARCHIVE_MARKERS_FILE])
      const files: LiveFile[] = []
      for (const row of rows) {
        if (row.path === `${prefix}SKILL.md` || metaPaths.has(row.path.slice(prefix.length))) continue
        const rel = row.path.slice(prefix.length)
        files.push(liveFileOf(reader, row))
        void rel
      }
      const markersRow = rows.find((row) => row.path === `${prefix}${ARCHIVE_MARKERS_FILE}`)
      const markers = markersRow === undefined || markersRow.contentHash === null ? [] : parseArchiveMarkers(reader.getContent(markersRow.contentHash)?.text)
      return { group, rows, skillRow, skillText: skillContent.text, files, markers }
    })
    const dirPrefix = `archive/${snapshot.group.archiveDir}/`
    const ops: ContentOp[] = []
    const preview: FileDiff[] = []
    const skillHash = snapshot.skillRow.contentHash as string
    ops.push({ op: 'write', path: skillPath(id), pathKind: 'skill', content: { kind: 'skill', hash: skillHash, text: snapshot.skillText }, expectedBefore: null })
    preview.push(contentDiff(skillPath(id), null, { hash: skillHash, text: snapshot.skillText }))
    for (const file of snapshot.files) {
      const rel = file.row.path.slice(dirPrefix.length)
      const target = `skills/${id}/${rel}`
      if (file.text !== null) {
        const hash = sha256Hex(file.text)
        ops.push({ op: 'write', path: target, pathKind: 'support', content: { kind: 'support', hash, text: file.text }, expectedBefore: null })
        preview.push(contentDiff(target, null, { hash, text: file.text }))
      } else {
        ops.push({ op: 'write', path: target, pathKind: 'support', content: { kind: 'support', hash: file.row.contentHash as string, bytesBase64: file.bytesBase64 as string }, expectedBefore: null })
        preview.push(contentDiff(target, null, sideOf(null, file.row.contentHash as string)))
      }
    }
    for (const marker of snapshot.markers) {
      const path = `markers/${id}/${marker}`
      const hash = sha256Hex('')
      ops.push({ op: 'write', path, pathKind: 'marker', content: { kind: 'marker', hash, text: '' }, expectedBefore: null })
      preview.push(contentDiff(path, null, { hash, text: '' }))
    }
    for (const row of snapshot.rows) {
      const content = row.contentHash === null ? null : this.#host.home.read((reader) => reader.getContent(row.contentHash as string))
      const text = content?.text ?? null
      ops.push({ op: 'delete', path: row.path, pathKind: 'archive', skillId: id, expectedBefore: row.contentHash as string })
      preview.push(contentDiff(row.path, sideOf(text, row.contentHash as string), null))
    }
    const archivePaths = snapshot.rows.map((row) => row.path).sort()
    const plan: TxPlan = makePlan({
      kind: 'skill.restoreFromArchive',
      actor: input.actor,
      origin: input.origin,
      title: `restore ${id} from archive/${snapshot.group.archiveDir}`,
      rationale: `Restore archived skill ${id}`,
      baseRevision: this.#host.home.revision(),
      inputs: [inputRef(archiveResource(snapshot.group.archiveDir), skillHash, archivePaths)],
      ops,
      events: [skillChanged('restored', id, skillPath(id), skillHash)],
      preview,
      summary,
      requiresApproval: false,
      pendingOnly: false,
      meta: { restore: { skillId: id, archiveDir: snapshot.group.archiveDir } },
    })
    return { plan, message: `已从 archive/${snapshot.group.archiveDir} 恢复技能「${id}」。`, extra: { archiveDir: snapshot.group.archiveDir } }
  }
}
