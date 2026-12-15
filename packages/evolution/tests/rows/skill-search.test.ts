/**
 * `skill_search` row tests (G3 tools; 28 §6.3): real SkillSearchService over a real
 * HomeKernel + the `skill_search` tool factory. Covers old-shape output (results/
 * truncated/fallback/stale/degraded/hint), limit clamping, AND→OR fallback, empty and
 * over-long queries, degraded paths (no session / no cwd / cwd failure / service throw),
 * argument validation, non-model-controllable allowedSkillKeys, read-only behaviour and
 * `apply` registration (`searchEnabled` switch).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { SkillSearchService } from '../../src/domain/skills/search-service.ts'
import { createSkillSearchTool, validateSkillSearchArgs, type SkillSearchToolOutput } from '../../src/rows/skill-search.ts'
import { apply } from '../../src/rows/skill-search.ts'
import { makeFixture, skillMd, type Fixture } from '../domain/write-fixture.ts'
import type { RowContext, RuntimeHost } from '../../src/rows/row-kit.ts'

const AGENT = { id: 's1', session: { id: 's1' } }
const EMPTY = { results: [], truncated: false }

async function seedSkills(f: Fixture, names: string[]): Promise<void> {
  for (const name of names) {
    const out = await f.writer.execute({ args: { action: 'create', name, content: skillMd(name, `Body of ${name}.`) }, actor: { type: 'user', id: 'u1' }, origin: 'user' })
    assert.equal(out.txId !== undefined, true, `seed ${name}`)
  }
}

function toolFor(f: Fixture, opts: { get?: (name: string) => unknown; service?: { search: SkillSearchService['search'] } } = {}) {
  const service = opts.service ?? new SkillSearchService(f.host)
  return createSkillSearchTool({ service, get: opts.get ?? (() => ({ ensure: async () => '/work/project' })) })
}

function asOut(value: unknown): SkillSearchToolOutput {
  return value as SkillSearchToolOutput
}

test('skill_search tool: old-shape results, matchedBy, limit/truncation, AND→OR fallback, empty/over-long queries', async () => {
  const f = await makeFixture()
  try {
    await seedSkills(f, ['alpha', 'beta', 'gamma'])
    const tool = toolFor(f)
    assert.equal(tool.name, 'skill_search')
    const revBefore = f.home.revision()
    // single-term name match
    const one = asOut(await tool.execute({ query: 'alpha' }, { agent: AGENT }))
    assert.deepEqual(one, { results: [{ name: 'alpha', description: 'skill alpha', matchedBy: 'name' }], truncated: false })
    // description match across all three; default limit 3 → not truncated
    const many = asOut(await tool.execute({ query: 'skill' }, { agent: AGENT }))
    assert.deepEqual(many.results.map((r) => r.name), ['alpha', 'beta', 'gamma'])
    assert.equal(many.results.every((r) => r.matchedBy === 'description'), true)
    assert.equal(many.truncated, false)
    // limit 1 → truncated true; limit 0 clamps to 1; huge limit clamps to 20
    const limited = asOut(await tool.execute({ query: 'skill', limit: 1 }, { agent: AGENT }))
    assert.equal(limited.results.length, 1)
    assert.equal(limited.truncated, true)
    assert.equal(asOut(await tool.execute({ query: 'skill', limit: 0 }, { agent: AGENT })).results.length, 1)
    assert.equal(asOut(await tool.execute({ query: 'skill', limit: 99 }, { agent: AGENT })).truncated, false)
    // AND finds nothing for two terms, OR fallback finds both → fallback:true
    const fallback = asOut(await tool.execute({ query: 'alpha beta' }, { agent: AGENT }))
    assert.equal(fallback.fallback, true)
    assert.deepEqual(fallback.results.map((r) => r.name).sort(), ['alpha', 'beta'])
    // empty query → empty result, NOT degraded
    assert.deepEqual(asOut(await tool.execute({ query: '' }, { agent: AGENT })), EMPTY)
    // over-long query → degraded + hint (never throws)
    const long = asOut(await tool.execute({ query: 'x'.repeat(513) }, { agent: AGENT }))
    assert.equal(long.degraded, true)
    assert.equal(long.results.length, 0)
    assert.match(long.hint ?? '', /512/)
    // old model-facing render for a normal result and a degraded result
    const normalText = tool.output.render({}, one)[0]!.text
    assert.match(normalText, /^Found 1 skill result\(s\)\.\n- alpha: skill alpha$/)
    assert.equal(tool.output.render({}, { results: [], truncated: false, degraded: true, hint: 'HINT' })[0]!.text, 'Skill search is degraded: HINT')
    // read-only: no revision/DB writes
    assert.equal(f.home.revision(), revBefore)
  } finally {
    await f.close()
  }
})

test('skill_search tool: degraded on missing session / cwd / workingDirectory failure / service throw; cwd+signal forwarded', async () => {
  const f = await makeFixture()
  try {
    await seedSkills(f, ['alpha'])
    // no agent (no session) → degraded hint; the service is not consulted
    let queried = 0
    const counting = { search: async (q: { query: string; limit?: number }, o?: { cwd?: string; scopeKey?: string | null }) => { queried += 1; return new SkillSearchService(f.host).search(q, o) } }
    const tool = toolFor(f, { service: counting, get: () => ({ ensure: async () => '/work/project' }) })
    const noAgent = asOut(await tool.execute({ query: 'alpha' }, {}))
    assert.deepEqual(noAgent, { results: [], truncated: false, degraded: true, hint: 'Skill search is unavailable without a session working directory.' })
    assert.equal(queried, 0)
    // workingDirectory missing → degraded
    const noWd = toolFor(f, { service: counting, get: () => undefined })
    assert.equal(asOut(await noWd.execute({ query: 'alpha' }, { agent: AGENT })).degraded, true)
    // workingDirectory.ensure throws → degraded
    const failingWd = toolFor(f, { service: counting, get: () => ({ ensure: async () => { throw new Error('no cwd') } }) })
    assert.equal(asOut(await failingWd.execute({ query: 'alpha' }, { agent: AGENT })).degraded, true)
    // workingDirectory.ensure returns empty → degraded
    const emptyWd = toolFor(f, { service: counting, get: () => ({ ensure: async () => '' }) })
    assert.equal(asOut(await emptyWd.execute({ query: 'alpha' }, { agent: AGENT })).degraded, true)
    // service throw → degraded with the old hint (never a silent empty)
    const throwing = toolFor(f, { service: { search: async () => { throw new Error('index exploded') } } })
    const thrown = asOut(await throwing.execute({ query: 'alpha' }, { agent: AGENT }))
    assert.equal(thrown.degraded, true)
    assert.equal(thrown.hint, 'Skill search failed. Use the full catalog or load an exact skill by name with skill(name).')
    assert.equal(throwing.output.render({}, thrown)[0]!.text, 'Skill search is degraded: ' + thrown.hint)
    // working directory is resolved through ensure(agent, signal) and the search still succeeds
    const controller = new AbortController()
    const seen: { agent?: unknown; signal?: unknown; cwd?: string | undefined } = {}
    const capturing = {
      search: async (q: { query: string; limit?: number }, o?: { cwd?: string; scopeKey?: string | null }) => { seen.cwd = o?.cwd; return new SkillSearchService(f.host).search(q, o) },
    }
    const good = toolFor(f, { service: capturing, get: (name) => name === 'workingDirectory' ? { ensure: async (agent: unknown, signal?: AbortSignal) => { seen.agent = agent; seen.signal = signal; return '/work/project' } } : undefined })
    const ok = asOut(await good.execute({ query: 'alpha' }, { agent: AGENT, signal: controller.signal }))
    assert.equal(ok.results[0]!.name, 'alpha')
    assert.equal(seen.agent, AGENT)
    assert.equal(seen.signal, controller.signal)
    assert.equal(seen.cwd, '/work/project')
  } finally {
    await f.close()
  }
})

test('skill_search args: query required string, limit integer; allowedSkillKeys is not model-controllable', async () => {
  const f = await makeFixture()
  try {
    await seedSkills(f, ['alpha', 'beta'])
    const tool = toolFor(f)
    const reject = async (args: unknown, params: Record<string, unknown>): Promise<void> => {
      await assert.rejects(tool.execute(args, { agent: AGENT }), (e: { code?: string; params?: Record<string, unknown> }) => {
        assert.equal(e.code, 'PLAN_INVALID')
        for (const [k, v] of Object.entries(params)) assert.equal(e.params?.[k], v, JSON.stringify(e.params))
        return true
      })
    }
    assert.throws(() => validateSkillSearchArgs(null), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'PLAN_INVALID' && e.params?.reason === 'args-shape')
    await reject(null, { reason: 'args-shape' })
    await reject({}, { reason: 'args-missing', field: 'query' })
    await reject({ query: 42 }, { reason: 'args-type', field: 'query' })
    await reject({ query: 'alpha', limit: 2.5 }, { reason: 'args-type', field: 'limit' })
    await reject({ query: 'alpha', limit: '3' }, { reason: 'args-type', field: 'limit' })
    // a model-supplied allowedSkillKeys must NOT filter or override the service's own filter
    const out = asOut(await tool.execute({ query: 'alpha', allowedSkillKeys: ['nonexistent'] }, { agent: AGENT }))
    assert.equal(out.results[0]?.name, 'alpha')
    assert.equal(out.degraded, undefined)
  } finally {
    await f.close()
  }
})

test('skill-search apply: searchEnabled switch, evolutionSearch service, tool registration', async () => {
  function ctxFor(f: Fixture): { ctx: RowContext; tools: Array<{ name: string; execute(args: unknown, exec: unknown): Promise<Record<string, unknown>> }>; provided: Map<string, unknown> } {
    const runtime: RuntimeHost = { home: f.home, paths: f.paths, config: f.host.config, diagnostics: f.diagnostics, confirm: async () => 'unavailable', now: f.host.now, history: f.history }
    const tools: Array<{ name: string; execute(args: unknown, exec: unknown): Promise<Record<string, unknown>> }> = []
    const provided = new Map<string, unknown>()
    const services = new Map<string, unknown>([['evolution', runtime]])
    const registry = { register: (tool: { name: string; execute(args: unknown, exec: unknown): Promise<Record<string, unknown>> }) => { tools.push(tool); return () => {} } }
    const ctx = {
      get: (name: string) => services.get(name),
      provide: (name: string, value: unknown) => { provided.set(name, value); services.set(name, value); return value },
      effect: (fn: () => (() => void) | void) => fn(),
      inject: (deps: string[], cb: (scope: { get: (n: string) => unknown; effect: (fn: () => (() => void) | void) => unknown }) => void) => {
        if (!deps.includes('tools')) return
        cb({ get: (n: string) => n === 'tools' ? registry : services.get(n), effect: (fn: () => (() => void) | void) => fn() })
      },
    }
    return { ctx: ctx as unknown as RowContext, tools, provided }
  }
  const on = await makeFixture()
  try {
    await seedSkills(on, ['alpha'])
    const fc = ctxFor(on)
    apply(fc.ctx)
    assert.equal(fc.provided.has('evolutionSearch'), true)
    assert.equal(fc.tools.length, 1)
    assert.equal(fc.tools[0]!.name, 'skill_search')
  } finally {
    await on.close()
  }
  const off = await makeFixture({ config: { 'skill-search.searchEnabled': false } })
  try {
    const fc = ctxFor(off)
    apply(fc.ctx)
    assert.equal(fc.provided.has('evolutionSearch'), true)
    assert.equal(fc.tools.length, 0)
  } finally {
    await off.close()
  }
})
