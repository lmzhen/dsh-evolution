/**
 * Plan builders for the `skill_manage` write actions (28 §5.3/§6.4): create,
 * update, patch (body literal / section / support), write_file, remove_file,
 * pin/unpin, restructure and delete (delegated to `ArchiveService.planArchive`).
 *
 * Split from `skill-write-service.ts` to keep every file under the 600-line
 * budget; the service re-exports these builders (`planCreate`, ...) and owns the
 * tool entry (argument checks, confirmation, approval gate, apply/propose).
 * Builders only read through `host.home.read` and return a `TxPlan` (or a noop);
 * they never write and never call apply/propose themselves.
 */
import { sha256Hex } from '../../shared/content.ts'
import { EvolutionError } from '../../shared/errors.ts'
import type { Actor, ContentOp, FileDiff, InputRef } from '../../kernel/plan.ts'
import type { HomeReader } from '../../kernel/read.ts'
import type { DomainHost } from '../policy/ports.ts'
import { inputRef, skillPath, skillResource, supportPath, supportResource } from '../policy/read-ledger.ts'
import { projectSectionEdit, readSkillDoc, renderSkillDoc, skillMdOnDisk, validateSkillFrontmatter } from './skill-doc.ts'
import { isSkillName, validateSupportPath } from './skill-identity.ts'
import { projectRestructure, type SkillRestructureMove } from './restructure-plan.ts'
import {
  clipSummary,
  contentDiff,
  makePlan,
  skillChanged,
  type DiffSide,
  type PlanBuild,
  type WriteOrigin,
} from './plan-common.ts'
import type { ArchiveService } from './archive-service.ts'
import type { SkillService } from './skill-service.ts'
import { checkPinProtection, evaluateApprovalGate, planInvalid, readCitationPolicy, readSkillLimits, readSkillText, readSummaryLimit } from './write-shared.ts'

export interface BuildCtx {
  actor: Actor
  origin: WriteOrigin
  sessionPolicy?: 'never' | 'ask' | undefined
}

export interface CreateInput extends BuildCtx { name: string; content: string; summary?: string | undefined }
export interface UpdateInput extends BuildCtx { name: string; content: string; summary?: string | undefined }

export interface PatchSection {
  heading: string
  start?: string | undefined
  end?: string | undefined
  content: string
}

export interface PatchInput extends BuildCtx {
  name: string
  file_path?: string | undefined
  old_string?: string | undefined
  new_string?: string | undefined
  replace_all?: boolean | undefined
  section?: PatchSection | undefined
  summary?: string | undefined
}

export interface WriteFileInput extends BuildCtx { name: string; file_path: string; file_content: string; summary?: string | undefined }
export interface RemoveFileInput extends BuildCtx { name: string; file_path: string; summary?: string | undefined }
export interface PinInput extends BuildCtx { name: string }
export interface RestructureArg { heading: string; start?: string | undefined; end?: string | undefined; to_file: string }
export interface RestructureInput extends BuildCtx { name: string; moves: readonly RestructureArg[]; summary?: string | undefined }
export interface DeleteInput extends BuildCtx {
  name: string
  absorbed_into?: string | undefined
  allowBundled?: boolean | undefined
  summary?: string | undefined
}

function requireNameValue(raw: unknown): string {
  if (typeof raw !== 'string' || raw.trim() === '') throw planInvalid('args-name', { name: typeof raw === 'string' ? raw : null })
  const name = raw.trim()
  if (!isSkillName(name)) throw planInvalid('args-name', { name })
  return name
}

function sideOf(hash: string, text: string | null): DiffSide {
  return { hash, text }
}

/** Validate candidate SKILL.md bytes; returns the on-disk final bytes and their hash. */
export function validateBody(content: string, id: string, config: DomainHost['config'] | undefined, current: string | null): { final: string; hash: string } {
  const result = validateSkillFrontmatter(content, id, readSkillLimits(config), current)
  if (!result.ok) throw new EvolutionError(result.code, result.params, result.message)
  const final = skillMdOnDisk(renderSkillDoc(result.doc))
  return { final, hash: sha256Hex(final) }
}

/** Support path check throwing the domain error table's `SKILL_INVALID` (with the codec diagnostic). */
export function requireSupportPath(filePath: string): void {
  const issue = validateSupportPath(filePath)
  if (issue !== null) throw new EvolutionError('SKILL_INVALID', { reason: 'support-path', path: filePath, message: issue })
}

