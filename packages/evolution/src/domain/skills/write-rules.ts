/**
 * WritePolicy rules for the derived-op kinds: `skill.archive`,
 * `skill.restoreFromArchive` and `skill.extract` (28 §3.3/§4.3-4.4/§5.2).
 *
 * These rules recompute the ops the plan's meta implies for the current state and
 * compare them path by path: baselines must equal the current hash (`STALE`),
 * content/set drift is `PLAN_INVALID` at plan time and `STALE` when replaying a
 * stored proposal. The extract rule also runs the pure CS-11 anchor/apply gate
 * (`applyExtractPlan`) so a target support changed after plan time reports
 * `STALE{reason:'support-changed'}` (mapped to `SUPPORT_CHANGED` by the service).
 *
 * Split out of `write-policy.ts` only to keep every file under the
 * 600-line budget; imported exclusively by that module's rule table.
 */
import { contentRowBytesBase64, sha256Hex } from '../../shared/content.ts'
import { EvolutionError } from '../../shared/errors.ts'
import type { PathRecord } from '../../kernel/read.ts'
import { readProtection } from '../policy/protection.ts'
import { archiveResource, skillPath, supportPath } from '../policy/read-ledger.ts'
import { applyExtractPlan, type ExtractPlanDraft } from './extract-plan.ts'
import { isMarkerName, isSkillName, validateSupportPath } from './skill-identity.ts'
import { ARCHIVE_MARKERS_FILE, archiveMarkersContent, parseArchiveMarkers } from './plan-common.ts'
import { skillMdOnDisk } from './skill-doc.ts'
import {
  assertSkillWriteContent,
  assertSupportWriteContent,
  compareDerivedOps,
  contentFor,
  currentContent,
  currentHash,
  evidenceCheck,
  planInvalid,
  requireSkillChanged,
  skillInputFor,
  staleError,
  supportInputFor,
  verifyInputs,
  verifyProtection,
  type ExpectedInput,
  type ExpectedOp,
  type WriteValidation,
} from './write-shared.ts'

const HASH_RE = /^[0-9a-f]{64}$/

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/* ------------------------------------------------------------------ */
/* skill.archive                                                       */
/* ------------------------------------------------------------------ */

interface ArchiveMeta {
  skillId: string
  archiveDir: string
  archivedAt: number
  reason: string
  absorbedInto?: string | undefined
  allowBundled?: boolean | undefined
}

function archiveMetaOf(v: WriteValidation): ArchiveMeta {
  const raw = v.plan.meta?.archive
  if (!isPlainObject(raw)) throw planInvalid('archive-meta')
  const skillId = raw.skillId
  if (typeof skillId !== 'string' || !isSkillName(skillId)) throw planInvalid('archive-skill-id')
  const archiveDir = raw.archiveDir
  const dirOk = typeof archiveDir === 'string' && archiveDir.length <= 160
    && (archiveDir === skillId || new RegExp(`^${skillId}-\\d{14}(-\\d+)?$`).test(archiveDir))
  if (!dirOk) throw planInvalid('archive-dir', { archiveDir })
  const archivedAt = raw.archivedAt
  if (typeof archivedAt !== 'number' || !Number.isFinite(archivedAt)) throw planInvalid('archive-time')
  const reason = raw.reason
  if (typeof reason !== 'string' || reason.trim() === '' || reason.length > 200 || /[\r\n]/.test(reason)) throw planInvalid('archive-reason')
  const absorbedInto = raw.absorbedInto
  if (absorbedInto !== undefined && (typeof absorbedInto !== 'string' || !isSkillName(absorbedInto))) throw planInvalid('archive-absorbed-into')
  const allowBundled = raw.allowBundled
  if (allowBundled !== undefined && typeof allowBundled !== 'boolean') throw planInvalid('archive-allow-bundled')
  return {
    skillId,
    archiveDir: archiveDir as string,
    archivedAt,
    reason,
    ...(absorbedInto === undefined ? {} : { absorbedInto }),
    ...(allowBundled === undefined ? {} : { allowBundled }),
  }
}

/**
 * Archive rule: every live skill/support file is copied to `archive/<dir>/...`
 * with `schema.skillId = original id`, `.archive-name` / `.archive-reason` (and
 * `.archive-markers` when markers exist) are written in the same tx, and every
 * live skill/support/marker path is deleted. Missing pieces or extra ops are
 * rejected; an occupied archive dir or changed source is `STALE`.
 */
