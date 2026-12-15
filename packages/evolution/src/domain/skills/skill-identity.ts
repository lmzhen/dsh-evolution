/**
 * Skill identity and path rules (28 §2.5, §4.1-4.2; I5, CS-05/06/09/10).
 *
 * `skillId` is the canonical directory name (`SKILL_NAME_RE`, <= 64 chars); every
 * lookup is by exact id. Archive identity is resolved from explicit signals only
 * (DB `path.skill_id` > `.archive-name` > archived frontmatter `name` > directory
 * name), never by prefix or basename matching. Markers and support paths keep one
 * owner here so the codec, plans and policy share the same names.
 */

export const SKILL_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
export const SKILL_NAME_MAX_LENGTH = 64

export const SUPPORT_DIRS = ['references', 'templates', 'scripts', 'assets'] as const
export type SupportDir = (typeof SUPPORT_DIRS)[number]

/** One support path segment (file or directory) name. */
export const SUPPORT_ENTRY_NAME_RE = /^[a-z0-9][a-z0-9._-]*$/

/** A citation target's final segment must look like `name.ext` (never a bare directory). */
export const FILE_SEGMENT_RE = /^[^.].*\.[^.]+$/

/** Windows reserves these stems with ANY extension (`nul.md` hits the NUL device). */
export const WIN32_RESERVED_DEVICE_NAMES: ReadonlySet<string> = new Set([
  'con', 'prn', 'aux', 'nul',
  'com1', 'com2', 'com3', 'com4', 'com5', 'com6', 'com7', 'com8', 'com9',
  'lpt1', 'lpt2', 'lpt3', 'lpt4', 'lpt5', 'lpt6', 'lpt7', 'lpt8', 'lpt9',
])

/** Logical marker files under `markers/<id>/` (materialized at `skillsRoot/<id>/<name>`). */
export const MARKER_NAMES = ['.pinned', '.hermes-managed', '.bundled', '.hub-installed'] as const
export type MarkerName = (typeof MARKER_NAMES)[number]

/** Archive metadata files under `archive/<dir>/` (materialized under `skillsRoot/.archive/<dir>/`). */
export const ARCHIVE_MARKER_NAMES = ['.archive-name', '.archive-reason'] as const
export type ArchiveMarkerName = (typeof ARCHIVE_MARKER_NAMES)[number]

const MARKER_NAME_SET: ReadonlySet<string> = new Set(MARKER_NAMES)
const ARCHIVE_MARKER_SET: ReadonlySet<string> = new Set(ARCHIVE_MARKER_NAMES)

export function isMarkerName(name: string): name is MarkerName {
  return MARKER_NAME_SET.has(name)
}

export function isArchiveMarkerName(name: string): name is ArchiveMarkerName {
  return ARCHIVE_MARKER_SET.has(name)
}

/** Whether `value` is a legal canonical skill id (directory name). */
export function isSkillName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= SKILL_NAME_MAX_LENGTH && SKILL_NAME_RE.test(value)
}

/**
 * The canonical skill id for a candidate name, or null when it is not a legal id.
 * @param value - raw directory/name candidate.
 * @returns the id (verbatim, no trimming) or null.
 */
export function skillId(value: unknown): string | null {
  return isSkillName(value) ? value : null
}

/** Whether a skill-root-relative path names a FILE rather than a directory (final segment `name.ext`). */
export function isFileShapedPath(path: string): boolean {
  return FILE_SEGMENT_RE.test(path.slice(path.lastIndexOf('/') + 1))
}

/** Logical marker path for one skill (`markers/<id>/<marker>`). */
export function markerLogicalPath(id: string, marker: MarkerName): string {
  if (!isSkillName(id)) throw new Error(`invalid skill id: ${id}`)
  if (!isMarkerName(marker)) throw new Error(`invalid marker name: ${marker}`)
  return `markers/${id}/${marker}`
}

export interface MarkerPresence {
  readonly pinned: boolean
  readonly managed: boolean
  readonly bundled: boolean
  readonly hubInstalled: boolean
}

/**
 * Project live marker names/paths of one skill onto the protection booleans.
 * Accepts bare marker names (`.pinned`) or logical paths (`markers/<id>/.pinned`).
 * Protection POLICY (origin, protectedSkillNames, protectionUnknown) is not here.
 */