function sectionError(code: string, message: string): EvolutionError {
  if (code === 'heading-ambiguous' || code === 'heading-duplicate' || code === 'part-anchor-overlaps') return new EvolutionError('SKILL_AMBIGUOUS_EDIT', { reason: code }, message)
  if (code === 'heading-missing' || code === 'heading-empty' || code.startsWith('part-anchor-')) return new EvolutionError('SKILL_EDIT_NOT_FOUND', { reason: code }, message)
  return new EvolutionError('SKILL_INVALID', { reason: code }, message)
}

function restructureError(code: string, message: string): EvolutionError {
  if (code === 'frontmatter') return new EvolutionError('SKILL_INVALID', { reason: 'frontmatter' }, message)
  if (code === 'move-shape' || code === 'citations') return new EvolutionError('PLAN_INVALID', { reason: `restructure-${code}`, message }, message)
  if (code === 'heading-ambiguous' || code === 'heading-duplicate' || code === 'part-anchor-overlaps') return new EvolutionError('SKILL_AMBIGUOUS_EDIT', { reason: code }, message)
  if (code === 'heading-missing' || code === 'heading-empty' || code.startsWith('part-anchor-')) return new EvolutionError('SKILL_EDIT_NOT_FOUND', { reason: code }, message)
  return new EvolutionError('PLAN_INVALID', { reason: 'restructure', code, message }, message)
}

/** Read live support text+hash (throws the domain errors a plan builder needs). */
function readSupportState(reader: HomeReader, id: string, rel: string, opts: { mustExist: boolean }): { hash: string | null; text: string | null } {
  const row = reader.getPath(supportPath(id, rel))
  if (row === null || row.deleted || row.contentHash === null) {
    if (opts.mustExist) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id, path: rel })
    return { hash: null, text: null }
  }
  return { hash: row.contentHash, text: reader.getContent(row.contentHash)?.text ?? null }
}

export class SkillPlanBuilders {
  readonly #host: DomainHost
  readonly #skills: SkillService
  readonly #archive: ArchiveService

  constructor(host: DomainHost, skills: SkillService, archive: ArchiveService) {
    this.#host = host
    this.#skills = skills
    this.#archive = archive
  }

