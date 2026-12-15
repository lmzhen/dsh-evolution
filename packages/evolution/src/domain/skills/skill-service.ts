/**
 * SkillService — the read-only skill model over the kernel DB (28 §6.1/§6.4/§6.6-6.7).
 *
 * No writes, no fs, no automatic read evidence (only tool/explicit read channels
 * record evidence; write-observed is recorded by the write services). The support
 * listing is three-state (`present` | `unknown`, DCR-G1b-10: one-level entries go
 * through `supportListing`; nested files remain readable/validatable but never
 * appear in the one-level file list, while `dirs` counts support dirs that hold
 * any live file). Archive reads are exact by `path.skill_id` (CS-05).
 */
import type { DomainHost } from '../policy/ports.ts'
import type { HistoryPage, VersionEntry } from '../../kernel/plan.ts'
import type { HomeReader } from '../../kernel/read.ts'
import { historyFor, versionsFor } from '../history.ts'
import { readProtection } from '../policy/protection.ts'
import { skillPath } from '../policy/read-ledger.ts'
import { SUPPORT_DIRS, supportListing, validateSupportPath, type SupportListingRead } from './skill-identity.ts'
import { parseSkillDoc, readSkillDoc, type SkillDoc } from './skill-doc.ts'
import { normalizeHeading } from './document-body.ts'
import { codePointCount, measureText } from '../text-metrics.ts'
import { ARCHIVE_MARKERS_FILE, parseArchiveMarkers } from './plan-common.ts'

/** One row of the skill read model (28 §6.7 `listSummaries`). */
export interface SkillSummary {
  name: string
  description: string
  whenToUse?: string | undefined
  managed: boolean
  pinned: boolean
  protectedBy: 'bundled' | 'hub-installed' | 'pinned' | null
  protectionUnknown: boolean
  /** `SKILL_NAME_RE`-valid name and a non-empty description (provider publish filter). */
  publishable: boolean
  catalogInvalid: boolean
  unreadable: boolean
  bodyChars?: number | undefined
  bodyTokens?: number | undefined
  supportFiles: number | null
  supportGroups: number | null
}

/** One archived skill as read from `archive/<dir>/**`. */
export interface ArchivedRead {
  skillId: string
  archiveDir: string
  content: string
  hash: string
  reason: string | null
  markers: string[]
  /** Skill-relative files restored into `skills/<id>/...` (SKILL.md + support). */
  files: string[]
}