export function protectionFromMarkers(markers: Iterable<string>): MarkerPresence {
  let pinned = false
  let managed = false
  let bundled = false
  let hubInstalled = false
  for (const entry of markers) {
    const name = entry.slice(entry.lastIndexOf('/') + 1)
    if (name === '.pinned') pinned = true
    else if (name === '.hermes-managed') managed = true
    else if (name === '.bundled') bundled = true
    else if (name === '.hub-installed') hubInstalled = true
  }
  return { pinned, managed, bundled, hubInstalled }
}

/**
 * Validate a support-file path (`references/x.md`). Mirrors old `validateSupportPath`:
 * no traversal, under one of SUPPORT_DIRS, every segment name-shaped, no `.corrupt`/
 * `.tmp` protocol suffixes, no Windows reserved device stem. Nested paths are allowed.
 * @param filePath - the proposed skill-root-relative support path.
 * @returns a diagnostic refusal, or null when usable.
 */
export function validateSupportPath(filePath: string): string | null {
  const normalized = filePath.replace(/\\/g, '/')
  if (normalized.includes('..')) return '不允许路径穿越。'
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length === 0 || !(SUPPORT_DIRS as readonly string[]).includes(parts[0] ?? '')) {
    return `file_path must be under one of: ${SUPPORT_DIRS.join(', ')}.`
  }
  if (parts.length < 2) return '请给出文件名，不能只给目录。'
  for (const part of parts.slice(1)) {
    if (!SUPPORT_ENTRY_NAME_RE.test(part)) {
      return `不支持的文件名「${part}」：请只用小写字母、数字、点、连字符和下划线（首字符须为字母或数字）。`
    }
    if (part.toLowerCase().endsWith('.corrupt') || part.toLowerCase().endsWith('.tmp')) {
      return `不支持的文件名「${part}」：.corrupt/.tmp 后缀由状态与 IO 协议保留。`
    }
    const stem = part.split('.')[0]?.toLowerCase() ?? ''
    if (WIN32_RESERVED_DEVICE_NAMES.has(stem)) {
      return `不支持的文件名「${part}」：这是 Windows 保留设备名。`
    }
  }
  return null
}

/** One support listing read: present (complete) or unknown (never collapsed to zero). */
export type SupportListingRead =
  | { readonly kind: 'present'; readonly files: readonly string[]; readonly dirs: number }
  | { readonly kind: 'unknown'; readonly reason: string }

/**
 * Project a one-level support listing onto the strict file-only listing (CS-06/10).
 *
 * Input entries are the entries directly under the support dirs (the shape a
 * directory read / `listSupportFiles` produces): `references/a.md` is a file,
 * `references/archive` is a directory entry and never a support FILE. A null
 * listing (unreadable) is `unknown` — never an empty listing. Nested entries are
 * not list entries and are ignored here (the one-level listing contract).
 * @param entries - one-level support listing entries, or null when unreadable.
 * @returns the file-only listing plus the count of support dirs that hold a file.
 */
export function supportListing(entries: readonly string[] | null): SupportListingRead {
  if (entries === null) return { kind: 'unknown', reason: 'unreadable' }
  const files: string[] = []
  const dirs = new Set<string>()
  const seen = new Set<string>()
  for (const raw of entries) {
    const path = raw.replace(/\\/g, '/').replace(/^\.\//, '')
    const parts = path.split('/')
    if (parts.length !== 2) continue
    const dir = parts[0] ?? ''
    if (!(SUPPORT_DIRS as readonly string[]).includes(dir)) continue
    if (!isFileShapedPath(path)) continue
    if ((parts[1] ?? '').startsWith('.')) continue
    if (validateSupportPath(path) !== null) continue
    if (seen.has(path)) continue
    seen.add(path)
    files.push(path)
    dirs.add(dir)
  }
  return { kind: 'present', files, dirs: dirs.size }
}

/** Signals used to resolve an archive entry's original skill id. */
export interface ArchiveIdentitySignals {
  /** DB `path.skill_id` — authoritative when present. */
  readonly skillId?: string | null | undefined
  /** `.archive-name` file content (first line is the archived original name). */
  readonly archiveName?: string | null | undefined
  /** Frontmatter `name` read from the archived SKILL.md. */
  readonly frontmatterName?: string | null | undefined
  /** Archive directory name (`<id>` or `<id>-<YYYYMMDDhhmmss>` with optional suffix). */
  readonly archiveDir: string
}

export interface ArchiveIdentity {
  /** Exact original skill id, or null when no signal yields a legal id. */
  readonly skillId: string | null
  /** Which signal decided the id. */
  readonly source: 'db' | 'archive-name' | 'frontmatter' | 'dir' | 'none'
  /** Lower-precedence signals that disagree with the chosen id (reported, never prefix-matched). */
  readonly conflicts: readonly string[]
}

/** First line of a `.archive-name` file as a legal skill id, or null. */
export function archiveSkillIdFromNameFile(text: string | null | undefined): string | null {
  if (typeof text !== 'string') return null
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/)[0]?.trim() ?? ''
  return first.length === 0 ? null : skillId(first)
}

