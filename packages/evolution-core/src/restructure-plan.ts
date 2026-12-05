/**
 * The ONE restructure projection (restructure root fix, 0.65 batch).
 *
 * A restructure moves whole H2 sections out of `SKILL.md` into support files.
 * Three surfaces show or execute that decision — the write path
 * (`SkillLibrary.restructure`), the approval preview, and the stage-time
 * admissibility check — and before this module each one re-derived the bytes
 * (the preview even rebuilt the destination append itself), so pointer blocks
 * were emitted as adjacent `>` lines, citations inside the moved text kept
 * resolving from the skill root, and a section citing its own destination was
 * refused before anything was written. This module is the single pure planner
 * all three call:
 *
 *  - heading normalization lives in `document-body.ts` and is applied by
 *    `selectSections`, so `## Alpha` and `Alpha` both name the same section;
 *  - every pointer is one markdown block separated from its neighbours by
 *    exactly one blank line ({@link pointerBlockLines} is also what the
 *    consolidation demote path emits);
 *  - the moved text's citations are rewritten from the root view to the new
 *    file's directory ({@link relativeCitationPath}), so `references/proxy.md`
 *    lands as `proxy.md` inside `references/alpha.md` and still resolves;
 *  - the citation gate runs on the POST-change view: the current listing plus
 *    every destination this projection creates, so a section may cite its own
 *    destination or a destination another move creates, while a citation whose
 *    target exists in neither is still refused;
 *  - the parent's legacy "this section cites …" line is dropped when the child
 *    file keeps those links and the support listing was scanned (the drift
 *    pointer signal associates support-file citations); when the listing is
 *    unknown, the list is kept as the conservative body-level pointer (a
 *    dangling `pointer_missing` would otherwise be invented) and a warning
 *    says so.
 *
 * Nothing here reads IO: callers pass the section body, the current support
 * listing, and the current bytes of each destination.
 */

import { relativeCitationPath, resolveCitations } from './citations.ts'
import type { CitationPolicy } from './limits.ts'
import { selectSections } from './section-selection.ts'
import { supportRefs } from './support-refs.ts'
import { WIN32_RESERVED_DEVICE_NAMES } from './constants.ts'

/**
 * One section move of a restructure proposal (008 batch B): a body section
 * anchored by its heading is moved to a references/ support file and replaced
 * by a pointer block. The skill name/dir never change — restructure is a
 * content-distribution repair, not a routing change.
 */
export interface SkillRestructureMove {
  /** The H2 heading title. The leading `## ` prefix is optional; the normalized
   * title is what the selector matches (document-body's `normalizeHeading`). */
  heading: string
  /** Optional inclusive content anchors inside the heading; both must be provided together. */
  start?: string
  end?: string
  /** Destination support file: `references/<topic>.md` (references/ only — moved content is log/detail, never a template or script). */
  toFile: string
}

/** Upper bound of moves per restructure proposal (validator and core agree). */
export const MAX_RESTRUCTURE_MOVES = 5

/** Restructure targets are plain markdown files under references/ — no
 * subdirectories, no other support kind. V8-10 (0.3.47): the regex-level
 * `(?!.*\.\.)` keeps the restructure-created set EXACTLY the set
 * validateSupportPath can reopen — a `references/my..notes.md` target (double
 * dots) used to pass here while every later patch/write/remove on it was
 * refused as traversal (an orphan file the user could not touch). */
export const RESTRUCTURE_TARGET_RE = /^references\/[a-z0-9](?!.*\.\.)[a-z0-9._-]*\.md$/

/**
 * A1-6 (v18): the regex alone admits `references/nul.md` (a Windows device
 * stem), which the support-file layer refuses. Restructure must use the same
 * rule, or it creates an orphan the later patch/write/remove paths refuse.
 * Single source shared with the write path's support-file validator.
 * @param filePath - the proposed destination.
 * @returns the refusal reason, or null when the target is usable.
 */
export function validateRestructureTarget(filePath: string): string | null {
  if (!RESTRUCTURE_TARGET_RE.test(filePath)) return `toFile must be references/<topic>.md (got "${filePath}").`
  const file = filePath.slice(filePath.lastIndexOf('/') + 1)
  const stem = file.split('.')[0]?.toLowerCase() ?? ''
  if (WIN32_RESERVED_DEVICE_NAMES.has(stem)) return `toFile "${filePath}" uses a Windows reserved device name.`
  return null
}

/**
 * Append one Markdown block without mixing line endings (C2a-11): a CRLF file
 * keeps CRLF for the separator AND the appended block, so `contentHash` sees
 * one consistent file instead of a mixed-EOL body it normalizes away.
 * Shared by the restructure projection and the consolidation demote write.
 * @param base - the existing file body (empty for a create).
 * @param addition - the block to append.
 * @returns the combined body.
 */
