/**
 * Learning graph read model over skills and memory (28 §6.6C; semantics preserved from
 * `evolution-activity/src/learning-graph/index.ts`).
 *
 * There is NO persisted graph and no second state: every call recomputes the graph from the DB
 * snapshot (`home.read`): skill nodes from the live skill tree (`SkillService.list`/`readDoc`),
 * memory nodes from the current `memory/MEMORY.md` / `memory/USER.md` entries. Reads never write.
 *
 * Node ids: a skill node's id is its name; a memory node is `memory:<source>:<index>:<snapshot>`
 * where `snapshot` is the 8-hex FNV-1a digest of the FULL entry (old E-21 drift token): an edit
 * that keeps the first line still changes the token. `memory:<source>:<index>` (bare) parses too
 * and skips the drift check (old hand-typed id).
 *
 * Edges are the old deterministic rule set:
 * - `related`: SKILL.md frontmatter `metadata.hermes.related_skills` / top-level `related_skills`
 *   through `relatedSkillNames`; both endpoints must be live skills; self-edges dropped; the
 *   undirected duplicate pair collapses to the first-seen orientation (old `[from,to].sort()` key).
 * - `memory_skill`: word-token matching, NOT substring: the entry is lowercased and split on
 *   non-`[a-z0-9-]` runs (a hyphenated skill name stays one token); a skill matches only when its
 *   lowercased name is a WHOLE token of the entry (skill `run` links neither "running" nor "grunt").
 *
 * `review.analyzers.learningGraph.enabled=false` (or the `enabled:false` constructor override) is
 * the old row-off state: the service still answers reads but with the empty graph / a typed
 * `disabled` node result (rows/G4 decide whether `/graph` is registered at all; G1b registers
 * nothing). Usage counters are not part of the graph anymore (old membership came from the tree;
 * the usage map only carried metadata): a missing usage record is not a degraded graph. A
 * missing/unreadable memory file yields no memory nodes; an unreadable SKILL.md still yields its
 * skill node but no `related` edges, and is reported in `readGraph().unreadable`/diagnostics.
 */
import type { DomainHost } from '../policy/ports.ts'
import type { HomeReader } from '../../kernel/read.ts'
import { SkillService } from './skill-service.ts'
import { SKILL_NAME_RE } from './skill-identity.ts'
import { locateFrontmatterBlock, readLenientFrontmatter, readStrictFrontmatter } from '../../shared/skilldoc.ts'
import { memoryLogicalPath, normalizeEntries, type MemoryTarget } from '../memory/memory-model.ts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Skill names referenced from frontmatter metadata (related_skills), in first-seen order. */
export function relatedSkillNames(content: string, exclude?: string): string[] {
  const found = locateFrontmatterBlock(content)
  if (found === null || found.body.trim() === '') return []
  const strict = readStrictFrontmatter(found.block)
  const values = strict?.values ?? readLenientFrontmatter(found.block)
  const nestedHost = strict?.metadata?.['hermes']
  const nestedRaw = isRecord(nestedHost) ? nestedHost['related_skills'] : undefined
  const flat = values.get('related_skills')
  const raw = typeof flat === 'string'
    ? flat
    : Array.isArray(nestedRaw)
      ? `[${nestedRaw.map((item) => String(item)).join(', ')}]`
      : undefined
  if (typeof raw !== 'string') return []
  const names = new Set<string>()
  for (const match of raw.matchAll(/(?<![A-Za-z0-9_-])[a-z0-9][a-z0-9-]*(?![A-Za-z0-9_-])/g)) {
    const target = match[0]
    if (target && SKILL_NAME_RE.test(target) && target !== exclude) names.add(target)
  }
  return [...names]
}

export const LEARNING_GRAPH_CONFIG = { enabled: 'review.analyzers.learningGraph.enabled' } as const
/** F-10: rendered-line cap for the `/graph` directory (nodes and edges each capped; density keeps true totals). */
export const GRAPH_RENDER_LINE_CAP = 200

export interface GraphNode {
  id: string
  kind: 'skill' | 'memory'
  label: string
  /** Skill description (frontmatter) when the skill was supplied with one. */
  description?: string | undefined
  /** Logical SKILL.md path for skill nodes. */
  path?: string | undefined
}

export interface GraphEdge {
  from: string
  to: string
  type: 'related' | 'memory_skill'
}

export interface LearningGraph {
  nodes: GraphNode[]
  edges: GraphEdge[]
}

/**
 * Structural summary of the skill subgraph (old `graphDensity`): edges per skill node and the share
 * of skills no `related` edge touches. Memory nodes are excluded — they carry token-matched edges
 * by construction, which would dilute the isolation signal.
 */
export interface GraphDensity {
  skillNodes: number
  relatedEdges: number
  edgesPerNode: number
  isolatedPct: number
}

