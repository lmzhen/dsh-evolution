/**
 * Health similarity calculators (28 §6.6B `dedup_group` / `prefix_cluster`; old
 * `quality.ts`: normalized identity, vocabulary Jaccard affinity, bounded two-phase
 * near-duplicate clustering and the prefix index).
 *
 * Pure and deterministic: no IO, no clock, no config. The host reads bodies; this
 * module only compares them. The pairwise loop is budgeted so a pathological
 * library cannot stall a probe/scan; `truncated` says the sweep is incomplete and
 * callers must not read an empty group list as "none".
 */
import { sha256Hex } from '../../../shared/content.ts'

/** Affinity level at which two bodies are treated as the same skill (old default, unchanged). */
export const DEDUP_SIMILARITY_THRESHOLD = 0.95

/** Default cap on two-name comparisons in {@link computeDedupGroups}. */
export const DEDUP_MAX_PAIR_COMPARISONS = 250_000

/** Result of the near-duplicate scan; `truncated` marks a budget-capped sweep. */
export interface DedupScanResult {
  groups: string[][]
  truncated: boolean
}

function normalizeText(content: string): string {
  return content.toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Normalized-content identity: two texts differing only in case/whitespace hash alike. */
export function contentIdentity(text: string): string {
  return sha256Hex(normalizeText(text))
}

/** Comparable vocabulary: lowercase alphanumeric runs plus whole CJK runs (old `vocabulary`). */
export function vocabulary(text: string): ReadonlySet<string> {
  return new Set(normalizeText(text).split(/[^a-z0-9\u4e00-\u9fff]+/).filter(Boolean))
}

/** Jaccard over two vocabulary sets; either side empty → 0. */
export function affinity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  for (const token of a) if (b.has(token)) intersection += 1
  return intersection / (a.size + b.size - intersection)
}

/**
 * Two-phase near-duplicate clustering: exact normalized-hash groups first, then
 * token-Jaccard edges at {@link DEDUP_SIMILARITY_THRESHOLD} with a size-ratio
 * short-circuit, union-find across the whole set.
 *
 * @param input - bodies by skill name plus optional threshold / comparison budget.
 * @returns groups of two or more names, and whether the pairwise loop hit its budget.
 */
export function computeDedupGroups(input: {
  contents: ReadonlyMap<string, string>
  threshold?: number | undefined
  maxPairComparisons?: number | undefined
}): DedupScanResult {
  const threshold = input.threshold ?? DEDUP_SIMILARITY_THRESHOLD
  const maxPairComparisons = input.maxPairComparisons ?? DEDUP_MAX_PAIR_COMPARISONS
  const names = [...input.contents.keys()]
  const hashes = new Map<string, string[]>()
  for (const name of names) {
    const hash = contentIdentity(input.contents.get(name) ?? '')
    const bucket = hashes.get(hash)
    if (bucket) bucket.push(name)
    else hashes.set(hash, [name])
  }
  // Union-find over names; exact-hash peers are pre-united.
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    const root = parent.get(x) ?? x
    if (root !== x) parent.set(x, find(root))
    return parent.get(x) ?? x
  }
  const union = (a: string, b: string): void => {
    const [ra, rb] = [find(a), find(b)]
    if (ra !== rb) parent.set(rb, ra)
  }
  for (const bucketNames of hashes.values()) {
    const first = bucketNames[0]
    if (first === undefined || bucketNames.length === 1) continue
    for (let index = 1; index < bucketNames.length; index += 1) {
      const peer = bucketNames[index]
      if (peer !== undefined) union(first, peer)
    }
  }
  const tokens = new Map<string, ReadonlySet<string>>()
  const tokenSet = (name: string): ReadonlySet<string> => {
    let set = tokens.get(name)
    if (set === undefined) {
      set = vocabulary(input.contents.get(name) ?? '')
      tokens.set(name, set)
    }
    return set
  }
  let compared = 0
  let truncated = false
  for (let index = 0; index < names.length && !truncated; index += 1) {
    const a = names[index]
    if (a === undefined) continue
    for (let other = index + 1; other < names.length; other += 1) {
      const b = names[other]
      if (b === undefined) continue
      if (compared >= maxPairComparisons) {
        truncated = true
        break
      }
      compared += 1
      const [ta, tb] = [tokenSet(a), tokenSet(b)]
      if (Math.max(ta.size, tb.size) / Math.max(1, Math.min(ta.size, tb.size)) > 5) continue
      if (affinity(ta, tb) >= threshold) union(a, b)
    }
  }
  const groups = new Map<string, string[]>()
  for (const name of names) {
    const root = find(name)
    const group = groups.get(root)
    if (group) group.push(name)
    else groups.set(root, [name])
  }
  return { groups: [...groups.values()].filter((group) => group.length > 1), truncated }
}

/**
 * Prefix-cluster index over a name set: key = first alphanumeric run of the
 * lowercased name; groups with at least two members, largest first then
 * alphabetical. Orientation only — never a verdict by itself.
 * @param names - skill names in input order.
 * @returns clusters with their members in input order.
 */
export function computePrefixClusters(names: readonly string[]): Array<{ key: string; members: string[] }> {
  const groups = new Map<string, string[]>()
  for (const name of names) {
    const key = name.toLowerCase().split(/[^a-z0-9]+/)[0]
    if (!key) continue
    const bucket = groups.get(key)
    if (bucket) bucket.push(name)
    else groups.set(key, [name])
  }
  return [...groups.entries()]
    .filter(([, members]) => members.length >= 2)
    .map(([key, members]) => ({ key, members }))
    .sort((a, b) => b.members.length - a.members.length || a.key.localeCompare(b.key))
}