const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function plainObject(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function skillIdOf(path: string, prefix: string): string | null {
  return path.startsWith(prefix) ? (path.slice(prefix.length).split('/')[0] ?? null) : null
}

/** `versionsFor` leaves archive entries with `afterHash: null`; 28 §4.5 exposes the archived content hash. */
function decorateArchiveEntries(reader: HomeReader, entries: VersionEntry[]): VersionEntry[] {
  return entries.map((entry) => {
    if (entry.action !== 'archive' || entry.hash !== null || !entry.path.startsWith('skills/') || !entry.path.endsWith('/SKILL.md')) return entry
    const tx = reader.getTx(entry.txId)
    if (tx === null) return entry
    const op = reader.listTxOps(entry.txId).find((candidate) => candidate.path === entry.path && candidate.op === 'delete')
    if (op === undefined || op.beforeHash === null) return entry
    const content = reader.getContent(op.beforeHash)
    return { ...entry, hash: op.beforeHash, chars: content?.size ?? 0, reason: 'archived' }
  })
}

export class SkillService {
  readonly #host: DomainHost

  constructor(host: DomainHost) {
    this.#host = host
  }

  /* ---------------- names / summaries / text ---------------- */

  /** All live skill names (`skill_manage list`), sorted by id. */
  list(): string[] {
    return this.#host.home.read((reader) => reader.listPaths({ kind: 'skill' })
      .map((row) => row.skillId)
      .filter((id): id is string => id !== null)
      .sort())
  }

  /** Read model rows; a corrupt/unreadable SKILL.md is an explicit `unreadable` row, never skipped. */
  listSummaries(): SkillSummary[] {
    return this.#host.home.read((reader) => this.#summaries(reader))
  }

  /** The `skill_manage review` text (state, usage counters, quality/warn, protection, body chars). */
  reviewText(): string {
    return this.#host.home.read((reader) => {
      const summaries = this.#summaries(reader)
      // `all` wins over migrated `legacy` rows (order-independent; matches UsageService.read).
      const usage = new Map<string, Record<string, unknown>>()
      for (const row of reader.getUsage({ prefix: 'skill:' })) {
        const id = row.key.slice('skill:'.length)
        if (row.window === 'all' || !usage.has(id)) usage.set(id, plainObject(row.meta))
      }
      const lines: string[] = []
      const warned: string[] = []
      const unreadable: string[] = []
      for (const summary of summaries) {
        const meta = usage.get(summary.name) ?? {}
        const state = typeof meta.state === 'string' ? meta.state : 'active'
        const score = typeof meta.quality_score === 'number' && Number.isFinite(meta.quality_score) ? meta.quality_score : undefined
        const isWarned = meta.quality_warn === true || meta.feedback_warn === true
        if (isWarned) warned.push(summary.name)
        if (summary.unreadable) unreadable.push(summary.name)
        const quality = score !== undefined ? ` quality:${score.toFixed(2)}${isWarned ? '⚠' : ''}` : isWarned ? ' quality:⚠' : ''
        const protection = summary.protectionUnknown ? ' [protection:unknown]' : summary.protectedBy !== null ? ` [${summary.protectedBy}]` : ''
        const size = summary.unreadable ? '' : ` chars:${summary.bodyChars ?? 0}`
        lines.push(`- ${summary.name} | ${state} | use:${num(meta.use_count)} view:${num(meta.view_count)} patch:${num(meta.patch_count)}${quality}${protection}${size}`)
      }
      const header = summaries.length === 0
        ? 'No skills yet. Create one with action=create, or it is safe to author a new class-level umbrella.'
        : `Skills: ${summaries.length} total. Below each name: state, use/view/patch counts, quality (0-1, ⚠ = low), protection, and body chars when readable.`
      const out = [header, ...lines]
      if (warned.length > 0) out.push(`Warning skills (${warned.length}): ${warned.join(', ')} — low quality; consider consolidating them before authoring new skills.`)
      if (unreadable.length > 0) out.push(`${unreadable.length} skills could not be read; fix readability and re-run the review.`)
      return out.join('\n')
    })
  }

  #summaries(reader: HomeReader): SkillSummary[] {
    const skills = reader.listPaths({ kind: 'skill' }).sort((a, b) => a.path.localeCompare(b.path))
    const supportBySkill = new Map<string, string[]>()
    for (const row of reader.listPaths({ kind: 'support' })) {
      const id = skillIdOf(row.path, 'skills/')
      if (id === null) continue
      const list = supportBySkill.get(id) ?? []
      list.push(row.path)
      supportBySkill.set(id, list)
    }
    const out: SkillSummary[] = []
    for (const row of skills) {
      const name = row.skillId
      if (name === null) continue
      const protection = readProtection(reader, name)
      const content = row.contentHash === null ? null : reader.getContent(row.contentHash)
      const text = content?.text ?? null
      const unreadable = text === null
      const doc = text === null ? null : readSkillDoc(text)
      const parsed = doc === null ? null : parseSkillDoc(text as string)
      const description = typeof doc?.frontmatter.description === 'string' ? doc.frontmatter.description : ''
      const whenToUse = typeof doc?.frontmatter.whenToUse === 'string' && doc.frontmatter.whenToUse.trim() !== '' ? doc.frontmatter.whenToUse : undefined
      const listing = this.#supportListing(reader, name)
      const body = doc?.body ?? ''
      const tokens = doc === null ? undefined : measureText(body).tokens.value
      out.push({
        name,
        description,
        ...(whenToUse === undefined ? {} : { whenToUse }),
        managed: protection.known && protection.managed,
        pinned: protection.known && protection.pinned,
        protectedBy: protection.known ? (protection.bundled ? 'bundled' : protection.hubInstalled ? 'hub-installed' : protection.pinned ? 'pinned' : null) : null,
        protectionUnknown: !protection.known,
        publishable: SKILL_NAME_RE.test(name) && description.trim() !== '' && parsed !== null,
        catalogInvalid: doc?.catalogInvalid === true,
        unreadable,
        ...(unreadable ? {} : { bodyChars: codePointCount(body), ...(tokens === undefined ? {} : { bodyTokens: tokens }) }),
        supportFiles: listing.kind === 'present' ? listing.files.length : null,
        supportGroups: listing.kind === 'present' ? listing.dirs : null,
      })
    }
    return out
  }

  /* ---------------- content reads ---------------- */

  /** Live SKILL.md text (null when absent or binary/unreadable). Never records evidence. */
  read(skillId: string): string | null {
    return this.#host.home.read((reader) => {
      let path: string
      try {
        path = skillPath(skillId)
      } catch {
        return null
      }
      const row = reader.getPath(path)
      if (row === null || row.deleted || row.contentHash === null) return null
      return reader.getContent(row.contentHash)?.text ?? null
    })
  }

  /** Full SKILL.md read (content + hash + parsed doc) for callers that need the codec view. */
  readDoc(skillId: string): { content: string; hash: string; doc: SkillDoc | null } | null {
    return this.#host.home.read((reader) => {
      let path: string
      try {
        path = skillPath(skillId)
      } catch {
        return null
      }
      const row = reader.getPath(path)
      if (row === null || row.deleted || row.contentHash === null) return null
      const content = reader.getContent(row.contentHash)
      if (content === null || content.text === null) return null
      return { content: content.text, hash: row.contentHash, doc: readSkillDoc(content.text) }
    })
  }

  /** Live support file text; invalid path or absent/binary file → null. */
  readSupport(skillId: string, rel: string): string | null {
    if (validateSupportPath(rel) !== null) return null
    return this.#host.home.read((reader) => {
      const row = reader.getPath(`skills/${skillId}/${rel}`)
      if (row === null || row.deleted || row.kind !== 'support' || row.contentHash === null) return null
      return reader.getContent(row.contentHash)?.text ?? null
    })
  }

  /** Read the text of a skill-relative file from a specific archive directory (restore helper). */
  readArchivedFile(archiveDir: string, rel: string): string | null {
    return this.#host.home.read((reader) => {
      const row = reader.getPath(`archive/${archiveDir}/${rel}`)
      if (row === null || row.deleted || row.contentHash === null) return null
      return reader.getContent(row.contentHash)?.text ?? null
    })
  }

  /* ---------------- support listing (three-state) ---------------- */

  #supportListing(reader: HomeReader, skillId: string): SupportListingRead {
    try {
      const prefix = `skills/${skillId}/`
      const rows = reader.listPaths({ prefix, kind: 'support' })
      const entries: string[] = []
      const dirs = new Set<string>()
      for (const row of rows) {
        const rel = row.path.slice(prefix.length)
        const parts = rel.split('/')
        const dir = parts[0] ?? ''
        if (!(SUPPORT_DIRS as readonly string[]).includes(dir) || parts.length < 2) continue
        dirs.add(dir)
        // One-level listing shape: a direct file, or the first-level directory entry
        // (nested files are never reported as top-level support files, DCR-G1b-10).
        if (parts.length === 2) entries.push(rel)
        else entries.push(`${dir}/${parts[1] ?? ''}`)
      }
      const listing = supportListing(entries)
      if (listing.kind === 'unknown') return listing
      return { kind: 'present', files: listing.files, dirs: dirs.size }
    } catch {
      return { kind: 'unknown', reason: 'read-failed' }
    }
  }

  /** One-level support file listing (`files` only direct children; `dirs` = support dirs with live files). */
  listSupportFiles(skillId: string): SupportListingRead {
    return this.#host.home.read((reader) => this.#supportListing(reader, skillId))
  }

  /** Reader-bound support listing for plan builders that already hold a transaction snapshot. */
  supportListingOf(reader: HomeReader, skillId: string): SupportListingRead {
    return this.#supportListing(reader, skillId)
  }

  /** Number of support dirs holding a live file, or null when the listing is unknown (never folded to 0). */
  countSupportDirs(skillId: string): number | null {
    const listing = this.listSupportFiles(skillId)
    return listing.kind === 'present' ? listing.dirs : null
  }

  /** Total code points over live support file texts; `complete:false` when a content row is missing/binary. */
  supportChars(skillId: string): { chars: number; files: number; complete: boolean } {
    return this.#host.home.read((reader) => {
      const rows = reader.listPaths({ prefix: `skills/${skillId}/`, kind: 'support' })
      let chars = 0
      let files = 0
      let complete = true
      for (const row of rows) {
        files += 1
        const content = row.contentHash === null ? null : reader.getContent(row.contentHash)
        if (content === null || content.text === null) {
          complete = false
          continue
        }
        chars += codePointCount(content.text)
      }
      return { chars, files, complete }
    })
  }

  /* ---------------- history / versions ---------------- */

  /** Content/support version chain for one live skill (archive versions expose the archived hash). */
  versions(skillId: string, input: { chain?: 'content' | 'support'; limit?: number } = {}): VersionEntry[] {
    return this.#host.home.read((reader) => decorateArchiveEntries(reader, versionsFor({ reader, paths: this.#host.paths }, { skillId, ...input })))
  }

  /** History page over content/support versions (audit-only un-archive tx are excluded by history.ts). */
  history(q: { skillId?: string; path?: string; runId?: string; limit?: number; cursor?: string } = {}): HistoryPage {
    return this.#host.home.read((reader) => {
      const page = historyFor({ reader, paths: this.#host.paths }, q)
      return { ...page, items: decorateArchiveEntries(reader, page.items) }
    })
  }

  /* ---------------- archives (exact identity, CS-05) ---------------- */

  /** Locate the latest archive group of `skillId` and read its content/metadata; null when absent/unreadable. */
  readArchive(skillId: string): ArchivedRead | null {
    return this.#host.home.read((reader) => {
      const all = reader.listPaths({ kind: 'archive', skillId })
      const groups = new Map<string, { dir: string; maxRev: number }>()
      for (const row of all) {
        const parsed = row.path.split('/')
        const dir = parsed[1] ?? ''
        if (dir === '') continue
        const prev = groups.get(dir)
        if (prev === undefined || row.updatedRev > prev.maxRev) groups.set(dir, { dir, maxRev: row.updatedRev })
      }
      if (groups.size === 0) return null
      const chosen = [...groups.values()].sort((a, b) => b.maxRev - a.maxRev || (a.dir < b.dir ? 1 : a.dir > b.dir ? -1 : 0))[0]!
      const prefix = `archive/${chosen.dir}/`
      const rows = reader.listPaths({ prefix, kind: 'archive' })
      const skillRow = rows.find((row) => row.path === `${prefix}SKILL.md`)
      if (skillRow === undefined || skillRow.contentHash === null) return null
      const content = reader.getContent(skillRow.contentHash)
      if (content === null || content.text === null) return null
      const metaPaths = new Set(['.archive-name', '.archive-reason', ARCHIVE_MARKERS_FILE])
      const files = rows
        .filter((row) => !metaPaths.has(row.path.slice(prefix.length)))
        .map((row) => row.path.slice(prefix.length))
      const markersRow = rows.find((row) => row.path === `${prefix}${ARCHIVE_MARKERS_FILE}`)
      const markers = markersRow === undefined || markersRow.contentHash === null ? [] : parseArchiveMarkers(reader.getContent(markersRow.contentHash)?.text)
      const reasonRow = rows.find((row) => row.path === `${prefix}.archive-reason`)
      const reasonText = reasonRow === undefined || reasonRow.contentHash === null ? null : reader.getContent(reasonRow.contentHash)?.text ?? null
      const reason = reasonText === null ? null : reasonText.trim() || null
      return {
        skillId,
        archiveDir: chosen.dir,
        content: content.text,
        hash: skillRow.contentHash,
        reason,
        markers,
        files,
      }
    })
  }

  /** Archived SKILL.md content for an exact skill id (null when there is no readable archive; CS-05). */
  readArchived(skillId: string): string | null {
    return this.readArchive(skillId)?.content ?? null
  }

  /** Trimmed `.archive-reason` of the exact skill id's latest archive, or null. */
  readArchiveReason(skillId: string): string | null {
    return this.readArchive(skillId)?.reason ?? null
  }
}

/** Heading normalization re-export for tool layers that display extract/restructure targets. */
export function normalizedHeading(heading: string): string {
  return normalizeHeading(heading)
}
