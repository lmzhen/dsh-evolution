/**
 * Target-only content protection (17 §3.4.5 / DCR-OR-3, fixes MG-03).
 *
 * "Target-only" content is every heading (level >= 2), paragraph/list/code block of the existing
 * target body whose whitespace-normalized text does not occur in any merge partner's body. The
 * authoring prompt carries these blocks and the merge plan handler refuses a draft that drops
 * any of them (`TARGET_CONTENT_LOST`). The document title (H1) is not required: a merged draft
 * may restyle the title while keeping the target's substantive sections.
 */
import { readSkillDoc } from '../skills/skill-doc.ts'

export type TargetOnlyBlockKind = 'heading' | 'paragraph' | 'code'

export interface TargetOnlyBlock {
  kind: TargetOnlyBlockKind
  text: string
  normalized: string
}

export type TargetContentCheck =
  | { ok: true; targetOnly: TargetOnlyBlock[]; missing: [] }
  | { ok: false; code: 'TARGET_CONTENT_LOST'; targetOnly: TargetOnlyBlock[]; missing: TargetOnlyBlock[] }

type RawBlockKind = TargetOnlyBlockKind | 'title'

interface RawBlock {
  kind: RawBlockKind
  text: string
}

/** Whitespace/case-normalized text used for containment checks (never for display). */
export function normalizeContentText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase()
}

/** Body text without the frontmatter block (raw text when no valid block exists). */
export function bodyOf(content: string): string {
  return readSkillDoc(content)?.body ?? content
}

function flush(buf: string[], blocks: RawBlock[]): void {
  const text = buf.join('\n').trim()
  buf.length = 0
  if (text !== '') blocks.push({ kind: 'paragraph', text })
}

function rawBlocks(body: string): RawBlock[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n')
  const blocks: RawBlock[] = []
  let buf: string[] = []
  let fenced = false
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      if (!fenced) {
        flush(buf, blocks)
        fenced = true
        buf.push(line)
      } else {
        buf.push(line)
        const text = buf.join('\n').trim()
        buf = []
        fenced = false
        blocks.push({ kind: 'code', text })
      }
      continue
    }
    if (fenced) {
      buf.push(line)
      continue
    }
    if (line.trim() === '') {
      flush(buf, blocks)
      continue
    }
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line)
    if (heading !== null) {
      flush(buf, blocks)
      blocks.push({ kind: heading[1]!.length === 1 ? 'title' : 'heading', text: line.trim() })
      continue
    }
    buf.push(line)
  }
  if (fenced) {
    const text = buf.join('\n').trim()
    if (text !== '') blocks.push({ kind: 'code', text })
  } else {
    flush(buf, blocks)
  }
  return blocks
}

/**
 * Target-exclusive blocks: target body blocks absent from every merge partner body.
 * @param targetContent - full existing target SKILL.md.
 * @param sourceContents - full SKILL.md of the skills being merged into the target.
 */
export function targetOnlyBlocks(targetContent: string, sourceContents: readonly string[]): TargetOnlyBlock[] {
  const targetBody = bodyOf(targetContent)
  const sourceNorms = sourceContents.map((content) => normalizeContentText(bodyOf(content)))
  const seen = new Set<string>()
  const out: TargetOnlyBlock[] = []
  for (const block of rawBlocks(targetBody)) {
    if (block.kind === 'title') continue
    const normalized = normalizeContentText(block.text)
    if (normalized === '' || seen.has(normalized)) continue
    seen.add(normalized)
    if (sourceNorms.some((source) => source.includes(normalized))) continue
    out.push({ kind: block.kind, text: block.text, normalized })
  }
  return out
}

/** Which target-only blocks are absent from `draftContent` (empty = preserved). */
export function missingTargetOnly(targetOnly: readonly TargetOnlyBlock[], draftContent: string): TargetOnlyBlock[] {
  const draftNorm = normalizeContentText(bodyOf(draftContent))
  return targetOnly.filter((block) => !draftNorm.includes(block.normalized))
}

/**
 * Full target-only preservation check for one merge draft.
 * @returns ok, or `TARGET_CONTENT_LOST` with the missing blocks.
 */
export function checkTargetContentPreserved(input: {
  targetContent: string
  sourceContents: readonly string[]
  draftContent: string
}): TargetContentCheck {
  const targetOnly = targetOnlyBlocks(input.targetContent, input.sourceContents)
  const missing = missingTargetOnly(targetOnly, input.draftContent)
  if (missing.length > 0) return { ok: false, code: 'TARGET_CONTENT_LOST', targetOnly, missing }
  return { ok: true, targetOnly, missing: [] }
}
