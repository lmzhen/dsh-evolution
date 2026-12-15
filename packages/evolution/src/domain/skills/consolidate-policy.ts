/**
 * `skill.consolidate` — the single-TxPlan umbrella consolidation rule (28 §3.5/§3.7;
 * DCR-G3-1: the kind 28 planned but G1b did not register). One WritePolicy validator
 * + one shared builder for the plan pieces, so the curator's plan builder and the
 * apply/decide recomputation can never drift: both read the same DB snapshot, call
 * the same `planConsolidate`, and derive the same ops/inputs/events/preview.
 *
 * The plan carries the fixed archive dirs / reference-rewrite policy / plan-time ISO
 * stamp in `meta.consolidate` and nothing else content-bearing; the validator
 * recomputes everything from CURRENT state (ops baselines → STALE, content/set drift
 * → PLAN_INVALID at plan time / STALE on decide replay). Sources are archived in
 * the same transaction as the target writes (atomic; undo is the tx inverse).
 */
import { contentRowBytesBase64, sha256Hex } from '../../shared/content.ts'
import { EvolutionError } from '../../shared/errors.ts'
import type { ContentOp, EventDraft, FileDiff, InputRef } from '../../kernel/plan.ts'
import type { HomeReader, PathRecord } from '../../kernel/read.ts'
import { skillPath, skillResource, supportPath, supportResource } from '../policy/read-ledger.ts'
import { planConsolidate, type ConsolidateArchive, type ConsolidateMode, type ConsolidatePlan, type PlanConsolidateInput, type ReferenceRewritePolicy } from './consolidate-plan.ts'
import { isMarkerName, isSkillName, SUPPORT_DIRS, supportListing } from './skill-identity.ts'
import { skillMdOnDisk } from './skill-doc.ts'
import { ARCHIVE_MARKERS_FILE, archiveMarkersContent, contentDiff, skillChanged, type DiffSide } from './plan-common.ts'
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
  staleError,
  verifyInputs,
  verifyProtection,
  type ExpectedInput,
  type ExpectedOp,
  type WriteValidation,
} from './write-shared.ts'

export const CONSOLIDATE_KIND = 'skill.consolidate'
export const MAX_CONSOLIDATE_SOURCES = 32
const ARCHIVE_STAMP_RE = /^\d{14}(?:-\d+)?$/

/** `<id>` or `<id>-<YYYYMMDDhhmmss>` / `<id>-<stamp>-<n>` (old `archiveDirectoryFor` shape). */
function validArchiveDir(source: string, archiveDir: string): boolean {
  if (archiveDir === source) return true
  if (!archiveDir.startsWith(`${source}-`)) return false
  return ARCHIVE_STAMP_RE.test(archiveDir.slice(source.length + 1))
}

/** Fixed, content-free plan parameters carried in `meta.consolidate`. */
export interface ConsolidateMeta {
  target: string
  sources: Array<{ source: string; archiveDir: string }>
  mode: ConsolidateMode
  at: string
  referenceRewrite: ReferenceRewritePolicy
  allowBundled?: boolean
}

/** Plan-builder input: archive dirs are optional and resolved by the plan (then fixed into `ConsolidateMeta`). */
export interface ConsolidateMetaInput {
  target: string
  sources: Array<{ source: string; archiveDir?: string | undefined }>
  mode: ConsolidateMode
  at: string
  referenceRewrite: ReferenceRewritePolicy
  allowBundled?: boolean
}

/** One source/target snapshot read from DB (SKILL.md text + one-level support listing + support texts). */
interface SkillSeed {
  markdown: string
  listing: string[]
  /** Listed support files whose text is readable (binary/unreadable listed files stay omitted → fail-closed). */
  support: Record<string, string>
  rows: PathRecord[]
}

export interface BuiltConsolidate {
  plan: ConsolidatePlan
  targetMarkdown: string
  ops: ContentOp[]
  inputs: InputRef[]
  events: EventDraft[]
  preview: FileDiff[]
  targetHash: string
  sourceHashes: Map<string, string>
}