export function appendMarkdownBlock(base: string, addition: string): string {
  if (base === '') return addition
  const eol = base.includes('\r\n') ? '\r\n' : '\n'
  const normalized = addition.replace(/\r\n/g, '\n').split('\n').join(eol)
  return base + eol + eol + normalized
}

/** 0.3.16 (S1.13, T-6): the pointer line written into a body when a section is
 * moved to a support file — single literal, restructure and append-mode
 * consolidation emit the same discoverability line. The parent links the
 * destination from the SKILL ROOT view (never the moved file's view). */
const POINTER_LINE_PREFIX = '> 详见 '

/** V3: the pure LINK LIST that travels with a pointer block. A moved section's
 * citations move one hop deeper, so without a body-level mention `pointer_missing`
 * (body-level by design) would report them as unpointed. The list is emitted only
 * when the support listing is unknown; with a known listing the child file keeps
 * the links and the drift pointer signal associates them. Design §2.3 explicitly
 * allows link-list lines in the body, and a list of paths carries no content
 * claim. */
const POINTER_REFS_PREFIX = '> 本节引用：'
/** Cap keeps the line readable; an ellipsis marks a truncated list (visible, never
 * silently short). */
const POINTER_REFS_CAP = 12

/**
 * One pointer block: the pointer line plus, when the caller cannot prove the
 * child keeps the links, the link list. The caller joins blocks with a blank
 * line (restructure) or {@link appendPointerBlocks} (consolidate demote).
 * @param rel - the destination support path, skill-root-relative.
 * @param citedTargets - root-view citations the moved text keeps, already
 *   filtered by the caller; empty = no list line.
 * @returns the block's lines (one or two), never including blank lines.
 */
export function pointerBlockLines(rel: string, citedTargets: readonly string[]): string[] {
  const lines = [POINTER_LINE_PREFIX + rel]
  if (citedTargets.length > 0) {
    const shown = citedTargets.slice(0, POINTER_REFS_CAP)
    lines.push(`${POINTER_REFS_PREFIX}${shown.join(' · ')}${citedTargets.length > shown.length ? ' …' : ''}`)
  }
  return lines
}

/**
 * Append pointer blocks to an existing body, one blank line between each block
 * and one before the first (consolidate demote's half of the same block rule).
 * @param body - the existing SKILL.md content.
 * @param blocks - pointer blocks in emission order.
 * @returns the body with the blocks appended.
 */
export function appendPointerBlocks(body: string, blocks: ReadonlyArray<readonly string[]>): string {
  if (blocks.length === 0) return body
  let next = body.trimEnd()
  for (const block of blocks) next += '\n\n' + block.join('\n')
  return next + '\n'
}

/** One projected destination file. */
export interface RestructureProjectionFile {
  /** Skill-root-relative destination. */
  rel: string
  /** Bytes the write path stores (the current file with the moved text appended, or a new file). */
  content: string
  /** Plan-time bytes of the destination (null = the file does not exist yet), used as the write's CAS baseline. */
  current: string | null
}

/** What one restructure projects, without writing. */
export interface RestructureProjection {
  /** The projected SKILL.md body (frontmatter excluded; LF normalized like `splitFrontmatter`'s body). */
  body: string
  /** One entry per distinct destination, in first-move order. */
  files: readonly RestructureProjectionFile[]
  /** The moved sections in request order (heading + destination), for the audit summary. */
  sections: readonly { readonly heading: string; readonly rel: string }[]
  /** Non-blocking findings for the operator (prose cross-references etc.). */
  warnings: readonly string[]
}

/** Input of {@link projectRestructure}. */
export interface RestructureProjectionInput {
  /** The SKILL.md body after the frontmatter block (LF normalized). */
  body: string
  moves: readonly SkillRestructureMove[]
  /** Current support listing (skill-root-relative); the planned destinations are
   * unioned in. `null` = the listing could not be read: citations cannot be
   * validated or associated, so the projection keeps the legacy link list. */
  files: readonly string[] | null
  /** Plan-time bytes per destination (absent = the file will be created). */
  current: ReadonlyMap<string, string | null>
  /** Library citation policy: `verify` resolves the post-change view, `refuse`
   * keeps the conservative "moved section cites support files" refusal. */
  citationPolicy?: CitationPolicy | undefined
}

/** A library-level restructure plan: the pure projection plus the final SKILL.md bytes. */
export interface RestructurePlan extends RestructureProjection {
  /**
   * The SKILL.md bytes this projection was computed from (the planner's input).
   *
   * A plan that names only its OUTPUT cannot be replayed against later bytes: the
   * approval seam stages this plan and must bind the same input the projection saw,
   * or approval would overwrite a body nobody planned (the plan's per-target
   * `expect` is `contentHash(source)`). Carrying the input on the plan keeps the
   * binding honest without a second read that a concurrent write could invalidate.
   */
  readonly source: string
  /** The bytes the write path stores for SKILL.md (frontmatter rebuilt with the file's own EOL). */
  readonly markdown: string
}

