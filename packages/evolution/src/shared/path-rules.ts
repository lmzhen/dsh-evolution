import { EvolutionError } from './error.ts'
import type { Entry, EntryAttrs, EntryKind } from './model.ts'

const MAX_LOGICAL_PATH = 1024
const MAX_SEGMENT = 255
const RESERVED_NAMES = new Set([
  '.pinned', '.hermes-managed', '.bundled', '.hub-installed',
  '.archive-name', '.archive-reason', '.evolution-tmp', '.evolution-trash',
])

function invalid(reason: string, detail: Record<string, unknown> = {}): never {
  throw new EvolutionError('PATH_INVALID', { reason, ...detail })
}

export function assertSkillId(id: string, field = 'skillId'): string {
  if (typeof id !== 'string' || id.length === 0 || id.length > 128) invalid('skill-id', { field })
  if (id === '.' || id === '..' || id.includes('/') || id.includes('\\') || id.includes('\0') || id.includes(':')) invalid('skill-id', { field })
  if (RESERVED_NAMES.has(id) || id.startsWith('.evolution-')) invalid('skill-id-reserved', { field })
  if (/[\u0000-\u001f\u007f]/.test(id)) invalid('skill-id-control', { field })
  return id
}

function assertSegment(segment: string, field = 'path'): string {
  if (segment.length === 0 || segment === '.' || segment === '..' || segment.length > MAX_SEGMENT) invalid('segment', { field })
  if (segment.includes('\\') || segment.includes('\0')) invalid('segment-char', { field })
  if (/[\u0000-\u001f\u007f]/.test(segment)) invalid('segment-control', { field })
  if (RESERVED_NAMES.has(segment) || segment.startsWith('.evolution-')) invalid('segment-reserved', { field, segment })
  return segment
}

export interface ParsedPath {
  readonly path: string
  readonly kind: EntryKind
  readonly skillId?: string
  readonly archiveId?: string
}

export function parseLogicalPath(input: string): ParsedPath {
  if (typeof input !== 'string' || input.length === 0 || input.length > MAX_LOGICAL_PATH) invalid('length', { length: typeof input === 'string' ? input.length : -1 })
  if (input.includes('\\') || input.includes('\0') || input.startsWith('/') || input.endsWith('/') || input.includes('//')) invalid('shape', { path: input })
  const parts = input.split('/')
  if (parts.length < 2) invalid('shape', { path: input })
  for (const part of parts) assertSegment(part)
  if (parts[0] === 'skills') {
    if (parts.length < 3) invalid('skills-shape', { path: input })
    const skillId = assertSkillId(parts[1]!)
    if (parts.length === 3 && parts[2] === 'SKILL.md') return { path: input, kind: 'skill-doc', skillId }
    return { path: input, kind: 'support', skillId }
  }
  if (parts[0] === 'archive') {
    if (parts.length < 3) invalid('archive-shape', { path: input })
    const archiveId = assertSkillId(parts[1]!, 'archiveId')
    if (parts.length === 3 && parts[2] === 'SKILL.md') return { path: input, kind: 'archive-doc', archiveId }
    return { path: input, kind: 'archive-support', archiveId }
  }
  if (parts[0] === 'memory') {
    if (parts.length !== 2 || (parts[1] !== 'MEMORY.md' && parts[1] !== 'USER.md')) invalid('memory-shape', { path: input })
    return { path: input, kind: 'memory' }
  }
  invalid('namespace', { path: input })
}

export function normalizeLogicalPath(input: string): string {
  return parseLogicalPath(input).path
}

export function skillPath(skillId: string, rel = 'SKILL.md'): string {
  const id = assertSkillId(skillId)
  if (typeof rel !== 'string' || rel.length === 0 || rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) invalid('skill-relative', { rel })
  for (const segment of rel.split('/')) assertSegment(segment)
  const path = `skills/${id}/${rel}`
  parseLogicalPath(path)
  return path
}

export function archivePathFor(skillId: string, rel = 'SKILL.md'): string {
  const id = assertSkillId(skillId)
  if (typeof rel !== 'string' || rel.length === 0 || rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) invalid('archive-relative', { rel })
  for (const segment of rel.split('/')) assertSegment(segment)
  const path = `archive/${id}/${rel}`
  parseLogicalPath(path)
  return path
}

export function memoryPath(target: 'memory' | 'user'): string {
  return target === 'memory' ? 'memory/MEMORY.md' : 'memory/USER.md'
}

export function kindForPath(path: string): EntryKind {
  return parseLogicalPath(path).kind
}

export function normalizeAttrs(input: EntryAttrs | undefined): EntryAttrs | undefined {
  if (input === undefined) return undefined
  const out: Record<string, unknown> = {}
  for (const key of ['pinned', 'bundled', 'hubInstalled', 'managed', 'protectedName'] as const) {
    if (input[key] === true) out[key] = true
  }
  if (typeof input.archivedAt === 'number' && Number.isFinite(input.archivedAt) && input.archivedAt >= 0) out.archivedAt = Math.trunc(input.archivedAt)
  if (typeof input.archiveReason === 'string' && input.archiveReason.trim() !== '') out.archiveReason = input.archiveReason
  if (typeof input.archiveName === 'string' && input.archiveName.trim() !== '') out.archiveName = input.archiveName
  return Object.keys(out).length === 0 ? undefined : (out as EntryAttrs)
}

export function attrsEqual(a: EntryAttrs | undefined, b: EntryAttrs | undefined): boolean {
  return JSON.stringify(normalizeAttrs(a) ?? {}) === JSON.stringify(normalizeAttrs(b) ?? {})
}

export function isProtectedEntry(entry: Entry | undefined): boolean {
  return entry?.attrs?.bundled === true || entry?.attrs?.hubInstalled === true
}