export type ConsolidateBuild = { ok: true; value: BuiltConsolidate } | { ok: false; code: string; message: string }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Parse + shape-check `meta.consolidate` (plan-time fixed parameters only). */
export function consolidateMetaOf(v: WriteValidation): ConsolidateMeta {
  const raw = v.plan.meta?.consolidate
  if (!isPlainObject(raw)) throw planInvalid('consolidate-meta')
  const target = raw.target
  if (typeof target !== 'string' || !isSkillName(target)) throw planInvalid('consolidate-target')
  const mode = raw.mode
  if (mode !== 'append' && mode !== 'reference') throw planInvalid('consolidate-mode')
  const at = raw.at
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) throw planInvalid('consolidate-at')
  const referenceRewrite = raw.referenceRewrite
  if (referenceRewrite !== 'off' && referenceRewrite !== 'plan' && referenceRewrite !== 'apply') throw planInvalid('consolidate-reference-rewrite')
  const allowBundled = raw.allowBundled
  if (allowBundled !== undefined && typeof allowBundled !== 'boolean') throw planInvalid('consolidate-allow-bundled')
  const sourcesRaw = raw.sources
  if (!Array.isArray(sourcesRaw) || sourcesRaw.length === 0 || sourcesRaw.length > MAX_CONSOLIDATE_SOURCES) throw planInvalid('consolidate-sources')
  const sources: Array<{ source: string; archiveDir: string }> = []
  const dirs = new Set<string>()
  for (const item of sourcesRaw) {
    if (!isPlainObject(item) || typeof item.source !== 'string' || !isSkillName(item.source)) throw planInvalid('consolidate-source')
    if (item.source === target) throw planInvalid('consolidate-self', { source: item.source })
    if (sources.some((entry) => entry.source === item.source)) throw planInvalid('consolidate-duplicate-source', { source: item.source })
    const archiveDir = item.archiveDir
    if (typeof archiveDir !== 'string' || archiveDir.length === 0 || archiveDir.length > 160) throw planInvalid('consolidate-archive-dir')
    if (!validArchiveDir(item.source, archiveDir) || dirs.has(archiveDir)) throw planInvalid('consolidate-archive-dir', { archiveDir })
    dirs.add(archiveDir)
    sources.push({ source: item.source, archiveDir })
  }
  return {
    target,
    sources,
    mode,
    at,
    referenceRewrite,
    ...(allowBundled === undefined ? {} : { allowBundled }),
  }
}

/** One-level support listing entries from live DB rows (same projection as SkillService.listSupportFiles). */
function listingOf(rows: readonly PathRecord[], skillId: string): string[] {
  const prefix = `skills/${skillId}/`
  const entries: string[] = []
  for (const row of rows) {
    if (row.kind !== 'support') continue
    const rel = row.path.slice(prefix.length)
    const parts = rel.split('/')
    const dir = parts[0] ?? ''
    if (!(SUPPORT_DIRS as readonly string[]).includes(dir) || parts.length < 2) continue
    entries.push(parts.length === 2 ? rel : `${dir}/${parts[1] ?? ''}`)
  }
  return entries
}

/** Read target/source documents + support bytes from DB; null when the skill's SKILL.md is missing/unreadable. */
function seedOf(reader: HomeReader, name: string): SkillSeed | null {
  const skillRow = reader.getPath(skillPath(name))
  if (skillRow === null || skillRow.deleted || skillRow.contentHash === null) return null
  const skillContent = reader.getContent(skillRow.contentHash)
  if (skillContent === null || skillContent.text === null) return null
  const rows = reader.listPaths({ prefix: `skills/${name}/` })
  const entries = listingOf(rows, name)
  const files = supportListing(entries)
  const support: Record<string, string> = {}
  for (const rel of files.kind === 'present' ? files.files : []) {
    const row = reader.getPath(supportPath(name, rel))
    const content = row === null || row.deleted || row.contentHash === null ? null : reader.getContent(row.contentHash)
    // Binary / unreadable listed support stays undefined (omitted) → planConsolidate fails closed.
    if (content !== null && content.text !== null) support[rel] = content.text
  }
  return { markdown: skillContent.text, listing: entries, support, rows }
}

function archiveDirsInDb(reader: HomeReader): string[] {
  const dirs = new Set<string>()
  for (const row of reader.listPaths({ kind: 'archive', includeDeleted: true })) {
    const dir = row.path.split('/')[1] ?? ''
    if (dir !== '') dirs.add(dir)
  }
  return [...dirs].sort()
}

