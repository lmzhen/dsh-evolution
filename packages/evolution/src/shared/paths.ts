import { existsSync, lstatSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { EvolutionError } from './errors.ts'

export type PathKind = 'skill' | 'support' | 'memory' | 'archive' | 'marker'

export const MARKER_NAMES = ['.pinned', '.hermes-managed', '.bundled', '.hub-installed'] as const
export const ARCHIVE_MARKER_NAMES = ['.archive-name', '.archive-reason'] as const
export const INTERNAL_TMP_PREFIX = '.evolution-tmp-'
export const INTERNAL_TRASH_PREFIX = '.evolution-trash-'
export const INTERNAL_PREFIXES = [INTERNAL_TMP_PREFIX, INTERNAL_TRASH_PREFIX, '.environment-'] as const

const LEGACY_SIDECAR_NAMES = new Set([
  '.history',
  '.mutations.json',
  '.usage.json',
  '.backups',
  '.root-migration.json',
  '.curator-suppressed.json',
  '.DS_Store',
  'Thumbs.db',
  '.git',
])

const MARKER_NAME_SET: ReadonlySet<string> = new Set(MARKER_NAMES)
const ARCHIVE_MARKER_SET: ReadonlySet<string> = new Set(ARCHIVE_MARKER_NAMES)
const MAX_LOGICAL_PATH = 1024

export interface HomePaths {
  dshHome: string
  homeDir: string
  dbFile: string
  lockAnchor: string
  skillsRoot: string
  memoryRoot: string
  stageRoot: string
  legacyRoot: string
  backupRoot: string
  migrationRoot: string
}

export interface HomePathsInput {
  dshHome: string
  homeDir?: string
  skillsRoot?: string
  memoryRoot?: string
  stageRoot?: string
  legacyRoot?: string
  backupRoot?: string
  migrationRoot?: string
}

export interface ParsedLogicalPath {
  /** Canonical logical path (POSIX separators, no leading slash). */
  path: string
  kind: PathKind
  /** Skill identity for skills/support/markers (archive identity is resolved from .archive-name or supplied). */
  skillId?: string
  parts: string[]
}

export type DiskClass =
  | { type: 'logical'; logical: string; kind: PathKind; skillId?: string | undefined; archiveDir?: string | undefined }
  | { type: 'internal' | 'legacy' | 'ignored' | 'unknown'; reason: string }

function normCompare(p: string): string {
  const r = resolve(p)
  return process.platform === 'win32' ? r.toLowerCase() : r
}

export function isSamePath(a: string, b: string): boolean {
  return normCompare(a) === normCompare(b)
}

/** True when child === parent or child is inside parent. */
export function isWithin(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child))
  if (rel === '') return true
  return !rel.startsWith('..') && !isAbsolute(rel)
}

export function pathsOverlap(a: string, b: string): boolean {
  return isWithin(a, b) || isWithin(b, a)
}

function canonicalize(p: string): string {
  const abs = resolve(p)
  try {
    return realpathSync.native(abs)
  } catch {
    // Resolve the nearest existing ancestor so symlinked parents are still canonicalized.
    const suffix: string[] = []
    let cur = abs
    for (;;) {
      const parent = resolve(cur, '..')
      if (parent === cur) break
      suffix.unshift(cur.slice(parent.length).replace(/^[\\/]+/, ''))
      cur = parent
      if (existsSync(cur)) {
        try {
          return join(realpathSync.native(cur), ...suffix)
        } catch {
          return abs
        }
      }
    }
    return abs
  }
}

function rootError(reason: string, detail: Record<string, unknown> = {}): EvolutionError {
  return new EvolutionError('HOME_ROOT_UNRESOLVED', { reason, ...detail })
}

function assertAbsoluteNonEmpty(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '' || value.includes('\0')) {
    throw rootError('invalid-path', { field })
  }
  if (!isAbsolute(value)) {
    throw rootError('relative-path', { field, value })
  }
  return value
}

/**
 * Resolve + validate home paths (24 S9/E2).
 * - Defaults: skillsRoot=<homeDir>/skills (inside home allowed), memoryRoot=<dshHome>/memories.
 * - Home-contained roots: homeDir/stageRoot/legacyRoot/migrationRoot are reserved; no root may equal or overlap them.
 * - skillsRoot may live inside homeDir, but may not equal homeDir, contain homeDir, or overlap memory/reserved roots.
 * - memoryRoot may not overlap homeDir/skillsRoot/reserved roots.
 */