/** Result of {@link projectRestructure}. */
export type RestructureResult =
  | ({ ok: true } & RestructureProjection)
  | { ok: false; message: string }

/** Validate the move list's shape before any selection work. */
function moveShapeRefusal(moves: readonly SkillRestructureMove[]): string | null {
  if (moves.length === 0) return '重构至少需要一次章节搬移。'
  if (moves.length > MAX_RESTRUCTURE_MOVES) return `重构超过 ${MAX_RESTRUCTURE_MOVES} 次搬移。`
  for (const move of moves) {
    // V24-20a (v24): element-shape guard BEFORE the field reads — a null
    // element used to throw on `move.heading` instead of returning the
    // structured refusal the library owes every entry point. The `unknown`
    // view is deliberate: the declared element type promises an object, but
    // model/plan payloads have historically crossed that promise (V8-09).
    const raw: unknown = move
    if (raw === null || typeof raw !== 'object') return '每次重构搬移都必须是带 heading 的对象。'
    if (typeof move.heading !== 'string' || !move.heading.trim()) return '每次重构搬移都需要非空的 heading。'
    if ((move.start === undefined) !== (move.end === undefined)) return '子块搬移必须同时提供 start 和 end。'
    if (move.start !== undefined && (typeof move.start !== 'string' || typeof move.end !== 'string' || !move.start.trim() || !move.end.trim())) {
      return '子块搬移的 start/end 必须是匹配行的非空文本。'
    }
    const targetIssue = validateRestructureTarget(move.toFile)
    if (targetIssue) return targetIssue
  }
  return null
}

/**
 * Rewrite every root-view citation in `content` so it resolves from `file`.
 * Used for the moved section text and for a consolidation demote's body.
 * @param content - markdown written for the skill root.
 * @param file - the skill-root-relative file the text will live in.
 * @returns the text with every citation token replaced by its file-relative form.
 */
export function rewriteCitationsToFile(content: string, file: string): string {
  const report = resolveCitations({ content, file: 'SKILL.md', files: [] })
  const citations = report.refs.filter(ref => ref.kind === 'citation' && ref.target !== null)
  if (citations.length === 0) return content
  const lines = content.split('\n')
  for (const ref of citations) {
    const index = ref.line - 1
    const original = lines[index]
    if (original === undefined) continue
    const next = relativeCitationPath(file, ref.target as string)
    if (next === ref.raw) continue
    // Literal, every occurrence on the line (a link's text AND destination):
    // the plan's token is exactly what the resolver matched.
    lines[index] = original.split(ref.raw).join(next)
  }
  return lines.join('\n')
}

/** Root-view citation targets of one text, deduplicated and sorted. */
function rootCitationTargets(content: string): string[] {
  const report = resolveCitations({ content, file: 'SKILL.md', files: [] })
  return [...new Set(report.refs.filter(ref => ref.kind === 'citation' && ref.target !== null).map(ref => ref.target as string))].sort()
}

/** The directory part of a skill-root-relative path ('' for a root file). */
function directoryOf(path: string): string {
  const cut = path.lastIndexOf('/')
  return cut <= 0 ? '' : path.slice(0, cut)
}

/** The line references a moved heading still has in the kept body (warnings only). */
function proseCrossReferenceWarnings(body: string, headings: readonly string[]): string[] {
  const warnings: string[] = []
  const lines = body.split('\n')
  for (const heading of headings) {
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? ''
      // A pointer block names a support path, not a heading; skip it (and the
      // link list's paths) so a normal move never warns about itself.
      if (/^>\s*(?:详见|本节引用)/.test(line)) continue
      if (!line.includes(heading)) continue
      const shown = line.trim().length > 120 ? line.trim().slice(0, 120) + '…' : line.trim()
      warnings.push(`正文第 ${index + 1} 行仍以文字引用已搬走的章节「${heading}」：${shown}；请人工核对交叉引用的指向。`)
    }
  }
  return warnings
}

/**
 * Project one restructure without writing: the body, the destination files and
 * the non-blocking warnings. This is the ONLY planner; the write path, the
 * approval preview and the stage-time admissibility check call it.
 * @param input - body, moves, current support listing, destination baselines, policy.
 * @returns the projection or the refusal the caller returns verbatim.
 */