function sideOfContent(reader: HomeReader, hash: string | null, text: string | null): DiffSide | null {
  if (hash === null) return null
  if (text !== null) return { hash, text }
  const content = reader.getContent(hash)
  if (content === null) return { hash, text: null }
  return { hash, text: null }
}

function bytesBase64Of(reader: HomeReader, hash: string): string {
  return contentRowBytesBase64(contentFor(reader, hash))
}

/**
 * Build the single-TxPlan pieces for one consolidate request against the current DB state.
 * Used by the curator plan builder and by the WritePolicy validator (recompute).
 * @param reader - transaction-consistent kernel reader.
 * @param meta - target/sources/mode/at/referenceRewrite/allowBundled.
 * @returns ops/inputs/events/preview or a typed refusal (missing skill, support unknown, unsafe rewrite, stale archive dir).
 */
export function buildConsolidate(reader: HomeReader, meta: ConsolidateMetaInput): ConsolidateBuild {
  const targetSeed = seedOf(reader, meta.target)
  if (targetSeed === null) return { ok: false, code: 'target-missing', message: `合并目标技能「${meta.target}」不存在或不可读。` }
  const sourceSeeds: SkillSeed[] = []
  for (const entry of meta.sources) {
    const seed = seedOf(reader, entry.source)
    if (seed === null) return { ok: false, code: 'source-missing', message: `来源技能「${entry.source}」不存在或不可读。` }
    sourceSeeds.push(seed)
  }
  const input: PlanConsolidateInput = {
    target: { name: meta.target, markdown: targetSeed.markdown, listing: targetSeed.listing, support: targetSeed.support },
    sources: meta.sources.map((entry, index) => ({
      name: entry.source,
      markdown: sourceSeeds[index]!.markdown,
      listing: sourceSeeds[index]!.listing,
      support: sourceSeeds[index]!.support,
    })),
    mode: meta.mode,
    referenceRewrite: meta.referenceRewrite,
    at: meta.at,
    takenArchiveDirs: archiveDirsInDb(reader),
  }
  const result = planConsolidate(input)
  if (!result.ok) return { ok: false, code: result.code, message: result.message }
  const plan = result.plan
  // The fixed archive dirs are part of the plan contract; a recompute that picks a different
  // dir means another archive landed since plan time (the operator must re-plan).
  if (plan.archives.length !== meta.sources.length
    || plan.archives.some((archive, index) => archive.source !== meta.sources[index]!.source
      || (meta.sources[index]!.archiveDir !== undefined && archive.archiveDir !== meta.sources[index]!.archiveDir))) {
    return { ok: false, code: 'archive-state-changed', message: '归档目录已被占用或状态已变化；请重新生成合并计划。' }
  }
  const ops: ContentOp[] = []
  const inputs: InputRef[] = []
  const preview: FileDiff[] = []
  const events: EventDraft[] = []
  const targetPath = skillPath(meta.target)
  const targetCur = currentContent(reader, targetPath)
  const targetHash = targetCur.hash as string
  inputs.push({ resource: skillResource(meta.target), hash: targetHash, paths: [targetPath] })
  for (const file of plan.files) {
    const path = supportPath(meta.target, file.rel)
    const cur = currentContent(reader, path)
    const hash = sha256Hex(file.content)
    ops.push({ op: 'write', path, pathKind: 'support', content: { kind: 'support', hash, text: file.content }, expectedBefore: cur.hash })
    const before = sideOfContent(reader, cur.hash, cur.text)
    preview.push(contentDiff(path, before, { hash, text: file.content }))
    inputs.push({ resource: supportResource(meta.target, file.rel), hash: cur.hash, paths: [path] })
  }
  const targetText = skillMdOnDisk(plan.targetMarkdown)
  const targetAfter = sha256Hex(targetText)
  ops.push({ op: 'write', path: targetPath, pathKind: 'skill', content: { kind: 'skill', hash: targetAfter, text: targetText }, expectedBefore: targetHash })
  preview.push(contentDiff(targetPath, { hash: targetHash, text: targetSeed.markdown }, { hash: targetAfter, text: targetText }))
  const sourceHashes = new Map<string, string>()
  for (const archive of plan.archives) {
    const appended = appendArchiveOps(reader, archive, ops, inputs, preview, events)
    if (!appended.ok) return { ok: false, code: 'source-missing', message: `来源技能「${archive.source}」在计划构建期间不可读。` }
    sourceHashes.set(archive.source, appended.skillHash)
  }
  events.unshift({ type: 'curator.action', payload: { action: 'consolidate', target: meta.target, sources: plan.sources, mode: plan.mode } })
  events.push(skillChanged('updated', meta.target, targetPath, targetAfter))
  return { ok: true, value: { plan, targetMarkdown: targetText, ops, inputs, events, preview, targetHash, sourceHashes } }
}