const ARCHIVE_STAMPED_RE = /^(.+?)-(\d{14})(?:-[a-z0-9]+)?$/

/** Skill id encoded in an archive DIRECTORY name (`foo` or `foo-20261215120000[-suffix]`). */
export function archiveDirSkillId(archiveDir: string): string | null {
  const match = ARCHIVE_STAMPED_RE.exec(archiveDir)
  if (match !== null) {
    const id = skillId(match[1] ?? '')
    if (id !== null) return id
  }
  return skillId(archiveDir)
}

/**
 * Resolve an archive entry's original skill id from explicit signals, in precedence
 * order DB > `.archive-name` > frontmatter > directory. Never prefix-matches: exact
 * ids only (CS-05: archive `foo-bar` never answers a lookup for `foo`).
 */
export function archiveIdentity(signals: ArchiveIdentitySignals): ArchiveIdentity {
  const ordered: Array<{ source: ArchiveIdentity['source']; id: string | null }> = [
    { source: 'db', id: signals.skillId == null ? null : skillId(signals.skillId) },
    { source: 'archive-name', id: archiveSkillIdFromNameFile(signals.archiveName) },
    { source: 'frontmatter', id: signals.frontmatterName == null ? null : skillId(signals.frontmatterName) },
    { source: 'dir', id: archiveDirSkillId(signals.archiveDir) },
  ]
  const chosen = ordered.find((entry) => entry.id !== null)
  if (chosen === undefined || chosen.id === null) return { skillId: null, source: 'none', conflicts: [] }
  const conflicts = ordered
    .filter((entry) => entry.id !== null && entry.id !== chosen.id)
    .map((entry) => `${entry.source}:${entry.id}`)
  return { skillId: chosen.id, source: chosen.source, conflicts }
}

/** Whether an archive entry is the exact archive of `wanted` (never a prefix sibling). */
export function archiveMatchesSkill(identity: ArchiveIdentity, wanted: string): boolean {
  return identity.skillId !== null && identity.skillId === wanted
}

/** UTC `YYYYMMDDhhmmss` archive timestamp (old `.archive` naming; 28 §4.1). */
export function archiveTimestamp(at: Date | number | string): string {
  const date = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(date.getTime())) throw new Error(`invalid archive timestamp: ${String(at)}`)
  return date.toISOString().replace(/[-:T]/g, '').slice(0, 14)
}

/**
 * Deterministic archive directory for one skill: `<id>`, or `<id>-<UTC stamp>` on a
 * collision, then `-2`, `-3`, ... when the same second collides again. The name is
 * fixed at plan time; kernel CAS still refuses if someone creates that path first.
 * @param id - original skill id.
 * @param at - archive time (fixed at plan time).
 * @param taken - archive directory names already in use.
 * @returns the chosen archive directory name.
 */
export function archiveDirectoryFor(id: string, at: Date | number | string, taken: Iterable<string> = []): string {
  if (!isSkillName(id)) throw new Error(`invalid skill id: ${id}`)
  const used = new Set(taken)
  if (!used.has(id)) return id
  const base = `${id}-${archiveTimestamp(at)}`
  if (!used.has(base)) return base
  let counter = 2
  for (;;) {
    const candidate = `${base}-${counter}`
    if (!used.has(candidate)) return candidate
    counter += 1
  }
}
