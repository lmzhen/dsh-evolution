/**
 * Archive ops for merge sources (shared by the plan builder and the merge plan handler).
 *
 * Every archived source mirrors `skill.archive`: live SKILL.md + support files copied to
 * `archive/<dir>/...` with `path.skillId` pinned to the source id, `.archive-name` /
 * `.archive-reason` (and `.archive-markers` when markers exist) written in the same transaction,
 * and every live source path/marker deleted. The handler recomputes these ops from the current
 * projection and compares them with the plan ops path by path.
 */
import { sha256Hex } from '../../shared/content.ts'
import type { ContentOp, EventDraft, FileDiff } from '../../kernel/plan.ts'
import { skillPath } from '../policy/read-ledger.ts'
import { ARCHIVE_MARKERS_FILE, archiveMarkersContent, contentDiff, skillChanged, type DiffSide } from '../skills/plan-common.ts'
import type { ExpectedOp } from '../skills/write-shared.ts'
import type { MergeSkillSnapshot } from './authoring.ts'

export function mergeArchiveReason(target: string): string {
  return `Merged into ${target}`
}

function sideOf(text: string | null, hash: string): DiffSide {
  return text !== null ? { hash, text } : { hash, text: null }
}

interface ArchiveFileWrite {
  rest: string
  content: { kind: string; hash: string; text?: string; bytesBase64?: string }
  preview: DiffSide
  mode: number | undefined
}

function archiveWrites(source: MergeSkillSnapshot): ArchiveFileWrite[] {
  const writes: ArchiveFileWrite[] = [
    {
      rest: 'SKILL.md',
      content: { kind: 'archive', hash: source.hash, text: source.content },
      preview: { hash: source.hash, text: source.content },
      mode: undefined,
    },
  ]
  const supportPaths = [...source.support.map((file) => file.path), ...source.binarySupport.map((file) => file.path)].sort()
  for (const rel of supportPaths) {
    const text = source.support.find((file) => file.path === rel)
    if (text !== undefined) {
      writes.push({
        rest: rel,
        content: { kind: 'archive', hash: text.hash, text: text.content },
        preview: { hash: text.hash, text: text.content },
        mode: undefined,
      })
      continue
    }
    const binary = source.binarySupport.find((file) => file.path === rel)
    if (binary !== undefined) {
      writes.push({
        rest: rel,
        content: { kind: 'archive', hash: binary.hash, bytesBase64: binary.bytesBase64 },
        preview: sideOf(null, binary.hash),
        mode: undefined,
      })
    }
  }
  return writes
}

export interface ArchiveSourceOps {
  ops: ContentOp[]
  preview: FileDiff[]
  events: EventDraft[]
  /** Expected ops for the handler's `compareDerivedOps` check. */
  expected: ExpectedOp[]
  /** `archive/<dir>/...` write paths added by this source (preview/audit). */
  archivePaths: string[]
}

/**
 * Build the archive writes + live deletes + events for one source.
 * @param source - current snapshot of the source skill.
 * @param target - merge target name (recorded in `.archive-reason`).
 * @param archiveDir - allocated archive directory name (validated by caller/allocator).
 * @param archivedAt - clock used in `.archive-reason`.
 */
export function archiveOpsFor(source: MergeSkillSnapshot, target: string, archiveDir: string, archivedAt: number): ArchiveSourceOps {
  const prefix = `archive/${archiveDir}/`
  const ops: ContentOp[] = []
  const preview: FileDiff[] = []
  const expected: ExpectedOp[] = []
  const archivePaths: string[] = []
  const addWrite = (path: string, content: { kind: string; hash: string; text?: string; bytesBase64?: string }, mode?: number): void => {
    ops.push({
      op: 'write',
      path,
      pathKind: 'archive',
      skillId: source.name,
      content,
      expectedBefore: null,
      ...(mode === undefined ? {} : { mode }),
    })
    preview.push(contentDiff(path, null, content.text !== undefined ? sideOf(content.text, content.hash) : sideOf(null, content.hash)))
    expected.push({ op: 'write', path, content, skillId: source.name, ...(mode === undefined ? {} : { mode }) })
    archivePaths.push(path)
  }
  for (const write of archiveWrites(source)) addWrite(`${prefix}${write.rest}`, write.content, write.mode)
  const nameText = `${source.name}\n`
  addWrite(`${prefix}.archive-name`, { kind: 'archive', hash: sha256Hex(nameText), text: nameText })
  const reasonText = `${new Date(archivedAt).toISOString()}: ${mergeArchiveReason(target)}\n`
  addWrite(`${prefix}.archive-reason`, { kind: 'archive', hash: sha256Hex(reasonText), text: reasonText })
  if (source.markers.length > 0) {
    const markersText = archiveMarkersContent(source.markers.map((marker) => marker.name))
    addWrite(`${prefix}${ARCHIVE_MARKERS_FILE}`, { kind: 'archive', hash: sha256Hex(markersText), text: markersText })
  }
  const addDelete = (path: string, pathKind: 'skill' | 'support' | 'marker', hash: string, before: DiffSide): void => {
    ops.push({ op: 'delete', path, pathKind, skillId: source.name, expectedBefore: hash })
    expected.push({ op: 'delete', path, skillId: source.name })
    preview.push(contentDiff(path, before, null))
  }
  const skillPathName = skillPath(source.name)
  addDelete(skillPathName, 'skill', source.hash, { hash: source.hash, text: source.content })
  for (const file of source.support) addDelete(`skills/${source.name}/${file.path}`, 'support', file.hash, { hash: file.hash, text: file.content })
  for (const file of source.binarySupport) addDelete(`skills/${source.name}/${file.path}`, 'support', file.hash, sideOf(null, file.hash))
  for (const marker of source.markers) {
    ops.push({ op: 'delete', path: marker.path, pathKind: 'marker', skillId: source.name, expectedBefore: marker.hash })
    expected.push({ op: 'delete', path: marker.path, skillId: source.name })
    preview.push(contentDiff(marker.path, sideOf('', marker.hash), null))
  }
  return {
    ops,
    preview,
    events: [skillChanged('archived', source.name, skillPathName, source.hash)],
    expected,
    archivePaths,
  }
}

/** Map planned content ops to `ExpectedOp` (for target/support writes verified by the handler). */
export function expectedOpsFromContents(ops: readonly ContentOp[]): ExpectedOp[] {
  return ops.map((op): ExpectedOp => {
    if (op.op === 'write') {
      // exactOptionalPropertyTypes: branch so `bytesBase64` is never attached as `undefined`.
      const content: { kind: string; text?: string; bytesBase64?: string } = op.content.text !== undefined
        ? { kind: op.content.kind, text: op.content.text }
        : { kind: op.content.kind, ...(op.content.bytesBase64 === undefined ? {} : { bytesBase64: op.content.bytesBase64 }) }
      return {
        op: 'write',
        path: op.path,
        content,
        ...(op.skillId === undefined ? {} : { skillId: op.skillId }),
        ...(op.mode === undefined ? {} : { mode: op.mode }),
      }
    }
    return { op: 'delete', path: op.path, ...(op.skillId === undefined ? {} : { skillId: op.skillId }), ...(op.mode === undefined ? {} : { mode: op.mode }) }
  })
}

/** Validate an allocated archive directory name against its source id (allocator pattern). */
export function isArchiveDirFor(source: string, dir: string): boolean {
  if (dir === source) return true
  if (dir.length > 160) return false
  return new RegExp(`^${source.replace(/[-]/g, '\\-')}-\\d{14}(-\\d+)?$`).test(dir)
}
