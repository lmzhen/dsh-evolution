/**
 * The ONE restructure projection (28 §3.4; old `restructure-plan.ts` with CS-01
 * BOM repair and CS-15 same-EOL pointer/append blocks).
 *
 * A restructure moves whole H2 sections out of `SKILL.md` into `references/*.md`
 * support files. Moved text is rewritten from the root view to the new file's
 * directory (every occurrence on a line), a pointer block replaces the section, and
 * the citation gate runs on the POST-change view (current listing plus every
 * destination this projection creates). Pure: callers pass the body, the listing
 * and the plan-time destination bytes.
 */
import { indexReferences, scanSupportRefs } from '../../diagnosis/reference-citations.ts'
import { rewriteCitationsToFile } from './reference-rewrite.ts'
import { selectSections } from '../../shared/references.ts'
import { appendMarkdownBlock, pointerBlockLines, readSkillDoc, renderSkillDoc, withBody } from './skill-doc.ts'
import { WIN32_RESERVED_DEVICE_NAMES, validateSupportPath } from './skill-identity.ts'

/** Library citation policy: `verify` resolves the post-change view, `refuse` keeps the conservative refusal. */
export type CitationPolicy = 'verify' | 'refuse'

/** One section move of a restructure proposal. */
export interface SkillRestructureMove {
  /** The H2 heading title; the leading `## ` prefix is optional. */
  heading: string
  /** Optional inclusive content anchors inside the heading; both must be provided together. */
  start?: string | undefined
  end?: string | undefined
  /** Destination support file: `references/<topic>.md` only. */
  toFile: string
}

/** Upper bound of moves per restructure proposal. */
export const MAX_RESTRUCTURE_MOVES = 5

/** Restructure targets are plain markdown files under references/ — no subdirectories, no `..`, no other support kind. */
export const RESTRUCTURE_TARGET_RE = /^references\/[a-z0-9](?!.*\.\.)[a-z0-9._-]*\.md$/

/**
 * Validate one restructure destination: `references/<topic>.md`, no traversal, and
 * not a Windows reserved device stem (so the created file stays reopenable).
 * @param filePath - the proposed destination.
 * @returns the refusal reason, or null when usable.
 */
export function validateRestructureTarget(filePath: string): string | null {
  if (!RESTRUCTURE_TARGET_RE.test(filePath)) return `toFile must be references/<topic>.md (got "${filePath}").`
  const file = filePath.slice(filePath.lastIndexOf('/') + 1)
  const stem = file.split('.')[0]?.toLowerCase() ?? ''
  if (WIN32_RESERVED_DEVICE_NAMES.has(stem)) return `toFile "${filePath}" uses a Windows reserved device name.`
  if (validateSupportPath(filePath) !== null) return `toFile "${filePath}" is not a legal support path.`
  return null
}

/** One projected destination file. */
export interface RestructureProjectionFile {
  /** Skill-root-relative destination. */
  rel: string
  /** Bytes the write path stores (current file with the moved text appended, or a new file). */
  content: string
  /** Plan-time bytes of the destination (null = absent), used as the write's CAS baseline. */
  current: string | null
}

/** What one restructure projects, without writing. */
export interface RestructureProjection {
  /** The projected SKILL.md body (frontmatter excluded; LF normalized). */
  body: string
  /** One entry per distinct destination, in first-move order. */
  files: readonly RestructureProjectionFile[]
  /** The moved sections in request order (heading + destination), for the audit summary. */
  sections: readonly { readonly heading: string; readonly rel: string }[]
  /** Non-blocking findings for the operator (prose cross-references etc.). */
  warnings: readonly string[]
  /** Present when full `markdown` was supplied: the input bytes (CAS baseline). */
  source?: string | undefined
  /** Present when full `markdown` was supplied: the full rendered SKILL.md (BOM repaired, `nl` kept). */
  markdown?: string | undefined
}

/** Input of {@link projectRestructure}. */
export interface RestructureProjectionInput {
  /** The SKILL.md body after the frontmatter block (LF normalized); ignored when `markdown` is supplied. */
  body?: string | undefined
  /** Full current SKILL.md: its body is authoritative and `source`/`markdown` are produced through the codec (CS-01). */
  markdown?: string | undefined
  moves: readonly SkillRestructureMove[]
  /** Current support listing (file-only); destinations are unioned in. `null` = unreadable (conservative branch). */
  files: readonly string[] | null
  /** Plan-time bytes per destination (absent = the file will be created); null = known absent. */
  current: ReadonlyMap<string, string | null>
  /** Citation policy; default `verify`. */
  citationPolicy?: CitationPolicy | undefined
}

export type RestructureResult =
  | ({ ok: true } & RestructureProjection)
  | { ok: false; code: string; message: string }

interface Span {
  start: number
  end: number
  rel: string
  heading: string
  text: string
  block: string[]
}

/** Validate the move list's shape before any selection work. */
function moveShapeRefusal(moves: readonly SkillRestructureMove[]): string | null {
  if (moves.length === 0) return '重构至少需要一次章节搬移。'
  if (moves.length > MAX_RESTRUCTURE_MOVES) return `重构超过 ${MAX_RESTRUCTURE_MOVES} 次搬移。`
  for (const move of moves) {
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

/** Root-view citation targets of one text, deduplicated and sorted. */
function rootCitationTargets(content: string): string[] {
  const report = indexReferences({ content, file: 'SKILL.md', files: [] })
  return [...new Set(report.refs.filter((ref) => ref.kind === 'citation' && ref.target !== null).map((ref) => ref.target as string))].sort()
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
      if (/^>\s*(?:详见|本节引用)/.test(line)) continue
      if (!line.includes(heading)) continue
      const shown = line.trim().length > 120 ? line.trim().slice(0, 120) + '…' : line.trim()
      warnings.push(`正文第 ${index + 1} 行仍以文字引用已搬走的章节「${heading}」：${shown}；请人工核对交叉引用的指向。`)
    }
  }
  return warnings
}

