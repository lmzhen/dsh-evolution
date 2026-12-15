/**
 * Pure formatting helpers: local date/time, relative ages, bounded line diffs over the contract's
 * text hunks and `FileDiff` previews, and version-action labels. No DOM, no Intl dependency, so the
 * same functions run in the browser and in node:test.
 */
import type { FileDiff, TextDiffHunk, VersionActionKind } from '../shared/contract.ts'
import type { Translate } from './i18n/index.ts'

function pad2(n: number): string {
  return n < 10 ? '0' + String(n) : String(n)
}

/** `YYYY-MM-DD HH:mm` in the reader's local timezone; a non-finite value reads as '' */
export function formatDateTime(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return ''
  const d = new Date(ms)
  return String(d.getFullYear()) + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes())
}

/** `YYYY-MM-DD` in local time; '' for a non-finite value. */
export function formatDate(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return ''
  const d = new Date(ms)
  return String(d.getFullYear()) + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
}

export interface AgeBucket {
  readonly unit: 'now' | 'minutes' | 'hours' | 'days' | 'months' | 'years'
  readonly n: number
}

/** Bucket an elapsed time (ms) into the same units the old approval card used. */
export function ageBucket(at: number | null | undefined, now: number = Date.now()): AgeBucket {
  if (at === null || at === undefined || !Number.isFinite(at)) return { unit: 'now', n: 0 }
  const diff = Math.max(0, now - at)
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 1) return { unit: 'now', n: 0 }
  if (minutes < 60) return { unit: 'minutes', n: minutes }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return { unit: 'hours', n: hours }
  const days = Math.floor(hours / 24)
  if (days < 30) return { unit: 'days', n: days }
  const months = Math.floor(days / 30)
  if (months < 12) return { unit: 'months', n: months }
  return { unit: 'years', n: Math.floor(months / 12) }
}

const AGE_KEYS: Readonly<Record<AgeBucket['unit'], string>> = {
  now: 'approvalAgeNow',
  minutes: 'approvalAgeMinutes',
  hours: 'approvalAgeHours',
  days: 'approvalAgeDays',
  months: 'approvalAgeMonths',
  years: 'approvalAgeYears',
}

/** "3 days ago" using the reviewed approval-age copy (`approvalAge*`, with singular `.one` forms). */
export function approvalAgeText(t: Translate, at: number | null | undefined, now: number = Date.now()): string {
  const bucket = ageBucket(at, now)
  if (bucket.unit === 'now') return t('approvalAgeNow')
  return t(AGE_KEYS[bucket.unit] as Parameters<Translate>[0], { n: bucket.n })
}

const TIME_KEYS: Readonly<Record<AgeBucket['unit'], string>> = {
  now: 'time.now',
  minutes: 'time.minutes',
  hours: 'time.hours',
  days: 'time.days',
  months: 'time.months',
  years: 'time.years',
}

/** "3 days ago" for generic timestamps, using the old `time.*` copy. */
export function timeAgoText(t: Translate, at: number | null | undefined, now: number = Date.now()): string {
  const bucket = ageBucket(at, now)
  if (bucket.unit === 'now') return t('time.now')
  return t(TIME_KEYS[bucket.unit] as Parameters<Translate>[0], { n: bucket.n })
}

