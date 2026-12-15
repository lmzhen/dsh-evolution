// @tier ci-only
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { CommandInvocation } from '@deepseek-ai/dsh-commands'
import { contentHash, nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Graph from '../../src/learning-graph/index.ts'
import { buildLearningGraph, graphDensity, memorySnapshotOf, parseGraphNodeId, readMemoryIndex, renderNodeLine, resolveGraphNode } from '../../src/learning-graph/index.ts'
import { tempHome } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { captureCommands } from '@deepseek-ai/dsh-evolution-test-support/commands-stub'

/** The registered /graph handler, captured through a stub `commands` service. */
type GraphHandler = { handler(invocation: CommandInvocation): Promise<{ kind: 'success' | 'error'; text: string }> }

/**
 * V27 G5.2: a `CommandInvocation` for the registered handler. The platform type
 * carries a branded `commandId`, an AbortSignal and the FULL Agent surface; the
 * graph reads only `rawInput` and `agent.session`, so the fixture supplies
 * exactly those — the assertion is confined to `agent` here, with the reason.
 * @param rawInput - text after the command name.
 * @param session - session id/origin the handler should see.
 * @returns the invocation to hand to the handler.
 */
function invocationOf(rawInput: string, session: { id?: string; header?: { origin?: string } } = {}): CommandInvocation {
  return {
    commandId: 'graph-test' as CommandInvocation['commandId'],
    rawInput,
    // 0.1.5 made `attachments` a required CommandInvocation field; this handler
    // reads only `rawInput` and `agent.session`, so the fixture passes the empty
    // list the registry sends when no attachment store is composed.
    attachments: [],
    signal: new AbortController().signal,
    agent: { session: { id: 'graph-test-session', header: {}, ...session } } as unknown as CommandInvocation['agent'],
  }
}

describe('learning graph', () => {
  it('links memory entries to skills by token overlap', () => {
    const usage = new Map([['python-testing', {}], ['git-workflow', {}]])
    const graph = buildLearningGraph(usage, ['Project uses python-testing and pytest'])
    expect(graph.edges.some(e => e.type === 'memory_skill' && e.to === 'python-testing')).toBe(true)
  })

  it('V27 INS-04: one unreadable skill file drops its edges instead of the whole graph', async () => {
    const root = await tempHome('dsh-graph-ins04-')
    const skillsRoot = join(root, 'evolution', 'skills')
    const healthy = '---\nname: healthy-skill\ndescription: healthy\n---\n\nBody.\n'
    const broken = '---\nname: broken-skill\ndescription: broken\n---\n\nBody.\n'
    await mkdir(join(skillsRoot, 'healthy-skill'), { recursive: true })
    await mkdir(join(skillsRoot, 'broken-skill'), { recursive: true })
    await writeFile(join(skillsRoot, 'healthy-skill', 'SKILL.md'), healthy, 'utf8')
    await writeFile(join(skillsRoot, 'broken-skill', 'SKILL.md'), broken, 'utf8')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    ctx.provide('skillUsage', {
      report: async () => new Map([['healthy-skill', {}], ['broken-skill', {}]]),
    })
    ctx.provide('memory', {
      read: async () => [],
      applyBatch: async () => ({ ok: true, message: 'ok' }),
    })
    // One skill's read fails the way a real EACCES/EMFILE does: `SkillLibrary`
    // re-throws everything but EISDIR, and the unbounded `Promise.all` used to
    // let that abort the whole `/graph`.
    const io = nodeEvolutionIo()
    ctx.provide('evolutionIo', {
      provider: () => ({
        ...io,
        readText: async (path: string) => {
          if (path.includes('broken-skill')) throw new Error('EACCES: simulated unreadable skill')
          return await io.readText(path)
        },
      }),
    })
    const warnings: string[] = []
    const originalWarn = ctx.logger.warn.bind(ctx.logger)
    ctx.logger.warn = ((message: string) => { warnings.push(message); originalWarn(message) }) as typeof ctx.logger.warn
    await ctx.plugin(Graph, { root: skillsRoot })
    const result = await handler!.handler(invocationOf(''))
    expect(result.kind).toBe('success')
    expect(result.text).toContain('healthy-skill')
    expect(result.text).toContain('broken-skill')
    expect(warnings.some(message => message.includes('could not be read'))).toBe(true)
  })

  it('T2-V2/A27: `/graph` and `graph delete` see the SAME set — the tree decides membership', async () => {
    const root = await tempHome('dsh-graph-a27-')
    const skillsRoot = join(root, 'evolution', 'skills')
    // A skill directory created BY HAND (no family API call): the usage sidecar has never heard of it.
    const handMade = '---\nname: hand-made\ndescription: written by hand\n---\n\nBody.\n'
    await mkdir(join(skillsRoot, 'hand-made'), { recursive: true })
    await writeFile(join(skillsRoot, 'hand-made', 'SKILL.md'), handMade, 'utf8')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    // ...and the reverse: a sidecar record whose skill is NOT in the tree.
    ctx.provide('skillUsage', {
      report: async () => new Map([['ghost-skill', {}]]),
      markArchived: async () => {},
    })
    ctx.provide('memory', { read: async () => [], applyBatch: async () => ({ ok: true, message: 'ok' }) })
    ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
    await ctx.plugin(Graph, { root: skillsRoot })
    const rendered = await handler!.handler(invocationOf(''))
    expect(rendered.kind).toBe('success')
    // ① the tree is the member set: the hand-made skill IS a node...
    expect(rendered.text).toContain('hand-made')
    // ② ...and a sidecar-only name is NOT (what the graph shows is what it can act on).
    expect(rendered.text).not.toContain('ghost-skill')
    // ③ the name the graph showed is the name `graph delete` archives.
    const archived = await handler!.handler(invocationOf('delete hand-made'))
    expect(archived.kind).toBe('success')
    expect(archived.text).toContain('已归档')
    // ④ ...and a name it never showed cannot be deleted.
    const ghost = await handler!.handler(invocationOf('delete ghost-skill'))
    expect(ghost.kind).toBe('error')
    expect(ghost.text).toContain('不存在')
  })
  it('memory nodes embed a snapshot token so edit/delete detect index drift (F15 parity + E-21)', () => {
    const usage = new Map([['python-testing', {}]])
    const graph = buildLearningGraph(usage, ['memory fact A'], ['user fact B'])
    const memoryNode = graph.nodes.find(node => node.kind === 'memory' && node.id.startsWith('memory:memory:0'))
    expect(memoryNode).toBeDefined()
    // The id keeps the `memory:<source>:<index>` rule but carries the label
    // snapshot so a stale index is rejected (E-21 TOCTOU guard).
    expect(memoryNode!.id).toMatch(/^memory:memory:0:[0-9a-f]{8}$/)
    const userNode = graph.nodes.find(node => node.kind === 'memory' && node.id.startsWith('memory:user:0'))
    expect(userNode).toBeDefined()
    expect(userNode!.label).toBe('user fact B')
    // Every generated id must round-trip through the parser (fixes the
    // builder/parser mismatch where `graph detail memory:0` failed).
    for (const node of graph.nodes) {
      if (node.kind === 'memory') expect(parseGraphNodeId(node.id)).not.toBeNull()
    }
  })

  it('parses node ids: skill names and memory:<source>:<index>[:snapshot]', () => {
    expect(parseGraphNodeId('python-testing')).toEqual({ kind: 'skill', name: 'python-testing' })
    expect(parseGraphNodeId('memory:user:3')).toEqual({ kind: 'memory', source: 'user', index: 3 })
    expect(parseGraphNodeId('memory:memory:0')).toEqual({ kind: 'memory', source: 'memory', index: 0 })
    // A snapshot-suffixed id (what the builder emits) parses into the token.
    expect(parseGraphNodeId('memory:memory:0:abc12345')).toEqual({ kind: 'memory', source: 'memory', index: 0, snapshot: 'abc12345' })
    expect(parseGraphNodeId('memory:user:')).toBeNull()
    expect(parseGraphNodeId('memory:user:3:tooshort')).toBeNull()
    expect(parseGraphNodeId('INVALID NAME')).toBeNull()
  })

  it('rejects a memory edit/delete whose index drifted after render (E-21 TOCTOU)', () => {
    const entry = 'memory fact A'
    const drifted = 'a different fact'
    // Snapshot taken from a prior render matches the original entry...
    const parsed = parseGraphNodeId(`memory:memory:0:${memorySnapshotOf(entry)}`)
    if (!parsed || parsed.kind !== 'memory') throw new Error('expected a memory node')
    expect(readMemoryIndex(parsed, [entry]).ok).toBe(true)
    // ...but a memory write that shifted the index changes what's at the slot.
    const leaked = readMemoryIndex(parsed, [drifted])
    expect(leaked.ok).toBe(false)
    expect(leaked.message).toContain('在图渲染之后被改动过')
    // Out-of-range index still refuses, and a bare id (no snapshot) skips drift.
    expect(readMemoryIndex(parsed, []).ok).toBe(false)
    expect(readMemoryIndex({ kind: 'memory', source: 'memory', index: 0 }, [drifted]).ok).toBe(true)
  })

  it('E-21: the snapshot hashes the whole entry, not only its visible first line', () => {
    const head = 'same first line that is long enough to fill the old label window'
    const a = head + '\nsecond line A'
    const b = head + '\nsecond line B'
    expect(memorySnapshotOf(a)).toMatch(/^[0-9a-f]{8}$/)
    expect(memorySnapshotOf(a)).not.toBe(memorySnapshotOf(b))
    expect(memorySnapshotOf(a)).toBe(memorySnapshotOf(a))
  })

  it('uses word-level matching so skill "run" never links "running"/"grunt" (E-72)', () => {
    const usage = new Map([['run', {}], ['python-testing', {}]])
    // Substring matching once produced false edges for run; word matching must
    // not, while a hyphenated skill name stays a single whole token.
    const graph = buildLearningGraph(usage, ['He is running the grunt job and uses python-testing'])
    expect(graph.edges.filter(e => e.type === 'memory_skill' && e.to === 'run')).toEqual([])
    expect(graph.edges.some(e => e.type === 'memory_skill' && e.to === 'python-testing')).toBe(true)
  })

  it('resolves skills and indexed memory entries (F15)', async () => {
    const repository = {
      readSkill: async (name: string) => (name === 'known' ? '---\nname: known\n---\nBody.' : null),
      readMemory: async (target: 'memory' | 'user') => target === 'memory' ? ['entry-a', 'entry-b'] : [],
    }
    const skill = await resolveGraphNode({ kind: 'skill', name: 'known' }, repository)
    expect(skill.ok).toBe(true)
    expect(skill.message).toContain('Body.')
    const missing = await resolveGraphNode({ kind: 'skill', name: 'gone' }, repository)
    expect(missing.ok).toBe(false)
    const memory = await resolveGraphNode({ kind: 'memory', source: 'memory', index: 1 }, repository)
    expect(memory.message).toBe('entry-b')
    const outOfRange = await resolveGraphNode({ kind: 'memory', source: 'memory', index: 9 }, repository)
    expect(outOfRange.ok).toBe(false)
  })
  it('builds semantic skill-skill edges from related, dropping noise (G3)', () => {

    const usage = new Map([['alpha', {}], ['beta', {}], ['gamma', {}]])

    const related = new Map<string, string[]>([

      ['alpha', ['beta', 'alpha', 'ghost']],

      ['beta', ['alpha']],

      ['gamma', []],

    ])

    const graph = buildLearningGraph(usage, [], [], related)

    // Self-edges and missing endpoints never connect; the beta->alpha entry

    // collapses into the alpha->beta pair (undirected dedupe). The former

    // alphabet-order chain is gone — unrelated neighbors are not related.

    expect(graph.edges.filter(edge => edge.type === 'related')).toEqual([

      { from: 'alpha', to: 'beta', type: 'related' },

    ])

    // Memory edges are unaffected by the semantic pass.

    const memoryGraph = buildLearningGraph(usage, ['Project uses alpha heavily'], [], related)

    expect(memoryGraph.edges.some(edge => edge.type === 'memory_skill' && edge.to === 'alpha')).toBe(true)

  })



  it('omits skill-skill edges entirely when related is not provided (G3)', () => {

    const usage = new Map([['a-skill', {}], ['b-skill', {}]])

    const graph = buildLearningGraph(usage, [], [])

    expect(graph.edges.filter(edge => edge.type === 'related')).toEqual([])

  })



  it('density summarizes the skill subgraph (G3)', () => {

    const usage = new Map([['alpha', {}], ['beta', {}], ['gamma', {}]])

    const related = new Map<string, string[]>([['alpha', ['beta']]])

    const graph = buildLearningGraph(usage, [], [], related)

    expect(graphDensity(graph)).toEqual({ skillNodes: 3, relatedEdges: 1, edgesPerNode: 0.33, isolatedPct: 33 })

    expect(graphDensity(buildLearningGraph(new Map(), [], []))).toEqual({ skillNodes: 0, relatedEdges: 0, edgesPerNode: 0, isolatedPct: 0 })

  })
  it('renders a skill line bare and a memory line with its copyable, parseable id (F-322)', () => {
    // A skill's id is its name, so the bare line already addresses it — no id
    // suffix needed (isolated skills are addressable by name alone).
    expect(renderNodeLine({ id: 'python-testing', kind: 'skill', label: 'python-testing' })).toBe('● python-testing')
    // A memory node line appends the full id (with its E-21 snapshot) so an
    // isolated node is addressable; the exposed id round-trips through the
    // parser the detail/edit/delete branches use.
    const line = renderNodeLine({ id: 'memory:memory:0:abc12345', kind: 'memory', label: 'memory fact A' })
    expect(line).toBe('◆ memory fact A  [id: memory:memory:0:abc12345]')
    expect(parseGraphNodeId('memory:memory:0:abc12345')).toEqual({ kind: 'memory', source: 'memory', index: 0, snapshot: 'abc12345' })
  })

  it('addresses every memory node from its rendered line, including isolated nodes (F-322)', () => {
    const usage = new Map([['python-testing', {}]])
    // memory fact A links a memory_skill edge; user fact B is isolated (no
    // edge) — its id must still be visible on the node line, not only on edges.
    const graph = buildLearningGraph(usage, ['Project uses python-testing'], ['user fact B'])
    const memoryNodes = graph.nodes.filter(node => node.kind === 'memory')
    expect(memoryNodes.length).toBe(2)
    for (const node of memoryNodes) {
      const line = renderNodeLine(node)
      expect(line).toContain(`[id: ${node.id}]`)
      const parsed = parseGraphNodeId(node.id)
      if (parsed === null) throw new Error(`memory node id ${node.id} did not round-trip`)
      expect(parsed.kind).toBe('memory')
    }
  })

  it('F-10: capRenderedLines joins below the cap and summarizes overflow with an …N more marker', () => {
    expect(Graph.capRenderedLines(['a', 'b'])).toBe('a\nb')
    const lines = Array.from({ length: 250 }, (_, i) => `line-${i}`)
    const rendered = Graph.capRenderedLines(lines)
    const out = rendered.split('\n')
    expect(out).toHaveLength(Graph.GRAPH_RENDER_LINE_CAP + 1)
    expect(out[0]).toBe('line-0')
    expect(out[Graph.GRAPH_RENDER_LINE_CAP - 1]).toBe(`line-${Graph.GRAPH_RENDER_LINE_CAP - 1}`)
    expect(out[Graph.GRAPH_RENDER_LINE_CAP]).toBe('…50 more')
    // The tail is summarized, not silently truncated: the marker names the count.
    expect(rendered).not.toContain('line-249')
  })

  it('F-10: the /graph directory caps its node block on a large usage set', async () => {
    const root = await tempHome('evo-graph-cap-')
    const skillsRoot = join(root, 'evolution', 'skills')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    const names = Array.from({ length: 250 }, (_, i) => `cap-skill-${String(i).padStart(3, '0')}`)
    // T2-V2/A27: the node set comes from the TREE, so a large-set fixture has to put the skills on disk.
    for (const name of names) {
      await mkdir(join(skillsRoot, name), { recursive: true })
      await writeFile(join(skillsRoot, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\n\nBody.\n`, 'utf8')
    }
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    ctx.provide('skillUsage', {
      report: async () => new Map(names.map(name => [name, {}])),
    })
    ctx.provide('memory', {
      read: async () => [],
      applyBatch: async () => ({ ok: true, message: 'ok' }),
    })
    ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
    await ctx.plugin(Graph, { root: skillsRoot })
    const result = await handler!.handler(invocationOf(''))
    expect(result.kind).toBe('success')
    expect(result.text).toContain('● cap-skill-000')
    expect(result.text).toContain('…50 more')
    expect(result.text).not.toContain('● cap-skill-249')
    // The density footer still reports the TRUE totals beyond the cap.
    expect(result.text).toContain('Skills: 250')
  })

  it('V10-11 (P2-7): Config.root routes graph reads to the configured skills tree, not the default root', async () => {
    const configuredRoot = await mkdtemp(join(tmpdir(), 'evo-graph-root-a-'))
    const emptyDefaultHome = await mkdtemp(join(tmpdir(), 'evo-graph-root-b-'))
    const previousHome = process.env.DSH_HOME
    process.env.DSH_HOME = emptyDefaultHome
    try {
      // The skill exists ONLY in the configured root; the default root
      // (DSH_HOME/skills) stays empty. Previously the graph read the default
      // root unconditionally, so `graph detail` returned "not found".
      await mkdir(join(configuredRoot, 'demo-skill'), { recursive: true })
      await writeFile(join(configuredRoot, 'demo-skill', 'SKILL.md'), '---\nname: demo-skill\ndescription: Configured root demo.\n---\n\nConfigured-root body.\n', 'utf8')

      const ctx = new Context()


      ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
      let handler: GraphHandler | undefined
      ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
      ctx.provide('skillUsage', {
        report: async () => new Map<string, unknown>(),
      })
      ctx.provide('memory', {
        read: async () => [],
        applyBatch: async () => ({ ok: true, message: 'ok' }),
      })
      ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
      await ctx.plugin(Graph, { root: configuredRoot })
      const found = await handler!.handler(invocationOf('detail demo-skill'))
      expect(found.kind).toBe('success')
      expect(found.text).toContain('Configured-root body.')
      // The default tree is genuinely empty, proving the read used the config.
      expect(found.text).not.toContain('不存在')

      const ctxDefault = new Context()
      ctxDefault.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
      let defaultHandler: typeof handler
      ctxDefault.provide('commands', captureCommands((definition) => { defaultHandler = definition as typeof handler }))
      ctxDefault.provide('skillUsage', {
        report: async () => new Map<string, unknown>(),
      })
      ctxDefault.provide('memory', {
        read: async () => [],
        applyBatch: async () => ({ ok: true, message: 'ok' }),
      })
      ctxDefault.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
      await ctxDefault.plugin(Graph)
      const missing = await defaultHandler!.handler(invocationOf('detail demo-skill'))
      expect(missing.kind).toBe('error')
      expect(missing.text).toContain('不存在')
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      await rm(configuredRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
      await rm(emptyDefaultHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  })

  it('V4-13: a no-op graph edit (byte-equivalent content) does not bump the patch counter, a real edit does', async () => {
    const root = await tempHome('evo-graph-noop-')
    const skillDir = join(root, 'evolution', 'skills', 'demo-skill')
    await mkdir(skillDir, { recursive: true })
    const content = '---\nname: demo-skill\ndescription: Demo skill.\n---\n\n# Demo\n\nbody\n'
    await writeFile(join(skillDir, 'SKILL.md'), content, 'utf8')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    let recordCalls = 0
    ctx.provide('skillUsage', {
      record: async () => { recordCalls += 1 },
      report: async () => new Map<string, unknown>(),
    })
    ctx.provide('memory', {
      read: async () => [],
      applyBatch: async () => ({ ok: true, message: 'ok' }),
    })
    ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
    await ctx.plugin(Graph)
    // Re-save the exact on-disk content: core update returns noop:true, so the
    // graph branch must NOT count it (V4-13 — previously it counted on result.ok).
    const noop = await handler!.handler(invocationOf(`edit demo-skill ${content}`))
    expect(noop.kind).toBe('success')
    expect(noop.text).toContain('未变更')
    expect(recordCalls).toBe(0)
    // A real content edit still counts exactly once.
    const changed = '---\nname: demo-skill\ndescription: Demo skill.\n---\n\n# Demo\n\nbody changed\n'
    const real = await handler!.handler(invocationOf(`edit demo-skill ${changed}`))
    expect(real.kind).toBe('success')
    expect(real.text).toContain('已更新')
    expect(recordCalls).toBe(1)
  })

  it('N1 (v12): /graph edit passes the command invocation session to the approval request', async () => {
    const root = await tempHome('evo-graph-n1-')
    // v30 GRAPH-03: the staging pre-check requires the target to EXIST —
    // stage the skill the tests edit/delete.
    const skillsDir = join(root, 'evolution', 'skills', 'demo-skill')
    await mkdir(skillsDir, { recursive: true })
    await writeFile(join(skillsDir, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo skill.\n---\n\nbody\n', 'utf8')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    ctx.provide('skillUsage', {
      report: async () => new Map<string, unknown>(),
    })
    ctx.provide('memory', {
      read: async () => [],
      applyBatch: async () => ({ ok: true, message: 'ok' }),
    })
    ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
    let captured: { sessionId?: unknown; session?: unknown; args?: { origin?: unknown } } | undefined
    ctx.provide('evolutionApproval', {
      // P2-7 (v15): hasRunner is part of the staging contract (the graph
      // pre-checks it before staging).
      hasRunner: () => true,
      request: async (input: unknown) => {
        captured = input as typeof captured
        return { action: 'staged', message: 'staged for approval' }
      },
    })
    await ctx.plugin(Graph)
    const result = await handler!.handler(invocationOf('edit demo-skill new body', { id: 'sess-n1', header: { origin: 'subagent' } }))
    expect(result.kind).toBe('success')
    // The approval service derives the platform session policy from these —
    // before N1 the graph sent neither and documented the absence as a
    // platform limitation (a `never`-policy session staged anyway). A
    // subagent-origin session derives to the review channel (resolveOrigins).
    expect(captured?.sessionId).toBe('sess-n1')
    expect((captured?.session as { id?: string } | undefined)?.id).toBe('sess-n1')
    expect(captured?.args?.origin).toBe('background_review')
  })

  it('E-3 (v18): /graph edit forwards the platform session policy to the approval request', async () => {
    const root = await tempHome('evo-graph-e3-')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    ctx.provide('skillUsage', { report: async () => new Map<string, unknown>() })
    ctx.provide('memory', { read: async () => [], applyBatch: async () => ({ ok: true, message: 'ok' }) })
    ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
    // v30 GRAPH-03: the staging pre-check requires the target to exist.
    const skillsDir = join(root, 'evolution', 'skills', 'demo-skill')
    await mkdir(skillsDir, { recursive: true })
    await writeFile(join(skillsDir, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo skill.\n---\n\nbody\n', 'utf8')
    // The PLATFORM approval service is the single source of the session
    // policy (effectiveSessionPolicy); a `never` policy must reach the
    // evolution approval request so the seam can refuse to stage.
    ctx.provide('approval', { overrideOf: () => undefined, config: { policy: 'never' } })
    let captured: { sessionPolicy?: unknown } | undefined
    ctx.provide('evolutionApproval', {
      hasRunner: () => true,
      request: async (input: unknown) => { captured = input as typeof captured; return { action: 'staged', message: 'staged for approval' } },
    })
    await ctx.plugin(Graph)
    const result = await handler!.handler(invocationOf('edit demo-skill new body', { id: 'sess-e3', header: { origin: 'subagent' } }))
    expect(result.kind).toBe('success')
    expect(captured?.sessionPolicy).toBe('never')
  })

  it('N1 (v12): /graph delete passes the session too and a never-policy session is not staged', async () => {
    const root = await tempHome('evo-graph-n1d-')
    // v30 GRAPH-03: the staging pre-check requires the target to EXIST —
    // stage the skill the tests edit/delete.
    const skillsDir = join(root, 'evolution', 'skills', 'demo-skill')
    await mkdir(skillsDir, { recursive: true })
    await writeFile(join(skillsDir, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo skill.\n---\n\nbody\n', 'utf8')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    ctx.provide('skillUsage', {
      report: async () => new Map<string, unknown>(),
    })
    ctx.provide('memory', {
      read: async () => [],
      applyBatch: async () => ({ ok: true, message: 'ok' }),
    })
    ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
    let captured: { sessionId?: unknown; session?: unknown } | undefined
    ctx.provide('evolutionApproval', {
      // P2-7 (v15): hasRunner is part of the staging contract (the graph
      // pre-checks it before staging).
      hasRunner: () => true,
      request: async (input: unknown) => {
        captured = input as typeof captured
        return { action: 'allow', message: 'allowed' }
      },
    })
    await ctx.plugin(Graph)
    await handler!.handler(invocationOf('delete demo-skill', { id: 'sess-n1d', header: { origin: 'foreground' } }))
    expect(captured?.sessionId).toBe('sess-n1d')
    expect((captured?.session as { id?: string } | undefined)?.id).toBe('sess-n1d')
  })

  it('P2-6 (v15)/v16: /graph edit memory:* stages through the approval seam with a runner-replayable payload', async () => {
    const root = await tempHome('evo-graph-n1m-')
    // v30 GRAPH-03: the staging pre-check requires the target to EXIST —
    // stage the skill the tests edit/delete.
    const skillsDir = join(root, 'evolution', 'skills', 'demo-skill')
    await mkdir(skillsDir, { recursive: true })
    await writeFile(join(skillsDir, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo skill.\n---\n\nbody\n', 'utf8')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    ctx.provide('skillUsage', {
      report: async () => new Map<string, unknown>(),
    })
    // The memory stub mirrors the file-backed store: readMemoryIndex
    // resolves index 0 against this list, and applyBatch is what the direct
    // path would have called.
    ctx.provide('memory', {
      read: async () => ['existing entry body'],
      applyBatch: async () => ({ ok: true, message: 'ok' }),
    })
    ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
    let captured: { kind?: unknown; summary?: unknown; args?: unknown } | undefined
    ctx.provide('evolutionApproval', {
      hasRunner: () => true,
      request: async (input: unknown) => {
        captured = input as typeof captured
        return { action: 'staged', message: 'staged for approval' }
      },
    })
    await ctx.plugin(Graph)
    const result = await handler!.handler(invocationOf('edit memory:user:0 replacement body', { id: 'sess-mem', header: { origin: 'foreground' } }))
    expect(result.kind).toBe('success')
    // P2-6: the memory branch goes through the approval seam (v15 batch),
    // staged in the tool-memory runner's replay shape.
    expect(captured?.kind).toBe('memory')
    expect(captured?.summary).toBe('graph edit memory:user:0')
    const args = captured?.args as { target?: string; operations?: Array<{ action?: string; old_text?: string; facts?: string }> }
    expect(args.target).toBe('user')
    expect(args.operations?.[0]).toMatchObject({ action: 'replace', old_text: 'existing entry body', facts: 'replacement body' })
    // The direct path never ran: applyBatch is not stubbed to record, and a
    // stub returning ok would still be fine — assert via the stage message.
    expect(result.text).toContain('staged for approval')
  })

  it('P2-7 (v15)/v16: /graph edit memory:* refuses when staging will happen but no memory runner is mounted', async () => {
    const root = await tempHome('evo-graph-n1mr-')
    // v30 GRAPH-03: the staging pre-check requires the target to EXIST —
    // stage the skill the tests edit/delete.
    const skillsDir = join(root, 'evolution', 'skills', 'demo-skill')
    await mkdir(skillsDir, { recursive: true })
    await writeFile(join(skillsDir, 'SKILL.md'), '---\nname: demo-skill\ndescription: Demo skill.\n---\n\nbody\n', 'utf8')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    ctx.provide('skillUsage', {
      report: async () => new Map<string, unknown>(),
    })
    ctx.provide('memory', {
      read: async () => ['existing entry body'],
      applyBatch: async () => ({ ok: true, message: 'ok' }),
    })
    ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
    ctx.provide('evolutionApproval', {
      // Host-only assembly: approval enabled, the tool-memory runner row absent.
      isEnabled: true,
      hasRunner: (kind: string) => kind !== 'memory',
      request: async () => { throw new Error('request must not be called when the pre-check refuses') },
    })
    await ctx.plugin(Graph)
    const result = await handler!.handler(invocationOf('edit memory:user:0 replacement body', { id: 'sess-mem2', header: { origin: 'foreground' } }))
    expect(result.kind).toBe('error')
    expect(result.text).toContain('无法暂存')
    expect(result.text).toContain('tool-memory')
  })

  it('SYS-G10-GRAPH: /graph delete memory:* stages the remove operation on the shared write path', async () => {
    // DCR-25 / P1-10: the four graph write branches now share runGraphWrite
    // (approval precheck -> approval request -> gate -> write). The audit's
    // missing case was memory DELETE; it is pinned here in the same shape as
    // the memory edit case above.
    await tempHome('evo-graph-delmem-')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    ctx.provide('skillUsage', { report: async () => new Map<string, unknown>() })
    ctx.provide('memory', {
      read: async () => ['existing entry body'],
      // The staged path must not write directly through the command.
      applyBatch: async () => { throw new Error('the staged path must not call applyBatch') },
    })
    ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
    let captured: { kind?: unknown; summary?: unknown; args?: unknown } | undefined
    ctx.provide('evolutionApproval', {
      hasRunner: () => true,
      request: async (input: unknown) => {
        captured = input as typeof captured
        return { action: 'staged', message: 'staged for approval' }
      },
    })
    await ctx.plugin(Graph)
    const result = await handler!.handler(invocationOf('delete memory:user:0', { id: 'sess-del', header: { origin: 'foreground' } }))
    expect(result.kind).toBe('success')
    expect(captured?.kind).toBe('memory')
    expect(captured?.summary).toBe('graph delete memory:user:0')
    const args = captured?.args as { target?: string; operations?: Array<{ action?: string; old_text?: string }> }
    expect(args.target).toBe('user')
    expect(args.operations?.[0]).toMatchObject({ action: 'remove', old_text: 'existing entry body' })
    expect(result.text).toContain('staged for approval')
  })

  // P1-13 (v37), graph channel: TWO findings, both pinned here.
  // (a) The graph cannot reach the pre-fix hole at all — nodeEdit refuses a skill the
  // live library does not hold (:361), so a graph edit is never staged for a
  // not-yet-existing target. Pinned so a future relaxation of that probe is visible.
  it('P1-13: a graph edit of a NOT-YET-EXISTING skill is refused before staging', async () => {
    await tempHome('evo-graph-absent-')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    ctx.provide('skillUsage', { report: async () => new Map<string, unknown>() })
    ctx.provide('memory', { read: async () => [], applyBatch: async () => ({ ok: true, message: 'ok' }) })
    ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
    let captured: { args?: { origin?: unknown; operation?: { staged_from_sha256?: string } } } | undefined
    ctx.provide('evolutionApproval', {
      hasRunner: () => true,
      request: async (input: unknown) => {
        captured = input as typeof captured
        return { action: 'staged', message: 'staged for approval' }
      },
    })
    await ctx.plugin(Graph)
    const result = await handler!.handler(invocationOf('edit fresh-skill new body', { id: 'sess-absent', header: { origin: 'subagent' } }))
    expect(result.kind).toBe('error')
    expect(result.text).toContain('实时技能库里没有技能')
    // Nothing was staged: the request must not have been reached.
    expect(captured).toBeUndefined()
  })

  // (b) The anchor the graph DOES write for a live skill: the content hash of the bytes
  // it staged from. This is the other half of the same contract (a present target must
  // still be pinned, or the widened sentinel would have traded one hole for another).
  it('P1-13: a graph edit of an EXISTING skill stages its content hash', async () => {
    const root = await tempHome('evo-graph-anchored-')
    const skillsDir = join(root, 'evolution', 'skills', 'live-skill')
    await mkdir(skillsDir, { recursive: true })
    const body = '---\nname: live-skill\ndescription: Live skill.\n---\n\nbody\n'
    await writeFile(join(skillsDir, 'SKILL.md'), body, 'utf8')
    const ctx = new Context()

    ctx.provide('evolutionSkillRootReady' as never, { oldRoot: '', newRoot: '', moved: 0, skipped: false } as never)
    let handler: GraphHandler | undefined
    ctx.provide('commands', captureCommands((definition) => { handler = definition as typeof handler }))
    ctx.provide('skillUsage', { report: async () => new Map<string, unknown>() })
    ctx.provide('memory', { read: async () => [], applyBatch: async () => ({ ok: true, message: 'ok' }) })
    ctx.provide('evolutionIo', { provider: () => nodeEvolutionIo() })
    let captured: { args?: { operation?: { staged_from_sha256?: string } } } | undefined
    ctx.provide('evolutionApproval', {
      hasRunner: () => true,
      request: async (input: unknown) => {
        captured = input as typeof captured
        return { action: 'staged', message: 'staged for approval' }
      },
    })
    await ctx.plugin(Graph)
    const result = await handler!.handler(invocationOf('edit live-skill new body', { id: 'sess-anchored', header: { origin: 'subagent' } }))
    expect(result.kind, result.text).toBe('success')
    expect(captured?.args?.operation?.staged_from_sha256).toBe(contentHash(body))
  })
})