/** A skill input: a bare name, or the `SkillService` view (name + description + logical path). */
export type GraphSkillInput = string | { name: string; description?: string | undefined; path?: string | undefined }

export type GraphNodeId =
  | { kind: 'skill'; name: string }
  | { kind: 'memory'; source: 'memory' | 'user'; index: number; snapshot?: string }

export interface MemoryIndexCheck {
  ok: boolean
  /** The current entry at the index, present when ok. */
  entry?: string
  message?: string
}

export interface GraphNodeRead {
  ok: boolean
  message: string
  /** Stable reason code (`disabled` | `invalid-id` | `not-found` | `unreadable` | `stale`); absent when ok. */
  code?: 'disabled' | 'invalid-id' | 'not-found' | 'unreadable' | 'stale'
  parsed?: GraphNodeId | null
  node?: GraphNode
  /** Resolved content: SKILL.md text for a skill node, the current entry for a memory node. */
  content?: string
}

export interface GraphRead {
  graph: LearningGraph
  density: GraphDensity
  /** Live skills whose SKILL.md content is missing/binary; they contribute no `related` edges. */
  unreadable: string[]
}

/**
 * E-21 snapshot token: deterministic 8-hex digest of the FULL memory entry (the label is only its
 * first line). FNV-1a (no imports, cross-platform).
 */
export function memorySnapshotOf(entry: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < entry.length; i += 1) {
    hash ^= entry.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(-8)
}

/**
 * E-21 TOCTOU guard for a memory node operation: re-reads the entry at `parsed.index` and, when
 * the id carries a snapshot token, verifies the current entry's digest still matches it. A
 * mismatch means a memory write shifted/edited the index after the graph render, so the operation
 * is refused. A missing snapshot (hand-typed bare id) skips the check.
 */
export function readMemoryIndex(parsed: Extract<GraphNodeId, { kind: 'memory' }>, entries: readonly string[]): MemoryIndexCheck {
  const entry = entries[parsed.index]
  if (entry === undefined) {
    return { ok: false, message: `记忆 ${parsed.source}[${parsed.index}] 不存在（共 ${entries.length} 条）。` }
  }
  if (parsed.snapshot !== undefined && memorySnapshotOf(entry) !== parsed.snapshot) {
    return { ok: false, message: `记忆 ${parsed.source}[${parsed.index}] 在图渲染之后被改动过：请重新运行 /graph 再重试。` }
  }
  return { ok: true, entry }
}

/**
 * Parse a graph node id: `memory:<source>:<index>[:<8-hex snapshot>]` becomes a memory node; a
 * `SKILL_NAME_RE`-valid id becomes a skill node; anything else is not a node id.
 */
export function parseGraphNodeId(id: string): GraphNodeId | null {
  const memory = /^memory:(memory|user):(\d+)(?::([0-9a-f]{8}))?$/.exec(id)
  if (memory) {
    return {
      kind: 'memory',
      source: memory[1] as 'memory' | 'user',
      index: Number(memory[2]),
      ...(memory[3] !== undefined ? { snapshot: memory[3] } : {}),
    }
  }
  if (SKILL_NAME_RE.test(id)) return { kind: 'skill', name: id }
  return null
}

interface NormalizedSkill {
  name: string
  description?: string | undefined
  path?: string | undefined
}

function skillInputsOf(skills: readonly GraphSkillInput[]): NormalizedSkill[] {
  const out: NormalizedSkill[] = []
  const seen = new Set<string>()
  for (const input of skills) {
    const name = typeof input === 'string' ? input : input.name
    if (seen.has(name)) continue
    seen.add(name)
    const description = typeof input === 'string' ? undefined : input.description
    const path = typeof input === 'string' ? undefined : input.path
    out.push({
      name,
      ...(typeof description === 'string' && description.length > 0 ? { description } : {}),
      ...(typeof path === 'string' && path.length > 0 ? { path } : {}),
    })
  }
  return out
}

/**
 * Build the deterministic graph from live skills and memory entries.
 * @param skills - live skill names, or `{name, description?, path?}` inputs (order = node order).
 * @param memoryEntries - normalized `memory/MEMORY.md` entries.
 * @param userEntries - normalized `memory/USER.md` entries.
 * @param related - skill name → referenced skill names (`relatedSkillNames`); omitted = no `related` edges.
 */