export function validateArchivePlan(v: WriteValidation): void {
  const meta = archiveMetaOf(v)
  const id = meta.skillId
  const skillPrefix = `skills/${id}/`
  const rows = v.reader.listPaths({ prefix: skillPrefix })
  const skillRow = rows.find((row) => row.path === skillPath(id))
  if (skillRow === undefined || skillRow.contentHash === null) {
    if (v.phase === 'apply') throw staleError('skill-missing', { skillId: id })
    throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id })
  }
  const skillHash = skillRow.contentHash
  const supportRows = rows
    .filter((row) => row.kind === 'support' && row.path !== skillPath(id))
    .sort((a, b) => a.path.localeCompare(b.path))
  const markerRows = v.reader.listPaths({ prefix: `markers/${id}/`, kind: 'marker' })
  const markers = markerRows.map((row) => row.path.slice(`markers/${id}/`.length)).filter((name) => isMarkerName(name))
  if (meta.absorbedInto !== undefined) {
    if (meta.absorbedInto === id) throw planInvalid('absorbed-into-self', { skillId: id })
    if (currentHash(v.reader, skillPath(meta.absorbedInto)) === null) {
      if (v.phase === 'apply') throw staleError('absorbed-target-missing', { skillId: meta.absorbedInto })
      throw new EvolutionError('SKILL_NOT_FOUND', { skillId: meta.absorbedInto, reason: 'absorbed-into-missing' })
    }
  }
  evidenceCheck(v, `skill:${id}`, skillHash, skillHash, 'archive')
  verifyProtection(v, id, 'archive', meta.allowBundled === true)
  const liveFiles = [skillRow, ...supportRows]
  const dirPrefix = `archive/${meta.archiveDir}/`
  const expected: ExpectedOp[] = []
  for (const row of liveFiles) {
    const content = contentFor(v.reader, row.contentHash as string)
    const rest = row.path === skillPath(id) ? 'SKILL.md' : row.path.slice(skillPrefix.length)
    expected.push({
      op: 'write',
      path: `${dirPrefix}${rest}`,
      content: { kind: 'archive', ...(content.text !== null ? { text: content.text } : { bytesBase64: contentRowBytesBase64(content) }) },
      skillId: id,
      mode: row.mode,
    })
  }
  const iso = new Date(meta.archivedAt).toISOString()
  expected.push({ op: 'write', path: `${dirPrefix}.archive-name`, content: { kind: 'archive', text: `${id}\n` }, skillId: id })
  expected.push({ op: 'write', path: `${dirPrefix}.archive-reason`, content: { kind: 'archive', text: `${iso}: ${meta.reason}\n` }, skillId: id })
  if (markers.length > 0) {
    expected.push({ op: 'write', path: `${dirPrefix}${ARCHIVE_MARKERS_FILE}`, content: { kind: 'archive', text: archiveMarkersContent(markers) }, skillId: id })
  }
  for (const row of liveFiles) expected.push({ op: 'delete', path: row.path })
  for (const row of markerRows) expected.push({ op: 'delete', path: row.path })
  compareDerivedOps(v, expected, 'archive-state-changed')
  const expectedInputs: ExpectedInput[] = [{ resource: `skill:${id}`, hash: skillHash, paths: [skillPath(id)] }]
  for (const row of supportRows) expectedInputs.push(supportInputFor(v.reader, id, row.path.slice(skillPrefix.length)))
  verifyInputs(v, expectedInputs)
  requireSkillChanged(v, id, ['archived'], { path: skillPath(id), hash: skillHash })
}

/* ------------------------------------------------------------------ */
/* skill.restoreFromArchive                                            */
/* ------------------------------------------------------------------ */

function restoreMetaOf(v: WriteValidation): { skillId: string; archiveDir: string } {
  const raw = v.plan.meta?.restore
  if (!isPlainObject(raw)) throw planInvalid('restore-meta')
  const skillId = raw.skillId
  if (typeof skillId !== 'string' || !isSkillName(skillId)) throw planInvalid('restore-skill-id')
  const archiveDir = raw.archiveDir
  if (typeof archiveDir !== 'string' || archiveDir.length === 0 || archiveDir.length > 160
    || archiveDir === '.' || archiveDir === '..' || archiveDir.includes('/') || archiveDir.includes('\\')) throw planInvalid('restore-archive-dir')
  return { skillId, archiveDir }
}