/** Append one source's archive copies + metadata + live deletes to the plan pieces; missing source → `ok:false`. */
function appendArchiveOps(
  reader: HomeReader,
  archive: ConsolidateArchive,
  ops: ContentOp[],
  inputs: InputRef[],
  preview: FileDiff[],
  events: EventDraft[],
): { ok: true; skillHash: string } | { ok: false } {
  const dirPrefix = `archive/${archive.archiveDir}/`
  const sourcePrefix = `skills/${archive.source}/`
  const rows = reader.listPaths({ prefix: sourcePrefix }).sort((a, b) => a.path.localeCompare(b.path))
  const skillRow = rows.find((row) => row.path === skillPath(archive.source))
  if (skillRow === undefined || skillRow.contentHash === null) return { ok: false }
  const skillHash = skillRow.contentHash
  const liveFiles = [skillRow, ...rows.filter((row) => row.kind === 'support' && row.path !== skillPath(archive.source))]
  for (const row of liveFiles) {
    const hash = row.contentHash as string
    const content = contentFor(reader, hash)
    const rest = row.path === skillPath(archive.source) ? 'SKILL.md' : row.path.slice(sourcePrefix.length)
    const archivePath = `${dirPrefix}${rest}`
    ops.push({
      op: 'write',
      path: archivePath,
      pathKind: 'archive',
      skillId: archive.source,
      content: content.text !== null ? { kind: 'archive', hash, text: content.text } : { kind: 'archive', hash, bytesBase64: bytesBase64Of(reader, hash) },
      expectedBefore: null,
      mode: row.mode,
    })
    preview.push(contentDiff(archivePath, null, content.text !== null ? { hash, text: content.text } : { hash, text: null }))
    if (row.path !== skillPath(archive.source)) inputs.push({ resource: supportResource(archive.source, rest), hash, paths: [row.path] })
  }
  const markerRows = reader.listPaths({ prefix: `markers/${archive.source}/`, kind: 'marker' }).sort((a, b) => a.path.localeCompare(b.path))
  const markers = markerRows.map((row) => row.path.slice(`markers/${archive.source}/`.length)).filter((name) => isMarkerName(name))
  const metaWrites: Array<[string, string]> = [['.archive-name', archive.archiveName], ['.archive-reason', archive.archiveReason]]
  if (markers.length > 0) metaWrites.push([ARCHIVE_MARKERS_FILE, archiveMarkersContent(markers)])
  for (const [name, text] of metaWrites) {
    const hash = sha256Hex(text)
    const path = `${dirPrefix}${name}`
    ops.push({ op: 'write', path, pathKind: 'archive', skillId: archive.source, content: { kind: 'archive', hash, text }, expectedBefore: null })
    preview.push(contentDiff(path, null, { hash, text }))
  }
  for (const row of liveFiles) {
    ops.push({ op: 'delete', path: row.path, pathKind: row.kind, expectedBefore: row.contentHash as string })
    const content = reader.getContent(row.contentHash as string)
    preview.push(contentDiff(row.path, sideOfContent(reader, row.contentHash, content?.text ?? null), null))
  }
  for (const row of markerRows) {
    const content = row.contentHash === null ? null : reader.getContent(row.contentHash)
    ops.push({ op: 'delete', path: row.path, pathKind: 'marker', expectedBefore: row.contentHash as string })
    preview.push(contentDiff(row.path, sideOfContent(reader, row.contentHash, content?.text ?? null), null))
  }
  inputs.push({ resource: skillResource(archive.source), hash: skillHash, paths: [skillPath(archive.source)] })
  events.push(skillChanged('archived', archive.source, skillPath(archive.source), skillHash))
  return { ok: true, skillHash }
}

