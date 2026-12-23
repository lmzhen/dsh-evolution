/** Pure segment diff: LCS anchors, global moved cancellation, similarity-gated DP alignment. */

export interface DiffEvent { readonly kind: 'added' | 'removed' | 'modified'; readonly oldIndex?: number; readonly newIndex?: number }
export interface DiffResult { readonly events: DiffEvent[]; readonly reordered: boolean }

const MAX_PAIR_CELLS = 20_000
const SIM_THRESHOLD = 0.2

function lcsAnchors(oldKeys: readonly string[], newKeys: readonly string[]): Array<[number, number]> {
  const n = oldKeys.length; const m = newKeys.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i]![j] = oldKeys[i] === newKeys[j] ? 1 + (dp[i + 1]![j + 1] ?? 0) : Math.max(dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0)
    }
  }
  const out: Array<[number, number]> = []
  let i = 0; let j = 0
  while (i < n && j < m) {
    if (oldKeys[i] === newKeys[j]) { out.push([i, j]); i += 1; j += 1 } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) i += 1
    else j += 1
  }
  return out
}
function normalizeSim(text: string): string {
  return text.split('\n').map((line) => line
    .replace(/^\s*#{1,6}\s*/, '')
    .replace(/^\s*>\s?/, '')
    .replace(/^\s*(?:[-+*]|\d+[.)])\s+/, '')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, '')).join('')
}
function bigrams(text: string): Set<string> {
  const chars = [...normalizeSim(text)]
  const out = new Set<string>()
  for (let i = 0; i + 1 < chars.length; i += 1) out.add((chars[i] ?? '') + (chars[i + 1] ?? ''))
  return out
}
function similarity(a: { norm: string; grams: Set<string> }, b: { norm: string; grams: Set<string> }): number {
  if (a.norm === '' && b.norm === '') return 1
  if (a.norm === b.norm) return 1
  if (a.grams.size === 0 || b.grams.size === 0) return 0
  let common = 0
  for (const g of a.grams) if (b.grams.has(g)) common += 1
  return (2 * common) / (a.grams.size + b.grams.size)
}
interface SimInfo { readonly norm: string; readonly grams: Set<string> }
function alignGap(oldIdx: readonly number[], newIdx: readonly number[], singlePair: boolean, olds: readonly SimInfo[], news: readonly SimInfo[]): DiffEvent[] {
  const a = oldIdx.length; const b = newIdx.length
  if (a === 0) return newIdx.map((newIndex) => ({ kind: 'added' as const, newIndex }))
  if (b === 0) return oldIdx.map((oldIndex) => ({ kind: 'removed' as const, oldIndex }))
  const allow = a * b <= MAX_PAIR_CELLS
  if (!allow && !singlePair) {
    return [...oldIdx.map((oldIndex) => ({ kind: 'removed' as const, oldIndex })), ...newIdx.map((newIndex) => ({ kind: 'added' as const, newIndex }))]
  }
  const dp: number[][] = Array.from({ length: a + 1 }, () => new Array<number>(b + 1).fill(0))
  for (let i = a - 1; i >= 0; i -= 1) {
    for (let j = b - 1; j >= 0; j -= 1) {
      const oi = oldIdx[i]!; const nj = newIdx[j]!
      const sim = similarity(olds[oi]!, news[nj]!)
      const canPair = singlePair || (allow && sim >= SIM_THRESHOLD)
      const pair = canPair ? 1 + sim + (dp[i + 1]![j + 1] ?? 0) : -1
      dp[i]![j] = Math.max(pair, dp[i + 1]![j] ?? 0, dp[i]![j + 1] ?? 0)
    }
  }
  const out: DiffEvent[] = []
  let i = 0; let j = 0
  while (i < a && j < b) {
    const oi = oldIdx[i]!; const nj = newIdx[j]!
    const sim = similarity(olds[oi]!, news[nj]!)
    const canPair = singlePair || (allow && sim >= SIM_THRESHOLD)
    const pair = canPair ? 1 + sim + (dp[i + 1]![j + 1] ?? 0) : -1
    const skipOld = dp[i + 1]![j] ?? 0; const skipNew = dp[i]![j + 1] ?? 0
    const best = Math.max(pair, skipOld, skipNew)
    if (pair === best) { out.push({ kind: 'modified', oldIndex: oi, newIndex: nj }); i += 1; j += 1 } else if (skipOld >= skipNew) { out.push({ kind: 'removed', oldIndex: oi }); i += 1 }
    else { out.push({ kind: 'added', newIndex: nj }); j += 1 }
  }
  while (i < a) { out.push({ kind: 'removed', oldIndex: oldIdx[i]! }); i += 1 }
  while (j < b) { out.push({ kind: 'added', newIndex: newIdx[j]! }); j += 1 }
  return out
}
function gapRanges(anchors: ReadonlyArray<[number, number]>, oldLen: number, newLen: number): Array<{ old: number[]; new: number[] }> {
  const out: Array<{ old: number[]; new: number[] }> = []
  const marks: Array<[number, number]> = [[-1, -1], ...anchors, [oldLen, newLen]]
  for (let k = 0; k + 1 < marks.length; k += 1) {
    const a = marks[k]!; const b = marks[k + 1]!
    const oi: number[] = []; const ni: number[] = []
    for (let i = a[0] + 1; i < b[0]; i += 1) oi.push(i)
    for (let j = a[1] + 1; j < b[1]; j += 1) ni.push(j)
    out.push({ old: oi, new: ni })
  }
  return out
}
function cancelMoved(gaps: ReadonlyArray<{ old: number[]; new: number[] }>, oldKeys: readonly string[], newKeys: readonly string[]): { cancelledOld: Set<number>; cancelledNew: Set<number>; reordered: boolean } {
  const oldByKey = new Map<string, number[]>(); const newByKey = new Map<string, number[]>()
  for (const g of gaps) {
    for (const i of g.old) { const k = oldKeys[i]!; oldByKey.set(k, [...(oldByKey.get(k) ?? []), i]) }
    for (const j of g.new) { const k = newKeys[j]!; newByKey.set(k, [...(newByKey.get(k) ?? []), j]) }
  }
  const cancelledOld = new Set<number>(); const cancelledNew = new Set<number>()
  for (const [key, olds] of oldByKey) {
    const news = newByKey.get(key)
    if (news === undefined) continue
    const n = Math.min(olds.length, news.length)
    for (let t = 0; t < n; t += 1) { cancelledOld.add(olds[t]!); cancelledNew.add(news[t]!) }
  }
  return { cancelledOld, cancelledNew, reordered: cancelledOld.size > 0 }
}