function archiveMissing(v: WriteValidation, id: string, archiveDir: string, reason?: string): never {
  if (v.phase === 'apply') throw staleError('archive-missing', { skillId: id, archiveDir })
  throw new EvolutionError('ARCHIVE_MISSING', { skillId: id, archiveDir, ...(reason === undefined ? {} : { reason }) })
}

/**
 * Un-archive rule (28 §4.4): exact archive group by `archive/<dir>/**`, target
 * paths absent, archived files copied back to `skills/<id>/...`, archived markers
 * rebuilt from `.archive-markers`, archive metadata dropped (never copied into the
 * skill), all archive paths deleted. Ops are recomputed from current state.
 */
export function validateRestorePlan(v: WriteValidation): void {
  const { skillId: id, archiveDir } = restoreMetaOf(v)
  const dirPrefix = `archive/${archiveDir}/`
  const rows = v.reader.listPaths({ prefix: dirPrefix, kind: 'archive' })
  if (rows.length === 0) archiveMissing(v, id, archiveDir)
  if (rows.some((row) => row.skillId !== id)) archiveMissing(v, id, archiveDir, 'identity')
  const skillRow = rows.find((row) => row.path === `${dirPrefix}SKILL.md`)
  if (skillRow === undefined || skillRow.contentHash === null) archiveMissing(v, id, archiveDir, 'skill-md')
  const skillContent = contentFor(v.reader, skillRow.contentHash)
  if (skillContent.text === null) archiveMissing(v, id, archiveDir, 'skill-md-binary')
  const skillText = skillContent.text
  if (v.reader.listPaths({ prefix: `skills/${id}/` }).length > 0 || v.reader.listPaths({ prefix: `markers/${id}/`, kind: 'marker' }).length > 0) {
    if (v.phase === 'apply') throw staleError('restore-target-exists', { skillId: id })
    throw new EvolutionError('SKILL_ALREADY_EXISTS', { skillId: id })
  }
  if (v.reader.listPaths({ kind: 'skill' }).some((row) => row.skillId !== null && row.skillId.toLowerCase() === id.toLowerCase())) {
    if (v.phase === 'apply') throw staleError('restore-target-exists', { skillId: id })
    throw new EvolutionError('SKILL_ALREADY_EXISTS', { skillId: id })
  }
  if (!readProtection(v.reader, id).known) throw new EvolutionError('PROTECTED', { skillId: id, reason: 'unknown', action: 'write' })
  const markersRow = rows.find((row) => row.path === `${dirPrefix}${ARCHIVE_MARKERS_FILE}`)
  let markers: string[] = []
  if (markersRow !== undefined && markersRow.contentHash !== null) markers = parseArchiveMarkers(contentFor(v.reader, markersRow.contentHash).text)
  const metaPaths = new Set([`${dirPrefix}.archive-name`, `${dirPrefix}.archive-reason`, `${dirPrefix}${ARCHIVE_MARKERS_FILE}`])
  const expected: ExpectedOp[] = [{ op: 'write', path: skillPath(id), content: { kind: 'skill', text: skillText } }]
  for (const row of rows) {
    if (row.path === `${dirPrefix}SKILL.md` || metaPaths.has(row.path)) continue
    const rel = row.path.slice(dirPrefix.length)
    if (validateSupportPath(rel) !== null) throw planInvalid('archive-support-path', { path: rel })
    const content = contentFor(v.reader, row.contentHash as string)
    expected.push({
      op: 'write',
      path: supportPath(id, rel),
      content: content.text !== null ? { kind: 'support', text: content.text } : { kind: 'support', bytesBase64: contentRowBytesBase64(content) },
    })
  }
  for (const marker of markers) expected.push({ op: 'write', path: `markers/${id}/${marker}`, content: { kind: 'marker', text: '' } })
  for (const row of rows) expected.push({ op: 'delete', path: row.path, skillId: id })
  compareDerivedOps(v, expected, 'archive-changed')
  const archivePaths = rows.map((row: PathRecord) => row.path).sort()
  verifyInputs(v, [{ resource: archiveResource(archiveDir), hash: skillRow.contentHash, paths: archivePaths }])
  requireSkillChanged(v, id, ['restored'], { path: skillPath(id), hash: skillRow.contentHash })
}