export function resolveHomePaths(input: HomePathsInput): HomePaths {
  if (!input || typeof input !== 'object') throw rootError('missing-input')
  const dshHome = canonicalize(assertAbsoluteNonEmpty(input.dshHome, 'dshHome'))
  const homeDir = canonicalize(assertAbsoluteNonEmpty(input.homeDir ?? join(dshHome, 'evolution'), 'homeDir'))
  const skillsRoot = canonicalize(assertAbsoluteNonEmpty(input.skillsRoot ?? join(homeDir, 'skills'), 'skillsRoot'))
  const memoryRoot = canonicalize(assertAbsoluteNonEmpty(input.memoryRoot ?? join(dshHome, 'memories'), 'memoryRoot'))
  const stageRoot = canonicalize(input.stageRoot ?? join(homeDir, 'stage'))
  const legacyRoot = canonicalize(input.legacyRoot ?? join(homeDir, 'legacy-0.69'))
  const migrationRoot = canonicalize(input.migrationRoot ?? join(homeDir, 'migration'))
  const backupRoot = canonicalize(input.backupRoot ?? join(dshHome, 'evolution-migration-backup'))

  const reserved = [
    ['stageRoot', stageRoot],
    ['legacyRoot', legacyRoot],
    ['migrationRoot', migrationRoot],
  ] as const
  const fixedInsideHome = [stageRoot, legacyRoot, migrationRoot]
  for (const [name, p] of reserved) {
    if (!isWithin(homeDir, p)) throw rootError('reserved-outside-home', { field: name, path: p, homeDir })
  }
  if (isSamePath(skillsRoot, homeDir)) throw rootError('skills-equals-home', { path: skillsRoot })
  if (isWithin(skillsRoot, homeDir)) throw rootError('skills-contains-home', { path: skillsRoot, homeDir })
  for (const p of fixedInsideHome) {
    if (pathsOverlap(skillsRoot, p)) throw rootError('skills-overlaps-reserved', { path: skillsRoot, reserved: p })
  }
  if (pathsOverlap(memoryRoot, homeDir)) throw rootError('memory-overlaps-home', { path: memoryRoot, homeDir })
  if (pathsOverlap(memoryRoot, skillsRoot)) throw rootError('memory-overlaps-skills', { path: memoryRoot, skills: skillsRoot })
  for (const p of fixedInsideHome) {
    if (pathsOverlap(memoryRoot, p)) throw rootError('memory-overlaps-reserved', { path: memoryRoot, reserved: p })
  }
  if (pathsOverlap(memoryRoot, backupRoot) || pathsOverlap(skillsRoot, backupRoot)) {
    throw rootError('root-overlaps-backup', { backupRoot })
  }

  return {
    dshHome,
    homeDir,
    dbFile: join(homeDir, 'home.db'),
    lockAnchor: join(homeDir, 'home'),
    skillsRoot,
    memoryRoot,
    stageRoot,
    legacyRoot,
    backupRoot,
    migrationRoot,
  }
}

export function isInternalName(name: string): boolean {
  return (
    INTERNAL_PREFIXES.some((prefix) => name.startsWith(prefix)) ||
    name.includes(INTERNAL_TMP_PREFIX) ||
    name.includes(INTERNAL_TRASH_PREFIX)
  )
}

export function isLegacySidecarName(name: string): boolean {
  return (
    LEGACY_SIDECAR_NAMES.has(name) ||
    name.startsWith('.unit-') ||
    name.startsWith('.evolution-') // all internal/leftover evolution artifacts are never content
  )
}

export function isMarkerName(name: string): boolean {
  return MARKER_NAME_SET.has(name)
}

export function isArchiveMarkerName(name: string): boolean {
  return ARCHIVE_MARKER_SET.has(name)
}

function invalid(reason: string, detail: Record<string, unknown> = {}): EvolutionError {
  return new EvolutionError('PATH_INVALID', { reason, ...detail })
}

function validateSkillId(id: string, field = 'skillId'): string {
  if (typeof id !== 'string' || id.length === 0 || id.length > 128) throw invalid('skill-id', { field })
  if (id === '.' || id === '..' || id.includes('/') || id.includes('\\') || id.includes('\0') || id.includes(':')) {
    throw invalid('skill-id', { field })
  }
  if (isInternalName(id) || isLegacySidecarName(id) || isMarkerName(id) || isArchiveMarkerName(id)) {
    throw invalid('skill-id-reserved', { field })
  }
  // Control characters are never valid in a path segment.
  if (/[\u0000-\u001f\u007f]/.test(id)) throw invalid('skill-id-control', { field })
  return id
}