/** Diff two segment lists. Empty segments never appear (scanSegments drops blank-only segments). */
export function diffSegments(oldSegments: readonly string[], newSegments: readonly string[]): DiffResult {
  const oldKeys = oldSegments; const newKeys = newSegments
  const same = oldKeys.length === newKeys.length && oldKeys.every((k, i) => k === newKeys[i])
  if (same) return { events: [], reordered: false }
  const sortedOld = [...oldKeys].sort(); const sortedNew = [...newKeys].sort()
  if (sortedOld.length === sortedNew.length && sortedOld.every((k, i) => k === sortedNew[i])) return { events: [], reordered: true }
  const anchors = lcsAnchors(oldKeys, newKeys)
  const gaps = gapRanges(anchors, oldKeys.length, newKeys.length)
  const { cancelledOld, cancelledNew, reordered } = cancelMoved(gaps, oldKeys, newKeys)
  const oldSim: SimInfo[] = oldKeys.map((k) => ({ norm: normalizeSim(k), grams: bigrams(k) }))
  const newSim: SimInfo[] = newKeys.map((k) => ({ norm: normalizeSim(k), grams: bigrams(k) }))
  const events: DiffEvent[] = []
  for (const gap of gaps) {
    const singlePair = gap.old.length === 1 && gap.new.length === 1 && !cancelledOld.has(gap.old[0]!) && !cancelledNew.has(gap.new[0]!)
    const olds = gap.old.filter((i) => !cancelledOld.has(i)); const news = gap.new.filter((j) => !cancelledNew.has(j))
    events.push(...alignGap(olds, news, singlePair, oldSim, newSim))
  }
  return { events, reordered }
}
