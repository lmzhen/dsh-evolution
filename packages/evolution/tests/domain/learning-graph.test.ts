/**
 * Learning graph tests (28 §6.6C; old `evolution-activity/src/learning-graph/index.ts` semantics).
 * Pure builder/id/density/render tests plus a DB-backed `GraphService` over an OS-temp HomeKernel.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  GRAPH_RENDER_LINE_CAP,
  GraphService,
  buildLearningGraph,
  capRenderedLines,
  graphDensity,
  memorySnapshotOf,
  parseGraphNodeId,
  readMemoryIndex,
  renderGraphDirectory,
  renderNodeLine,
  type LearningGraph,
} from '../../src/domain/skills/learning-graph.ts'
import { validatePlanShape } from '../../src/kernel/plan.ts'
import { sha256Hex } from '../../src/shared/content.ts'
import { makeFixture, rawWrite } from './write-fixture.ts'

const SKILL_ALPHA = [
  '---',
  'name: alpha',
  'description: "alpha skill"',
  'metadata:',
  '  hermes:',
  '    related_skills: [beta, ghost, alpha]',
  '---',
  '',
  '# alpha',
  '',
  'Alpha body.',
  '',
].join('\n')
const SKILL_BETA = ['---', 'name: beta', 'description: "beta skill"', 'related_skills: alpha', '---', '', '# beta', '', 'Beta body.', ''].join('\n')
const SKILL_SOLO = ['---', 'name: solo', 'description: "solo skill"', '---', '', '# solo', '', 'Solo body.', ''].join('\n')

test('buildLearningGraph: skill/memory nodes, related dedupe/self/missing, memory_skill word-token rules', () => {
  const memoryEntries = ['Use alpha for the thing', 'beta and alpha helpers\nsecond line', 'nothing here']
  const userEntries = ['user likes alpha']
  const related = new Map<string, string[]>([
    ['alpha', ['beta', 'alpha', 'ghost']],
    ['beta', ['alpha', 'solo']],
    ['solo', []],
  ])
  const graph = buildLearningGraph(
    [
      { name: 'alpha', description: 'alpha skill', path: 'skills/alpha/SKILL.md' },
      { name: 'beta', path: 'skills/beta/SKILL.md' },
      'solo',
    ],
    memoryEntries,
    userEntries,
    related,
  )
  const skillIds = graph.nodes.filter((node) => node.kind === 'skill').map((node) => node.id)
  assert.deepEqual(skillIds, ['alpha', 'beta', 'solo'])
  assert.deepEqual(graph.nodes[0], { id: 'alpha', kind: 'skill', label: 'alpha', description: 'alpha skill', path: 'skills/alpha/SKILL.md' })
  assert.deepEqual(graph.nodes[1], { id: 'beta', kind: 'skill', label: 'beta', path: 'skills/beta/SKILL.md' })
  assert.deepEqual(graph.nodes[2], { id: 'solo', kind: 'skill', label: 'solo' })
  const memIds = graph.nodes.filter((node) => node.kind === 'memory').map((node) => node.id)
  assert.equal(memIds.length, 4)
  assert.equal(memIds[0], `memory:memory:0:${memorySnapshotOf('Use alpha for the thing')}`)
  assert.equal(memIds[1], `memory:memory:1:${memorySnapshotOf('beta and alpha helpers\nsecond line')}`)
  assert.equal(memIds[3], `memory:user:0:${memorySnapshotOf('user likes alpha')}`)
  assert.equal(graph.nodes.find((node) => node.id === memIds[1])?.label, 'beta and alpha helpers')
  // related: self/ghost dropped, alpha<->beta collapses to the first-seen orientation, beta->solo kept.
  assert.deepEqual(
    graph.edges.filter((edge) => edge.type === 'related'),
    [
      { from: 'alpha', to: 'beta', type: 'related' },
      { from: 'beta', to: 'solo', type: 'related' },
    ],
  )
  // memory_skill: whole-token match against sorted skill names; hyphenated names stay one token.
  assert.deepEqual(
    graph.edges.filter((edge) => edge.type === 'memory_skill'),
    [
      { from: memIds[0], to: 'alpha', type: 'memory_skill' },
      { from: memIds[1], to: 'alpha', type: 'memory_skill' },
      { from: memIds[1], to: 'beta', type: 'memory_skill' },
      { from: memIds[3], to: 'alpha', type: 'memory_skill' },
    ],
  )
  // Word-level matching, not substring: `run` links neither "running" nor "grunt"; `python-testing` is one token.
  const wordGraph = buildLearningGraph(
    ['run', 'python-testing'],
    ['running grunt', 'please run it', 'python-testing guide', 'python testing'],
  )
  assert.deepEqual(
    wordGraph.edges.filter((edge) => edge.type === 'memory_skill').map((edge) => `${edge.to}@${edge.from.split(':')[2]}`),
    ['run@1', 'python-testing@2'],
  )
  // Duplicate skill inputs collapse; without related/memory the graph degrades to skill nodes only.
  const bare = buildLearningGraph(['alpha', 'alpha', { name: 'alpha' }], [])
  assert.deepEqual(bare, { nodes: [{ id: 'alpha', kind: 'skill', label: 'alpha' }], edges: [] })
  assert.deepEqual(buildLearningGraph([], []), { nodes: [], edges: [] })
})

test('graphDensity / renderNodeLine / capRenderedLines / renderGraphDirectory / snapshot / id parse / drift check', () => {
  const graph: LearningGraph = {
    nodes: [
      { id: 'alpha', kind: 'skill', label: 'alpha' },
      { id: 'beta', kind: 'skill', label: 'beta' },
      { id: 'solo', kind: 'skill', label: 'solo' },
      { id: 'memory:memory:0:abcdef01', kind: 'memory', label: 'first line' },
    ],
    edges: [
      { from: 'alpha', to: 'beta', type: 'related' },
      { from: 'memory:memory:0:abcdef01', to: 'alpha', type: 'memory_skill' },
    ],
  }
  // Memory nodes and memory_skill edges are excluded from the skill-subgraph density.
  assert.deepEqual(graphDensity(graph), { skillNodes: 3, relatedEdges: 1, edgesPerNode: 0.33, isolatedPct: 33 })
  assert.deepEqual(graphDensity({ nodes: [], edges: [] }), { skillNodes: 0, relatedEdges: 0, edgesPerNode: 0, isolatedPct: 0 })
  const memoryOnly = graphDensity({ nodes: [{ id: 'memory:user:0:00000000', kind: 'memory', label: 'x' }], edges: [] })
  assert.deepEqual(memoryOnly, { skillNodes: 0, relatedEdges: 0, edgesPerNode: 0, isolatedPct: 0 })

  assert.equal(renderNodeLine({ id: 'alpha', kind: 'skill', label: 'alpha' }), '● alpha')
  assert.equal(
    renderNodeLine({ id: 'memory:memory:0:abcdef01', kind: 'memory', label: 'first line' }),
    '◆ first line  [id: memory:memory:0:abcdef01]',
  )

  assert.equal(GRAPH_RENDER_LINE_CAP, 200)
  const exactly = Array.from({ length: 200 }, (_, i) => `line${i}`)
  assert.equal(capRenderedLines(exactly).split('\n').length, 200)
  const over = Array.from({ length: 203 }, (_, i) => `line${i}`)
  const capped = capRenderedLines(over).split('\n')
  assert.equal(capped.length, 201)
  assert.equal(capped[200], '…3 more')

  const directory = renderGraphDirectory(graph)
  const expectedDensity = '\n\nSkills: 3 · related edges: 1 (0.33/node) · isolated: 33%'
  assert.equal(
    directory,
    '● alpha\n● beta\n● solo\n◆ first line  [id: memory:memory:0:abcdef01]'
      + '\n\nalpha --related--> beta\nmemory:memory:0:abcdef01 --memory_skill--> alpha'
      + expectedDensity,
  )

  // FNV-1a snapshot: deterministic 8-hex digest over the FULL entry (label is only the first line).
  assert.equal(memorySnapshotOf(''), '811c9dc5')
  assert.match(memorySnapshotOf('alpha'), /^[0-9a-f]{8}$/)
  assert.notEqual(memorySnapshotOf('alpha'), memorySnapshotOf('alpha\nsecond line'))
  assert.notEqual(memorySnapshotOf('a'), memorySnapshotOf('b'))

  // Node id parsing: memory form (with/without snapshot) and SKILL_NAME_RE skill names only.
  assert.deepEqual(parseGraphNodeId('alpha'), { kind: 'skill', name: 'alpha' })
  assert.deepEqual(parseGraphNodeId('python-testing'), { kind: 'skill', name: 'python-testing' })
  assert.deepEqual(parseGraphNodeId('memory:memory:0'), { kind: 'memory', source: 'memory', index: 0 })
  assert.deepEqual(parseGraphNodeId('memory:user:12:deadbeef'), { kind: 'memory', source: 'user', index: 12, snapshot: 'deadbeef' })
  for (const bad of ['', 'Bad_Name', 'memory:other:0', 'memory:memory:x', 'memory:memory:0:XYZ', 'memory:memory:0:deadbeef00', ' memory:memory:0']) {
    assert.equal(parseGraphNodeId(bad), null, bad)
  }

  // Drift guard: full-entry snapshot, missing index, bare id skips the check.
  const entries = ['one', 'two']
  assert.deepEqual(readMemoryIndex({ kind: 'memory', source: 'memory', index: 0, snapshot: memorySnapshotOf('one') }, entries), { ok: true, entry: 'one' })
  assert.deepEqual(readMemoryIndex({ kind: 'memory', source: 'memory', index: 1 }, entries), { ok: true, entry: 'two' })
  const stale = readMemoryIndex({ kind: 'memory', source: 'memory', index: 0, snapshot: '00000000' }, entries)
  assert.equal(stale.ok, false)
  assert.match(stale.message ?? '', /在图渲染之后被改动过/)
  const missing = readMemoryIndex({ kind: 'memory', source: 'user', index: 2 }, entries)
  assert.equal(missing.ok, false)
  assert.match(missing.message ?? '', /不存在（共 2 条）/)
  // An edit below the first line changes the snapshot (label unchanged).
  const editedEntries = ['one\nadded detail', 'two']
  assert.equal(memorySnapshotOf(editedEntries[0]!) !== memorySnapshotOf('one'), true)
  assert.equal(readMemoryIndex({ kind: 'memory', source: 'memory', index: 0, snapshot: memorySnapshotOf('one') }, editedEntries).ok, false)
})

async function binarySkill(f: Awaited<ReturnType<typeof makeFixture>>): Promise<void> {
  const bytes = new Uint8Array([0xff, 0xfe, 0x00, 0x01])
  const hash = sha256Hex(bytes)
  const plan = validatePlanShape({
    kind: 'test',
    actor: { type: 'system' },
    title: 'seed binary skill',
    rationale: 'seed binary skill',
    baseRevision: f.home.revision(),
    inputs: [],
    ops: [{ op: 'write', path: 'skills/bin/SKILL.md', pathKind: 'skill', content: { kind: 'skill', hash, bytesBase64: Buffer.from(bytes).toString('base64') }, expectedBefore: null }],
    events: [],
    preview: { files: [] },
    policy: { requiresApproval: false },
  })
  await f.home.apply(plan)
}

test('GraphService: DB-built graph, node resolution, unreadable skill, memory drift, disabled', async () => {
  const f = await makeFixture()
  try {
    const svc = new GraphService(f.host)
    assert.equal(svc.enabled, true)
    // No skills/memory: empty graph, zero density (degraded, no error); node lookups are explicit errors.
    assert.deepEqual(svc.readGraph().graph, { nodes: [], edges: [] })
    assert.deepEqual(svc.readGraph().density, { skillNodes: 0, relatedEdges: 0, edgesPerNode: 0, isolatedPct: 0 })
    assert.equal(svc.node('alpha').code, 'not-found')
    assert.match(svc.node('alpha').message, /技能「alpha」不存在。/)
    assert.equal(svc.node('bad id!').code, 'invalid-id')
    assert.match(svc.node('bad id!').message, /节点 id「bad id!」不合法/)
    assert.equal(svc.node('memory:memory:0').code, 'not-found')

    // Skills-only (no memory rows yet): skill nodes + related edges still build; no memory nodes.
    await rawWrite(f, 'skills/alpha/SKILL.md', SKILL_ALPHA)
    await rawWrite(f, 'skills/beta/SKILL.md', SKILL_BETA)
    await rawWrite(f, 'skills/solo/SKILL.md', SKILL_SOLO)
    await binarySkill(f)
    const skillsOnly = svc.readGraph().graph
    assert.deepEqual(skillsOnly.nodes.map((node) => node.id), ['alpha', 'beta', 'bin', 'solo'])
    assert.deepEqual(skillsOnly.edges, [{ from: 'alpha', to: 'beta', type: 'related' }])
    assert.equal(skillsOnly.nodes.find((node) => node.id === 'alpha')?.description, 'alpha skill')
    assert.equal(skillsOnly.nodes.find((node) => node.id === 'alpha')?.path, 'skills/alpha/SKILL.md')
    assert.equal(skillsOnly.nodes.find((node) => node.id === 'bin')?.description, undefined)

    // Memory + user rows: memory nodes appended after skill nodes; word-token memory_skill edges.
    await rawWrite(f, 'memory/MEMORY.md', ['Use alpha for testing', '§', 'beta helps alpha', '§', 'unrelated line', ''].join('\n'))
    await rawWrite(f, 'memory/USER.md', 'user prefers alpha\n')
    const read = svc.readGraph()
    assert.deepEqual(read.unreadable, ['bin'])
    const graph = read.graph
    const memIds = graph.nodes.filter((node) => node.kind === 'memory').map((node) => node.id)
    assert.equal(memIds.length, 4)
    assert.equal(memIds[0], `memory:memory:0:${memorySnapshotOf('Use alpha for testing')}`)
    assert.equal(memIds[3], `memory:user:0:${memorySnapshotOf('user prefers alpha')}`)
    assert.equal(graph.nodes.find((node) => node.id === memIds[1])?.label, 'beta helps alpha')
    const memoryEdges = graph.edges.filter((edge) => edge.type === 'memory_skill').map((edge) => `${edge.to}@${edge.from}`)
    assert.deepEqual(memoryEdges, [
      `alpha@${memIds[0]}`,
      `alpha@${memIds[1]}`,
      `beta@${memIds[1]}`,
      `alpha@${memIds[3]}`,
    ])
    // Density: 4 skill nodes (alpha/beta/bin/solo), 1 related edge, bin+solo isolated -> 50%.
    assert.deepEqual(svc.readGraph().density, { skillNodes: 4, relatedEdges: 1, edgesPerNode: 0.25, isolatedPct: 50 })
    // The unreadable SKILL.md is reported through diagnostics, never silently folded into a clean read.
    const diag = f.diagnostics.snapshot().filter((entry) => entry.area === 'graph' && entry.code === 'skill-unreadable')
    assert.equal(diag.length, 1)
    assert.equal(diag[0]?.detail, 'bin')

    // node(id): skill content, unreadable/absent distinction, memory entry with drift guard.
    const alphaRead = svc.node('alpha')
    assert.equal(alphaRead.ok, true)
    assert.equal(alphaRead.code, undefined)
    assert.equal(alphaRead.content, SKILL_ALPHA)
    assert.equal(alphaRead.message, SKILL_ALPHA)
    assert.deepEqual(alphaRead.node, { id: 'alpha', kind: 'skill', label: 'alpha', path: 'skills/alpha/SKILL.md', description: 'alpha skill' })
    const binRead = svc.node('bin')
    assert.equal(binRead.ok, false)
    assert.equal(binRead.code, 'unreadable')
    assert.match(binRead.message, /不可读/)
    const mem0 = svc.node(memIds[0]!)
    assert.equal(mem0.ok, true)
    assert.equal(mem0.content, 'Use alpha for testing')
    assert.equal(mem0.message, 'Use alpha for testing')
    assert.equal(mem0.node?.id, memIds[0])
    assert.equal(mem0.node?.label, 'Use alpha for testing')
    // Bare index id (hand-typed) parses and resolves the current entry.
    assert.equal(svc.node('memory:memory:0').ok, true)
    assert.equal(svc.node('memory:memory:0').content, 'Use alpha for testing')
    // Wrong snapshot -> explicit stale error telling the caller to re-run /graph.
    const stale = svc.node('memory:memory:0:00000000')
    assert.equal(stale.ok, false)
    assert.equal(stale.code, 'stale')
    assert.match(stale.message, /在图渲染之后被改动过/)
    // Out-of-range index -> explicit missing message with the entry count.
    const missing = svc.node('memory:user:9')
    assert.equal(missing.ok, false)
    assert.equal(missing.code, 'not-found')
    assert.match(missing.message, /不存在（共 1 条）/)

    // Drift: an edit below the first line keeps the label but changes the snapshot -> old id is stale,
    // while a bare-index lookup sees the updated entry.
    const oldId = memIds[0]!
    // Rewrite entry 1 (keeps the first line "beta helps alpha", changes the digest) and shift nothing.
    await rawWrite(f, 'memory/MEMORY.md', ['Use alpha for testing', '§', 'beta helps alpha\nchanged below the label', '§', 'unrelated line', ''].join('\n'))
    const drifted = svc.node(memIds[1]!)
    assert.equal(drifted.ok, false)
    assert.equal(drifted.code, 'stale')
    assert.match(drifted.message, /在图渲染之后被改动过/)
    assert.equal(svc.node('memory:memory:1').content, 'beta helps alpha\nchanged below the label')
    // Entry 0 itself was edited in place below the label (label unchanged) -> stale; bare index resolves.
    assert.equal(svc.node(oldId).ok, true)
    await rawWrite(f, 'memory/MEMORY.md', ['Use alpha for testing\nchanged below the label', '§', 'beta helps alpha\nchanged below the label', '§', 'unrelated line', ''].join('\n'))
    assert.equal(svc.node(oldId).ok, false)
    assert.equal(svc.node(oldId).code, 'stale')
    assert.equal(svc.node('memory:memory:0').content, 'Use alpha for testing\nchanged below the label')
    assert.equal(svc.node('memory:memory:0').node?.label, 'Use alpha for testing')

    // Disabled: explicit constructor override or config switch -> empty graph, typed disabled node result.
    const off = new GraphService(f.host, { enabled: false })
    assert.equal(off.enabled, false)
    assert.deepEqual(off.readGraph().graph, { nodes: [], edges: [] })
    assert.deepEqual(off.readGraph().density, { skillNodes: 0, relatedEdges: 0, edgesPerNode: 0, isolatedPct: 0 })
    assert.equal(off.node('alpha').ok, false)
    assert.equal(off.node('alpha').code, 'disabled')
    f.config['review.analyzers.learningGraph.enabled'] = false
    assert.equal(new GraphService(f.host).enabled, false)
    f.config['review.analyzers.learningGraph.enabled'] = true
    assert.equal(new GraphService(f.host).enabled, true)
  } finally {
    await f.close()
  }
})