export function assertSkillId(id: string, field = 'skillId'): string {
  return validateSkillId(id, field)
}

function validateSegment(seg: string, field = 'path'): string {
  if (seg.length === 0 || seg === '.' || seg === '..') throw invalid('segment', { field })
  if (seg.includes('\\') || seg.includes('\0')) throw invalid('segment-char', { field, segment: seg })
  if (/[\u0000-\u001f\u007f]/.test(seg)) throw invalid('segment-control', { field, segment: seg })
  if (isInternalName(seg)) throw invalid('internal-temp', { field, segment: seg })
  return seg
}

function checkCommonSegment(seg: string, allowMarkers: boolean, allowArchiveMarkers: boolean): void {
  validateSegment(seg)
  if (isLegacySidecarName(seg)) throw invalid('legacy-sidecar', { segment: seg })
  if (isMarkerName(seg) && !allowMarkers) throw invalid('marker-name-misplaced', { segment: seg })
  if (isArchiveMarkerName(seg) && !allowArchiveMarkers) throw invalid('archive-marker-misplaced', { segment: seg })
}

/** Parse + validate a logical path; see 22 §3/24 §4 for the namespace mapping. */
export function parseLogicalPath(input: string): ParsedLogicalPath {
  if (typeof input !== 'string' || input.length === 0 || input.length > MAX_LOGICAL_PATH) {
    throw invalid('length', { length: typeof input === 'string' ? input.length : -1 })
  }
  if (input.includes('\\') || input.includes('\0') || input.startsWith('/') || input.endsWith('/') || input.includes('//')) {
    throw invalid('shape', { path: input })
  }
  const parts = input.split('/')
  if (parts.some((p) => p.length === 0 || p === '.' || p === '..')) throw invalid('segment-dot', { path: input })
  const prefix = parts[0]
  if (prefix === 'skills') {
    if (parts.length < 3) throw invalid('skills-shape', { path: input })
    const skillId = validateSkillId(parts[1]!)
    const rest = parts.slice(2)
    for (const seg of rest) checkCommonSegment(seg, false, false)
    if (rest.length === 1 && rest[0] === 'SKILL.md') {
      return { path: input, kind: 'skill', skillId, parts }
    }
    return { path: input, kind: 'support', skillId, parts }
  }
  if (prefix === 'markers') {
    if (parts.length !== 3 || !isMarkerName(parts[2]!)) throw invalid('markers-shape', { path: input })
    const skillId = validateSkillId(parts[1]!)
    return { path: input, kind: 'marker', skillId, parts }
  }
  if (prefix === 'archive') {
    if (parts.length < 3) throw invalid('archive-shape', { path: input })
    const dir = parts[1]!
    if (dir.length === 0 || dir === '.' || dir === '..' || dir.startsWith('.evolution-')) throw invalid('archive-dir', { path: input })
    if (isLegacySidecarName(parts[2]!) && !isArchiveMarkerName(parts[2]!)) throw invalid('legacy-sidecar', { segment: parts[2] })
    for (const seg of parts.slice(1)) {
      // archive marker files are allowed anywhere inside archive; other marker names are not.
      checkCommonSegment(seg, false, true)
    }
    return { path: input, kind: 'archive', parts }
  }
  if (prefix === 'memory') {
    if (parts.length < 2) throw invalid('memory-shape', { path: input })
    for (const seg of parts.slice(1)) {
      checkCommonSegment(seg, false, false)
      if (seg.endsWith('.bak') || seg.endsWith('.tmp')) throw invalid('memory-legacy-suffix', { segment: seg })
    }
    return { path: input, kind: 'memory', parts }
  }
  throw invalid('namespace', { path: input, prefix })
}

export function normalizeLogicalPath(input: string): string {
  return parseLogicalPath(input).path
}

export function logicalPathForSkill(skillId: string, rel: string): string {
  const id = validateSkillId(skillId)
  if (typeof rel !== 'string' || rel.length === 0 || rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) {
    throw invalid('skill-relative', { rel })
  }
  const segs = rel.split('/')
  for (const seg of segs) checkCommonSegment(seg, false, false)
  const logical = `skills/${id}/${segs.join('/')}`
  parseLogicalPath(logical)
  return logical
}