/* ------------------------------------------------------------------ */
/* skill.extract                                                       */
/* ------------------------------------------------------------------ */

interface ExtractMove { from: string; to: string }
interface ExtractExternalMove { from: string; to: string; content: string }

function extractDraftOf(v: WriteValidation): ExtractPlanDraft {
  const raw = v.plan.meta?.extract
  if (!isPlainObject(raw)) throw planInvalid('extract-meta')
  const source = raw.source
  const target = isPlainObject(raw.target) ? raw.target.name : undefined
  if (typeof source !== 'string' || !isSkillName(source) || typeof target !== 'string' || !isSkillName(target) || source === target) throw planInvalid('extract-identity')
  if (raw.outcome !== 'extract' && raw.outcome !== 'mixed') throw planInvalid('extract-outcome')
  if (typeof raw.residual !== 'string' || !Array.isArray(raw.parts) || raw.parts.length === 0 || raw.parts.length > 32) throw planInvalid('extract-parts')
  for (const part of raw.parts) if (!isPlainObject(part) || typeof part.heading !== 'string' || typeof part.movedText !== 'string') throw planInvalid('extract-parts')
  const support = raw.support
  if (!isPlainObject(support) || !Array.isArray(support.exclusive) || !Array.isArray(support.shared) || !Array.isArray(support.external)) throw planInvalid('extract-support')
  for (const move of support.exclusive) {
    if (!isPlainObject(move) || typeof move.from !== 'string' || typeof move.to !== 'string' || validateSupportPath(move.from) !== null || validateSupportPath(move.to) !== null) throw planInvalid('extract-support')
  }
  for (const move of support.shared) {
    if (!isPlainObject(move) || typeof move.from !== 'string' || typeof move.to !== 'string' || validateSupportPath(move.from) !== null || validateSupportPath(move.to) !== null) throw planInvalid('extract-support')
  }
  for (const move of support.external) {
    if (!isPlainObject(move) || typeof move.from !== 'string' || typeof move.to !== 'string' || typeof move.content !== 'string' || validateSupportPath(move.to) !== null) throw planInvalid('extract-support')
  }
  if (!Array.isArray(raw.targetSupportAnchors)) throw planInvalid('extract-anchors')
  for (const anchor of raw.targetSupportAnchors) {
    if (!isPlainObject(anchor) || typeof anchor.from !== 'string' || typeof anchor.to !== 'string' || validateSupportPath(anchor.to) !== null) throw planInvalid('extract-anchors')
    if (anchor.expectedHash !== null && !(typeof anchor.expectedHash === 'string' && HASH_RE.test(anchor.expectedHash))) throw planInvalid('extract-anchors')
  }
  const anchors = raw.documentAnchors
  if (!isPlainObject(anchors) || typeof anchors.sourceMdSha256 !== 'string' || !HASH_RE.test(anchors.sourceMdSha256)
    || typeof anchors.targetMdSha256 !== 'string' || !HASH_RE.test(anchors.targetMdSha256)) throw planInvalid('extract-anchors')
  return raw as unknown as ExtractPlanDraft
}

/**
 * Extract rule (28 §3.3, DCR-G1b-04/09/10): source evidence for model actors,
 * target/source anchors and target-support baselines re-checked through
 * `applyExtractPlan` (CS-11), then the projected ops recomputed from current
 * content and compared; target support baselines are carried by
 * `meta.extract.targetSupportAnchors` + `expectedBefore` (absent targets are never
 * placed in `inputs`, whose hash must be non-null for support resources).
 */
