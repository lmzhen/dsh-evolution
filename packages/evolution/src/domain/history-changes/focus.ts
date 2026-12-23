/** Pure "改动处" excerpt builder: bounded plain-text diff windows (never a Markdown renderer). */
import type { ChangeFocus } from '../../shared/contract.ts'
import { isTableSegment } from './probe.ts'

const FOCUS_MAX = 240
const FOCUS_RUNS = 3
const CONTEXT = 24
const MAX_LINES = 400
const MAX_CELLS = 200_000
const UNIT_MAX = 80
const TABLE_HEADER_MAX = 80

function cp(text: string): string[] { return [...text] }
function clip(text: string, max = FOCUS_MAX): { text: string; clipped: boolean } {
  const arr = cp(text)
  return arr.length <= max ? { text, clipped: false } : { text: arr.slice(0, max - 1).join('') + '…', clipped: true }
}
function lcsPairs(a: readonly string[], b: readonly string[]): Array<[number, number]> | null {
  if (a.length * b.length > MAX_CELLS) return null
  const n = a.length; const m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i]![j] = a[i] === b[j] ? 1 + (dp[i + 1]![j + 1] ?? 0) : Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0)
    }
  }
  const pairs: Array<[number, number]> = []
  let i = 0; let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) { pairs.push([i, j]); i += 1; j += 1 } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) i += 1
    else j += 1
  }
  return pairs
}
function trimCommon(oldLines: readonly string[], newLines: readonly string[]): { oldMid: string[]; newMid: string[] } {
  let p = 0
  while (p < oldLines.length && p < newLines.length && oldLines[p] === newLines[p]) p += 1
  let s = 0
  while (s < oldLines.length - p && s < newLines.length - p && oldLines[oldLines.length - 1 - s] === newLines[newLines.length - 1 - s]) s += 1
  return { oldMid: oldLines.slice(p, oldLines.length - s), newMid: newLines.slice(p, newLines.length - s) }
}
function charWindow(oldLine: string, newLine: string): { old: string; new: string; clipped: boolean } {
  const a = cp(oldLine); const b = cp(newLine)
  let p = 0
  while (p < a.length && p < b.length && a[p] === b[p]) p += 1
  let s = 0
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s += 1
  const oldDiff = a.slice(p, a.length - s); const newDiff = b.slice(p, b.length - s)
  const preA = a.slice(Math.max(0, p - CONTEXT), p); const postA = a.slice(a.length - s, a.length - s + CONTEXT)
  const preB = b.slice(Math.max(0, p - CONTEXT), p); const postB = b.slice(b.length - s, b.length - s + CONTEXT)
  const lead = p > CONTEXT; const trail = s > CONTEXT
  return {
    old: (lead ? '…' : '') + preA.join('') + oldDiff.join('') + postA.join('') + (trail ? '…' : ''),
    new: (lead ? '…' : '') + preB.join('') + newDiff.join('') + postB.join('') + (trail ? '…' : ''),
    clipped: lead || trail,
  }
}
interface Unit { readonly text: string; readonly start: number; readonly end: number }
function sentenceUnits(line: string): Unit[] {
  const chars = cp(line)
  const units: Unit[] = []
  let start = 0
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] ?? ''
    const isEnd = '。！？!?；;'.includes(ch) || (ch === '.' && (i + 1 >= chars.length || /\s/.test(chars[i + 1] ?? '')))
    if (isEnd) { units.push({ text: chars.slice(start, i + 1).join(''), start, end: i + 1 }); start = i + 1 }
  }
  if (start < chars.length) units.push({ text: chars.slice(start).join(''), start, end: chars.length })
  return units.filter((u) => u.text.trim() !== '')
}
function joinUnits(chars: readonly string[], units: readonly Unit[], from: number, to: number): { text: string; truncated: boolean } {
  if (from >= to || units.length === 0) return { text: '', truncated: false }
  const start = units[Math.max(0, from)]?.start ?? 0
  const end = units[Math.min(units.length - 1, to - 1)]?.end ?? 0
  const s = Math.max(0, start - CONTEXT)
  const e = Math.min(chars.length, end + CONTEXT)
  return {
    text: (s > 0 ? '…' : '') + chars.slice(s, e).join('') + (e < chars.length ? '…' : ''),
    truncated: s > 0 || e < chars.length,
  }
}
function sentenceRuns(oldLine: string, newLine: string): { old: string; new: string; clipped: boolean } | null {
  const oldUnits = sentenceUnits(oldLine); const newUnits = sentenceUnits(newLine)
  if (oldUnits.length <= 1 && newUnits.length <= 1) return null
  if (oldUnits.length > UNIT_MAX || newUnits.length > UNIT_MAX) return null
  const pairs = lcsPairs(oldUnits.map((u) => u.text), newUnits.map((u) => u.text))
  if (pairs === null) return null
  const oldChars = cp(oldLine); const newChars = cp(newLine)
  const runs: Array<{ old: string; new: string; truncated: boolean }> = []
  let oi = 0; let ni = 0
  for (const [po, pn] of pairs) {
    if (po > oi || pn > ni) {
      const oldRun = joinUnits(oldChars, oldUnits, oi, po); const newRun = joinUnits(newChars, newUnits, ni, pn)
      runs.push({ old: oldRun.text, new: newRun.text, truncated: oldRun.truncated || newRun.truncated })
    }
    oi = po + 1; ni = pn + 1
  }
  if (oi < oldUnits.length || ni < newUnits.length) {
    const oldRun = joinUnits(oldChars, oldUnits, oi, oldUnits.length); const newRun = joinUnits(newChars, newUnits, ni, newUnits.length)
    runs.push({ old: oldRun.text, new: newRun.text, truncated: oldRun.truncated || newRun.truncated })
  }
  if (runs.length === 0) return null
  const clipped = runs.length > FOCUS_RUNS || runs.some((r) => r.truncated)
  return { old: runs.slice(0, FOCUS_RUNS).map((r) => r.old).join(' … '), new: runs.slice(0, FOCUS_RUNS).map((r) => r.new).join(' … '), clipped }
}
function lineRuns(oldMid: readonly string[], newMid: readonly string[]): { old: string; new: string; clipped: boolean } | null {
  if (oldMid.length <= MAX_LINES && newMid.length <= MAX_LINES) {
    const pairs = lcsPairs(oldMid, newMid)
    if (pairs !== null) {
      const runs: Array<{ old: string; new: string }> = []
      let oi = 0; let ni = 0
      const emit = (oEnd: number, nEnd: number): void => {
        const o = oldMid.slice(oi, oEnd).join('\n'); const n = newMid.slice(ni, nEnd).join('\n')
        if (o !== '' || n !== '') runs.push({ old: o, new: n })
        oi = oEnd; ni = nEnd
      }
      for (const [po, pn] of pairs) { emit(po, pn); oi += 1; ni += 1 }
      emit(oldMid.length, newMid.length)
      if (runs.length > 0) {
        return { old: runs.slice(0, FOCUS_RUNS).map((r) => r.old).join(' … '), new: runs.slice(0, FOCUS_RUNS).map((r) => r.new).join(' … '), clipped: runs.length > FOCUS_RUNS }
      }
    }
  }
  return null
}
function firstDifferingLine(oldMid: readonly string[], newMid: readonly string[]): { old: string; new: string } | null {
  const n = Math.max(oldMid.length, newMid.length)
  for (let i = 0; i < n; i += 1) {
    const a = oldMid[i] ?? ''; const b = newMid[i] ?? ''
    if (a !== b) {
      if (a === '' || b === '') return { old: a, new: b }
      const w = charWindow(a, b); return { old: w.old, new: w.new }
    }
  }
  return null
}
function withTableHeader(oldText: string, newText: string, oldFocus: string, newFocus: string): { old: string; new: string; headerCut: boolean } {
  const oldTable = isTableSegment(oldText); const newTable = isTableSegment(newText)
  if (!oldTable && !newTable) return { old: oldFocus, new: newFocus, headerCut: false }
  const firstLine = (text: string): string => (text.split('\n').find((l) => l.trim() !== '') ?? '').trim()
  const oldHeader = oldTable ? firstLine(oldText) : ''; const newHeader = newTable ? firstLine(newText) : ''
  const oldPre = oldTable && !oldFocus.includes(oldHeader) ? clip(oldHeader, TABLE_HEADER_MAX).text + '\n…\n' : ''
  const newPre = newTable && !newFocus.includes(newHeader) ? clip(newHeader, TABLE_HEADER_MAX).text + '\n…\n' : ''
  return { old: oldPre + oldFocus, new: newPre + newFocus, headerCut: oldPre !== '' || newPre !== '' }
}