export function logicalPathForMarker(skillId: string, name: string): string {
  const id = validateSkillId(skillId)
  if (!isMarkerName(name)) throw invalid('marker-name', { name })
  return `markers/${id}/${name}`
}

export function logicalPathForMemory(rel: string): string {
  if (typeof rel !== 'string' || rel.length === 0 || rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) {
    throw invalid('memory-relative', { rel })
  }
  const segs = rel.split('/')
  for (const seg of segs) checkCommonSegment(seg, false, false)
  const logical = `memory/${segs.join('/')}`
  parseLogicalPath(logical)
  return logical
}

export function archiveDirName(logical: string): string | null {
  const parsed = parseLogicalPath(logical)
  return parsed.kind === 'archive' ? (parsed.parts[1] ?? null) : null
}

export function archiveSkillIdFromNameFile(text: string | null | undefined): string | null {
  if (typeof text !== 'string') return null
  const first = text.replace(/^\uFEFF/, '').split(/\r?\n/)[0]?.trim() ?? ''
  if (first.length === 0) return null
  try {
    return validateSkillId(first)
  } catch {
    return null
  }
}

/** Map a canonical logical path to its on-disk target; guarantees containment. */
export function materializeTarget(paths: HomePaths, logical: string): string {
  const parsed = parseLogicalPath(logical)
  let base: string
  let relParts: string[]
  if (parsed.kind === 'skill' || parsed.kind === 'support') {
    base = paths.skillsRoot
    relParts = parsed.parts.slice(1)
  } else if (parsed.kind === 'marker') {
    base = paths.skillsRoot
    // markers/<id>/<marker> -> <skillsRoot>/<id>/<marker>
    relParts = [parsed.parts[1]!, parsed.parts[2]!]
  } else if (parsed.kind === 'archive') {
    base = join(paths.skillsRoot, '.archive')
    relParts = parsed.parts.slice(1)
  } else {
    base = paths.memoryRoot
    relParts = parsed.parts.slice(1)
  }
  const target = resolve(base, ...relParts)
  if (!isWithin(base, target)) throw new EvolutionError('PATH_OUTSIDE_HOME', { logical, target })
  return target
}

/** Inverse mapping used by external discovery/sync; keeps all reserved/internal names out of content. */
export function classifyDiskPath(paths: HomePaths, diskPath: string): DiskClass {
  const abs = resolve(diskPath)
  const underSkills = isWithin(paths.skillsRoot, abs) && !isSamePath(paths.skillsRoot, abs)
  const underMemory = isWithin(paths.memoryRoot, abs) && !isSamePath(paths.memoryRoot, abs)
  if (!underSkills && !underMemory) return { type: 'unknown', reason: 'outside-roots' }

  if (underMemory) {
    const rel = relative(paths.memoryRoot, abs).split(sep).join('/')
    const parts = rel.split('/')
    if (parts.some((p) => isInternalName(p))) return { type: 'internal', reason: 'internal-name' }
    if (parts.some((p) => isLegacySidecarName(p) || p === '.git' || p === '.DS_Store' || p === 'Thumbs.db')) {
      return { type: 'legacy', reason: 'legacy-sidecar' }
    }
    const last = parts[parts.length - 1] ?? ''
    if (last.endsWith('.bak') || last.endsWith('.tmp')) return { type: 'legacy', reason: 'memory-backup-temp' }
    try {
      const logical = `memory/${parts.join('/')}`
      const parsed = parseLogicalPath(logical)
      return { type: 'logical', logical: parsed.path, kind: parsed.kind }
    } catch (e) {
      return { type: 'unknown', reason: e instanceof Error ? e.message : 'invalid-logical' }
    }
  }

  const rel = relative(paths.skillsRoot, abs).split(sep).join('/')
  const parts = rel.split('/')
  if (parts.some((p) => isInternalName(p))) return { type: 'internal', reason: 'internal-name' }
  const first = parts[0] ?? ''
  if (isLegacySidecarName(first)) return { type: 'legacy', reason: 'legacy-sidecar' }
  if (first === '.archive') {
    if (parts.length < 3) return { type: 'internal', reason: 'archive-dir-or-marker-incomplete' }
    const dir = parts[1]!
    if (dir === '.' || dir === '..' || dir.startsWith('.evolution-')) return { type: 'internal', reason: 'archive-dir' }
    const rest = parts.slice(2)
    if (rest.some((p) => isLegacySidecarName(p) && !isArchiveMarkerName(p))) return { type: 'legacy', reason: 'legacy-sidecar' }
    try {
      const logical = `archive/${[dir, ...rest].join('/')}`
      const parsed = parseLogicalPath(logical)
      return { type: 'logical', logical: parsed.path, kind: parsed.kind, archiveDir: dir }
    } catch (e) {
      return { type: 'unknown', reason: e instanceof Error ? e.message : 'invalid-logical' }
    }
  }
  if (parts.length < 2) return { type: 'unknown', reason: 'top-level-file-or-bare-dir' }
  const id = first
  const second = parts[1]!
  if (second === 'SKILL.md' && parts.length === 2) {
    try {
      const parsed = parseLogicalPath(`skills/${id}/SKILL.md`)
      return { type: 'logical', logical: parsed.path, kind: parsed.kind, skillId: parsed.skillId }
    } catch (e) {
      return { type: 'unknown', reason: e instanceof Error ? e.message : 'invalid-logical' }
    }
  }
  if (isMarkerName(second) && parts.length === 2) {
    try {
      const parsed = parseLogicalPath(`markers/${id}/${second}`)
      return { type: 'logical', logical: parsed.path, kind: parsed.kind, skillId: parsed.skillId }
    } catch (e) {
      return { type: 'unknown', reason: e instanceof Error ? e.message : 'invalid-logical' }
    }
  }
  // Any non-marker path under skills/<id>/ is support (known/unknown decided by the sync caller).
  try {
    const logical = `skills/${[id, ...parts.slice(1)].join('/')}`
    const parsed = parseLogicalPath(logical)
    return { type: 'logical', logical: parsed.path, kind: parsed.kind, skillId: parsed.skillId }
  } catch (e) {
    return { type: 'unknown', reason: e instanceof Error ? e.message : 'invalid-logical' }
  }
}