/** Build one moved span: policy refusal, full-line rewrite, post-change citation gate and pointer block. */
function buildSpan(
  selected: { heading: string; start: number; end: number; text: string },
  move: SkillRestructureMove,
  postView: ReadonlySet<string> | null,
  policy: CitationPolicy,
  warnings: string[],
): { ok: true; span: Span } | { ok: false; message: string } {
  const rel = move.toFile
  const original = selected.text
  if (policy === 'refuse' && scanSupportRefs(original).length > 0) {
    return {
      ok: false,
      message: `重构被拒绝：章节「## ${selected.heading}」引用了会留在原地的支撑文件（${scanSupportRefs(original).join(', ')}）：请拆开该章节，或连同它的文件一起搬。`,
    }
  }
  const rewritten = rewriteCitationsToFile(original, rel)
  if (postView !== null) {
    const missing = new Set<string>()
    for (const target of rootCitationTargets(original)) {
      if (postView.has(target) || postView.has(directoryOf(target))) continue
      missing.add(target)
    }
    for (const ref of indexReferences({ content: rewritten, file: rel, files: [...postView] }).dangling) {
      missing.add(ref.target ?? ref.raw)
    }
    if (missing.size > 0) {
      return {
        ok: false,
        message: `重构被拒绝：章节「## ${selected.heading}」搬入 ${rel} 后引用的支撑文件不存在（${[...missing].join(', ')}）：请修正引用，或先创建该文件。`,
      }
    }
  }
  const block = pointerBlockLines(rel, postView === null ? rootCitationTargets(original).filter((target) => target !== rel) : [])
  if (postView === null && block.length > 1) warnings.push(`支撑文件列表不可读：指针块保留「${rel}」的引用清单，未做重复裁剪。`)
  return { ok: true, span: { start: selected.start, end: selected.end, rel, heading: selected.heading, text: rewritten, block } }
}

/** Rebuild the body line-wise: a moved section collapses to its pointer block between single blank lines. */
function rebuildBody(body: string, spans: readonly Span[]): string {
  const lines = body.split('\n')
  const byStart = new Map(spans.map((span) => [span.start, span]))
  const rebuilt: string[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const span = byStart.get(i)
    if (span === undefined) {
      rebuilt.push(lines[i] ?? '')
      continue
    }
    // Collapse a blank run to ONE blank line, never removing the sole leading blank.
    while (rebuilt.length > 1 && rebuilt[rebuilt.length - 1] === '' && rebuilt[rebuilt.length - 2] === '') rebuilt.pop()
    if (rebuilt.length > 0 && rebuilt[rebuilt.length - 1] !== '') rebuilt.push('')
    rebuilt.push(...span.block)
    rebuilt.push('')
    i = span.end - 1
  }
  return rebuilt.join('\n')
}

/**
 * Project one restructure without writing: the body, the destination files and the
 * non-blocking warnings. Body-only input (`body`) matches the old body projection;
 * full-document input (`markdown`) also returns `source`/`markdown`, repaired
 * through the codec (BOM removed, `nl` kept — CS-01).
 * @param input - body or full markdown, moves, support listing, destination baselines, policy.
 * @returns the projection or the refusal the caller returns verbatim.
 */
export function projectRestructure(input: RestructureProjectionInput): RestructureResult {
  let body: string
  let doc: ReturnType<typeof readSkillDoc> = null
  if (input.markdown !== undefined) {
    doc = readSkillDoc(input.markdown)
    if (doc === null) return { ok: false, code: 'frontmatter', message: 'SKILL.md 没有有效的 frontmatter；拒绝重构。' }
    body = doc.body
  } else {
    body = input.body ?? ''
  }
  const shape = moveShapeRefusal(input.moves)
  if (shape !== null) return { ok: false, code: 'move-shape', message: shape }
  const selection = selectSections(body, input.moves.map((move) => ({
    heading: move.heading,
    ...(move.start === undefined ? {} : { start: move.start }),
    ...(move.end === undefined ? {} : { end: move.end }),
  })))
  if (!selection.ok) return { ok: false, code: selection.code, message: '重构被拒绝：' + selection.message }
  const postView: ReadonlySet<string> | null = input.files === null
    ? null
    : new Set([...input.files, ...input.moves.map((move) => move.toFile)])
  const policy = input.citationPolicy ?? 'verify'
  const spans: Span[] = []
  const warnings: string[] = []
  for (let index = 0; index < selection.sections.length; index += 1) {
    const selected = selection.sections[index]
    if (selected === undefined) continue
    const move = input.moves[selected.requestIndex]
    if (move === undefined) continue
    const built = buildSpan(selected, move, postView, policy, warnings)
    if (!built.ok) return { ok: false, code: 'citations', message: built.message }
    spans.push(built.span)
  }
  const nextBody = rebuildBody(body, spans)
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
  warnings.push(...proseCrossReferenceWarnings(nextBody, spans.map((span) => span.heading)))
  const sections = spans.map(({ heading, rel }) => ({ heading, rel }))
  if (doc !== null && input.markdown !== undefined) {
    return {
      ok: true,
      body: nextBody,
      files,
      sections,
      warnings,
      source: input.markdown,
      markdown: renderSkillDoc(withBody(doc, nextBody)),
    }
  }
  return { ok: true, body: nextBody, files, sections, warnings }
}