export function buildLearningGraph(
  skills: readonly GraphSkillInput[],
  memoryEntries: readonly string[],
  userEntries: readonly string[] = [],
  related?: ReadonlyMap<string, readonly string[]>,
): LearningGraph {
  const normalized = skillInputsOf(skills)
  const skillNames = normalized.map((skill) => skill.name)
  const skillSet = new Set(skillNames)
  const nodes: GraphNode[] = normalized.map((skill) => ({
    id: skill.name,
    kind: 'skill' as const,
    label: skill.name,
    ...(skill.description === undefined ? {} : { description: skill.description }),
    ...(skill.path === undefined ? {} : { path: skill.path }),
  }))
  const edges: GraphEdge[] = []
  const sorted = [...skillNames].sort()
  const seenPairs = new Set<string>()
  for (const [from, targets] of related ?? []) {
    if (!skillSet.has(from)) continue
    for (const to of targets) {
      if (to === from || !skillSet.has(to)) continue
      const pairKey = [from, to].sort().join('->')
      if (seenPairs.has(pairKey)) continue
      seenPairs.add(pairKey)
      edges.push({ from, to, type: 'related' })
    }
  }
  const appendMemory = (source: MemoryTarget, entries: readonly string[]): void => {
    entries.forEach((entry, index) => {
      const label = (entry.split('\n')[0] ?? '').slice(0, 80)
      // E-21: the id carries the FULL-entry snapshot so an edit below the first line still changes it.
      const id = `memory:${source}:${index}:${memorySnapshotOf(entry)}`
      nodes.push({ id, kind: 'memory', label })
      // E-72: word-level matching, not substring (see module doc); skill names compared lowercased.
      const words = new Set(entry.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean))
      for (const name of sorted) {
        if (name && words.has(name.toLowerCase())) edges.push({ from: id, to: name, type: 'memory_skill' })
      }
    })
  }
  appendMemory('memory', memoryEntries)
  appendMemory('user', userEntries)
  return { nodes, edges }
}

/** Structural summary of the skill subgraph (old `graphDensity`). */
export function graphDensity(graph: LearningGraph): GraphDensity {
  const linked = new Set<string>()
  let relatedEdges = 0
  for (const edge of graph.edges) {
    if (edge.type !== 'related') continue
    relatedEdges += 1
    linked.add(edge.from)
    linked.add(edge.to)
  }
  const skillNodes = graph.nodes.filter((node) => node.kind === 'skill').length
  const isolated = graph.nodes.filter((node) => node.kind === 'skill' && !linked.has(node.id)).length
  return {
    skillNodes,
    relatedEdges,
    edgesPerNode: skillNodes === 0 ? 0 : Math.round((relatedEdges / skillNodes) * 100) / 100,
    isolatedPct: skillNodes === 0 ? 0 : Math.round((isolated / skillNodes) * 100),
  }
}

/**
 * Render one node's display line for the graph directory (old F-322 semantics): a skill node's id
 * IS its name, so `● <name>` addresses it; a memory node appends the full id (including the
 * snapshot token) so an isolated memory node stays addressable and the drift guard survives a
 * copy/paste.
 */
export function renderNodeLine(node: GraphNode): string {
  if (node.kind === 'skill') return '● ' + node.label
  return '◆ ' + node.label + '  [id: ' + node.id + ']'
}

/** Join lines under the render cap; overflow is summarized (`…N more`), not dropped silently. */
export function capRenderedLines(lines: readonly string[]): string {
  if (lines.length <= GRAPH_RENDER_LINE_CAP) return lines.join('\n')
  return [...lines.slice(0, GRAPH_RENDER_LINE_CAP), `…${lines.length - GRAPH_RENDER_LINE_CAP} more`].join('\n')
}

/** Old `/graph` directory text: capped node block, capped edge block, density footer with true totals. */
export function renderGraphDirectory(graph: LearningGraph): string {
  const nodeBlock = capRenderedLines(graph.nodes.map((node) => renderNodeLine(node)))
  const edgeBlock = capRenderedLines(graph.edges.map((edge) => edge.from + ' --' + edge.type + '--> ' + edge.to))
  const density = graphDensity(graph)
  const densityLine = `\n\nSkills: ${density.skillNodes} · related edges: ${density.relatedEdges} (${density.edgesPerNode}/node) · isolated: ${density.isolatedPct}%`
  return nodeBlock + '\n\n' + edgeBlock + densityLine
}

function configEnabled(host: DomainHost): boolean {
  const value = host.config.get<unknown>(LEARNING_GRAPH_CONFIG.enabled)
  return typeof value === 'boolean' ? value : true
}

function skillPathOf(name: string): string {
  return `skills/${name}/SKILL.md`
}

function readMemoryEntries(reader: HomeReader, target: MemoryTarget): string[] {
  const row = reader.getPath(memoryLogicalPath(target))
  if (row === null || row.deleted || row.contentHash === null) return []
  const content = reader.getContent(row.contentHash)
  if (content === null || content.text === null) return []
  return normalizeEntries(content.text)
}