  /** `create`: full SKILL.md; non-foreground (agent-authored) creates add `.hermes-managed`. */
  planCreate(input: CreateInput): PlanBuild {
    const id = requireNameValue(input.name)
    if (typeof input.content !== 'string') throw planInvalid('args-missing', { field: 'content' })
    const origin = input.origin
    const summary = input.summary ?? clipSummary(`created ${id}`, readSummaryLimit(this.#host.config))
    const validated = validateBody(input.content, id, this.#host.config, null)
    const path = skillPath(id)
    const ops: ContentOp[] = [{ op: 'write', path, pathKind: 'skill', content: { kind: 'skill', hash: validated.hash, text: validated.final }, expectedBefore: null }]
    const preview: FileDiff[] = [contentDiff(path, null, { hash: validated.hash, text: validated.final })]
    if (origin === 'subagent' || origin === 'background_review') {
      const marker = `markers/${id}/.hermes-managed`
      const markerHash = sha256Hex('')
      ops.push({ op: 'write', path: marker, pathKind: 'marker', content: { kind: 'marker', hash: markerHash, text: '' }, expectedBefore: null })
      preview.push(contentDiff(marker, null, { hash: markerHash, text: '' }))
    }
    const plan = makePlan({
      kind: 'skill.create',
      actor: input.actor,
      origin,
      title: `create ${id}`,
      rationale: summary,
      baseRevision: this.#host.home.revision(),
      inputs: [],
      ops,
      events: [skillChanged('created', id, path, validated.hash)],
      preview,
      summary,
      requiresApproval: evaluateApprovalGate(this.#host.config, { origin, sessionPolicy: input.sessionPolicy }),
      pendingOnly: false,
    })
    return { plan, message: `已创建技能「${id}」。` }
  }

  /** `update`: full replacement; identical content (modulo trailing whitespace) is a noop. */
  planUpdate(input: UpdateInput): PlanBuild {
    const id = requireNameValue(input.name)
    if (typeof input.content !== 'string') throw planInvalid('args-missing', { field: 'content' })
    const origin = input.origin
    const summary = input.summary ?? clipSummary(`updated ${id}`, readSummaryLimit(this.#host.config))
    const current = this.#host.home.read((reader) => {
      const row = readSkillText(reader, id)
      if (row === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id })
      return row
    })
    const validated = validateBody(input.content, id, this.#host.config, current.text)
    if (validated.final.trimEnd() === current.text.trimEnd()) {
      return { noop: true, message: `技能「${id}」未变更：提供的内容与当前文件一致，未写入。` }
    }
    const path = skillPath(id)
    const plan = makePlan({
      kind: 'skill.update',
      actor: input.actor,
      origin,
      title: `update ${id}`,
      rationale: summary,
      baseRevision: this.#host.home.revision(),
      inputs: [inputRef(skillResource(id), current.hash, [path])],
      ops: [{ op: 'write', path, pathKind: 'skill', content: { kind: 'skill', hash: validated.hash, text: validated.final }, expectedBefore: current.hash }],
      events: [skillChanged('updated', id, path, validated.hash)],
      preview: [contentDiff(path, sideOf(current.hash, current.text), { hash: validated.hash, text: validated.final })],
      summary,
      requiresApproval: evaluateApprovalGate(this.#host.config, { origin, sessionPolicy: input.sessionPolicy }),
      pendingOnly: false,
    })
    return { plan, message: `技能「${id}」已更新。` }
  }

  /** `patch`: body literal (`old_string`/`new_string`), section edit, or support-file literal edit. */
  planPatch(input: PatchInput): PlanBuild {
    const id = requireNameValue(input.name)
    const limit = readSummaryLimit(this.#host.config)
    const filePath = input.file_path ?? ''
    const fallback = `patched ${id}${filePath === '' ? '' : ' ' + filePath}`
    const summary = input.summary ?? clipSummary(fallback, limit)
    if (input.section !== undefined) {
      if (filePath !== '') throw planInvalid('args-mutex', { fields: ['section', 'file_path'] })
      return this.#patchBody(id, input, summary, input.section)
    }
    if (filePath !== '') {
      requireSupportPath(filePath)
      return this.#patchSupport(id, input, summary, filePath)
    }
    if (typeof input.old_string !== 'string') throw planInvalid('args-missing', { field: 'old_string' })
    if (typeof input.new_string !== 'string') throw planInvalid('args-missing', { field: 'new_string' })
    return this.#patchBody(id, input, summary, undefined)
  }

  #patchBody(id: string, input: PatchInput, summary: string, section: PatchSection | undefined): PlanBuild {
    const current = this.#host.home.read((reader) => {
      const row = readSkillText(reader, id)
      if (row === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id })
      return row
    })
    const doc = readSkillDoc(current.text)
    let patched: string
    let note = ''
    if (section !== undefined) {
      if (doc === null) throw new EvolutionError('SKILL_INVALID', { reason: 'frontmatter', skillId: id })
      const projected = projectSectionEdit(doc, section)
      if (!projected.ok) throw sectionError(projected.code, projected.message)
      patched = projected.markdown
    } else {
      const oldString = input.old_string as string
      const newString = input.new_string as string
      if (oldString === '' || oldString.trim() === '') throw new EvolutionError('SKILL_INVALID', { reason: 'old-string-empty', path: 'SKILL.md' })
      // Patch the codec view (BOM stripped, EOL normalized) so the write repairs CS-01/mixed EOL.
      const view = doc === null ? current.text : renderSkillDoc(doc)
      if (!view.includes(oldString)) throw new EvolutionError('SKILL_EDIT_NOT_FOUND', { reason: 'old-string-missing', path: 'SKILL.md' })
      const occurrences = view.split(oldString).length - 1
      if (input.replace_all === true) {
        patched = view.split(oldString).join(newString)
      } else {
        const at = view.indexOf(oldString)
        patched = view.slice(0, at) + newString + view.slice(at + oldString.length)
      }
      if (input.replace_all !== true && occurrences > 1) note = ` Replaced the FIRST of ${occurrences} occurrences; pass replace_all=true to change every one.`
    }
    const validated = validateBody(patched, id, this.#host.config, current.text)
    if (validated.final.trimEnd() === current.text.trimEnd()) return { noop: true, message: `技能「${id}」未变更：old_string 与替换内容相同，未写入。` }
    const path = skillPath(id)
    const plan = makePlan({
      kind: 'skill.patch',
      actor: input.actor,
      origin: input.origin,
      title: `patch ${id}`,
      rationale: summary,
      baseRevision: this.#host.home.revision(),
      inputs: [inputRef(skillResource(id), current.hash, [path])],
      ops: [{ op: 'write', path, pathKind: 'skill', content: { kind: 'skill', hash: validated.hash, text: validated.final }, expectedBefore: current.hash }],
      events: [skillChanged('updated', id, path, validated.hash)],
      preview: [contentDiff(path, sideOf(current.hash, current.text), { hash: validated.hash, text: validated.final })],
      summary,
      requiresApproval: evaluateApprovalGate(this.#host.config, { origin: input.origin, sessionPolicy: input.sessionPolicy }),
      pendingOnly: false,
    })
    return { plan, message: `技能「${id}」已修补（SKILL.md）。${note}`.trimEnd() }
  }

  #patchSupport(id: string, input: PatchInput, summary: string, filePath: string): PlanBuild {
    const oldString = input.old_string
    const newString = input.new_string
    if (typeof oldString !== 'string') throw planInvalid('args-missing', { field: 'old_string' })
    if (typeof newString !== 'string') throw planInvalid('args-missing', { field: 'new_string' })
    if (oldString === '' || oldString.trim() === '') throw new EvolutionError('SKILL_INVALID', { reason: 'old-string-empty', path: filePath })
    const current = this.#host.home.read((reader) => {
      if (readSkillText(reader, id) === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id })
      const row = readSupportState(reader, id, filePath, { mustExist: true })
      if (row.hash === null || row.text === null) throw new EvolutionError('SKILL_INVALID', { reason: 'support-binary', path: filePath })
      return { hash: row.hash, text: row.text }
    })
    if (!current.text.includes(oldString)) throw new EvolutionError('SKILL_EDIT_NOT_FOUND', { reason: 'old-string-missing', path: filePath })
    const occurrences = current.text.split(oldString).length - 1
    const at = current.text.indexOf(oldString)
    const patched = input.replace_all === true ? current.text.split(oldString).join(newString) : current.text.slice(0, at) + newString + current.text.slice(at + oldString.length)
    if (patched.trimEnd() === current.text.trimEnd()) return { noop: true, message: `支撑文件「${filePath}」未变更：old_string 与替换内容相同，未写入。` }
    // Support patches land as `trimEnd()+'\n'` (the bytes old `patchCore` wrote); write_file stores as-is.
    const final = skillMdOnDisk(patched)
    const hash = sha256Hex(final)
    const path = supportPath(id, filePath)
    const note = input.replace_all !== true && occurrences > 1 ? ` Replaced the FIRST of ${occurrences} occurrences; pass replace_all=true to change every one.` : ''
    const plan = makePlan({
      kind: 'skill.patch',
      actor: input.actor,
      origin: input.origin,
      title: `patch ${id}/${filePath}`,
      rationale: summary,
      baseRevision: this.#host.home.revision(),
      inputs: [inputRef(supportResource(id, filePath), current.hash, [path])],
      ops: [{ op: 'write', path, pathKind: 'support', content: { kind: 'support', hash, text: final }, expectedBefore: current.hash }],
      events: [skillChanged('updated', id, path, hash)],
      preview: [contentDiff(path, sideOf(current.hash, current.text), { hash, text: final })],
      summary,
      requiresApproval: evaluateApprovalGate(this.#host.config, { origin: input.origin, sessionPolicy: input.sessionPolicy }),
      pendingOnly: false,
    })
    return { plan, message: `技能「${id}」已修补（${filePath}）。${note}`.trimEnd() }
  }

  /** `write_file`: new support file (no evidence) or overwrite (evidence + baseline); same trimEnd → noop. */
  planWriteSupport(input: WriteFileInput): PlanBuild {
    const id = requireNameValue(input.name)
    requireSupportPath(input.file_path)
    if (typeof input.file_content !== 'string') throw planInvalid('args-missing', { field: 'file_content' })
    const summary = input.summary ?? clipSummary(`wrote ${input.file_path}`, readSummaryLimit(this.#host.config))
    const current = this.#host.home.read((reader) => {
      if (readSkillText(reader, id) === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id })
      return readSupportState(reader, id, input.file_path, { mustExist: false })
    })
    if (current.hash !== null && current.text !== null && input.file_content.trimEnd() === current.text.trimEnd()) {
      return { noop: true, message: `支撑文件「${input.file_path}」未变更：提供的内容与当前文件一致，未写入。` }
    }
    const final = input.file_content
    const hash = sha256Hex(final)
    const path = supportPath(id, input.file_path)
    const inputs: InputRef[] = current.hash === null ? [] : [inputRef(supportResource(id, input.file_path), current.hash, [path])]
    const plan = makePlan({
      kind: 'skill.writeFile',
      actor: input.actor,
      origin: input.origin,
      title: `write ${id}/${input.file_path}`,
      rationale: summary,
      baseRevision: this.#host.home.revision(),
      inputs,
      ops: [{ op: 'write', path, pathKind: 'support', content: { kind: 'support', hash, text: final }, expectedBefore: current.hash }],
      events: [skillChanged('updated', id, path, hash)],
      preview: [contentDiff(path, current.hash === null ? null : sideOf(current.hash, current.text), { hash, text: final })],
      summary,
      requiresApproval: evaluateApprovalGate(this.#host.config, { origin: input.origin, sessionPolicy: input.sessionPolicy }),
      pendingOnly: false,
    })
    return { plan, message: `支撑文件「${input.file_path}」已写入「${id}」。` }
  }

  /** `remove_file`: delete one existing support file (evidence + baseline; missing → SKILL_NOT_FOUND). */
  planRemoveSupport(input: RemoveFileInput): PlanBuild {
    const id = requireNameValue(input.name)
    requireSupportPath(input.file_path)
    const summary = input.summary ?? clipSummary(`removed ${input.file_path}`, readSummaryLimit(this.#host.config))
    const current = this.#host.home.read((reader) => {
      if (readSkillText(reader, id) === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id })
      return readSupportState(reader, id, input.file_path, { mustExist: true })
    })
    const hash = current.hash as string
    const path = supportPath(id, input.file_path)
    const plan = makePlan({
      kind: 'skill.removeFile',
      actor: input.actor,
      origin: input.origin,
      title: `remove ${id}/${input.file_path}`,
      rationale: summary,
      baseRevision: this.#host.home.revision(),
      inputs: [inputRef(supportResource(id, input.file_path), hash, [path])],
      ops: [{ op: 'delete', path, pathKind: 'support', expectedBefore: hash }],
      events: [skillChanged('updated', id, path)],
      preview: [contentDiff(path, sideOf(hash, current.text), null)],
      summary,
      requiresApproval: evaluateApprovalGate(this.#host.config, { origin: input.origin, sessionPolicy: input.sessionPolicy }),
      pendingOnly: false,
    })
    return { plan, message: `支撑文件「${input.file_path}」已从「${id}」移除。` }
  }

  /** `pin` / `unpin`: marker-only plans; already pinned / not pinned are noops. */
  planPin(input: PinInput, pinned: boolean): PlanBuild {
    const id = requireNameValue(input.name)
    const markerPath = `markers/${id}/.pinned`
    const marker = this.#host.home.read((reader) => {
      if (readSkillText(reader, id) === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id })
      // Background review may never pin/unpin, even when the request would be a noop.
      checkPinProtection(reader, this.#host.config, input.actor, input.origin, id, pinned ? 'pin' : 'unpin')
      const row = reader.getPath(markerPath)
      return row !== null && !row.deleted && row.contentHash !== null ? row.contentHash : null
    })
    if (pinned && marker !== null) return { noop: true, message: `技能「${id}」已被固定。` }
    if (!pinned && marker === null) return { noop: true, message: `技能「${id}」未被固定，无需处理。` }
    const summary = clipSummary(`${pinned ? 'pinned' : 'unpinned'} ${id}`, readSummaryLimit(this.#host.config))
    const emptyHash = sha256Hex('')
    const plan = makePlan({
      kind: pinned ? 'skill.pin' : 'skill.unpin',
      actor: input.actor,
      origin: input.origin,
      title: `${pinned ? 'pin' : 'unpin'} ${id}`,
      rationale: summary,
      baseRevision: this.#host.home.revision(),
      inputs: [],
      ops: pinned
        ? [{ op: 'write', path: markerPath, pathKind: 'marker', content: { kind: 'marker', hash: emptyHash, text: '' }, expectedBefore: null }]
        : [{ op: 'delete', path: markerPath, pathKind: 'marker', expectedBefore: marker as string }],
      events: [],
      preview: [pinned ? contentDiff(markerPath, null, { hash: emptyHash, text: '' }) : contentDiff(markerPath, sideOf(marker as string, ''), null)],
      summary,
      requiresApproval: false,
      pendingOnly: false,
    })
    return {
      plan,
      message: pinned ? `技能「${id}」已固定：免受删除、后台复核与生命周期影响。` : `技能「${id}」已取消固定。`,
    }
  }

  /** `restructure`: project moves through the pure restructure planner and commit destination + body writes. */
  planRestructure(input: RestructureInput): PlanBuild {
    const id = requireNameValue(input.name)
    if (!Array.isArray(input.moves) || input.moves.length === 0) throw planInvalid('args-missing', { field: 'restructure' })
    const summary = input.summary ?? clipSummary(`restructured ${id}`, readSummaryLimit(this.#host.config))
    const snap = this.#host.home.read((reader) => {
      const current = readSkillText(reader, id)
      if (current === null) throw new EvolutionError('SKILL_NOT_FOUND', { skillId: id })
      const listing = this.#skills.supportListingOf(reader, id)
      const files = listing.kind === 'present' ? listing.files : null
      const currentMap = new Map<string, string | null>()
      for (const move of input.moves) {
        if (currentMap.has(move.to_file)) continue
        const row = readSupportState(reader, id, move.to_file, { mustExist: false })
        if (row.hash !== null && row.text === null) throw new EvolutionError('SKILL_INVALID', { reason: 'restructure-binary-target', path: move.to_file })
        currentMap.set(move.to_file, row.text)
      }
      return { current, files, currentMap }
    })
    const moves: SkillRestructureMove[] = input.moves.map((move) => ({
      heading: move.heading,
      ...(move.start === undefined ? {} : { start: move.start }),
      ...(move.end === undefined ? {} : { end: move.end }),
      toFile: move.to_file,
    }))
    const projected = projectRestructure({
      markdown: snap.current.text,
      moves,
      files: snap.files,
      current: snap.currentMap,
      citationPolicy: readCitationPolicy(this.#host.config),
    })
    if (!projected.ok) throw restructureError(projected.code, projected.message)
    const nextMarkdown = projected.markdown
    if (nextMarkdown === undefined) throw planInvalid('restructure-projection')
    const validated = validateBody(nextMarkdown, id, this.#host.config, snap.current.text)
    const ops: ContentOp[] = []
    const inputs: InputRef[] = [inputRef(skillResource(id), snap.current.hash, [skillPath(id)])]
    const preview: FileDiff[] = []
    for (const file of projected.files) {
      const path = supportPath(id, file.rel)
      const hash = sha256Hex(file.content)
      const beforeHash = file.current === null ? null : sha256Hex(file.current)
      ops.push({ op: 'write', path, pathKind: 'support', content: { kind: 'support', hash, text: file.content }, expectedBefore: beforeHash })
      preview.push(contentDiff(path, beforeHash === null ? null : { hash: beforeHash, text: file.current }, { hash, text: file.content }))
      if (beforeHash !== null) inputs.push(inputRef(supportResource(id, file.rel), beforeHash, [path]))
    }
    const skillFile = skillPath(id)
    ops.push({ op: 'write', path: skillFile, pathKind: 'skill', content: { kind: 'skill', hash: validated.hash, text: validated.final }, expectedBefore: snap.current.hash })
    preview.push(contentDiff(skillFile, sideOf(snap.current.hash, snap.current.text), { hash: validated.hash, text: validated.final }))
    const plan = makePlan({
      kind: 'skill.restructure',
      actor: input.actor,
      origin: input.origin,
      title: `restructure ${id}`,
      rationale: summary,
      baseRevision: this.#host.home.revision(),
      inputs,
      ops,
      events: [skillChanged('updated', id, skillFile, validated.hash)],
      preview,
      summary,
      requiresApproval: evaluateApprovalGate(this.#host.config, { origin: input.origin, sessionPolicy: input.sessionPolicy }),
      pendingOnly: false,
      meta: { restructure: { moves: input.moves.map((move) => ({ heading: move.heading, toFile: move.to_file })) } },
    })
    const warnings = [...projected.warnings]
    const message = `已重构技能「${id}」：${input.moves.length} 个章节搬移到 ${projected.files.map((file) => file.rel).join('、')}。${warnings.length === 0 ? '' : '\n' + warnings.join('\n')}`
    return { plan, message, ...(warnings.length === 0 ? {} : { extra: { warnings } }) }
  }

  /** `delete`: the `skill.archive` plan (shared with curator/command archive). */
  planDelete(input: DeleteInput): PlanBuild {
    const id = requireNameValue(input.name)
    return this.#archive.planArchive({
      actor: input.actor,
      origin: input.origin,
      ...(input.sessionPolicy === undefined ? {} : { sessionPolicy: input.sessionPolicy }),
      skillId: id,
      ...(input.absorbed_into === undefined ? {} : { absorbedInto: input.absorbed_into }),
      ...(input.allowBundled === undefined ? {} : { allowBundled: input.allowBundled }),
      ...(input.summary === undefined ? {} : { summary: input.summary }),
    })
  }
}
