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
import { createFakeSubmitPlatform, reviewOutput, curatorOutput } from '../_support/task-fixtures.ts'

interface Harness {
  ctx: RowContext
  provided: Map<string, unknown>
  injects: Array<{ deps: string[]; callback: (scope: RowContext) => void }>
  cleanups: Array<() => void>
  listeners: Array<(session: unknown, event: unknown) => void>
  eventListeners: Map<string, Array<(payload: unknown) => void>>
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
  const eventListeners: Harness['eventListeners'] = new Map()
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
      if (name !== 'session/event') {
        const list = eventListeners.get(name) ?? []
        const named = listener as unknown as (payload: unknown) => void
        list.push(named); eventListeners.set(name, list)
        return () => { const at = list.indexOf(named); if (at >= 0) list.splice(at, 1) }
      }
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
    eventListeners,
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

test('rows/review: sessionScoped follows native tool visibility — chat-filtered sessions are not auto-reviewed, standard-like visibility resumes it', async () => {
  const f = await makeFixture({ config: { review: { reviewEnabled: true, reviewMode: 'inject', reviewMemoryInterval: 1, reviewSkillInterval: 1, substantiveMinToolCalls: 1, substantiveMinUserChars: 1, substantiveMinAgentChars: 1, skillReviewTrigger: 'cadence', sessionScoped: true } } })
  try {
    const h = harnessOf(runtimeHostOf(f))
    applyReview(h.ctx)
    const injected: unknown[] = []
    const agent = { inject: (message: unknown) => { injected.push(message) } }
    h.provided.set('agents', { get: (id: string) => id === 'sess-scoped' ? agent : undefined })
    // The rc.4 chat preset's native root answers get() only for web_search/web_fetch; a standard
    // or PTC root exposes the family tools. The row reads the public view and keeps no preset table.
    let familyVisible = false
    h.provided.set('tools', { get: (name: string, scope?: unknown) => familyVisible && scope === agent ? { name } : undefined })
    const emit = (event: unknown): void => { for (const listener of [...h.listeners]) listener({ id: 'sess-scoped' }, event) }
    const turn = (n: number): void => {
      emit({ type: 'turn/start', data: { turn: n } })
      emit({ type: 'tool/call', data: { name: 'web_search' } })
      emit({ type: 'tool/call', data: { name: 'web_search' } })
      emit({ type: 'tool/call', data: { name: 'web_search' } })
      emit({ type: 'turn/end', data: { turn: n, reason: { kind: 'completed' } } })
    }
    turn(1)
    await new Promise((resolve) => setTimeout(resolve, 120))
    assert.equal(injected.length, 0, 'native chat allow-list hides family tools → session not auto-reviewed')
    familyVisible = true
    turn(2)
    const deadline = Date.now() + 2000
    while (injected.length === 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(injected.length, 1, 'standard-like tool visibility resumes auto-review')
  } finally { await f.close() }
})

test('rows/review and rows/curator: deep review and nomination exercise the Agency Runtime through live agents', async () => {
  const f = await makeFixture()
  try {
    const makeDeps = (h: ReturnType<typeof harnessOf>) => {
      const emit = (name: string, payload: unknown): void => {
        for (const listener of [...(h.eventListeners.get(name) ?? [])]) listener(payload)
      }
      return createFakeSubmitPlatform({
        parentId: 'sess-job', emit,
        autoSubmit: (spec) => String(spec.label) === 'review.deep' ? reviewOutput('deep review summary') : curatorOutput('nomination summary'),
      })
    }

    const reviewHarness = harnessOf(runtimeHostOf(f))
    const reviewDeps = makeDeps(reviewHarness)
    reviewHarness.provided.set('agents', reviewDeps.agents)
    reviewHarness.provided.set('subagents', reviewDeps.subagents)
    applyReview(reviewHarness.ctx)
    const review = reviewHarness.provided.get('evolutionReview') as { runDeep: (skills: readonly string[], opts: { sessionId: string }) => Promise<{ ok: boolean; text?: string }> }
    const deep = await review.runDeep(['alpha'], { sessionId: 'sess-job' })
    assert.equal(deep.ok, true, JSON.stringify(deep))
    assert.ok((deep.text ?? '').includes('deep review summary'))
    assert.ok((deep.text ?? '').includes('[warn] alpha: check alpha'))

    const curatorHarness = harnessOf(runtimeHostOf(f))
    const curatorDeps = makeDeps(curatorHarness)
    curatorHarness.provided.set('agents', curatorDeps.agents)
    curatorHarness.provided.set('subagents', curatorDeps.subagents)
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
  const f = await makeFixture({ config: { maintenance: { maintainHandoffOnSettle: true } } })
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
    const llm = { async *stream() { yield { type: 'text-delta', index: 0, text: JSON.stringify({ summary: 'nothing durable', memoryChanged: false, skillsChanged: [], unresolved: [] }) }; yield { type: 'finish', reason: { kind: 'stop' } } } }
    h.provided.set('agents', { get: (id: string) => id === 'sess-auto' ? agent : undefined })
    h.provided.set('llm', llm)
    h.provided.set('tools', { getAll: () => [], execute: async () => ({ results: [] }) })
    const session = { id: 'sess-auto', seq: 1, requestHeader: () => ({ config: { provider: 'mock', model: 'mock' }, tools: [] }), deriveMessages: () => [{ id: 'u-1', role: 'user', content: [{ type: 'text', text: 'seed' }] }], toolHistory: () => ({ tools: [], updates: [] }) }
    const emit = (event: unknown): void => { for (const listener of [...h.listeners]) listener(session, event) }
    const waitFor = async (predicate: () => boolean): Promise<void> => { const deadline = Date.now() + 15000; while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20)) }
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
    assert.match(injected[0]?.content?.[0]?.text ?? '', /self-improvement review \(memory\): completed\./)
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

test('WP7 rows/review aux completion retries after missing ports and sends trigger completion/kind skill on failure', async () => {
  const f = await makeFixture({ config: { review: { reviewEnabled: true, reviewMode: 'aux', reviewMemoryInterval: 5000, reviewSkillInterval: 5000, substantiveMinToolCalls: 1, substantiveMinUserChars: 1, substantiveMinAgentChars: 1, skillReviewTrigger: 'completion', skillReviewCompletionMinToolCalls: 1, reviewNotice: 'off', reviewWakeInject: false } } })
  try {
    const h = harnessOf(runtimeHostOf(f))
    applyReview(h.ctx)
    const session = { id: 'sess-complete', seq: 1, requestHeader: () => ({ config: { provider: 'mock', model: 'mock' }, tools: [] }), deriveMessages: () => [{ id: 'u-1', role: 'user', content: [{ type: 'text', text: 'seed' }] }], toolHistory: () => ({ tools: [], updates: [] }) }
    const emit = (event: unknown): void => { for (const listener of [...h.listeners]) listener(session, event) }
    const waitFor = async (predicate: () => boolean): Promise<void> => { const deadline = Date.now() + 15000; while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20)) }
    // No agents/llm/tools mounted: completion plan must roll back its one-shot.
    emit({ type: 'turn/start', data: { turn: 1 } })
    emit({ type: 'tool/call', data: { name: 'skill' } })
    emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(f.home.read((reader) => reader.getMeta('review.last')), null)
    // Ports now exist but model fails: the next completed boundary retries and persists a failed report.
    const agent = { model: { current: () => ({ provider: 'mock', model: 'mock' }) }, inject: () => {} }
    h.provided.set('agents', { get: (id: string) => id === 'sess-complete' ? agent : undefined })
    h.provided.set('llm', { async *stream() { yield { type: 'finish', reason: { kind: 'error', message: 'boom' } } } })
    h.provided.set('tools', { getAll: () => [], execute: async () => ({ results: [] }) })
    emit({ type: 'turn/start', data: { turn: 2 } })
    emit({ type: 'tool/call', data: { name: 'skill' } })
    emit({ type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
    await waitFor(() => f.home.read((reader) => reader.getMeta('review.last')) !== null)
    const lastRaw = f.home.read((reader) => reader.getMeta('review.last'))
    assert.ok(lastRaw, 'retry after missing ports must execute the completion review')
    const last = JSON.parse(lastRaw!) as { trigger?: string; kind?: string; status?: string; success?: boolean }
    assert.equal(last.trigger, 'completion')
    assert.equal(last.kind, 'skill')
    assert.equal(last.status, 'failed')
    assert.equal(last.success, false)
  } finally { await f.close() }
})

test('rows/review: a completed turn opened only by a review result notice does not trigger or advance auto review', async () => {
  const f = await makeFixture({ config: { review: { reviewEnabled: true, reviewMode: 'aux', reviewMemoryInterval: 1, reviewSkillInterval: 1, substantiveMinToolCalls: 1, substantiveMinUserChars: 1, substantiveMinAgentChars: 1, skillReviewTrigger: 'both', skillReviewCompletionMinToolCalls: 1, reviewNotice: 'errors', reviewWakeInject: true } } })
  try {
    const h = harnessOf(runtimeHostOf(f))
    applyReview(h.ctx)
    let streamed = 0
    h.provided.set('agents', { get: (id: string) => id === 'sess-notice' ? { model: { current: () => ({ provider: 'mock', model: 'mock' }) }, inject: () => {}, followup: () => {} } : undefined })
    h.provided.set('llm', { async *stream() { streamed += 1; yield { type: 'finish', reason: { kind: 'error', failure: { message: 'boom', code: 'INVALID_REQUEST' } } } } })
    h.provided.set('tools', { getAll: () => [], execute: async () => ({ results: [] }) })
    const session = { id: 'sess-notice', seq: 1, requestHeader: () => ({ config: { provider: 'mock', model: 'mock' }, tools: [] }), deriveMessages: () => [{ id: 'u', role: 'user', content: [{ type: 'text', text: 'seed' }] }], toolHistory: () => ({ tools: [], updates: [] }) }
    const emit = (event: unknown): void => { for (const listener of [...h.listeners]) listener(session, event) }
    emit({ type: 'turn/start', data: { turn: 1 } })
    emit({ type: 'user/message', data: { id: 'notice-1', role: 'user', content: [{ type: 'text', text: 'self-improvement review (memory): failed — boom' }], source: { kind: 'evolution-review', form: 'notice', summary: 'self-improvement review' } } })
    emit({ type: 'user/message', data: { id: 'ctx-1', role: 'user', content: [{ type: 'text', text: '<skill-catalog>changed after review edits</skill-catalog>' }], source: { kind: 'skill-catalog', form: 'catalog', summary: 'skill catalog' } } })
    emit({ type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: 'ack' }], source: { kind: 'model', provider: 'mock', model: 'mock' } } } })
    emit({ type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    await new Promise((resolve) => setTimeout(resolve, 150))
    assert.equal(streamed, 0)
    assert.equal(f.home.read((reader) => reader.getMeta('review.last')), null)
    assert.equal(f.home.read((reader) => reader.getMeta('review.state:sess-notice')), null)
  } finally { await f.close() }
})

test('WP7 rows/review settles inject notice from platform inbox discarded and claimed events', async () => {
  const f = await makeFixture({ config: { review: { reviewEnabled: true, reviewMode: 'inject', reviewMemoryInterval: 1, reviewSkillInterval: 1, substantiveMinToolCalls: 1, substantiveMinUserChars: 1, substantiveMinAgentChars: 1, skillReviewTrigger: 'cadence' } } })
  try {
    const h = harnessOf(runtimeHostOf(f))
    applyReview(h.ctx)
    const injected: Array<{ id?: string; content?: Array<{ text?: string }>; source?: { kind?: string; form?: string; summary?: string } }> = []
    h.provided.set('agents', { get: (id: string) => id === 'sess-inbox' ? { inject: (message: never) => { injected.push(message) } } : undefined })
    const emit = (event: unknown): void => { for (const listener of [...h.listeners]) listener({ id: 'sess-inbox' }, event) }
    const emitInbox = (name: string, payload: unknown): void => { for (const listener of [...(h.eventListeners.get(name) ?? [])]) listener(payload) }
    const waitFor = async (predicate: () => boolean): Promise<void> => { const deadline = Date.now() + 15000; while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20)) }
    const turn = (n: number): void => {
      emit({ type: 'turn/start', data: { turn: n } })
      emit({ type: 'user/message', data: { content: [{ type: 'text', text: 'do something' }] } })
      emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'done' }] } } })
      emit({ type: 'tool/call', data: { name: 'skill' } })
      emit({ type: 'tool/call', data: { name: 'skill' } })
      emit({ type: 'tool/call', data: { name: 'skill' } })
      emit({ type: 'turn/end', data: { turn: n, reason: { kind: 'completed' } } })
    }
    turn(1)
    await waitFor(() => injected.length === 1)
    assert.equal(injected.length, 1)
    const first = injected[0]!
    const agent = { session: { id: 'sess-inbox' } }
    emitInbox('agent/inbox/discarded', { agent, message: { id: first.id, source: first.source } })
    await new Promise((resolve) => setTimeout(resolve, 50))
    turn(2)
    await waitFor(() => injected.length === 2)
    assert.equal(injected.length, 2, 'discarded notice must not block the next cadence delivery')
    const second = injected[1]!
    emitInbox('agent/inbox/claimed', { agent, message: { id: second.id, source: second.source }, turn: 3 })
    await new Promise((resolve) => setTimeout(resolve, 50))
    // The claimed turn end settles the window; it must not deliver another prompt on the same turn.
    turn(3)
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(injected.length, 2, 'claimed turn end settles the notice window')
    turn(4)
    await waitFor(() => injected.length === 3)
    assert.equal(injected.length, 3, 'a later completed turn delivers again after platform claimed event')
  } finally { await f.close() }
})