export function projectRestructure(input: RestructureProjectionInput): RestructureResult {
  const shape = moveShapeRefusal(input.moves)
  if (shape !== null) return { ok: false, message: shape }
  const selection = selectSections(input.body, input.moves.map(move => ({
    heading: move.heading,
    ...(move.start === undefined ? {} : { start: move.start }),
    ...(move.end === undefined ? {} : { end: move.end }),
  })))
  if (!selection.ok) return { ok: false, message: '重构被拒绝：' + selection.message }
  // The POST-change view: what exists now plus every destination this move creates.
  const postView: ReadonlySet<string> | null = input.files === null
    ? null
    : new Set([...input.files, ...input.moves.map(move => move.toFile)])
  const policy = input.citationPolicy ?? 'verify'
  const spans: Array<{ start: number; end: number; rel: string; heading: string; text: string; block: string[] }> = []
  const warnings: string[] = []
  for (let index = 0; index < selection.sections.length; index += 1) {
    const selected = selection.sections[index]
    if (selected === undefined) continue
    const move = input.moves[selected.requestIndex]
    if (move === undefined) continue
    const rel = move.toFile
    const original = selected.text
    const refs = supportRefs(original)
    // Design §2.2: `refuse` keeps the conservative "nothing leaves the skill, a
    // citation whose target is absent is the only failure mode" posture.
    if (policy === 'refuse' && refs.length > 0) {
      return {
        ok: false,
        message: `重构被拒绝：章节「## ${selected.heading}」引用了会留在原地的支撑文件（${refs.join(', ')}）：请拆开该章节，或连同它的文件一起搬。`,
      }
    }
    const rewritten = rewriteCitationsToFile(original, rel)
    if (postView !== null) {
      // POST-change validation: every citation the moved text carries must
      // resolve in the view that will exist after the write (current listing +
      // this projection's destinations). The root targets are compared directly
      // — the rewrite turns `references/absent.md` into a bare `absent.md`,
      // which a file-base scan cannot prove to be a citation anymore, and a
      // MISSING reference must still be refused.
      const missing = new Set<string>()
      for (const target of rootCitationTargets(original)) {
        if (postView.has(target) || postView.has(directoryOf(target))) continue
        missing.add(target)
      }
      for (const ref of resolveCitations({ content: rewritten, file: rel, files: [...postView] }).dangling) {
        missing.add(ref.target ?? ref.raw)
      }
      if (missing.size > 0) {
        return {
          ok: false,
          message: `重构被拒绝：章节「## ${selected.heading}」搬入 ${rel} 后引用的支撑文件不存在（${[...missing].join(', ')}）：请修正引用，或先创建该文件。`,
        }
      }
    }
    // With a scanned listing the child file keeps every link, so the parent's
    // duplicate list is dropped (the drift pointer signal associates the child's
    // citations). Without one, the list is the conservative body-level pointer.
    const block = pointerBlockLines(rel, postView === null ? rootCitationTargets(original).filter(target => target !== rel) : [])
    if (postView === null && block.length > 1) warnings.push(`支撑文件列表不可读：指针块保留「${rel}」的引用清单，未做重复裁剪。`)
    spans.push({ start: selected.start, end: selected.end, rel, heading: selected.heading, text: rewritten, block })
  }
  // Rebuild the body line-wise: a moved section collapses to its pointer block,
  // and the block sits between exactly one blank line on each side. The BODY's
  // own leading newline (the one after the closing frontmatter fence) is
  // structural: it is kept even when the first H2 is moved, or the rebuilt file
  // would splice the pointer onto the closing `---` line.
  const lines = input.body.split('\n')
  const byStart = new Map(spans.map(span => [span.start, span]))
  const rebuilt: string[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const span = byStart.get(i)
    if (span === undefined) {
      rebuilt.push(lines[i] ?? '')
      continue
    }
    // Collapse a blank run to ONE blank line, never removing the sole leading
    // blank (it is the body separator after the frontmatter block).
    while (rebuilt.length > 1 && rebuilt[rebuilt.length - 1] === '' && rebuilt[rebuilt.length - 2] === '') rebuilt.pop()
    if (rebuilt.length > 0 && rebuilt[rebuilt.length - 1] !== '') rebuilt.push('')
    rebuilt.push(...span.block)
    rebuilt.push('')
    i = span.end - 1
  }
  // Destinations append in first-move order; two moves into one file keep the
  // request order (the reviewer chose it).
  const byRel = new Map<string, string[]>()
  for (const span of spans) {
    const texts = byRel.get(span.rel) ?? []
    texts.push(span.text)
    byRel.set(span.rel, texts)
  }
  const files: RestructureProjectionFile[] = []
  for (const [rel, texts] of byRel) {
    const current = input.current.get(rel) ?? null
    files.push({ rel, content: appendMarkdownBlock(current?.trimEnd() ?? '', texts.join('\n\n')), current })
  }
  warnings.push(...proseCrossReferenceWarnings(rebuilt.join('\n'), spans.map(span => span.heading)))
  return { ok: true, body: rebuilt.join('\n'), files, sections: spans.map(({ heading, rel }) => ({ heading, rel })), warnings }
}