export function validateExtractPlan(v: WriteValidation): void {
  const draft = extractDraftOf(v)
  const source = draft.source
  const target = draft.target.name
  const sourcePath = skillPath(source)
  const targetPath = skillPath(target)
  const src = currentContent(v.reader, sourcePath)
  if (src.hash === null || src.text === null) {
    if (v.phase === 'apply') throw staleError('source-missing', { skillId: source })
    throw new EvolutionError('SKILL_NOT_FOUND', { skillId: source })
  }
  const tgt = currentContent(v.reader, targetPath)
  if (tgt.hash === null || tgt.text === null) {
    if (v.phase === 'apply') throw staleError('target-missing', { skillId: target })
    throw new EvolutionError('EXTRACT_TARGET_MISSING', { skillId: target })
  }
  evidenceCheck(v, `skill:${source}`, src.hash, draft.documentAnchors.sourceMdSha256, 'extract')
  const targetSupportNow: Record<string, string | null> = {}
  for (const anchor of draft.targetSupportAnchors) {
    targetSupportNow[anchor.to] = currentContent(v.reader, supportPath(target, anchor.to)).text
  }
  const applied = applyExtractPlan({ plan: draft, sourceMd: src.text, targetMd: tgt.text, targetSupportNow })
  if (!applied.ok) {
    if (applied.code === 'SUPPORT_CHANGED') throw new EvolutionError('STALE', { reason: 'support-changed', ...applied.params }, applied.message)
    if (applied.code === 'STALE') throw staleError(applied.reason, applied.params)
    throw planInvalid('extract-projection', { code: applied.code, message: applied.message })
  }
  const sourceAfter = skillMdOnDisk(applied.sourceAfter)
  const targetAfter = skillMdOnDisk(applied.targetAfter)
  const exclusive = draft.support.exclusive as ExtractMove[]
  const shared = draft.support.shared as ExtractMove[]
  const external = draft.support.external as ExtractExternalMove[]
  const targetTexts = new Map<string, string>()
  for (const move of [...exclusive, ...shared]) {
    const cur = currentContent(v.reader, supportPath(source, move.from))
    if (cur.text === null) {
      if (v.phase === 'apply') throw staleError('source-support-missing', { path: supportPath(source, move.from) })
      throw new EvolutionError('SKILL_NOT_FOUND', { skillId: source, path: move.from })
    }
    targetTexts.set(move.to, cur.text)
  }
  for (const file of external) targetTexts.set(file.to, file.content)
  const expected: ExpectedOp[] = []
  for (const anchor of draft.targetSupportAnchors) {
    const text = targetTexts.get(anchor.to)
    if (text === undefined) throw planInvalid('extract-supports', { to: anchor.to })
    expected.push({ op: 'write', path: supportPath(target, anchor.to), content: { kind: 'support', text } })
  }
  expected.push({ op: 'write', path: targetPath, content: { kind: 'skill', text: targetAfter } })
  for (const move of exclusive) expected.push({ op: 'delete', path: supportPath(source, move.from) })
  expected.push({ op: 'write', path: sourcePath, content: { kind: 'skill', text: sourceAfter } })
  compareDerivedOps(v, expected, 'extract-state-changed')
  const expectedInputs: ExpectedInput[] = [skillInputFor(v.reader, source), skillInputFor(v.reader, target)]
  for (const move of [...exclusive, ...shared]) expectedInputs.push(supportInputFor(v.reader, source, move.from))
  for (const anchor of draft.targetSupportAnchors) {
    if (anchor.expectedHash !== null) expectedInputs.push(supportInputFor(v.reader, target, anchor.to))
  }
  verifyInputs(v, expectedInputs)
  verifyProtection(v, source, 'write')
  verifyProtection(v, target, 'extractTarget')
  assertSkillWriteContent(
    v,
    { op: 'write', path: targetPath, pathKind: 'skill', skillId: target, content: { hash: sha256Hex(targetAfter), kind: 'skill', text: targetAfter }, expectedBefore: tgt.hash },
    target,
    tgt,
  )
  assertSkillWriteContent(
    v,
    { op: 'write', path: sourcePath, pathKind: 'skill', skillId: source, content: { hash: sha256Hex(sourceAfter), kind: 'skill', text: sourceAfter }, expectedBefore: src.hash },
    source,
    src,
  )
  for (const anchor of draft.targetSupportAnchors) {
    const text = targetTexts.get(anchor.to) as string
    assertSupportWriteContent(
      v,
      { op: 'write', path: supportPath(target, anchor.to), pathKind: 'support', content: { hash: sha256Hex(text), kind: 'support', text }, expectedBefore: anchor.expectedHash },
      target,
      anchor.to,
      currentContent(v.reader, supportPath(target, anchor.to)),
    )
  }
  requireSkillChanged(v, target, ['updated'], { path: targetPath, hash: sha256Hex(targetAfter) })
  requireSkillChanged(v, source, ['updated'], { path: sourcePath, hash: sha256Hex(sourceAfter) })
}