/** Build the plain-text focus for a non-whitespace modified pair. */
export function buildFocus(oldText: string, newText: string): ChangeFocus | undefined {
  const oldLines = oldText.split('\n'); const newLines = newText.split('\n')
  const { oldMid, newMid } = trimCommon(oldLines, newLines)
  let raw: { old: string; new: string; clipped: boolean } | null = null
  if (oldMid.length <= 1 && newMid.length <= 1) {
    const a = oldMid[0] ?? ''; const b = newMid[0] ?? ''
    raw = sentenceRuns(a, b)
    if (raw === null) {
      if (a === '' || b === '') {
        raw = { old: a, new: b, clipped: false }
      } else {
        const w = charWindow(a, b); raw = { old: w.old, new: w.new, clipped: w.clipped }
      }
    }
  } else {
    raw = lineRuns(oldMid, newMid)
  }
  if (raw === null || (raw.old === '' && raw.new === '')) {
    const d = firstDifferingLine(oldMid, newMid)
    if (d === null) return undefined
    raw = { old: d.old, new: d.new, clipped: true }
  }
  if (raw.old === '' && raw.new === '') return undefined
  const table = withTableHeader(oldText, newText, raw.old, raw.new)
  const oldClip = clip(table.old); const newClip = clip(table.new)
  if (oldClip.text === '' && newClip.text === '') return undefined
  return { old: oldClip.text, new: newClip.text, clipped: raw.clipped || oldClip.clipped || newClip.clipped || table.headerCut }
}