export function displayPathForError(diskPath: string): string {
  return diskPath.length > 240 ? `…${diskPath.slice(-237)}` : diskPath
}

/**
 * Symlink/junction escape guard for materialization/sync (P0 security): walk every component from
 * the logical root and refuse if any existing component (including the root) is a symlink, or if the
 * deepest existing path's realpath leaves the real root. Returns null when safe.
 */
export function symlinkEscapeReason(paths: Pick<HomePaths, 'skillsRoot' | 'memoryRoot'>, logical: string, target?: string): string | null {
  let diskTarget: string
  try {
    diskTarget = target ?? materializeTarget(paths, logical)
  } catch {
    return 'invalid-target'
  }
  const parsed = parseLogicalPath(logical)
  const root = parsed.kind === 'memory' ? paths.memoryRoot : paths.skillsRoot
  const rootAbs = resolve(root)
  const targetAbs = resolve(diskTarget)
  if (!isWithin(rootAbs, targetAbs)) return 'outside-root'
  const isLink = (p: string): 'link' | 'absent' | 'error' | 'ok' => {
    try {
      return lstatSync(p).isSymbolicLink() ? 'link' : 'ok'
    } catch (e) {
      const code = (e as NodeJS.ErrnoException)?.code
      return code === 'ENOENT' || code === 'ENOTDIR' ? 'absent' : 'error'
    }
  }
  const rootState = isLink(rootAbs)
  if (rootState === 'link') return 'root-symlink'
  if (rootState === 'error') return 'root-stat-failed'
  const rel = relative(rootAbs, targetAbs)
  let cur = rootAbs
  for (const seg of rel.split(sep).filter(Boolean)) {
    cur = join(cur, seg)
    const state = isLink(cur)
    if (state === 'link') return 'symlink-component'
    if (state === 'error') return 'stat-failed'
    if (state === 'absent') break
  }
  try {
    const rootReal = realpathSync(rootAbs)
    let probe = targetAbs
    for (;;) {
      try {
        const real = realpathSync(probe)
        return isWithin(rootReal, real) ? null : 'realpath-escape'
      } catch (e) {
        const code = (e as NodeJS.ErrnoException)?.code
        if (code !== 'ENOENT' && code !== 'ENOTDIR') return 'realpath-failed'
        const parent = dirname(probe)
        if (parent === probe) return null
        probe = parent
      }
    }
  } catch (e) {
    return (e as NodeJS.ErrnoException)?.code === 'ENOENT' ? null : 'root-realpath-failed'
  }
}
