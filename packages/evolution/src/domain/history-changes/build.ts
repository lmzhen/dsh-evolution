/** Orchestrator for `history.diff` optional change preview data (pure; no Node/IO/platform). */
import { readSkillDoc, type SkillDoc } from '../../shared/skilldoc.ts'
import type { ChangeFocus, HistoryChange, HistoryChangesData, HistoryMetaChange } from '../../shared/contract.ts'
import { scanSegments, positionsFor, type SegmentPosition } from './scan.ts'
import { buildFocus } from './focus.ts'
import { diffSegments, type DiffEvent } from './diff.ts'
import { cpLen, cpSlice, excerptOf, htmlFlag, isWhitespaceOnly, nonBlankLines, refsFlag } from './probe.ts'

const MAX_RAW = 200_000
const MAX_LINES = 8000
const MAX_SEGMENTS = 1000
const MAX_CHANGES = 20
const MAX_CHANGE_CHARS = 24_000
const MAX_RENDERABLE = 6000
const META_MAX = 2000
const FRIENDLY = ['name', 'description', 'whenToUse'] as const

interface MetaResult {
  readonly metaChanges: HistoryMetaChange[]
  readonly metaOtherChanged: boolean
  readonly metaTruncated: boolean
  readonly metaDiffHidden: boolean
  readonly metaUnavailable: boolean
}
function stable(value: unknown): string {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'string') return 's:' + JSON.stringify(value)
  if (typeof value === 'number') return 'n:' + (Number.isNaN(value) ? 'NaN' : value === Infinity ? 'Inf' : value === -Infinity ? '-Inf' : String(value))
  if (typeof value === 'boolean') return 'b:' + String(value)
  if (Array.isArray(value)) return '[' + value.map((v) => stable(v)).join(',') + ']'
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    return '{' + Object.keys(obj).sort().filter((k) => obj[k] !== undefined).map((k) => JSON.stringify(k) + ':' + stable(obj[k])).join(',') + '}'
  }
  return 'x:' + String(value)
}
function stripFriendly(root: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(root)) if (!(FRIENDLY as readonly string[]).includes(k)) out[k] = v
  return out
}
function metaClip(value: string): { text: string; cut: boolean } {
  const n = cpLen(value)
  return n <= META_MAX ? { text: value, cut: false } : { text: cpSlice(value, META_MAX) + '…', cut: true }
}
function buildMeta(oldDoc: SkillDoc, newDoc: SkillDoc): MetaResult {
  const unavailable = oldDoc.strictFailed || newDoc.strictFailed || oldDoc.platformStringSplit.length > 0 || newDoc.platformStringSplit.length > 0
  if (unavailable) return { metaChanges: [], metaOtherChanged: false, metaTruncated: false, metaDiffHidden: false, metaUnavailable: true }
  const metaChanges: HistoryMetaChange[] = []
  let metaTruncated = false; let metaDiffHidden = false
  for (const field of FRIENDLY) {
    const oldV = oldDoc.frontmatter[field] ?? ''; const newV = newDoc.frontmatter[field] ?? ''
    if (oldV === newV) continue
    const hidden = (cpLen(oldV) > META_MAX || cpLen(newV) > META_MAX) && cpSlice(oldV, META_MAX) === cpSlice(newV, META_MAX)
    const o = metaClip(oldV); const n = metaClip(newV)
    if (o.cut || n.cut) metaTruncated = true
    if (hidden) metaDiffHidden = true
    metaChanges.push({ field, old: o.text, new: n.text, ...(hidden ? { hidden: true as const } : {}) })
  }
  const oldOther = stable(stripFriendly(oldDoc.strictRoot ?? {})); const newOther = stable(stripFriendly(newDoc.strictRoot ?? {}))
  return { metaChanges, metaOtherChanged: oldOther !== newOther, metaTruncated, metaDiffHidden, metaUnavailable: false }
}
function sideFlags(kind: 'added' | 'removed' | 'modified', oldPos: SegmentPosition, newPos: SegmentPosition): { oldSection?: string; newSection?: string; oldStart?: true; newStart?: true; heading?: true } {
  const heading = kind === 'removed' ? oldPos.heading : kind === 'added' ? newPos.heading : (oldPos.heading === true && newPos.heading === true)
  if (kind === 'removed') return { ...(oldPos.section === undefined ? {} : { oldSection: oldPos.section }), ...(oldPos.start === true ? { oldStart: true as const } : {}), ...(heading === true ? { heading: true as const } : {}) }
  return { ...(newPos.section === undefined ? {} : { newSection: newPos.section }), ...(newPos.start === true ? { newStart: true as const } : {}), ...(heading === true ? { heading: true as const } : {}) }
}
function makeChange(event: DiffEvent, oldSegs: readonly string[], newSegs: readonly string[], oldPos: readonly SegmentPosition[], newPos: readonly SegmentPosition[]): { change: HistoryChange; cost: number } {
  const oldText = event.oldIndex === undefined ? undefined : oldSegs[event.oldIndex]
  const newText = event.newIndex === undefined ? undefined : newSegs[event.newIndex]
  const oldP = event.oldIndex === undefined ? ({} as SegmentPosition) : (oldPos[event.oldIndex] ?? {})
  const newP = event.newIndex === undefined ? ({} as SegmentPosition) : (newPos[event.newIndex] ?? {})
  const flags = sideFlags(event.kind, oldP, newP)
  const modified = event.kind === 'modified'
  const whitespaceOnly = modified && oldText !== undefined && newText !== undefined && isWhitespaceOnly(oldText, newText)
  const base = { kind: event.kind, ...flags, ...(whitespaceOnly ? { whitespaceOnly: true as const } : {}) }
  const big = (oldText !== undefined && cpLen(oldText) > MAX_RENDERABLE) || (newText !== undefined && cpLen(newText) > MAX_RENDERABLE)
  if (big) {
    const focus: ChangeFocus | undefined = modified && !whitespaceOnly && oldText !== undefined && newText !== undefined ? buildFocus(oldText, newText) : undefined
    const excerpt = event.kind === 'added' && newText !== undefined ? excerptOf(newText) : event.kind === 'removed' && oldText !== undefined ? excerptOf(oldText) : undefined
    const cost = cpLen(oldText ?? '') + cpLen(newText ?? '') + cpLen(excerpt ?? '')
    return { change: { ...base, mode: 'omitted', reason: 'large', ...(excerpt === undefined ? {} : { excerpt }), ...(focus === undefined ? {} : { focus }) }, cost }
  }
  const refs = (oldText !== undefined && refsFlag(oldText)) || (newText !== undefined && refsFlag(newText))
  const focus = modified && !whitespaceOnly && oldText !== undefined && newText !== undefined ? buildFocus(oldText, newText) : undefined
  const common = { ...base, ...(focus === undefined ? {} : { focus }), ...(oldText === undefined ? {} : { oldText }), ...(newText === undefined ? {} : { newText }) }
  const cost = cpLen(oldText ?? '') + cpLen(newText ?? '')
  if (refs) return { change: { ...common, mode: 'plain', reason: 'refs' }, cost }
  const html = (oldText !== undefined && htmlFlag(oldText)) || (newText !== undefined && htmlFlag(newText))
  return { change: { ...common, mode: 'markdown', ...(html ? { html: true as const } : {}) }, cost }
}
function readyChanges(oldDoc: SkillDoc, newDoc: SkillDoc): HistoryChangesData | null {
  const oldSegs = scanSegments(oldDoc.body); const newSegs = scanSegments(newDoc.body)
  if (oldSegs.length > MAX_SEGMENTS || newSegs.length > MAX_SEGMENTS) return null
  const sameLines = nonBlankLines(oldDoc.body).join('\n') === nonBlankLines(newDoc.body).join('\n')
  const diff = sameLines ? { events: [] as DiffEvent[], reordered: false } : diffSegments(oldSegs, newSegs)
  const oldPos = positionsFor(oldSegs); const newPos = positionsFor(newSegs)
  const meta = buildMeta(oldDoc, newDoc)
  const totalChanges = diff.events.length
  const changes: HistoryChange[] = []
  let used = 0
  for (const event of diff.events) {
    if (changes.length >= MAX_CHANGES) break
    const built = makeChange(event, oldSegs, newSegs, oldPos, newPos)
    if (changes.length > 0 && used + built.cost > MAX_CHANGE_CHARS) break
    changes.push(built.change); used += built.cost
  }
  return {
    status: 'ready', changes, totalChanges,
    metaChanges: meta.metaChanges, metaOtherChanged: meta.metaOtherChanged, metaTruncated: meta.metaTruncated,
    metaDiffHidden: meta.metaDiffHidden, metaUnavailable: meta.metaUnavailable,
    reordered: diff.reordered, bodyChanged: oldDoc.body !== newDoc.body, truncated: changes.length < totalChanges,
  }
}
function rawTooLarge(raw: string): boolean {
  return cpLen(raw) > MAX_RAW || raw.split('\n').length > MAX_LINES
}
/** Build the optional `changes` payload for `history.diff`; never throws. */
export function buildHistoryChanges(oldRaw: string | null, newRaw: string): HistoryChangesData {
  try {
    if (oldRaw === null) return { status: 'fallback', reason: 'missing' }
    if (rawTooLarge(oldRaw) || rawTooLarge(newRaw)) return { status: 'fallback', reason: 'too-large' }
    const oldDoc = readSkillDoc(oldRaw); const newDoc = readSkillDoc(newRaw)
    if (oldDoc === null || newDoc === null) return { status: 'fallback', reason: 'parse-failed' }
    const built = readyChanges(oldDoc, newDoc)
    if (built === null) return { status: 'fallback', reason: 'too-large' }
    return built
  } catch {
    return { status: 'fallback', reason: 'error' }
  }
}
