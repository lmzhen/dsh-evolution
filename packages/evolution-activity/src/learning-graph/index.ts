/**
 * Learning graph over skills and memory, plus node-level commands
 * (`graph [detail|edit|delete] <nodeId>` — P2-33 (v11): the command is a
 * TOP-LEVEL `graph` command, not `/evolution graph`; README is accurate)
 * aligned with the Hermes
 * journey surface: a skill node is its name, a memory node is
 * `memory:<source>:<index>` (source = memory|user, index = position in that
 * file's entries). Memory node ids carry a trailing snapshot token so
 * edit/delete can reject a stale index (E-21).
 * @module @deepseek-ai/dsh-evolution-learning-graph
 */

import type { Context } from '@deepseek-ai/cordis'
import { isPresent, isUnknown, authorityFrom, runWriteGates, skillWriteGateContext } from '@deepseek-ai/dsh-evolution-core'
import { type WriteOrigin } from '@deepseek-ai/dsh-evolution-core/skills'
import { commandsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-evolution-platform/contract'
import { effectiveSessionPolicy, type ApprovalLike } from '@deepseek-ai/dsh-evolution-approval'
import z from '@deepseek-ai/schemastery'
import { errorText, SKILL_NAME_RE, contentHash, evolutionIoAdapter, type EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { relatedSkillNames } from '@deepseek-ai/dsh-evolution-core/skills'
import { resolveExecOrigins, newSkillLibrary, skillTreeDigest, type SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'

/**
 * One staging predicate for all four graph-write branches (A1-07): approval
 * enabled, the session policy not `never`, and either a background-review
 * origin or foreground staging. The caller still checks the runner.
 */
function willStageApproval(
  approval: ApprovalLike,
  sessionPolicy: string | undefined,
  origins: { readonly approval?: string },
): boolean {
  return approval.isEnabled !== false
    && sessionPolicy !== 'never'
    && (origins.approval === 'background_review' || approval.stageForeground !== false)
}

export interface GraphNode {
  id: string
  kind: 'skill' | 'memory'
  label: string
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
 * Structural summary of the skill subgraph (Hermes `learning_graph` density
 * parity): edges per skill node and the share of skills no edge touches.
 * Memory nodes are excluded — they carry token-matched edges by construction,
 * which would dilute the isolation signal the statistic exists to expose.
 */
export interface GraphDensity {
  skillNodes: number
  relatedEdges: number
  edgesPerNode: number
  isolatedPct: number
}

// N1 (v12), V27 G5.2: the command invocation contract is the platform's own
// `CommandInvocation` (imported above from `@deepseek-ai/dsh-commands`). It
// freezes the invoking agent onto the invocation object — evolution-commands
// `/evolution learn` reads `invocation.agent` the same way — so the graph can
// pass `agent.session` to the approval service (tool-skill-manage pattern)
// instead of deriving every approval as foreground. The local structural view
// this replaces made an upstream shape change invisible to this package.

/** V27 INS-04: how many skill files one `/graph` batch reads concurrently.
 * Bounded so a large library cannot open every file at once (EMFILE). */
const SKILL_READ_BATCH = 16

export function graphDensity(graph: LearningGraph): GraphDensity {
  const linked = new Set<string>()
  let relatedEdges = 0
  for (const edge of graph.edges) {
    if (edge.type !== 'related') continue
    relatedEdges += 1
    linked.add(edge.from)
    linked.add(edge.to)
  }
  const skillNodes = graph.nodes.filter(node => node.kind === 'skill').length
  const isolated = graph.nodes.filter(node => node.kind === 'skill' && !linked.has(node.id)).length
  return {
    skillNodes,
    relatedEdges,
    edgesPerNode: skillNodes === 0 ? 0 : Math.round((relatedEdges / skillNodes) * 100) / 100,
    isolatedPct: skillNodes === 0 ? 0 : Math.round((isolated / skillNodes) * 100),
  }
}

/**
 * Render one node's display line for `/evolution graph`.
 *
 * A skill node's id IS its name, so `● <name>` already addresses it — an
 * isolated skill (no edge) is addressable by name alone. A memory node's id
 * is the `memory:<source>:<index>:<snapshot>` string `buildLearningGraph`
 * emits, so the id is appended in brackets: an isolated memory node (no edge
 * carrying its id) is otherwise unaddressable from the render. The full id is
 * shown (not the bare `memory:<source>:<index>` prefix) so it matches the id
 * form the edge lines render and so the trailing snapshot — the E-21 token the
 * mutation commands use to reject a stale index — survives the copy/paste
 * (F-322). A bare prefix would round-trip through `parseGraphNodeId` but would
 * silently skip the E-21 drift guard in `readMemoryIndex`.
 */
export function renderNodeLine(node: GraphNode): string {
  if (node.kind === 'skill') return '● ' + node.label
  return '◆ ' + node.label + '  [id: ' + node.id + ']'
}

/**
 * Build a small deterministic graph from usage records and memory entries.
 * Memory node ids follow `memory:<source>:<index>` (source = memory|user,
 * index = position in that file's entries) — the SAME rule the parser
 * `parseGraphNodeId` accepts, so graph detail/edit/delete round-trips.
 *
 * Skill-skill edges are semantic only (B-line G3): each entry of `related`
 * (skill name -> names its frontmatter references, from
 * `relatedSkillNames`) becomes an edge when BOTH endpoints exist in the
 * usage set, self-edges are dropped and undirected duplicates collapse. An
 * omitted `related` yields no skill-skill edges — the former alphabet-order
 * chain was a placeholder that connected unrelated neighbors.
 */
export function buildLearningGraph(
  usage: ReadonlyMap<string, unknown>,
  memoryEntries: readonly string[],
  userEntries: readonly string[] = [],
  related?: ReadonlyMap<string, readonly string[]>,
): LearningGraph {
  const nodes: GraphNode[] = [...usage.keys()].map(name => ({
    id: name,
    kind: 'skill' as const,
    label: name,
  }))
  const edges: GraphEdge[] = []
  const sorted = [...usage.keys()].sort()
  const seenPairs = new Set<string>()
  for (const [from, targets] of related ?? []) {
    if (!usage.has(from)) continue
    for (const to of targets) {
      if (to === from || !usage.has(to)) continue
      const pairKey = [from, to].sort().join('->')
      if (seenPairs.has(pairKey)) continue
      seenPairs.add(pairKey)
      edges.push({ from, to, type: 'related' })
    }
  }
  const appendMemory = (source: 'memory' | 'user', entries: readonly string[]): void => {
    entries.forEach((entry, index) => {
      // E-72 (D-9): `split('\n')[0]` is never undefined (a string always
      // splits into at least one element), so the former `?? id` fallback was
      // unreachable and is gone; an empty entry just yields an empty label.
      const label = (entry.split('\n')[0] ?? '').slice(0, 80)
      // E-21: id carries the FULL-entry snapshot so an edit that keeps the first
      // line (the visible label) still changes the token and detects index drift.
      const id = `memory:${source}:${index}:${memorySnapshotOf(entry)}`
      nodes.push({ id, kind: 'memory', label })
      // E-72: word-level matching, not substring. Split the entry into word
      // tokens on non-letter/digit/hyphen runs (a hyphenated skill name like
      // `python-testing` stays one token) and require the skill name to be a
      // whole token — so skill `run` no longer links "running"/"grunt".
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

export type GraphNodeId =
  | { kind: 'skill'; name: string }
  | { kind: 'memory'; source: 'memory' | 'user'; index: number; snapshot?: string }

/**
 * E-21 snapshot token: a deterministic 8-hex-char digest of the FULL memory
 * entry (the label is only its first line). The graph builder embeds it in the
 * memory node id so a later edit/delete can detect index drift — any memory
 * write between the last render and the command shifts `memory:<source>:<index>`
 * positions, and the token lets the command reject a stale index instead of
 * mutating the wrong entry. Hashing the whole entry (not the 80-char label) also
 * catches an edit below the first line. FNV-1a (no imports, cross-platform).
 */
export function memorySnapshotOf(entry: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < entry.length; i += 1) {
    hash ^= entry.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(-8)
}

export interface MemoryIndexCheck {
  ok: boolean
  /** The current entry at the index, present when ok. */
  entry?: string
  message?: string
}

/**
 * E-21 TOCTOU guard for a memory node operation. Re-reads the entry at
 * `parsed.index` and, when the id carries a snapshot token, verifies the
 * current entry's label still matches it. A mismatch means a memory write
 * shifted the index between the last `/graph` render and this command, so the
 * operation is refused (the caller surfaces "re-run /graph"). A missing
 * snapshot (a hand-typed bare `memory:<source>:<index>` id) skips the check
 * and falls back to operating on whatever currently sits at the index.
 */
export function readMemoryIndex(
  parsed: Extract<GraphNodeId, { kind: 'memory' }>,
  entries: readonly string[],
): MemoryIndexCheck {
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
 * Parse a graph node id: skill names pass through; `memory:<source>:<index>`
 * becomes a memory node. An optional trailing `:<snapshot>` (the E-21
 * `memorySnapshotOf` token the builder embeds) is carried so edit/delete can
 * detect index drift; a bare index id (hand-typed) still parses with no
 * snapshot and skips the drift check.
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

/** Resolve a parsed node to its current content (read-only). */
export async function resolveGraphNode(
  parsed: GraphNodeId,
  repository: {
    readSkill(name: string): Promise<string | null>
    readMemory(target: 'memory' | 'user'): Promise<string[]>
  },
): Promise<{ ok: boolean; message: string }> {
  if (parsed.kind === 'skill') {
    const content = await repository.readSkill(parsed.name)
    return content === null
      ? { ok: false, message: `技能「${parsed.name}」不存在。` }
      : { ok: true, message: content }
  }
  const entries = await repository.readMemory(parsed.source)
  // E-5 (v18): detail must apply the SAME E-21 snapshot check as edit/delete;
  // an index that shifted since the graph render used to display another entry.
  const check = readMemoryIndex(parsed, entries)
  return check.ok
    ? { ok: true, message: check.entry ?? '' }
    : { ok: false, message: check.message ?? `Memory ${parsed.source}[${parsed.index}] 不可用。` }
}

interface MemoryLike {
  read(target: 'memory' | 'user'): Promise<string[]>
  applyBatch(target: 'memory' | 'user', operations: Array<{ action: 'replace' | 'remove'; old_text: string; facts?: string }>): Promise<{ ok: boolean; message: string }>
}

/**
 * E-26 approval seam (soft-probed, mirrors tool-skill-manage): graph skill
 * mutations route through the same `evolutionApproval.request` gate. The
 * staged `args` use the skill_manage runner's shape so the runner tool-skill-
 * manage registers for `kind: 'skill'` replays them on approve.
 */
// 0.3.19 (W1.2): ApprovalLike is imported from evolution-approval (the one
// authoritative consumer shape) instead of this local view.

export const name = 'evolution-learning-graph'

export interface Config {
  /** V10-11 (P2-7): skill tree root for graph reads/edits; empty (default)
   * resolves through `resolveSkillsRoot` to the shared default root. Keeps
   * the graph on the SAME skills tree the tools/catalog read under a
   * custom-root deployment (previously the default root was hardcoded). */
  root?: string
  /** P2-26 (v19): the deployment's benign threat labels. The graph edit/delete
   * channel writes skill content through the same SkillLibrary as the tools,
   * so it must honour the same exemption list — without it a label allowed on
   * the tool channel was refused here, and the refusal named a config key this
   * channel could not reach. */
  threatExemptLabels?: string[]
}

export const Config: z<Config> = z.object({
  root: z.string().default(''),
  threatExemptLabels: z.array(z.string()).default([]),
})

/**
 * F-10: rendered-line cap for the `/graph` directory — nodes span the
 * whole usage set plus every memory entry and the edge list is a full join, so
 * a large library used to produce an unbounded command result. Nodes and edges
 * are each capped at this many lines (the density footer always renders the
 * true totals); overflow shows a `…N more` marker instead.
 */
export const GRAPH_RENDER_LINE_CAP = 200

/** Join lines under the render cap; overflow is summarized, not dropped silently. */
export function capRenderedLines(lines: string[]): string {
  if (lines.length <= GRAPH_RENDER_LINE_CAP) return lines.join('\n')
  return [...lines.slice(0, GRAPH_RENDER_LINE_CAP), `…${lines.length - GRAPH_RENDER_LINE_CAP} more`].join('\n')
}

/**
 * G1/1.2: the graph commands' write-admission call, as a NAMED function.
 *
 * The gates run at the execution point: these commands write at the bytes, exactly like the tool's
 * execution path, so the read-before-write gate does not apply and a missing session read set is not a
 * refusal. `delete` archives (reversible) and is allowed through by the protection gate by design;
 * `update` is what a protected skill is refused for.
 *
 * Named rather than inlined because the wiring it represents - "this command passes the SAME sequence" -
 * has to be provable by a case that fails when the call disappears.
 * @param services - the policy source and the warn sink, both from the command's own context.
 * @param request - the action, the target name, the new body for an update, and the library write origin.
 * @returns the refusal message, or null when the write may proceed.
 */
export async function graphWriteGate(
  services: { readonly policy: unknown; readonly warn: (message: string) => void },
  request: { readonly action: 'update' | 'delete'; readonly name: string; readonly content?: string | undefined; readonly origin: WriteOrigin },
): Promise<string | null> {
  // MEASURED: the protection gate only runs at the ADMISSION point. Wiring both actions at `execution`
  // let /graph edit rewrite a protected skill - the policy list was read and then never consulted. The
  // edit branch reads the target first (it stages the old body), so an admission read set naming it is
  // truthful; the archive branch does not read it, and archive is reversible, so it stays at execution.
  const isUpdate = request.action === 'update'
  const args = isUpdate
    ? { action: 'update', name: request.name, content: request.content ?? '' }
    : { action: 'delete', name: request.name }
  return runWriteGates(skillWriteGateContext({
    policy: services.policy,
    confirm: undefined,
    readNames: isUpdate ? new Set([request.name]) : undefined,
    warn: services.warn,
  }, { point: isUpdate ? 'admission' : 'execution', args, origin: request.origin }))
}

export function apply(ctx: Context, rawConfig: Config = {}): void {
  // V10-11 (P2-7): single root resolution for every graph skill read/edit —
  // empty config falls through to the shared default root inside the resolver.
  // P2-26 (0.3.75): the resolution moved into newSkillLibrary(rawConfig).
  ctx.inject(['commands'], (commandCtx) => {
    // V27 G5.2: the platform's `Context.commands` augmentation and its
    // `CommandDefinition` type are the contract (previously a local cast to
    // `{ register(definition: unknown) }`, which silenced every upstream shape
    // change). `@deepseek-ai/dsh-commands` is a declared peer.
    const commands = commandsPort(commandCtx)
    if (commands === undefined) return
    // M-11 (v3 audit): the register disposer must be bound to the fiber — an
    // unbound registration survives HMR/reload and duplicates the command.
    // v28 G0.3 (CMD-01): the definition is a const so `handler` can delegate
    // to `run` — the wrapper is the ONE net for unexpected throws (an
    // unreadable skill/memory/state file re-thrown out of SkillLibrary.read),
    // the same contract the /evolution wrapper enforces. v27's INS-04 guarded
    // the skill fan-out only; nodeDetail/memory reads/usage.report stayed bare.
    const graphCommand = {
      name: 'graph',
      description: '显示学习图，或对某个节点操作：graph [detail|edit|delete] <nodeId>',
      // F-5 (0.23.0, owner decision): same as `/evolution` — record the input rather than hiding it
      // from the durable record; the platform default is what this surface now gets.
      // input declaration (same fix as /evolution, 2026-08-31): the frontend
      // drops every argument after the first word for commands without it —
      // /graph detail <id> submitted as the bare /graph.
      input: {
        hint: '[detail|edit|delete] <nodeId> [text]',
      },
      run: async (invocation: CommandInvocation): Promise<CommandResult> => {
        const ok = (text: string) => ({ kind: 'success' as const, text })
        const err = (text: string) => ({ kind: 'error' as const, text })
        // G1/1.2: the graph commands now pass the SAME write-admission sequence as the tool. The warn sink
        // latches once per process, exactly like the tool's: what it reports (no question service, an
        // unreadable session log) belongs to the deployment, not to one write.
        let writeGateWarned = false
        const warnWriteGateOnce = (message: string): void => {
          if (writeGateWarned) return
          writeGateWarned = true
          ctx.logger.warn(message)
        }
        const usageService = ctx.get('skillUsage') as { report(): Promise<ReadonlyMap<string, { use_count?: number; pinned?: boolean }>> } | undefined
        const memoryService = ctx.get('memory') as MemoryLike | undefined
        const ioService = ctx.get('evolutionIo') as { provider(): EvolutionIoLike } | undefined
        if (!usageService || !memoryService || !ioService) return err('skill-usage、memory 或 evolution-io 服务未挂载。')
        const usage = usageService
        const memory = memoryService
        const io = ioService
        // A4 (audit P1-5): the platform type declares `invocation.agent`
        // non-optional, but the family's own 0.3.80 record
        // (evolution-commands/src/index.ts) documents real session-less
        // callers (scripts, headless probes). Read-only branches answer
        // without a session; write branches refuse with the SAME E-305 the
        // /evolution command family answers, instead of a raw TypeError.
        const invocationAgent = invocation.agent as unknown as
          | { session?: { id?: string; header?: { origin?: string } } }
          | undefined
        const session = invocationAgent?.session
        const sessionMissing = (need: string): CommandResult | undefined => session === undefined
          ? err(errorText('e-305-this-invocation-carries-no', { a1: need }))
          : undefined
        const input = invocation.rawInput.trim()
        const detail = /^detail\s+(\S+)$/.exec(input)
        if (detail && detail[1]) return await nodeDetail(detail[1])
        const edit = /^edit\s+(\S+)\s+([\s\S]+)$/.exec(input)
        if (edit && edit[1] && edit[2] !== undefined) {
          const gated = sessionMissing('/graph edit')
          if (gated) return gated
          // v30 GRAPH-03: refuse BEFORE staging — a nonexistent (or archived/
          // delisted) SKILL produced an approval record whose replay could
          // never succeed ("Skill not found"), wasting an operator approval.
          // The memory branches already pre-check their index the same way.
          // `memory:*` ids are MEMORY nodes (their own pre-check covers them)
          // and are exempt here.
          // S1-F3: only a clean ENOENT reads as "not found" — the old
          // `.catch(() => null)` folded every read failure (EACCES, EMFILE, a
          // transient win32 hold) into the not-found refusal, misdirecting the
          // operator toward deleting/recreating a skill that actually exists
          // (the E-9 "unreadable ≠ absent" posture the rest of the family
          // already follows).
          if (!edit[1].startsWith('memory:')) {
            const stageRead = await probeSkillForStaging(edit[1])
            if (stageRead !== null) return err(stageRead)
          }
          return await nodeEdit(edit[1], edit[2])
        }
        const remove = /^delete\s+(\S+)$/.exec(input)
        if (remove && remove[1]) {
          const gated = sessionMissing('/graph delete')
          if (gated) return gated
          if (!remove[1].startsWith('memory:')) {
            const stageRead = await probeSkillForStaging(remove[1])
            if (stageRead !== null) return err(stageRead)
          }
          return await nodeDelete(remove[1])
        }
        const directory = await renderGraph()
        if (input !== '') return err(`未知的 graph 子命令「${input.split(' ')[0]}」。${directory}`)
        return ok(directory)

        /** S1-F3: the pre-staging existence probe shared by edit and delete.
         * @returns null to proceed, or the refusal line to show the operator. */
        async function probeSkillForStaging(name: string): Promise<string | null> {
          try {
            const body = await withSkills().read(name)
            if (body !== null) return null
            return `实时技能库里没有技能「${name}」，即该技能不存在。（图里可能显示的是过期节点。）`
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error)
            return `无法读取技能「${name}」以确认它存在（${reason}）：拒绝暂存。该技能可能仍然存在；请解决读取失败后重试。`
          }
        }

        async function renderGraph(): Promise<string> {
          const usageReport = await usage.report()
          // T2-V2/A27: membership comes from the TREE — the same set `graph delete` resolves against —
          // never from the usage sidecar. Deciding it from the sidecar made a skill directory created
          // outside the family INVISIBLE to `/graph` while `graph delete` could still archive it, and
          // rendered a record left behind by a skill deleted outside the family as a node nothing could
          // act on. The sidecar now only supplies metadata for the nodes it knows.
          //
          // The name-only listing is deliberate: the bodies are read once below (for related_skills),
          // so membership must not cost a second whole-tree pass.
          //
          // v29 GRAPH-02 is answered by the same predicate: an archived skill has left the tree (.archive
          // is dot-prefixed and skipped), so no `state==='archived'` filter is needed — and keeping one
          // would put the sidecar back in charge of membership.
          const usageMap = new Map(
            (await withSkills().treeNames()).map(name => [name, usageReport.get(name)]),
          )
          const memoryEntries = await memory.read('memory')
          const userEntries = await memory.read('user')
          // Semantic skill-skill edges (B-line G3): read each usage-known
          // skill and collect its related_skills through the shared parser —
          // the same source the quality references factor uses.
          // P3 (v15): reads run concurrently — the serial loop made `/graph`
          // latency O(N) round-trips on a large library; `skills.read` is
          // safe to fan out (the io seam serializes writes, reads are
          // independent), and the map insertion order stays usage-key order.
          const skills = withSkills()
          const names = [...usageMap.keys()]
          // V27 INS-04: the fan-out is BOUNDED and failure-tolerant. An
          // unbounded `Promise.all` over every usage key opened one read per
          // skill at once (EMFILE on a large library), and `SkillLibrary.read`
          // re-throws everything but EISDIR — so ONE unreadable file or one
          // EMFILE aborted the whole `/graph`. Skills are read in batches, a
          // failed read contributes no references instead of killing the view,
          // and the loss is reported once.
          const contents: Array<string | null> = []
          let unreadable = 0
          for (let offset = 0; offset < names.length; offset += SKILL_READ_BATCH) {
            const batch = names.slice(offset, offset + SKILL_READ_BATCH)
            const batchContents = await Promise.all(batch.map(async (name) => {
              try {
                return await skills.read(name)
              } catch {
                unreadable += 1
                return null
              }
            }))
            contents.push(...batchContents)
          }
          if (unreadable > 0) {
            ctx.logger.warn(`evolution-learning-graph: ${unreadable} skill file(s) could not be read; their related_skills edges are missing from this graph`)
          }
          const related = new Map<string, string[]>()
          names.forEach((name, index) => {
            const content = contents[index]
            if (content === null || content === undefined) return
            related.set(name, relatedSkillNames(content, name))
          })
          const graph = buildLearningGraph(usageMap, memoryEntries, userEntries, related)
          // F-10: bound the rendered output — node lines cover the
          // whole usage set plus every memory entry, and edge lines are the
          // full join; on a large library the command result used to grow
          // unbounded. Each block caps at GRAPH_RENDER_LINE_CAP lines with an
          // explicit …N more marker; the density footer keeps the true totals.
          const nodeBlock = capRenderedLines(graph.nodes.map(node => renderNodeLine(node)))
          const edgeBlock = capRenderedLines(graph.edges.map(edge => edge.from + ' --' + edge.type + '--> ' + edge.to))
          const density = graphDensity(graph)
          const densityLine = `\n\nSkills: ${density.skillNodes} · related edges: ${density.relatedEdges} (${density.edgesPerNode}/node) · isolated: ${density.isolatedPct}%`
          return nodeBlock + '\n\n' + edgeBlock + densityLine
        }

        function withSkills(): SkillLibrary {
          // 0.3.18 (S4.1, E-30): the graph read the COMMON root via undefined —
          // a configured root in other members was silently ignored here,
          // producing graph data from a DIFFERENT skills tree than the one the
          // tools wrote to. Single resolution via resolveSkillsRoot.
          // V10-11 (P2-7): the resolver now reads THIS package's Config.root
          // (empty = the shared default root), so a custom-root deployment no
          // longer has the graph edit/delete write the wrong tree.
          return newSkillLibrary({ authority: authorityFrom({ origin: 'foreground' }),
            config: rawConfig,
            io: evolutionIoAdapter(() => io.provider()),
            ctx,
            threatExemptLabels: rawConfig.threatExemptLabels,
          })
        }

        async function nodeDetail(id: string): Promise<{ kind: 'success' | 'error'; text: string }> {
          const parsed = parseGraphNodeId(id)
          if (parsed === null) return err(`节点 id「${id}」不合法：应为技能名或 memory:<source>:<index>。`)
          const resolved = await resolveGraphNode(parsed, {
            readSkill: (name: string) => withSkills().read(name),
            readMemory: (target: 'memory' | 'user') => memory.read(target),
          })
          return resolved.ok ? ok(resolved.message) : err(resolved.message)
        }

        async function nodeEdit(id: string, content: string): Promise<{ kind: 'success' | 'error'; text: string }> {
          const parsed = parseGraphNodeId(id)
          if (parsed === null) return err(`节点 id「${id}」不合法：应为技能名或 memory:<source>:<index>。`)
          if (parsed.kind === 'skill') {
            // E-26: the graph edit is a content mutation and must follow the
            // same approval + telemetry path as skill_manage. Approval is a
            // soft dependency (ctx.get); when absent the write executes
            // directly, unchanged.
            const approval = ctx.get('evolutionApproval') as ApprovalLike | undefined
            // P3-38 (v14): the write origin is derived ONCE — the direct path
            // used to hardcode 'foreground' while the staged path sent
            // `origins.library` (which is 'subagent' for a subagent invocation).
            // A4 (audit P1-4): origins resolve through the core SINGLE source
            // (`resolveExecOrigins`), which also reads the v37 review-channel
            // session mark — a one-arg `resolveOrigins(header)` call skipped
            // that mark, so a graph write inside a review-marked window
            // resolved `foreground` and bypassed staging while the same write
            // through skill_manage/memory staged.
            const origins = resolveExecOrigins(invocationAgent && { agent: invocationAgent })
            if (approval) {
              // P2-7 (v15)/P3 (v16): staging pre-check — the skill runner lives
              // in tool-skill-manage, an AGENT-preset row, while this command is
              // a HOST row; in a host-only + approval-enabled assembly the stage
              // below used to create a pending record no approver could ever
              // replay. `hasRunner` is the seam's dedicated pre-check surface.
              // v16: the refusal only fires when staging will ACTUALLY happen
              // (approval enabled, session policy not 'never', and foreground
              // writes stage) — the first cut refused allow-direct combos that
              // never needed a runner.
              const sessionPolicyEdit = effectiveSessionPolicy(ctx, session)
              const willStage = willStageApproval(approval, sessionPolicyEdit, origins)
              if (willStage && !approval.hasRunner('skill')) {
                return err('无法暂存 graph 技能写入：没有注册技能回放运行器 —— 请挂载 tool-skill-manage 行（evolution-agent 预设），或禁用 evolution-approval。')
              }
              // P2-34 (v11): the graph surface is marked in the summary so the
              // audit record names where the write came from. N1 (v12): the
              // command invocation DOES carry the agent (evolution-commands
              // `/evolution learn` reads `invocation.agent`), so the session
              // rides the request and the approval service derives the platform
              // session policy — a `never`-policy session now stages nothing
              // instead of being treated as foreground.
              const sessionPolicy = sessionPolicyEdit
              // v23 (AP-3): stage-time staleness hash — the replay refuses a
              // full-content overwrite of a skill that changed between staging
              // and approval (same contract as the tool/review stagings).
              // P1-13 (v37): the catch answers UNDEFINED (unreadable = no anchor),
              // so a missing target still reaches the 'absent' sentinel below.
              // G0/0.7 (S4-01 sweep): the three-state read, not an expression-form swallow. The MEANING is unchanged
              // and deliberate - unreadable answers `undefined` (no anchor), a missing target answers `null` so it
              // still reaches the absent sentinel below - but the distinction is now named by the library instead of
              // re-derived from a thrown error at this call site.
              const stageProbe = await withSkills().readSkillProbe(parsed.name)
              const stageCurrent: string | null | undefined = isUnknown(stageProbe)
                ? undefined
                : (isPresent(stageProbe) ? stageProbe.value : null)
              const decision = await approval.request({
                kind: 'skill',
                summary: `graph edit ${parsed.name}`,
                args: {
                  operation: {
                    action: 'update',
                    name: parsed.name,
                    content,
                    // P1-13 (v37): a not-yet-existing target anchors as 'absent' —
                    // an unanchored staging let a foreground create between staging
                    // and approval be overwritten silently.
                    staged_from_sha256: typeof stageCurrent === 'string' ? contentHash(stageCurrent) : 'absent',
                  },
                  origin: origins.approval,
                  libraryOrigin: origins.library,
                },
                origin: origins.approval,
                ...session?.id ? { sessionId: session.id } : {},
                session,
                ...sessionPolicy !== undefined ? { sessionPolicy } : {},
              })
              if (decision.action === 'staged') return ok(decision.message)
            }
            // G1/1.2: same admission sequence, same protected list as tool-skill-manage. Before this, the graph
            // commands went through approval and then wrote straight to the library - the write-admission gates
            // (protected names, caps, read-before-write) never ran on this path at all.
            const graphRefusal = await graphWriteGate(
              { policy: ctx.get('evolutionPolicy'), warn: warnWriteGateOnce },
              { action: 'update', name: parsed.name, content, origin: resolveExecOrigins(invocationAgent && { agent: invocationAgent }).library },
            )
            if (graphRefusal !== null) return err(graphRefusal)
            const result = await withSkills().update(parsed.name, content, origins.library)
            // E-26: a graph edit is a content patch — bump the patch counter
            // exactly as skill_manage does (previously graph edits never
            // entered the mutation-maturity signal). V4-13: a no-op update
            // (byte-equivalent content, `noop:true`) must NOT count — the
            // skill_manage gate is `result.noop !== true` and the graph branch
            // was only checking `result.ok`, so a redundant re-save inflated
            // the mutation-maturity counter here but not in skill_manage.
            if (result.ok && result.noop !== true) {
              await (usageService as unknown as { record?(name: string, kind: 'patch'): Promise<void> }).record?.(parsed.name, 'patch')
            }
            return result.ok ? ok(result.message) : err(result.message)
          }
          // E-21 memory TOCTOU: re-read the current index and verify the
          // snapshot token still matches before mutating, so a memory write
          // between the last render and this edit cannot shift the target.
          const entries = await memory.read(parsed.source)
          const check = readMemoryIndex(parsed, entries)
          if (!check.ok) return err(check.message ?? '记忆索引检查失败。')
          // P2-6 (v15): the SAME approval seam the `memory` tool uses — the
          // skill branch above stages, and an approval-enabled deployment must
          // not have a graph path that lands the same kind of write directly.
          // Staged args mirror the tool-memory runner's replay shape
          // (MemoryWriteArgs), so approve replays byte-for-byte what this
          // branch would have done.
          const memoryApproval = ctx.get('evolutionApproval') as ApprovalLike | undefined
          if (memoryApproval) {
            // P3 (v16): refuse only when staging will actually happen (same
            // refinement as the skill branch) and carry the entry INDEX in the
            // summary — `graph edit memory:user` on index 0 and 3 used to
            // produce identical audit lines.
            const originsM = resolveExecOrigins(invocationAgent && { agent: invocationAgent })
            const sessionPolicyM = effectiveSessionPolicy(ctx, session)
            const willStage = willStageApproval(memoryApproval, sessionPolicyM, originsM)
            if (willStage && !memoryApproval.hasRunner('memory')) {
              // v20 (D-3): the tool-memory row lives in evolution-all and the
              // evolution-preset overlay — the HOST bundle deliberately does
              // not carry it (host patch: "memory seam … no model tool"), so
              // the old "evolution-host/evolution-all" wording sent host-only
              // operators looking for a row that is not there.
              return err('无法暂存 graph 记忆写入：没有注册记忆回放运行器 —— 请挂载 tool-memory 行（evolution-all bundle，或 evolution-preset overlay；宿主 bundle 里不含它），或禁用 evolution-approval。')
            }
            const decision = await memoryApproval.request({
              kind: 'memory',
              summary: `graph edit memory:${parsed.source}:${parsed.index}`,
              args: { target: parsed.source, operations: [{ action: 'replace', old_text: check.entry ?? '', facts: content }] },
              origin: originsM.approval,
              ...session?.id ? { sessionId: session.id } : {},
              session,
              ...sessionPolicyM !== undefined ? { sessionPolicy: sessionPolicyM } : {},
            })
            if (decision.action === 'staged') return ok(decision.message)
          }
          const result = await memory.applyBatch(parsed.source, [{ action: 'replace', old_text: check.entry ?? '', facts: content }])
          return result.ok ? ok(result.message) : err(result.message)
        }

        async function nodeDelete(id: string): Promise<{ kind: 'success' | 'error'; text: string }> {
          const parsed = parseGraphNodeId(id)
          if (parsed === null) return err(`节点 id「${id}」不合法：应为技能名或 memory:<source>:<index>。`)
          if (parsed.kind === 'skill') {
            // E-26: same approval gate as edit/delete via skill_manage; the
            // archived markArchived telemetry below was already written back
            // (the audit's noted gap was approval + the edit patch counter).
            const approval = ctx.get('evolutionApproval') as ApprovalLike | undefined
            if (approval) {
              // P2-7 (v15): staging pre-check (see the edit branch — the skill
              // runner is an agent-preset row, not guaranteed on a host-only
              // assembly).
              // P3 (v16): the refusal fires only when staging will actually
              // happen (approval enabled, session policy not 'never',
              // foreground writes stage).
              const origins = resolveExecOrigins(invocationAgent && { agent: invocationAgent })
              const sessionPolicy = effectiveSessionPolicy(ctx, session)
              const willStage = willStageApproval(approval, sessionPolicy, origins)
              if (willStage && !approval.hasRunner('skill')) {
                return err('无法暂存 graph 技能删除：没有注册技能回放运行器 —— 请挂载 tool-skill-manage 行（evolution-agent 预设），或禁用 evolution-approval。')
              }
              const treeDigest = await skillTreeDigest(withSkills(), [parsed.name])
              if (treeDigest === undefined) return err('目标当前读不到，无法绑定 graph 删除的暂存树 —— 先修好可读性再批准。')
              const decision = await approval.request({
                kind: 'skill',
                summary: `graph delete ${parsed.name}`,
                args: { operation: { action: 'delete', name: parsed.name, staged_tree_sha256: treeDigest }, origin: origins.approval, libraryOrigin: origins.library },
                origin: origins.approval,
                ...session?.id ? { sessionId: session.id } : {},
                session,
                ...sessionPolicy !== undefined ? { sessionPolicy } : {},
              })
              if (decision.action === 'staged') return ok(decision.message)
            }
            // G1/1.2: same admission sequence, same protected list as tool-skill-manage. Before this, the graph
            // commands went through approval and then wrote straight to the library - the write-admission gates
            // (protected names, caps, read-before-write) never ran on this path at all.
            const graphRefusal = await graphWriteGate(
              { policy: ctx.get('evolutionPolicy'), warn: warnWriteGateOnce },
              { action: 'delete', name: parsed.name, origin: resolveExecOrigins(invocationAgent && { agent: invocationAgent }).library },
            )
            if (graphRefusal !== null) return err(graphRefusal)
            const result = await withSkills().archive(parsed.name)
            if (result.ok) {
              const usageRegistry = usageService as unknown as { markArchived?(name: string): Promise<void> } | undefined
              await usageRegistry?.markArchived?.(parsed.name)
            }
            return result.ok ? ok(result.message) : err(result.message)
          }
          // E-21 memory TOCTOU guard (same as edit).
          const entries = await memory.read(parsed.source)
          const check = readMemoryIndex(parsed, entries)
          if (!check.ok) return err(check.message ?? '记忆索引检查失败。')
          // P2-6 (v15): approval seam for deletes too (see the edit branch).
          const memoryApproval = ctx.get('evolutionApproval') as ApprovalLike | undefined
          if (memoryApproval) {
            // P3 (v16): see the edit branch — stage-only refusal + index in
            // the summary.
            const origins = resolveExecOrigins(invocationAgent && { agent: invocationAgent })
            const sessionPolicy = effectiveSessionPolicy(ctx, session)
            const willStage = willStageApproval(memoryApproval, sessionPolicy, origins)
            if (willStage && !memoryApproval.hasRunner('memory')) {
              // v20 (D-3): see the edit branch — the host bundle does not
              // carry the tool-memory row.
              return err('无法暂存 graph 记忆删除：没有注册记忆回放运行器 —— 请挂载 tool-memory 行（evolution-all bundle，或 evolution-preset overlay；宿主 bundle 里不含它），或禁用 evolution-approval。')
            }
            const decision = await memoryApproval.request({
              kind: 'memory',
              summary: `graph delete memory:${parsed.source}:${parsed.index}`,
              args: { target: parsed.source, operations: [{ action: 'remove', old_text: check.entry ?? '' }] },
              origin: origins.approval,
              ...session?.id ? { sessionId: session.id } : {},
              session,
              ...sessionPolicy !== undefined ? { sessionPolicy } : {},
            })
            if (decision.action === 'staged') return ok(decision.message)
          }
          const result = await memory.applyBatch(parsed.source, [{ action: 'remove', old_text: check.entry ?? '' }])
          return result.ok ? ok(result.message) : err(result.message)
        }
      },
      handler: (invocation: CommandInvocation): Promise<CommandResult> =>
        graphCommand.run(invocation).catch((error: unknown): CommandResult => ({
          kind: 'error',
          text: `graph：命令失败：${error instanceof Error ? error.message : String(error)}\n请检查节点 id 以及 evolution 根目录下的 skills/memory 文件，然后重试。`,
        })),
    }
    commandCtx.effect(() => commands.register(graphCommand), 'evolution-learning-graph.command')
  })
}