/** Display one parameter value: absent reads as an em dash; containers as compact JSON. */
export function displayValue(value: unknown): string {
  if (value === undefined) return '—'
  if (value === null) return '—'
  if (typeof value === 'string') return value === '' ? '—' : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

/** Split text into lines without inventing a trailing empty line from a final newline. */
export function splitLines(text: string): string[] {
  if (text === '') return []
  const normalized = text.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines
}

/** One rendered diff row; context rows only appear if the caller asks for them. */
export interface DiffRow {
  readonly side: 'ctx' | 'add' | 'del'
  readonly text: string
}

export interface DiffBlock {
  readonly rows: readonly DiffRow[]
  /** Rows dropped by the display bound; 0 when everything fit. */
  readonly omitted: number
  readonly added: number
  readonly removed: number
}

/**
 * Bounded line diff between two texts: trim common head/tail lines, then list deletions before
 * additions. Not a minimal edit script (the contract's hunks are already changed regions); a
 * long block is cut at `maxRows` and reports how many rows were dropped.
 */
export function lineDiff(before: string | undefined, after: string | undefined, maxRows: number = 80): DiffBlock {
  const oldLines = before === undefined ? [] : splitLines(before)
  const newLines = after === undefined ? [] : splitLines(after)
  let head = 0
  while (head < oldLines.length && head < newLines.length && oldLines[head] === newLines[head]) head += 1
  let oldEnd = oldLines.length
  let newEnd = newLines.length
  while (oldEnd > head && newEnd > head && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1
    newEnd -= 1
  }
  const changedOld = oldLines.slice(head, oldEnd)
  const changedNew = newLines.slice(head, newEnd)
  const all: DiffRow[] = [
    ...changedOld.map((text): DiffRow => ({ side: 'del', text })),
    ...changedNew.map((text): DiffRow => ({ side: 'add', text })),
  ]
  const rows = all.length > maxRows ? all.slice(0, maxRows) : all
  return { rows, omitted: Math.max(0, all.length - rows.length), added: changedNew.length, removed: changedOld.length }
}

/** Group `history.diff` text hunks by path, keeping the server's order. */
export interface HunkGroup {
  readonly path: string
  readonly hunks: readonly TextDiffHunk[]
}

export function groupHunksByPath(hunks: readonly TextDiffHunk[]): HunkGroup[] {
  const groups: HunkGroup[] = []
  const index = new Map<string, number>()
  for (const hunk of hunks) {
    const at = index.get(hunk.path)
    if (at === undefined) {
      index.set(hunk.path, groups.length)
      groups.push({ path: hunk.path, hunks: [hunk] })
    } else {
      groups[at] = { path: hunk.path, hunks: [...groups[at]!.hunks, hunk] }
    }
  }
  return groups
}

/** One preview file (`FileDiff`) rendered as a bounded diff; binary files state their summary. */
export interface PreviewFileBlock {
  readonly path: string
  readonly kind: FileDiff['kind']
  readonly binary: boolean
  readonly summary?: string
  readonly block: DiffBlock
}

export function previewFileBlock(file: FileDiff, maxRows: number = 80): PreviewFileBlock {
  const binary = file.binary === true
  if (binary) return { path: file.path, kind: file.kind, binary: true, ...(file.summary === undefined ? {} : { summary: file.summary }), block: { rows: [], omitted: 0, added: 0, removed: 0 } }
  const before = file.kind === 'added' && file.beforeText === undefined ? '' : file.beforeText
  const after = file.kind === 'deleted' && file.afterText === undefined ? '' : file.afterText
  return { path: file.path, kind: file.kind, binary: false, ...(file.summary === undefined ? {} : { summary: file.summary }), block: lineDiff(before, after, maxRows) }
}

const ACTION_KEYS: Readonly<Record<string, string>> = {
  baseline: 'skills.action.baseline',
  create: 'skills.action.create',
  patch: 'skills.action.patch',
  update: 'skills.action.update',
  restore: 'skills.action.restore',
  undo: 'skills.action.restore',
  delete: 'skills.action.delete',
  archive: 'skills.action.archive',
  consolidate: 'skills.action.consolidate',
  restructure: 'skills.action.restructure',
  extract: 'skills.action.extract',
  merge: 'skills.action.merge',
  'support-write': 'skills.action.support-write',
  'support-remove': 'skills.action.support-remove',
  other: 'skills.action.other',
}

/** Localized label for a version's action kind; unknown kinds read as "other write". */
export function actionLabel(t: Translate, kind: string | undefined): string {
  return t((ACTION_KEYS[kind ?? 'other'] ?? 'skills.action.other') as Parameters<Translate>[0])
}

/** Whether an action kind is one the server marks as revertable; the server's own `undoable` wins. */
export function fallbackUndoable(kind: VersionActionKind | string | undefined): boolean {
  return kind !== 'baseline' && kind !== 'archive' && kind !== 'delete' && kind !== 'support-write' && kind !== 'support-remove'
}