export interface GraphServiceOptions {
  /** Override `review.analyzers.learningGraph.enabled` (rows/G4 may construct the service disabled). */
  enabled?: boolean | undefined
  /** Reuse an existing SkillService (same host) instead of constructing one. */
  skills?: SkillService | undefined
}

/**
 * `GraphService` — the learning-graph read model (28 §6.6C `graph()/node(id)/density()`).
 * Read-only: `home.read` snapshots only; no usage counters, no persisted graph, no sidecar.
 */
export class GraphService {
  readonly #host: DomainHost
  readonly #skills: SkillService
  readonly enabled: boolean

  constructor(host: DomainHost, opts: GraphServiceOptions = {}) {
    this.#host = host
    this.#skills = opts.skills ?? new SkillService(host)
    this.enabled = typeof opts.enabled === 'boolean' ? opts.enabled : configEnabled(host)
  }

  /** Full read: graph + density + the skills whose SKILL.md was unreadable (no related edges). */
  readGraph(): GraphRead {
    const empty: LearningGraph = { nodes: [], edges: [] }
    if (!this.enabled) return { graph: empty, density: graphDensity(empty), unreadable: [] }
    const result = this.#host.home.read((reader) => {
      const names = this.#skills.list(reader)
      const skillInputs: GraphSkillInput[] = []
      const related = new Map<string, string[]>()
      const unreadable: string[] = []
      for (const name of names) {
        const doc = this.#skills.readDoc(name, reader)
        if (doc === null) {
          unreadable.push(name)
          skillInputs.push({ name, path: skillPathOf(name) })
          continue
        }
        const description = typeof doc.doc?.frontmatter.description === 'string' ? doc.doc.frontmatter.description : undefined
        skillInputs.push({ name, path: skillPathOf(name), ...(description === undefined || description === '' ? {} : { description }) })
        related.set(name, relatedSkillNames(doc.content, name))
      }
      const graph = buildLearningGraph(skillInputs, readMemoryEntries(reader, 'memory'), readMemoryEntries(reader, 'user'), related)
      return { graph, unreadable }
    })
    const { graph, unreadable } = result
    for (const name of unreadable) this.#host.diagnostics.record('graph', { code: 'skill-unreadable', detail: name })
    return { graph, density: graphDensity(graph), unreadable }
  }

  /**
   * Resolve one node id against the live DB (`/graph detail` semantics): a skill returns its
   * SKILL.md text; a memory node returns the entry at the index after the E-21 snapshot check.
   * A stale memory index is an explicit `stale` error telling the caller to re-run `/graph`.
   */
  node(id: string): GraphNodeRead {
    if (!this.enabled) {
      return { ok: false, code: 'disabled', parsed: null, message: 'learning graph is disabled (review.analyzers.learningGraph.enabled=false).' }
    }
    const parsed = parseGraphNodeId(id)
    if (parsed === null) {
      return { ok: false, code: 'invalid-id', parsed: null, message: `节点 id「${id}」不合法：应为技能名或 memory:<source>:<index>。` }
    }
    if (parsed.kind === 'skill') {
      return this.#host.home.read((reader): GraphNodeRead => {
        const doc = this.#skills.readDoc(parsed.name, reader)
        if (doc === null) {
          // E-9 posture: an unreadable live SKILL.md is not "absent" (old read threw; a missing name read null).
          if (this.#skills.list(reader).includes(parsed.name)) {
            return { ok: false, code: 'unreadable', parsed, message: `技能「${parsed.name}」不可读（SKILL.md 内容缺失或不可读）。` }
          }
          return { ok: false, code: 'not-found', parsed, message: `技能「${parsed.name}」不存在。` }
        }
        const description = typeof doc.doc?.frontmatter.description === 'string' && doc.doc.frontmatter.description !== '' ? doc.doc.frontmatter.description : undefined
        const node: GraphNode = {
          id: parsed.name,
          kind: 'skill',
          label: parsed.name,
          path: skillPathOf(parsed.name),
          ...(description === undefined ? {} : { description }),
        }
        return { ok: true, parsed, node, content: doc.content, message: doc.content }
      })
    }
    const entries = this.#host.home.read((reader) => readMemoryEntries(reader, parsed.source))
    const check = readMemoryIndex(parsed, entries)
    if (!check.ok) {
      const exists = entries[parsed.index] !== undefined
      return {
        ok: false,
        parsed,
        code: exists ? 'stale' : 'not-found',
        message: check.message ?? `记忆 ${parsed.source}[${parsed.index}] 不可用。`,
      }
    }
    const entry = check.entry ?? ''
    const canonical: GraphNode = {
      id: `memory:${parsed.source}:${parsed.index}:${memorySnapshotOf(entry)}`,
      kind: 'memory',
      label: (entry.split('\n')[0] ?? '').slice(0, 80),
    }
    return { ok: true, parsed, node: canonical, content: entry, message: entry }
  }
}