function expectedFromOps(ops: readonly ContentOp[]): ExpectedOp[] {
  return ops.map((op) => ({
    op: op.op,
    path: op.path,
    ...(op.op === 'write'
      ? {
          content: op.content.text !== undefined
            ? { kind: op.content.kind, text: op.content.text }
            : { kind: op.content.kind, bytesBase64: op.content.bytesBase64 as string },
        }
      : {}),
    ...(op.skillId === undefined ? {} : { skillId: op.skillId }),
    ...(op.mode === undefined ? {} : { mode: op.mode }),
  }))
}

function requireConsolidateEvent(v: WriteValidation, target: string, sources: readonly string[]): void {
  const ok = v.plan.events.some((event) => event.type === 'curator.action'
    && event.payload.action === 'consolidate'
    && event.payload.target === target
    && Array.isArray(event.payload.sources)
    && (event.payload.sources as unknown[]).length === sources.length
    && (event.payload.sources as unknown[]).every((name, index) => name === sources[index]))
  if (!ok) throw planInvalid('consolidate-event-required', { target, sources })
}

/**
 * WritePolicy rule for `skill.consolidate` (DCR-G3-1): recompute target writes + source archives
 * from current state via the shared builder, compare derived ops, verify inputs/CAS, content
 * (target SKILL.md + support), protection of target and sources, and the audit events.
 */
export function validateConsolidatePlan(v: WriteValidation): void {
  const meta = consolidateMetaOf(v)
  const built = buildConsolidate(v.reader, meta)
  if (!built.ok) {
    if (built.code === 'target-missing' || built.code === 'source-missing') {
      if (v.phase === 'apply') throw staleError('consolidate-state-changed', { reason: built.code })
      throw new EvolutionError('SKILL_NOT_FOUND', { skillId: built.code === 'target-missing' ? meta.target : undefined, reason: built.code }, built.message)
    }
    if (v.phase === 'apply') throw staleError('consolidate-state-changed', { reason: built.code })
    throw planInvalid('consolidate-recompute', { reason: built.code, message: built.message })
  }
  const { value } = built
  compareDerivedOps(v, expectedFromOps(value.ops), 'consolidate-state-changed')
  const expectedInputs: ExpectedInput[] = value.inputs.map((ref) => ({ resource: ref.resource, hash: ref.hash, paths: ref.paths }))
  verifyInputs(v, expectedInputs)
  // Model actors need read evidence for the target and every source (user/system actors are derived-from).
  for (const ref of value.inputs) {
    if (ref.resource.startsWith('skill:')) {
      const skillId = ref.resource.slice('skill:'.length)
      evidenceCheck(v, ref.resource, currentHash(v.reader, skillPath(skillId)), ref.hash, 'consolidate')
    }
  }
  verifyProtection(v, meta.target, 'write')
  for (const entry of meta.sources) verifyProtection(v, entry.source, 'archive', meta.allowBundled === true)
  const opsByPath = new Map(v.plan.ops.map((op) => [op.path, op]))
  const targetOp = opsByPath.get(skillPath(meta.target))
  if (targetOp === undefined) throw planInvalid('consolidate-target-op')
  assertSkillWriteContent(v, targetOp, meta.target, currentContent(v.reader, skillPath(meta.target)))
  for (const file of value.plan.files) {
    const path = supportPath(meta.target, file.rel)
    const op = opsByPath.get(path)
    if (op === undefined) throw planInvalid('consolidate-support-op', { path })
    assertSupportWriteContent(v, op, meta.target, file.rel, currentContent(v.reader, path))
  }
  requireConsolidateEvent(v, meta.target, value.plan.sources)
  const targetAfter = sha256Hex(value.targetMarkdown)
  requireSkillChanged(v, meta.target, ['updated'], { path: skillPath(meta.target), hash: targetAfter })
  for (const archive of value.plan.archives) {
    const hash = value.sourceHashes.get(archive.source)
    requireSkillChanged(v, archive.source, ['archived'], { path: skillPath(archive.source), ...(hash === undefined ? {} : { hash }) })
  }
}
