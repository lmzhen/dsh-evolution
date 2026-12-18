/**
 * G3 capability rows wired for real (rows/{review,approval,curator,maintenance,skill-health}.ts):
 * each row provides its real domain service over the shared `evolution` runtime host (no typed
 * unavailable placeholders), and the maintenance row registers the `maintenance_probe` model tool
 * through the public `tools.register` structural surface (definition shape checked structurally;
 * no platform imports in rows/tests).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeFixture, rawWrite, skillMd, type Fixture } from '../domain/write-fixture.ts'
import { HistoryService } from '../../src/domain/history.ts'
import { MaintenanceService } from '../../src/domain/ops/maintenance.ts'
import { CuratorService } from '../../src/domain/curator/service.ts'
import { HealthService } from '../../src/domain/skills/health/health.ts'
import { apply as applyReview, inject as injectReview, name as nameReview } from '../../src/rows/review.ts'
import { apply as applyCurator } from '../../src/rows/curator.ts'
import { apply as applyMaintenance } from '../../src/rows/maintenance.ts'
import { apply as applySkillHealth } from '../../src/rows/skill-health.ts'
import type { RowContext, RuntimeHost } from '../../src/rows/row-kit.ts'

interface Harness {
  ctx: RowContext
  provided: Map<string, unknown>
  injects: Array<{ deps: string[]; callback: (scope: RowContext) => void }>
  cleanups: Array<() => void>
  listeners: Array<(session: unknown, event: unknown) => void>
  runCleanups(): void
}

function runtimeHostOf(f: Fixture): RuntimeHost {
  return {
    home: f.home,
    paths: f.paths,
    config: f.host.config,
    diagnostics: f.diagnostics,
    confirm: f.host.confirm,
    now: f.host.now,
    history: new HistoryService(f.home),
  }
}

function harnessOf(host: RuntimeHost): Harness {
  const provided = new Map<string, unknown>()
  const injects: Harness['injects'] = []
  const cleanups: Harness['cleanups'] = []
  const listeners: Harness['listeners'] = []
  const ctx = {
    get(name: string): unknown {
      if (name === 'evolution') return host
      return provided.get(name)
    },
    provide(name: string, value: unknown): unknown {
      provided.set(name, value)
      return value
    },
    effect(execute: () => (() => void) | void): unknown {
      const cleanup = execute()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    inject(deps: string[], callback: (scope: RowContext) => void): unknown {
      injects.push({ deps, callback })
      return undefined
    },
    on(name: string, listener: (session: unknown, event: unknown) => void): (() => void) | undefined {
      if (name !== 'session/event') return undefined
      listeners.push(listener)
      return () => {
        const at = listeners.indexOf(listener)
        if (at >= 0) listeners.splice(at, 1)
      }
    },
  } as unknown as RowContext
  return {
    ctx,
    provided,
    injects,
    cleanups,
    listeners,
    runCleanups() {
      for (const cleanup of cleanups.splice(0)) cleanup()
    },
  }
}

test('rows/review: row exposes the live view and session probe over the shared host', async () => {
  const f = await makeFixture()
  try {
    assert.equal(nameReview, 'evolution-review')
    assert.deepEqual(injectReview, ['evolution'])
    await rawWrite(f, 'skills/alpha/SKILL.md', skillMd('alpha', 'A clean body.'))
    const h = harnessOf(runtimeHostOf(f))
    applyReview(h.ctx)
    const review = h.provided.get('evolutionReview') as Record<string, unknown>
    assert.equal(review.row, 'review')
    assert.equal(review.status, 'available')
    const view = (review.view as () => Record<string, unknown>)()
    assert.equal(view.enabled, true)
    assert.equal(view.mode, 'aux')
    assert.equal(Array.isArray(view.findings), true)
    assert.equal(Array.isArray(view.quality), true)
    assert.equal(typeof view.state, 'object')
    assert.equal((review.isReviewSession as (id: string) => boolean)('sess-x'), false)
  } finally {
    await f.close()
  }
})

test('rows/review and rows/curator: deep review and nomination exercise the JobManager through live agents', async () => {
  const f = await makeFixture()
  try {
    const el = (label: string) => ({ label })
    const parent = el('parent')
    const activation = async (spec: Record<string, unknown>) => {
      assert.equal(spec.provider, 'spawn')
      assert.equal(spec.parent, parent)
      const kind = String(spec.label)
      const structured = kind === 'review.deep'
        ? { summary: 'deep review summary', findings: [{ skillId: 'alpha', severity: 'warn', message: 'check alpha' }] }
        : { summary: 'nomination summary', nominations: [{ skillId: 'alpha', reason: 'stale', action: 'archive' }] }
      return { childId: 'child-job', result: Promise.resolve({ structured }), dispose: async () => {} }
    }
    const deps = { agents: { get: (id: string) => id === 'sess-job' ? parent : undefined }, subagents: { startActivation: activation } }

    const reviewHarness = harnessOf(runtimeHostOf(f))
    reviewHarness.provided.set('agents', deps.agents)
    reviewHarness.provided.set('subagents', deps.subagents)
    applyReview(reviewHarness.ctx)
    const review = reviewHarness.provided.get('evolutionReview') as { runDeep: (skills: readonly string[], opts: { sessionId: string }) => Promise<{ ok: boolean; text?: string }> }
    const deep = await review.runDeep(['alpha'], { sessionId: 'sess-job' })
    assert.equal(deep.ok, true)
    assert.ok((deep.text ?? '').includes('deep review summary'))
    assert.ok((deep.text ?? '').includes('[warn] alpha: check alpha'))

    const curatorHarness = harnessOf(runtimeHostOf(f))
    curatorHarness.provided.set('agents', deps.agents)
    curatorHarness.provided.set('subagents', deps.subagents)
    applyCurator(curatorHarness.ctx)
    const jobs = curatorHarness.provided.get('evolutionCuratorJobs') as { runNominate: (skills: readonly string[], opts: { sessionId: string }) => Promise<{ ok: boolean; text?: string }> }
    const nominated = await jobs.runNominate(['alpha'], { sessionId: 'sess-job' })
    assert.equal(nominated.ok, true)
    assert.ok((nominated.text ?? '').includes('nomination summary'))
    assert.ok((nominated.text ?? '').includes('- archive alpha: stale'))
  } finally {
    await f.close()
  }
})

test('rows/curator, rows/skill-health: the provided values are the real services with typed read models', async () => {
  const f = await makeFixture()
  try {
    await rawWrite(f, 'skills/alpha/SKILL.md', skillMd('alpha', 'A clean body.'))
    const host = runtimeHostOf(f)
    const curatorHarness = harnessOf(host)
    applyCurator(curatorHarness.ctx)
    const curator = curatorHarness.provided.get('evolutionCurator')
    assert.equal(curator instanceof CuratorService, true)
    const scan = (curator as CuratorService).scan()
    assert.equal(scan.tree.includes('alpha'), true)
    assert.equal(Array.isArray(scan.archiveCandidates), true)
    const status = (curator as CuratorService).status()
    assert.equal(status.paused, false)
    assert.equal(status.runs.length, 0)
    assert.deepEqual((curator as CuratorService).suppressed(), { names: [], version: null, future: false })
    assert.equal((curator as CuratorService).settings().staleAfterDays, 30)

    const healthHarness = harnessOf(host)
    applySkillHealth(healthHarness.ctx)
    const health = healthHarness.provided.get('evolutionSkillHealth')
    assert.equal(health instanceof HealthService, true)
    const rows = (health as HealthService).rows()
    assert.equal(rows.length, 1)
    assert.equal(rows[0]?.name, 'alpha')
    assert.equal(rows[0]?.verdict, 'healthy')
    const assessed = (health as HealthService).assessHealth()
    assert.equal(assessed.scan.status, 'complete')
    assert.equal(assessed.scan.unreadable.length, 0)
  } finally {
    await f.close()
  }
})

test('rows/maintenance: provides MaintenanceService and registers no maintenance_probe model tool (DCR-12)', async () => {
  const f = await makeFixture({ config: { maintenance: { probeTimeoutMs: 120_000, maintainHandoffOnSettle: true } } })
  try {
    await rawWrite(f, 'skills/alpha/SKILL.md', skillMd('alpha', 'A clean body.\n'))
    const h = harnessOf(runtimeHostOf(f))
    applyMaintenance(h.ctx)
    const maintenance = h.provided.get('evolutionMaintenance')
    assert.equal(maintenance instanceof MaintenanceService, true)
    assert.equal(h.injects.length, 1)
    let section: { name: string; text: () => string } | undefined
    const inject = h.injects[0]!
    assert.deepEqual(inject.deps, ['systemPrompt'])
    inject.callback({
      get: (name: string) => name === 'systemPrompt' ? { section: (definition: { name: string; text: () => string }) => { section = definition; return () => {} } } : undefined,
      effect: (fn: () => (() => void) | void) => fn(),
    } as unknown as RowContext)
    assert.equal(section?.name, 'evolution-maintenance-handoff')
    const result = (maintenance as MaintenanceService).probe('body_size', 'alpha')
    assert.equal(result.signal, 'body_size')
    assert.equal(result.target, 'alpha')
    assert.match(result.detail[0] ?? '', /^body=\d+ chars$/)
    const unknown = (maintenance as MaintenanceService).probe('not-a-signal')
    assert.match(unknown.detail[0] ?? '', /^unknown-signal 'not-a-signal'/)
    await (maintenance as MaintenanceService).run({})
    const prompt = section!.text()
    assert.ok(prompt.includes('[Maintenance handoff]'))
    assert.equal(section!.text(), '', 'handoff prompt is one-shot')
  } finally {
    await f.close()
  }
})

test('rows/maintenance: handoff prompt expires after 24h before injection', async () => {
  const f = await makeFixture({ config: { maintenance: { maintainHandoffOnSettle: true } } })
  try {
    await rawWrite(f, 'skills/alpha/SKILL.md', skillMd('alpha', 'A clean body.\n'))
    const h = harnessOf(runtimeHostOf(f))
    applyMaintenance(h.ctx)
    const maintenance = h.provided.get('evolutionMaintenance') as MaintenanceService
    let section: { text: () => string } | undefined
    h.injects[0]!.callback({
      get: (name: string) => name === 'systemPrompt' ? { section: (definition: { text: () => string }) => { section = definition; return () => {} } } : undefined,
      effect: (fn: () => (() => void) | void) => fn(),
    } as unknown as RowContext)
    await maintenance.run({})
    const at = f.host.now()
    f.setNow(at + 24 * 60 * 60 * 1000 + 1)
    assert.equal(section!.text(), '')
  } finally {
    await f.close()
  }
})

test('rows/review: completed turn inject-mode cadence auto-injects prompt via live agent (DCR-12)', async () => {
  const f = await makeFixture({ config: { review: { reviewEnabled: true, reviewMode: 'inject', reviewMemoryInterval: 1, reviewSkillInterval: 1, substantiveMinToolCalls: 1, substantiveMinUserChars: 1, substantiveMinAgentChars: 1, skillReviewTrigger: 'cadence' } } })
  try {
    const h = harnessOf(runtimeHostOf(f))
    applyReview(h.ctx)
    const injected: Array<{ content?: Array<{ text?: string }> }> = []
    const agent = { inject: (message: { content?: Array<{ text?: string }> }) => { injected.push(message) } }
    h.provided.set('agents', { get: (id: string) => id === 'sess-auto' ? agent : undefined })
    assert.equal(h.listeners.length, 1)
    const emit = (event: unknown): void => { for (const listener of [...h.listeners]) listener({ id: 'sess-auto' }, event) }
    emit({ type: 'turn/start', data: { turn: 1 } })
    emit({ type: 'user/message', data: { content: [{ type: 'text', text: 'do something' }] } })
    emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'done' }] } } })
    emit({ type: 'tool/call', data: { name: 'skill_manage' } })
    emit({ type: 'tool/call', data: { name: 'skill_manage' } })
    emit({ type: 'tool/call', data: { name: 'skill_manage' } })
    emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    const deadline = Date.now() + 2000
    while (injected.length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(injected.length, 1)
    assert.ok((injected[0]?.content?.[0]?.text ?? '').length > 0)
  } finally { await f.close() }
})

test('rows/review: aux result notices suppress completed by default and inject all when configured', async () => {
  const f = await makeFixture({ config: { review: { reviewEnabled: true, reviewMode: 'aux', reviewMemoryInterval: 1, reviewSkillInterval: 1000, substantiveMinToolCalls: 1, substantiveMinUserChars: 1, substantiveMinAgentChars: 1, skillReviewTrigger: 'cadence', reviewNotice: 'errors', reviewWakeInject: false } } })
  try {
    const h = harnessOf(runtimeHostOf(f))
    applyReview(h.ctx)
    const injected: Array<{ content?: Array<{ text?: string }> }> = []
    const agent = { inject: (message: { content?: Array<{ text?: string }> }) => { injected.push(message) }, model: { current: () => ({ provider: 'mock', model: 'mock' }) } }
    const llm = { async *stream() { yield { type: 'tool-call-delta', index: 0, id: 'done-1', name: 'review_done', argumentsDelta: JSON.stringify({ summary: 'nothing durable', memoryChanged: false, skillsChanged: [], unresolved: [] }) } } }
    h.provided.set('agents', { get: (id: string) => id === 'sess-auto' ? agent : undefined })
    h.provided.set('llm', llm)
    h.provided.set('tools', { getAll: () => [], execute: async () => ({ results: [] }) })
    const emit = (event: unknown): void => { for (const listener of [...h.listeners]) listener({ id: 'sess-auto' }, event) }
    const waitFor = async (predicate: () => boolean): Promise<void> => { const deadline = Date.now() + 3000; while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20)) }
    emit({ type: 'turn/start', data: { turn: 1 } })
    emit({ type: 'tool/call', data: { name: 'memory' } })
    emit({ type: 'tool/call', data: { name: 'memory' } })
    emit({ type: 'tool/call', data: { name: 'memory' } })
    emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await waitFor(() => f.home.read((reader) => reader.getMeta('review.last')) !== null)
    assert.ok(f.home.read((reader) => reader.getMeta('review.last')) !== null, 'first aux review ran')
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(injected.length, 0, 'completed notice is suppressed in default errors-only mode')
    f.config.review = { ...(f.config.review as Record<string, unknown>), reviewNotice: 'all' }
    emit({ type: 'turn/start', data: { turn: 2 } })
    emit({ type: 'tool/call', data: { name: 'memory' } })
    emit({ type: 'tool/call', data: { name: 'memory' } })
    emit({ type: 'tool/call', data: { name: 'memory' } })
    emit({ type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
    await waitFor(() => injected.length === 1)
    assert.equal(injected.length, 1)
    assert.match(injected[0]?.content?.[0]?.text ?? '', /self-improvement review finished \(memory\): completed\./)
    const beforeOff = f.home.read((reader) => reader.getMeta('review.last'))
    f.config.review = { ...(f.config.review as Record<string, unknown>), reviewNotice: 'off' }
    emit({ type: 'turn/start', data: { turn: 3 } })
    emit({ type: 'tool/call', data: { name: 'memory' } })
    emit({ type: 'tool/call', data: { name: 'memory' } })
    emit({ type: 'tool/call', data: { name: 'memory' } })
    emit({ type: 'turn/end', data: { turn: 3, reason: { kind: 'completed' } } })
    await waitFor(() => f.home.read((reader) => reader.getMeta('review.last')) !== beforeOff)
    assert.equal(injected.length, 1, 'off suppresses every result notice')
  } finally { await f.close() }
})
