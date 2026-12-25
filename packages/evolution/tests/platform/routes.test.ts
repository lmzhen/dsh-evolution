/**
 * G3 exact routes: `POST /api/evolution/v1/query` and `POST /api/evolution/v1/command` through the real
 * runtime row (HomeKernel + G1b services), calling the registered route `fetch` directly (no host server).
 * Covers exact path/method, the 64 KiB bounded body, validation, envelope errors, real approval
 * flow (home.decide + preview + observeWrites), G1b writes, and typed G3 service paths. OS temp only.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { MemoryService } from '../../src/domain/memory/memory-service.ts'
import { HistoryService } from '../../src/domain/history.ts'
import { SkillService } from '../../src/domain/skills/skill-service.ts'
import { SkillWriteService } from '../../src/domain/skills/skill-write-service.ts'
import { domainHost } from '../../src/rows/row-kit.ts'
import { apply, type RuntimeHostWithServices } from '../../src/rows/runtime.ts'
import { API_LIMITS, API_ROUTES } from '../../src/shared/contract.ts'
import { EvolutionError } from '../../src/shared/errors.ts'
import { registerEvolutionRoutes, runQueryOp } from '../../src/platform/routes.ts'

const ROOT = join(tmpdir(), 'evolution-g3-routes')

test('F12 route registration rolls back the first route when the second registration fails', () => {
  const ctx = new FakeCtx([{ options: { id: 'skills', config: {} } }], join(tmpdir(), 'f12-routes'))
  let calls = 0
  ctx.get = ((name: string) => {
    if (name !== 'connection') return undefined
    return { fetch: { register: (route: RouteDef) => {
      calls += 1
      if (calls === 2) throw new Error('second registration failed')
      ctx.routes.set(route.path, route)
      return () => { ctx.routes.delete(route.path) }
    } } }
  }) as FakeCtx['get']
  assert.throws(() => registerEvolutionRoutes(ctx, { routes: [] } as never), /second registration failed/)
  assert.equal(ctx.routes.size, 0)
})
interface Entry { options: { id: string; config?: Record<string, unknown> } }
interface RouteDef { path: string; methods: readonly string[]; requestBody: string; fetch: (request: Request) => Promise<Response> }

class FakeCtx {
  readonly provided = new Map<string, unknown>()
  readonly services = new Map<string, unknown>()
  readonly routes = new Map<string, RouteDef>()
  readonly disposers: Array<() => void | Promise<void>> = []
  readonly entries: Entry[]
  readonly dshHome: string
  constructor(entries: Entry[], dshHome: string) { this.entries = entries; this.dshHome = dshHome }
  get(name: string): unknown {
    if (name === 'configEditor') return { entries: () => this.entries }
    if (name === 'profileContext') return { home: this.dshHome }
    if (name === 'connection') return { fetch: { register: (route: RouteDef) => { this.routes.set(route.path, route); return () => { this.routes.delete(route.path) } } } }
    if (this.provided.has(name)) return this.provided.get(name)
    return this.services.get(name)
  }
  provide(name: string, value: unknown): void { this.provided.set(name, value) }
  on(_name: string, _listener: unknown, _options?: unknown): () => void { return () => {} }
  inject(deps: string[], callback: (scope: FakeCtx) => void): void { if (deps.every((name) => this.get(name) !== undefined)) callback(this) }
  effect(execute: () => unknown): void {
    const before = this.disposers.length
    try {
      const result = execute()
      if (typeof result === 'function') this.disposers.push(result as () => void)
      else if (result !== null && typeof result === 'object' && Symbol.iterator in result) {
        for (const item of result as Iterable<unknown>) if (typeof item === 'function') this.disposers.push(item as () => void)
      }
    } catch (error) {
      for (const dispose of this.disposers.splice(before).reverse()) void dispose()
      throw error
    }
  }
  async dispose(): Promise<void> { for (const dispose of this.disposers.reverse()) await dispose(); this.disposers.length = 0 }
}

const baseEntries = (): Entry[] => [{ options: { id: 'skills', config: {} } }, { options: { id: 'memory', config: {} } }, { options: { id: 'review', config: {} } }, { options: { id: 'evolution-approval', config: { enabled: false, stageForeground: true } } }]

async function boot(entries: Entry[] = baseEntries()): Promise<{ ctx: FakeCtx; host: RuntimeHostWithServices; dir: string }> {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'route-'))
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const ctx = new FakeCtx(entries, dshHome)
  await apply(ctx as unknown as Parameters<typeof apply>[0])
  return { ctx, host: ctx.provided.get('evolution') as RuntimeHostWithServices, dir }
}
async function teardown(ctx: FakeCtx, dir: string): Promise<void> {
  await ctx.dispose()
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }) } catch { /* Windows handle lag */ }
}
const ROUTE_PATH = 'http://localhost/api/evolution/v1'
function route(ctx: FakeCtx, kind: 'query' | 'command'): RouteDef {
  const def = ctx.routes.get(API_ROUTES[kind])
  assert.ok(def !== undefined, `route ${kind} must be registered`)
  return def
}
async function post(ctx: FakeCtx, kind: 'query' | 'command', body: unknown, raw?: string): Promise<{ status: number; body: Record<string, unknown>; headers: Headers }> {
  const request = new Request(`${ROUTE_PATH}/${kind}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ?? JSON.stringify(body) })
  const response = await route(ctx, kind).fetch(request)
  return { status: response.status, body: await response.json() as Record<string, unknown>, headers: response.headers }
}
async function query(ctx: FakeCtx, op: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await post(ctx, 'query', { op, ...(params === undefined ? {} : { params }) })
  return result.body
}
async function command(ctx: FakeCtx, op: string, params?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const result = await post(ctx, 'command', { op, ...(params === undefined ? {} : { params }) })
  return result.body
}
function errorOf(envelope: Record<string, unknown>): { code: string; params?: Record<string, unknown> } {
  assert.equal(envelope.ok, false, `expected failure envelope, got ${JSON.stringify(envelope).slice(0, 200)}`)
  return envelope.error as { code: string; params?: Record<string, unknown> }
}
function dataOf<T = Record<string, unknown>>(envelope: Record<string, unknown>): T {
  assert.equal(envelope.ok, true, `expected success envelope, got ${JSON.stringify(envelope).slice(0, 300)}`)
  assert.equal(typeof envelope.rev, 'number')
  return envelope.data as T
}
const skillV1 = '---\nname: demo\ndescription: A demo skill\n---\n\n# Demo\n\nBody one.\n'
const skillV2 = '---\nname: demo\ndescription: A demo skill\n---\n\n# Demo\n\nBody two.\n'
async function seed(host: RuntimeHostWithServices, action: 'create' | 'update', content: string): Promise<void> {
  const result = await new SkillWriteService(domainHost(host)).execute({ args: { action, name: 'demo', content }, actor: { type: 'user' }, origin: 'command' })
  assert.equal(result.ok, true, JSON.stringify(result))
}
const skillsOf = (host: RuntimeHostWithServices): SkillService => new SkillService(domainHost(host))
function versions(host: RuntimeHostWithServices): Array<{ version: number; action: string }> {
  return new HistoryService(host.home).versions({ skillId: 'demo' }) as unknown as Array<{ version: number; action: string }>
}

test('exact routes: registration shape, method/path, bounded body, malformed input, unknown op', async () => {
  const { ctx, dir } = await boot()
  try {
    assert.deepEqual([...ctx.routes.keys()].sort(), [API_ROUTES.command, API_ROUTES.query].sort())
    assert.deepEqual([...ctx.routes.keys()], ['/api/evolution/v1/query', '/api/evolution/v1/command'])
    for (const def of ctx.routes.values()) {
      assert.deepEqual(def.methods, ['POST'])
      assert.equal(def.requestBody, 'streaming')
      assert.equal(typeof def.fetch, 'function')
    }
    // wrong method on a registered path → 405 + allow: POST (platform answers 404 only for unowned methods)
    const get = await route(ctx, 'query').fetch(new Request(`${ROUTE_PATH}/query`, { method: 'GET' }))
    assert.equal(get.status, 405)
    assert.equal(get.headers.get('allow'), 'POST')
    assert.equal(((await get.json()) as { error: { code: string } }).error.code, 'METHOD_NOT_ALLOWED')
    // unknown path → 404
    const unknownPath = await route(ctx, 'query').fetch(new Request('http://localhost/api/evolution/v1/other', { method: 'POST', body: '{}' }))
    assert.equal(unknownPath.status, 404)
    assert.equal(((await unknownPath.json()) as { error: { code: string } }).error.code, 'NOT_FOUND')
    // malformed JSON → 400
    const badJson = await post(ctx, 'query', undefined, '{not json')
    assert.equal(badJson.status, 400)
    assert.equal(errorOf(badJson.body).code, 'BAD_REQUEST')
    assert.equal(errorOf(badJson.body).params?.reason, 'json-invalid')
    // body shape: missing op, non-string op, params array
    assert.equal((await post(ctx, 'query', {})).status, 400)
    assert.equal(errorOf((await post(ctx, 'query', {})).body).params?.field, 'op')
    assert.equal((await post(ctx, 'query', { op: 7 })).status, 400)
    const arrayParams = await post(ctx, 'query', { op: 'params.view', params: [] })
    assert.equal(arrayParams.status, 400)
    assert.equal(errorOf(arrayParams.body).params?.field, 'params')
    // over 64 KiB → 413 (streaming cap; content-length precheck or chunk accumulation)
    const big = JSON.stringify({ op: 'params.view', params: { pad: 'x'.repeat(API_LIMITS.maxBodyBytes + 1024) } })
    const tooBig = await post(ctx, 'query', undefined, big)
    assert.equal(tooBig.status, 413)
    assert.equal(errorOf(tooBig.body).code, 'PAYLOAD_TOO_LARGE')
    assert.equal(errorOf(tooBig.body).params?.limit, API_LIMITS.maxBodyBytes)
    // well-formed unknown op → 200 + error envelope (client parses body.ok uniformly)
    const unknownOp = await post(ctx, 'query', { op: 'bogus.op' })
    assert.equal(unknownOp.status, 200)
    assert.equal(errorOf(unknownOp.body).code, 'UNKNOWN_OP')
    assert.equal(errorOf(unknownOp.body).params?.op, 'bogus.op')
    const unknownCommand = await post(ctx, 'command', { op: 'bogus.write' })
    assert.equal(unknownCommand.status, 200)
    assert.equal(errorOf(unknownCommand.body).code, 'UNKNOWN_OP')
  } finally { await teardown(ctx, dir) }
})

test('query ops over real G1b read models: params/doctor/diagnostics/overview/memory/skills/history/approval/skillHealth', async () => {
  const { ctx, host, dir } = await boot()
  try {
    await seed(host, 'create', skillV1)
    await seed(host, 'update', skillV2)
    const memory = new MemoryService(host.home, { config: host.config, now: host.now })
    const wrote = await memory.write({ target: 'memory', operations: [{ action: 'add', facts: 'alpha memory entry' }], actor: { type: 'user' }, origin: 'command' })
    assert.equal(wrote.ok, true)

    // params.view: all 99 C2 catalog rows + live values; group filter; unknown group typed
    const paramsData = dataOf<{ params: Array<{ id: string; group: string; tier: string; source: string; value?: unknown }>; groups: string[] }>(await query(ctx, 'params.view'))
    assert.equal(paramsData.params.length, 99)
    assert.ok(paramsData.groups.includes('review') && paramsData.groups.includes('deployment'))
    const reviewOnly = dataOf<{ params: Array<{ group: string }> }>(await query(ctx, 'params.view', { group: 'review' }))
    assert.ok(reviewOnly.params.length > 0 && reviewOnly.params.every((row) => row.group === 'review'))
    assert.equal(errorOf(await query(ctx, 'params.view', { group: 'nope' })).code, 'UNKNOWN_GROUP')

    // doctor.view / diagnostics.view: same DiagnosticsView, version 2, fixed fact/runtime keys
    const doctor = dataOf<{ view: { schemaVersion: number; facts: Array<{ key: string }>; runtime: Array<{ key: string; detail?: string }> }; home: { homeDir: string; skills: number; revision: number }; services: Record<string, string> }>(await query(ctx, 'doctor.view'))
    assert.equal(doctor.view.schemaVersion, 2)
    assert.deepEqual(doctor.view.facts.map((fact) => fact.key), ['home', 'dirty', 'migration', 'lock', 'capabilities', 'services'])
    assert.deepEqual(doctor.view.runtime.map((fact) => fact.key), ['rows', 'commands', 'routes', 'services', 'diagnostics', 'host'])
    assert.ok(doctor.view.runtime.find((fact) => fact.key === 'routes')?.detail?.includes('query'))
    assert.equal(doctor.home.homeDir, host.paths.homeDir)
    assert.equal(doctor.home.skills, 1)
    assert.equal(doctor.services.evolution, 'available')
    const diagnostics = dataOf<{ schemaVersion: number; generatedAt: number; facts: unknown[]; runtime: unknown[] }>(await query(ctx, 'diagnostics.view'))
    assert.equal(diagnostics.schemaVersion, 2)
    assert.equal(diagnostics.facts.length, 6)
    assert.equal(diagnostics.runtime.length, 6)

    // overview: counts from live state; G3-backed counts stay null when their services are absent
    const overview = dataOf<{ skills: number; memoryEntries: number; pendingApprovals: number; mergePending: number | null; healthWarn: number | null; reviewFindings: number | null }>(await query(ctx, 'overview'))
    assert.equal(overview.skills, 1)
    assert.equal(overview.memoryEntries, 1)
    assert.equal(overview.pendingApprovals, 0)
    assert.equal(overview.mergePending, null)
    assert.equal(overview.reviewFindings, null)
    assert.equal(typeof overview.healthWarn, 'number')

    // memory.view
    const memoryView = dataOf<{ kind: string; entries: Array<{ index: number; text: string; chars: number }>; chars: number; limit: number; state: string }>(await query(ctx, 'memory.view', { kind: 'memory' }))
    assert.equal(memoryView.kind, 'memory')
    assert.deepEqual(memoryView.entries.map((entry) => entry.text), ['alpha memory entry'])
    assert.equal(memoryView.entries[0]?.index, 0)
    assert.equal(memoryView.entries[0]?.chars, 'alpha memory entry'.length)
    assert.ok(memoryView.limit > 0)
    assert.equal(errorOf(await query(ctx, 'memory.view', { kind: 'nope' })).code, 'BAD_REQUEST')

    // history.skills / skills.detail
    const historySkills = dataOf<{ skills: Array<{ name: string; versions: number; description: string; managed: boolean; lastAt: number | null }> }>(await query(ctx, 'history.skills'))
    assert.equal(historySkills.skills.length, 1)
    assert.equal(historySkills.skills[0]?.name, 'demo')
    assert.equal(historySkills.skills[0]?.description, 'A demo skill')
    assert.ok((historySkills.skills[0]?.versions ?? 0) >= 2)
    assert.equal(typeof historySkills.skills[0]?.lastAt, 'number')
    const detail = dataOf<{ name: string; description: string; body: { display: string; chars: number; shown: number; total: number; truncated: boolean }; support: unknown[]; versions: Array<{ v: number }>; state: string }>(await query(ctx, 'skills.detail', { name: 'demo' }))
    assert.equal(detail.name, 'demo')
    assert.ok(detail.body.display.includes('# Demo'))
    assert.ok(!detail.body.display.includes('description: A demo skill'), 'display body drops the frontmatter')
    assert.equal(detail.body.truncated, false)
    assert.equal(detail.body.shown, detail.body.total)
    assert.ok(detail.body.chars > 0)
    assert.ok(detail.versions.length >= 2)
    assert.equal(errorOf(await query(ctx, 'skills.detail', { name: 'missing' })).code, 'NOT_FOUND')
    assert.equal(errorOf(await query(ctx, 'skills.detail', { name: 'Bad Name' })).code, 'BAD_REQUEST')

    // history.versions: two chains; actionKind mapping; version numbers are tx revs
    const all = versions(host)
    const createVersion = all.find((entry) => entry.action === 'create')?.version
    const updateVersion = all.find((entry) => entry.action === 'update')?.version
    assert.ok(createVersion !== undefined && updateVersion !== undefined)
    const history = dataOf<{ name: string; content: Array<{ v: number; action: string; actionKind: string; chars: number; undoable: boolean; charsDelta?: number; current?: boolean }>; support: unknown[] }>(await query(ctx, 'history.versions', { name: 'demo' }))
    assert.equal(history.name, 'demo')
    assert.equal(history.support.length, 0)
    const createRow = history.content.find((row) => row.v === createVersion)
    const updateRow = history.content.find((row) => row.v === updateVersion)
    assert.equal(createRow?.actionKind, 'create')
    assert.equal(updateRow?.actionKind, 'update')
    assert.ok(updateRow !== undefined && updateRow.chars > 0)
    assert.ok(updateRow?.charsDelta !== undefined)
    assert.notEqual(createRow?.current, true)
    assert.equal(updateRow?.current, true)
    assert.equal(errorOf(await query(ctx, 'history.versions', { name: 'missing' })).code, 'NOT_FOUND')
    assert.equal(errorOf(await query(ctx, 'history.versions', { name: '' })).code, 'BAD_REQUEST')
    const supportWrite = await new SkillWriteService(domainHost(host)).execute({ args: { action: 'write_file', name: 'demo', file_path: 'references/a.md', file_content: 'A' }, actor: { type: 'user' }, origin: 'command' })
    assert.equal(supportWrite.ok, true, JSON.stringify(supportWrite))
    const mixed = dataOf<{ versions: Array<{ path: string; charsDelta?: number }> }>(await query(ctx, 'skills.detail', { name: 'demo' }))
    const supportRow = mixed.versions.find((row) => row.path === 'skills/demo/references/a.md')
    assert.ok(supportRow !== undefined)
    assert.equal(supportRow.charsDelta, undefined)
    const supportWriteTwo = await new SkillWriteService(domainHost(host)).execute({ args: { action: 'write_file', name: 'demo', file_path: 'references/b.md', file_content: 'B' }, actor: { type: 'user' }, origin: 'command' })
    assert.equal(supportWriteTwo.ok, true, JSON.stringify(supportWriteTwo))
    const afterSupport = dataOf<{ skills: Array<{ name: string; versions: number }> }>(await query(ctx, 'history.skills'))
    assert.equal(afterSupport.skills.find((row) => row.name === 'demo')?.versions, 4)

    // history.body: v defaults to the latest content version; display drops frontmatter
    const latest = dataOf<{ v: number; display: string; chars: number; shown: number; total: number; truncated: boolean }>(await query(ctx, 'history.body', { name: 'demo' }))
    assert.equal(latest.v, updateVersion)
    assert.ok(latest.display.includes('Body two.'))
    assert.ok(!latest.display.includes('description: A demo skill'))
    assert.equal(latest.truncated, false)
    const oldBody = dataOf<{ v: number; display: string }>(await query(ctx, 'history.body', { name: 'demo', v: createVersion }))
    assert.equal(oldBody.v, createVersion)
    assert.ok(oldBody.display.includes('Body one.'))
    assert.equal(errorOf(await query(ctx, 'history.body', { name: 'demo', v: 9999 })).code, 'NOT_FOUND')
    assert.equal(errorOf(await query(ctx, 'history.diff', { name: 'demo' })).code, 'BAD_REQUEST')

    // history.diff: old D9 shape (one windowed hunk, path, added/removed); previous version by default
    const diff = dataOf<{ v: number; against: number | null; linesAdded: number; linesRemoved: number; hunks: Array<{ path: string; oldText: string; newText: string }>; truncated: boolean }>(await query(ctx, 'history.diff', { name: 'demo', v: updateVersion }))
    assert.equal(diff.v, updateVersion)
    assert.equal(diff.against, createVersion)
    assert.equal(diff.hunks.length, 1)
    assert.equal(diff.hunks[0]?.path, 'skills/demo/SKILL.md')
    assert.ok(diff.hunks[0]?.oldText.includes('Body one.'))
    assert.ok(diff.hunks[0]?.newText.includes('Body two.'))
    assert.equal(diff.linesAdded, 1)
    assert.equal(diff.linesRemoved, 1)
    assert.equal(diff.truncated, false)
    const explicit = dataOf<{ against: number | null }>(await query(ctx, 'history.diff', { name: 'demo', v: updateVersion, against: createVersion }))
    assert.equal(explicit.against, createVersion)
    // changes preview is an opt-in, backward-compatible extension: omitted/false/null keep the old shape with no `changes` key.
    for (const extra of [{}, { includeChanges: false }, { includeChanges: null }]) {
      const rawDiff = dataOf<Record<string, unknown>>(await query(ctx, 'history.diff', { name: 'demo', v: updateVersion, ...extra }))
      assert.equal(Object.hasOwn(rawDiff, 'changes'), false)
      assert.equal(rawDiff.linesAdded, 1); assert.equal(rawDiff.linesRemoved, 1)
    }
    const withChanges = dataOf<{ changes?: { status: string; totalChanges: number; changes: Array<{ kind: string; mode: string; oldText?: string; newText?: string }>; bodyChanged: boolean } }>(await query(ctx, 'history.diff', { name: 'demo', v: updateVersion, includeChanges: true }))
    assert.equal(withChanges.changes?.status, 'ready')
    assert.equal(withChanges.changes?.totalChanges, 1)
    assert.equal(withChanges.changes?.changes[0]?.kind, 'modified')
    assert.equal(withChanges.changes?.changes[0]?.mode, 'markdown')
    assert.ok(withChanges.changes?.changes[0]?.oldText?.includes('Body one.'))
    assert.ok(withChanges.changes?.changes[0]?.newText?.includes('Body two.'))
    assert.equal(withChanges.changes?.bodyChanged, true)
    const firstWithChanges = dataOf<Record<string, unknown>>(await query(ctx, 'history.diff', { name: 'demo', v: createVersion, includeChanges: true }))
    assert.equal(Object.hasOwn(firstWithChanges, 'changes'), false)
    for (const bad of ['true', 1, {}, []]) {
      const err = errorOf(await query(ctx, 'history.diff', { name: 'demo', v: updateVersion, includeChanges: bad }))
      assert.equal(err.code, 'BAD_REQUEST')
      assert.equal((err.params as { field?: string } | undefined)?.field, 'includeChanges')
    }
    assert.equal(errorOf(await query(ctx, 'history.diff', { name: 'demo', v: updateVersion, against: 9999 })).code, 'NOT_FOUND')
    assert.equal(errorOf(await query(ctx, 'history.diff', { name: 'demo', v: 9999 })).code, 'NOT_FOUND')

    // approval.pending: empty queue; executing is an explicit empty window; bad status is BAD_REQUEST
    assert.deepEqual(dataOf<{ rows: unknown[] }>(await query(ctx, 'approval.pending')), { rows: [] })
    assert.deepEqual(dataOf<{ rows: unknown[] }>(await query(ctx, 'approval.pending', { status: 'executing' })), { rows: [] })
    assert.equal(errorOf(await query(ctx, 'approval.pending', { status: 'bogus' })).code, 'BAD_REQUEST')
    assert.equal(errorOf(await query(ctx, 'approval.preview', { id: 'missing' })).code, 'NOT_FOUND')

    // skillHealth.rows: real HealthService rows via the fallback (no evolutionSkillHealth row in this fixture)
    const health = dataOf<{ rows: Array<{ name: string; verdict: string }>; truncated: boolean; readAt: number; scan: { status: string; unreadable: string[]; supportUnknown: string[]; supportIncomplete: string[]; truncated: boolean; reasons: string[] } }>(await query(ctx, 'skillHealth.rows'))
    assert.equal(health.rows.length, 1)
    assert.equal(health.rows[0]?.name, 'demo')
    assert.equal(health.truncated, false)
    assert.equal(health.scan.status, 'complete')
    assert.deepEqual(health.scan, { status: 'complete', unreadable: [], supportUnknown: [], supportIncomplete: [], truncated: false, reasons: [] })
    assert.equal(typeof health.readAt, 'number')
    const limited = dataOf<{ rows: unknown[]; truncated: boolean }>(await query(ctx, 'skillHealth.rows', { limit: 1 }))
    assert.equal(limited.rows.length, 1)
  } finally { await teardown(ctx, dir) }
})

test('approval flow over routes: staged undo → pending → preview → approve/reject/cancel → typed release/restage', async () => {
  const entries = baseEntries()
  const approval = entries.find((entry) => entry.options.id === 'evolution-approval')!
  const { ctx, host, dir } = await boot(entries)
  try {
    await seed(host, 'create', skillV1)
    await seed(host, 'update', skillV2)
    const all = versions(host)
    const createVersion = all.find((entry) => entry.action === 'create')!.version
    approval.options.config = { enabled: true, stageForeground: true }

    // staged restore: nothing applied before approval
    const staged = dataOf<{ name: string; action: string; pending: boolean; proposalId?: string }>(await command(ctx, 'history.undo', { name: 'demo', v: createVersion }))
    assert.equal(staged.pending, true)
    assert.equal(staged.action, 'restore')
    assert.ok(typeof staged.proposalId === 'string' && staged.proposalId.length > 0)
    assert.ok(skillsOf(host).read('demo')?.includes('Body two.'))
    const id = staged.proposalId as string

    // pending row: stable fields + actions for a non-expired applicable proposal
    const pending = dataOf<{ rows: Array<{ id: string; kind: string; title: string; summary: string; status: string; createdAt: number; applicable: boolean; operationCount: number; actions: string[]; expired?: boolean }> }>(await query(ctx, 'approval.pending'))
    assert.equal(pending.rows.length, 1)
    const row = pending.rows[0]!
    assert.equal(row.id, id)
    assert.equal(row.status, 'pending')
    assert.equal(row.kind, 'restore')
    assert.equal(row.applicable, true)
    assert.equal(row.operationCount, 1)
    assert.deepEqual(row.actions, ['approve', 'reject', 'cancel'])
    assert.equal(row.expired, false)
    assert.equal(typeof row.createdAt, 'number')
    assert.ok(row.title.length > 0 && row.summary.length > 0)

    // preview: unified FileDiff[] from the stored plan, bounded; not found for unknown ids
    const preview = dataOf<{ available: true; id: string; kind: string; files: Array<{ path: string; kind: string; beforeText?: string; afterText?: string }>; truncated: boolean; totalFiles: number }>(await query(ctx, 'approval.preview', { id }))
    assert.equal(preview.available, true)
    assert.equal(preview.id, id)
    assert.equal(preview.kind, 'restore')
    assert.equal(preview.totalFiles, 1)
    assert.equal(preview.truncated, false)
    assert.equal(preview.files[0]?.path, 'skills/demo/SKILL.md')
    assert.equal(preview.files[0]?.kind, 'modified')
    assert.ok(preview.files[0]?.beforeText?.includes('Body two.'))
    assert.ok(preview.files[0]?.afterText?.includes('Body one.'))
    assert.equal(errorOf(await query(ctx, 'approval.preview', { id: 'prop_missing' })).code, 'NOT_FOUND')

    // approve: home.decide applies the plan; pending empties; preview of a non-pending proposal is unavailable
    const approved = dataOf<{ id: string; status: string; message: string; txId?: string; proposalId?: string }>(await command(ctx, 'approval.approve', { id }))
    assert.equal(approved.id, id)
    assert.equal(approved.status, 'applied')
    assert.ok(typeof approved.txId === 'string' && approved.txId.length > 0)
    assert.ok(skillsOf(host).read('demo')?.includes('Body one.'))
    assert.equal(dataOf<{ rows: unknown[] }>(await query(ctx, 'approval.pending')).rows.length, 0)
    const afterPreview = dataOf<{ available: false; id: string; reason: string; code?: string }>(await query(ctx, 'approval.preview', { id }))
    assert.equal(afterPreview.available, false)
    assert.equal(afterPreview.code, 'PROPOSAL_NOT_PENDING')
    // reject/cancel on a terminal proposal: typed error (not a silent success)
    assert.equal(errorOf(await command(ctx, 'approval.reject', { id })).code, 'PROPOSAL_NOT_PENDING')

    // reject path: stage the reverse restore, reject it, content unchanged
    const staged2 = dataOf<{ proposalId?: string }>(await command(ctx, 'history.undo', { name: 'demo', v: all.find((entry) => entry.action === 'update')!.version }))
    const rejected = dataOf<{ status: string; message: string }>(await command(ctx, 'approval.reject', { id: staged2.proposalId }))
    assert.equal(rejected.status, 'rejected')
    assert.ok(skillsOf(host).read('demo')?.includes('Body one.'))
    assert.equal(errorOf(await command(ctx, 'approval.approve', { id: staged2.proposalId })).code, 'PROPOSAL_NOT_PENDING')

    // cancel path
    const staged3 = dataOf<{ proposalId?: string }>(await command(ctx, 'history.undo', { name: 'demo', v: all.find((entry) => entry.action === 'update')!.version }))
    const cancelled = dataOf<{ status: string; message: string }>(await command(ctx, 'approval.cancel', { id: staged3.proposalId }))
    assert.equal(cancelled.status, 'cancelled')

    // stale restore: restage rebuilds the restore plan from current content and creates a new pending proposal
    const stagedStale = dataOf<{ proposalId?: string }>(await command(ctx, 'history.undo', { name: 'demo', v: all.find((entry) => entry.action === 'update')!.version }))
    approval.options.config = { enabled: false }
    await seed(host, 'update', '---\nname: demo\ndescription: A demo skill\n---\n\n# Demo\n\nBody three.\n')
    approval.options.config = { enabled: true, stageForeground: true }
    assert.equal(errorOf(await command(ctx, 'approval.approve', { id: stagedStale.proposalId })).code, 'PROPOSAL_STALE')
    const staleRows = dataOf<{ rows: Array<{ id: string; status: string; actions: string[] }> }>(await query(ctx, 'approval.pending', { status: 'all' }))
    const typedStale = staleRows.rows.find((entry) => entry.id === stagedStale.proposalId)
    assert.equal(typedStale?.status, 'stale')
    assert.deepEqual(typedStale?.actions, [])
    assert.equal(dataOf<{ rows: Array<{ id: string }> }>(await query(ctx, 'approval.pending')).rows.some((entry) => entry.id === stagedStale.proposalId), false, 'default pending queue excludes existing stale rows')
    const restaged = dataOf<{ status: string; proposalId?: string; restagedFrom?: string }>(await command(ctx, 'approval.restage', { id: stagedStale.proposalId }))
    assert.equal(restaged.status, 'pending')
    assert.ok(typeof restaged.proposalId === 'string' && restaged.proposalId !== stagedStale.proposalId)
    assert.equal(restaged.restagedFrom, stagedStale.proposalId)
    assert.ok(skillsOf(host).read('demo')?.includes('Body three.'))

    // DCR-12: approval.release op retired; restage is a live op
    const release = errorOf(await command(ctx, 'approval.release', { id: 'any' }))
    assert.equal(release.code, 'UNKNOWN_OP')
    assert.equal(errorOf(await command(ctx, 'approval.restage', { id: 'any' })).code, 'PROPOSAL_NOT_FOUND')
    assert.equal(errorOf(await command(ctx, 'approval.restage', { id: staged3.proposalId })).code, 'PROPOSAL_NOT_PENDING')
    assert.equal(errorOf(await command(ctx, 'approval.approve', {})).code, 'BAD_REQUEST')

    // TTL: a staged proposal past evolution-approval.pendingTtlMs is flagged expired without the query writing,
    // and approve answers PROPOSAL_EXPIRED (kernel marks it rejected/ttl_expired)
    approval.options.config = { enabled: true, stageForeground: true, pendingTtlMs: 1 }
    const staged4 = dataOf<{ proposalId?: string }>(await command(ctx, 'history.undo', { name: 'demo', v: all.find((entry) => entry.action === 'update')!.version }))
    await new Promise((resolve) => setTimeout(resolve, 10))
    const expiredRows = dataOf<{ rows: Array<{ id: string; expired?: boolean; actions: string[] }> }>(await query(ctx, 'approval.pending'))
    const expiredRow = expiredRows.rows.find((entry) => entry.id === staged4.proposalId)
    assert.equal(expiredRow, undefined)
    assert.equal(expiredRows.rows.some((entry) => entry.id === staged4.proposalId), false)
    // TTL is fixed when a proposal is staged: earlier TTL=0 proposals stay pending after enabling TTL.
    assert.ok(expiredRows.rows.length > 0)
    const allExpired = dataOf<{ rows: Array<{ id: string; expired?: boolean; actions: string[] }> }>(await query(ctx, 'approval.pending', { status: 'all' }))
    const listedExpired = allExpired.rows.find((entry) => entry.id === staged4.proposalId)
    assert.equal(listedExpired?.expired, true)
    assert.deepEqual(listedExpired?.actions, ['reject', 'cancel'])
    const stagedCancel = dataOf<{ proposalId?: string }>(await command(ctx, 'history.undo', { name: 'demo', v: all.find((entry) => entry.action === 'update')!.version }))
    await new Promise((resolve) => setTimeout(resolve, 10))
    const expiredForCancel = dataOf<{ rows: Array<{ id: string; expired?: boolean; actions: string[] }> }>(await query(ctx, 'approval.pending', { status: 'all' })).rows.find((entry) => entry.id === stagedCancel.proposalId)
    assert.equal(expiredForCancel?.expired, true)
    assert.deepEqual(expiredForCancel?.actions, ['reject', 'cancel'])
    assert.equal(dataOf<{ status: string }>(await command(ctx, 'approval.cancel', { id: stagedCancel.proposalId as string })).status, 'cancelled')
    assert.equal(dataOf<{ rows: Array<{ id: string }> }>(await query(ctx, 'approval.pending', { status: 'all' })).rows.some((entry) => entry.id === stagedCancel.proposalId), false, 'cancelled expired row leaves the all queue')
    const expiredPreview = dataOf<{ available: boolean; reason?: string; code?: string }>(await query(ctx, 'approval.preview', { id: staged4.proposalId }))
    assert.equal(expiredPreview.available, false)
    assert.equal(expiredPreview.reason, 'expired')
    assert.equal(expiredPreview.code, 'PROPOSAL_EXPIRED')
    assert.equal(errorOf(await command(ctx, 'approval.approve', { id: staged4.proposalId })).code, 'PROPOSAL_EXPIRED')
    assert.equal((dataOf<{ rows: Array<{ id: string }> }>(await query(ctx, 'approval.pending')).rows).some((entry) => entry.id === staged4.proposalId), false)
    // Hot TTL changes do not rewrite an existing proposal's stored deadline.
    approval.options.config = { enabled: true, stageForeground: true, pendingTtlMs: 1000 }
    const staged5 = dataOf<{ proposalId?: string }>(await command(ctx, 'history.undo', { name: 'demo', v: all.find((entry) => entry.action === 'update')!.version }))
    await new Promise((resolve) => setTimeout(resolve, 20))
    approval.options.config = { enabled: true, stageForeground: true, pendingTtlMs: 0 }
    const allAfterShrink = dataOf<{ rows: Array<{ id: string; expired?: boolean; createdAt: number; expiresAt?: number }> }>(await query(ctx, 'approval.pending', { status: 'all' }))
    const listedLong = allAfterShrink.rows.find((entry) => entry.id === staged5.proposalId)
    assert.equal(listedLong?.expired, false)
    assert.equal(listedLong?.expiresAt, (listedLong?.createdAt ?? 0) + 1000)
    assert.equal(dataOf<{ rows: Array<{ id: string }> }>(await query(ctx, 'approval.pending')).rows.some((entry) => entry.id === staged5.proposalId), true)
  } finally { await teardown(ctx, dir) }
})

test('G1b write ops over routes: pin/unpin/archive/restore, undo input validation, typed errors', async () => {
  const { ctx, host, dir } = await boot()
  try {
    await seed(host, 'create', skillV1)
    await seed(host, 'update', skillV2)
    const all = versions(host)
    const createVersion = all.find((entry) => entry.action === 'create')!.version

    const pin = dataOf<{ message: string; pending?: boolean }>(await command(ctx, 'skills.pin', { name: 'demo' }))
    assert.equal(typeof pin.message, 'string')
    assert.equal(skillsOf(host).listSummaries().find((row) => row.name === 'demo')?.pinned, true)
    await command(ctx, 'skills.unpin', { name: 'demo' })
    assert.equal(skillsOf(host).listSummaries().find((row) => row.name === 'demo')?.pinned, false)
    assert.equal(errorOf(await command(ctx, 'skills.pin', {})).code, 'BAD_REQUEST')
    assert.equal(errorOf(await command(ctx, 'skills.pin', { name: 'Bad Name' })).code, 'BAD_REQUEST')
    assert.equal(errorOf(await command(ctx, 'skills.unpin', { name: 'missing' })).code, 'SKILL_NOT_FOUND')

    // archive → archived read model null; restore → live again; restore without archive → ARCHIVE_MISSING
    const archived = dataOf<{ message: string; txId?: string }>(await command(ctx, 'skills.archive', { name: 'demo' }))
    assert.ok(typeof archived.message === 'string')
    assert.equal(skillsOf(host).read('demo'), null)
    const archivedList = dataOf<{ skills: Array<{ name: string; archived?: boolean; state?: string; description: string; archivedAt?: number | null }> }>(await query(ctx, 'history.skills'))
    const archivedRow = archivedList.skills.find((row) => row.name === 'demo')
    assert.equal(archivedRow?.archived, true)
    assert.equal(archivedRow?.state, 'archived')
    assert.equal(archivedRow?.description, 'A demo skill')
    assert.equal(typeof archivedRow?.archivedAt, 'number')
    const archivedDetail = dataOf<{ state?: string; description: string; body: { display: string }; support: unknown[]; archivedAt?: number | null }>(await query(ctx, 'skills.detail', { name: 'demo' }))
    assert.equal(archivedDetail.state, 'archived')
    assert.equal(archivedDetail.description, 'A demo skill')
    assert.ok(archivedDetail.body.display.includes('Body two.'))
    assert.equal(archivedDetail.archivedAt, archivedRow?.archivedAt)
    assert.equal(errorOf(await query(ctx, 'skills.detail', { name: 'missing' })).code, 'NOT_FOUND')
    assert.equal(errorOf(await command(ctx, 'skills.restore', { name: 'missing' })).code, 'ARCHIVE_MISSING')
    // P1 regression: the model `skill_manage delete` path writes a usage mirror state=archived.
    // A later restore must reset that mirror and `skills.detail` (live tree truth) must report active.
    await host.home.state({
      kind: 'usage.bump',
      actor: { type: 'system' },
      usage: [{ key: 'skill:demo', window: 'all', count: 0, meta: { state: 'archived', archived_at: '2026-12-16T00:00:00.000Z', created_at: '2026-12-01T00:00:00.000Z' } }],
    })
    const restored = dataOf<{ message: string; txId?: string }>(await command(ctx, 'skills.restore', { name: 'demo' }))
    assert.ok(typeof restored.txId === 'string')
    assert.ok(skillsOf(host).read('demo')?.includes('Body two.'))
    const restoredDetail = dataOf<{ state?: string; archivedAt?: number | null }>(await query(ctx, 'skills.detail', { name: 'demo' }))
    assert.equal(restoredDetail.state, 'active')
    assert.equal(restoredDetail.archivedAt, null)
    const mirror = host.home.read((reader) => reader.getUsage({ prefix: 'skill:' }).find((row) => row.key === 'skill:demo')?.meta as { state?: string; archived_at?: string | null } | undefined)
    assert.equal(mirror?.state, 'active')
    assert.equal(mirror?.archived_at, null)

    // undo: v=0 / non-integer / mutex / unknown version / missing skill
    assert.equal(errorOf(await command(ctx, 'history.undo', { name: 'demo', v: 0 })).code, 'BAD_REQUEST')
    assert.equal(errorOf(await command(ctx, 'history.undo', { name: 'demo', v: 1.5 })).code, 'BAD_REQUEST')
    assert.equal(errorOf(await command(ctx, 'history.undo', { name: 'demo', v: 1, unitId: 'u1' })).code, 'BAD_REQUEST')
    assert.equal(errorOf(await command(ctx, 'history.undo', { name: 'demo', v: 9999 })).code, 'UNDO_UNAVAILABLE')
    assert.equal(errorOf(await command(ctx, 'history.undo', { name: 'missing', v: 1 })).code, 'UNDO_UNAVAILABLE')
    const noop = dataOf<{ pending: boolean; message: string }>(await command(ctx, 'history.undo', { name: 'missing' }))
    assert.equal(noop.pending, false)
    const undo = dataOf<{ pending: boolean; txId?: string; action: string; targetVersion?: number }>(await command(ctx, 'history.undo', { name: 'demo', v: createVersion }))
    assert.equal(undo.pending, false)
    assert.equal(undo.action, 'restore')
    assert.equal(undo.targetVersion, createVersion)
    assert.ok(typeof undo.txId === 'string')
    assert.ok(skillsOf(host).read('demo')?.includes('Body one.'))
  } finally { await teardown(ctx, dir) }
})

test('G3-backed ops: SERVICE_UNAVAILABLE without services; fake services exercise merge/curator/review/maintenance routes', async () => {
  const { ctx, dir } = await boot()
  try {
    for (const [op, params, service] of [
      ['merge.view', undefined, 'evolutionMerge'], ['merge.rows', undefined, 'evolutionMerge'], ['merge.body', { id: 'p1', name: 'demo', side: 'live' }, 'evolutionMerge'],
      ['merge.history', undefined, 'evolutionMerge'], ['curator.view', undefined, 'evolutionCurator'], ['review.view', undefined, 'evolutionReview'], ['maintenance.view', undefined, 'evolutionMaintenance'],
    ] as const) {
      const envelope = await query(ctx, op, params as Record<string, unknown> | undefined)
      const error = errorOf(envelope)
      assert.equal(error.code, 'SERVICE_UNAVAILABLE', `${op}: ${JSON.stringify(error)}`)
      assert.equal(error.params?.service, service)
    }
    for (const [op, params, service] of [
      ['merge.decision', { rowId: 'p1', verb: 'approve', sessionId: 's1' }, 'evolutionMerge'], ['curator.run', {}, 'evolutionCurator'], ['curator.pause', { paused: true }, 'evolutionCurator'],
      ['curator.suppress', { name: 'demo' }, 'evolutionCurator'], ['curator.unsuppress', { name: 'demo' }, 'evolutionCurator'], ['maintenance.run', {}, 'evolutionMaintenance'],
      ['maintenance.cancel', {}, 'evolutionMaintenance'], ['maintenance.handoff', {}, 'evolutionMaintenance'],
    ] as const) {
      const error = errorOf(await command(ctx, op, params as Record<string, unknown>))
      assert.equal(error.code, 'SERVICE_UNAVAILABLE', `${op}: ${JSON.stringify(error)}`)
      assert.equal(error.params?.service, service)
    }

    // merge: thin delegation + platform validation + typed service refusals
    const decisionCalls: unknown[] = []
    ctx.services.set('evolutionMerge', {
      view: () => ({ counts: { verify: 0, pending: 1, fuse: 0, skipped: 0 }, readAt: 1 }),
      rows: (q: unknown) => ({ queue: 'pending', expiredOnly: false, counts: { pending: 1 }, rows: [{ id: 'p1', queue: 'pending', summary: 'merge demo' }], nextCursor: null, q }),
      body: (q: unknown) => ({ name: 'demo', side: 'live', text: 'HELLO', truncated: false, totalBytes: 5, q }),
      history: () => ({ items: [{ name: 'demo', kind: 'merged', reason: 'done', lastVersion: 3 }] }),
      decision: (q: { verb: string; sessionId?: string }) => { decisionCalls.push(q); if (q.verb === 'reject') return { ok: false, code: 'PROPOSAL_NOT_PENDING', message: 'not pending' }; if (q.sessionId === undefined) return { ok: false, code: 'SESSION_REQUIRED', message: 'needs session' }; return { ok: true, message: 'approved', txId: 'tx_1' } },
    })
    assert.equal(dataOf<{ counts: { pending: number } }>(await query(ctx, 'merge.view')).counts.pending, 1)
    const rows = dataOf<{ rows: Array<{ id: string }> }>(await query(ctx, 'merge.rows', { queue: 'pending', limit: 10 }))
    assert.equal(rows.rows[0]?.id, 'p1')
    assert.equal(errorOf(await query(ctx, 'merge.rows', { queue: 'bogus' })).code, 'BAD_REQUEST')
    assert.equal(errorOf(await query(ctx, 'merge.rows', { limit: 0 })).code, 'BAD_REQUEST')
    const body = dataOf<{ text: string; name: string }>(await query(ctx, 'merge.body', { id: 'p1', name: 'demo', side: 'live' }))
    assert.equal(body.text, 'HELLO')
    assert.equal(errorOf(await query(ctx, 'merge.body', { id: 'p1', name: 'demo', side: 'bogus' })).code, 'BAD_REQUEST')
    assert.equal(errorOf(await query(ctx, 'merge.body', { id: 'p1', name: 'demo' })).code, 'BAD_REQUEST')
    // g3-merge errors: body missing/unreadable (SKILL_NOT_FOUND) → NOT_FOUND; bad query field → BAD_REQUEST
    ctx.services.set('evolutionMerge', { body: () => { throw new EvolutionError('SKILL_NOT_FOUND', { skillId: 'missing', side: 'live' }) }, rows: () => { throw new EvolutionError('PLAN_INVALID', { reason: 'merge-bad-query', field: 'cursor' }) } })
    const missingBody = errorOf(await query(ctx, 'merge.body', { id: 'p1', name: 'missing', side: 'live' }))
    assert.equal(missingBody.code, 'NOT_FOUND')
    assert.equal(missingBody.params?.skillId, 'missing')
    assert.equal(missingBody.params?.reason, 'merge-body-not-found')
    const badQuery = errorOf(await query(ctx, 'merge.rows', { cursor: 'bad!' }))
    assert.equal(badQuery.code, 'BAD_REQUEST')
    assert.equal(badQuery.params?.field, 'cursor')
    ctx.services.set('evolutionMerge', { view: () => ({ counts: { verify: 0, pending: 1, fuse: 0, skipped: 0 }, readAt: 1 }), rows: (q: unknown) => ({ queue: 'pending', expiredOnly: false, counts: { pending: 1 }, rows: [{ id: 'p1', queue: 'pending', summary: 'merge demo' }], nextCursor: null, q }), body: (q: unknown) => ({ name: 'demo', side: 'live', text: 'HELLO', truncated: false, totalBytes: 5, q }), history: () => ({ items: [{ name: 'demo', kind: 'merged', reason: 'done', lastVersion: 3 }] }), decision: (q: { verb: string; sessionId?: string }) => { decisionCalls.push(q); if (q.verb === 'reject') return { ok: false, code: 'PROPOSAL_NOT_PENDING', message: 'not pending' }; if (q.sessionId === undefined) return { ok: false, code: 'SESSION_REQUIRED', message: 'needs session' }; return { ok: true, message: 'approved', txId: 'tx_1' } } })
    assert.equal(dataOf<{ items: unknown[] }>(await query(ctx, 'merge.history')).items.length, 1)
    const decided = dataOf<{ ok: boolean; message: string; txId?: string }>(await command(ctx, 'merge.decision', { rowId: 'p1', verb: 'approve', sessionId: 's1' }))
    assert.equal(decided.ok, true)
    assert.equal(decided.txId, 'tx_1')
    assert.deepEqual(decisionCalls[0], { rowId: 'p1', verb: 'approve', sessionId: 's1' })
    assert.equal(errorOf(await command(ctx, 'merge.decision', { rowId: 'p1', verb: 'approve' })).code, 'SESSION_REQUIRED')
    const notPending = errorOf(await command(ctx, 'merge.decision', { rowId: 'p1', verb: 'reject' }))
    assert.equal(notPending.code, 'PROPOSAL_NOT_PENDING')
    assert.equal(errorOf(await command(ctx, 'merge.decision', { rowId: 'p1', verb: 'bogus' })).code, 'BAD_REQUEST')
    assert.equal(errorOf(await command(ctx, 'merge.decision', { verb: 'approve' })).code, 'BAD_REQUEST')

    // curator: view + run/pause/suppress/unsuppress delegations and typed refusals
    const curatorCalls: unknown[] = []
    let curatorRunResult: { ok: boolean; message: string; code?: string } | undefined
    ctx.services.set('evolutionCurator', {
      status: () => ({ paused: false, runs: 2 }), scan: () => ({ staleCandidates: ['old'], archiveCandidates: ['dead'], wouldReactivate: [] }),
      suppressed: () => ({ names: ['x'], version: 1 }),
      run: (input: unknown) => { curatorCalls.push(input); return curatorRunResult ?? { ok: true, message: 'ran' } },
      pause: (paused: boolean) => { curatorCalls.push({ paused }); return { ok: true, message: paused ? 'paused' : 'resumed' } },
      suppress: (name: string, reason?: string) => { curatorCalls.push({ suppress: name, reason }); return name === 'bad' ? { ok: false, message: 'refused' } : { ok: true, message: 'suppressed', names: [name] } },
      unsuppress: (name: string) => ({ ok: true, message: 'unsuppressed', names: [name] }),
    })
    const curatorView = dataOf<{ status: { runs: number }; suppressed: { names: string[] } }>(await query(ctx, 'curator.view'))
    assert.equal(curatorView.status.runs, 2)
    assert.equal(curatorView.status.plan.length, 2)
    assert.deepEqual(curatorView.status.lifecycle, [{ name: 'old', state: 'stale' }, { name: 'dead', state: 'archived' }])
    assert.deepEqual(curatorView.suppressed.names, ['x'])
    assert.deepEqual(dataOf<{ message: string }>(await command(ctx, 'curator.run', {})), { ok: true, message: 'ran' })
    assert.deepEqual(curatorCalls[0], { ignoreGates: true })
    curatorRunResult = { ok: false, code: 'PLAN_INVALID', message: 'disk error' }
    const failedRun = errorOf(await command(ctx, 'curator.run', {}))
    assert.equal(failedRun.code, 'PLAN_INVALID')
    assert.equal(failedRun.params?.message, 'disk error')
    assert.equal(failedRun.params?.serviceCode, 'PLAN_INVALID')
    curatorRunResult = undefined
    assert.equal(dataOf<{ message: string }>(await command(ctx, 'curator.pause', { paused: true })).message, 'paused')
    assert.equal(errorOf(await command(ctx, 'curator.pause', {})).code, 'BAD_REQUEST')
    assert.equal(dataOf<{ message: string }>(await command(ctx, 'curator.suppress', { name: 'demo', reason: 'r' })).message, 'suppressed')
    const refused = errorOf(await command(ctx, 'curator.suppress', { name: 'bad' }))
    assert.equal(refused.code, 'BAD_REQUEST')
    assert.equal(refused.params?.message, 'refused')
    assert.equal(dataOf<{ message: string }>(await command(ctx, 'curator.unsuppress', { name: 'demo' })).message, 'unsuppressed')
    assert.equal(errorOf(await command(ctx, 'curator.suppress', {})).code, 'BAD_REQUEST')

    // review.view: feedback from the real FeedbackService + review service passthrough
    ctx.services.set('evolutionReview', { view: () => ({ findings: [{ code: 'f1' }], warnings: [] }) })
    const review = dataOf<{ feedback: unknown[]; view: { findings: unknown[] } }>(await query(ctx, 'review.view'))
    assert.deepEqual(review.feedback, [])
    assert.equal(review.view.findings.length, 1)

    // maintenance: view + run/cancel/handoff (typed NO_LIVE_SESSION / NOT_FOUND)
    const maintCalls: unknown[] = []
    let reachabilityCalls = 0
    let handoffMode: 'ok' | 'no-live' = 'ok'
    ctx.services.set('evolutionMaintenance', {
      status: () => ({ runId: 'r1', status: 'succeeded' }),
      report: () => ({ runId: 'r1', report: '# body' }),
      facts: () => ({ ok: true, detail: [], reachability: { readings: [] } }),
      reachability: () => { reachabilityCalls += 1; return { ok: true } },
      run: (input: unknown) => { maintCalls.push(input); return { ok: true, message: 'done' } },
      cancel: () => ({ ok: true, message: 'cancelled' }),
      handoff: () => handoffMode === 'ok' ? { ok: true, message: 'handoff ready', prompt: 'PROMPT', runId: 'r1' } : { ok: false, code: 'NO_LIVE_SESSION', message: 'no live session' },
    })
    const maintView = dataOf<{ status: { status: string }; report: { report: string }; facts: unknown; reachability: unknown }>(await query(ctx, 'maintenance.view'))
    assert.equal(maintView.status.status, 'succeeded')
    assert.equal(maintView.report.report, '# body')
    assert.equal(reachabilityCalls, 0, 'maintenance.view reuses facts.reachability instead of rescanning')
    assert.equal(dataOf<{ message: string }>(await command(ctx, 'maintenance.run', { mode: 'facts', timeoutMs: 500 })).message, 'done')
    assert.deepEqual(maintCalls[0], { factsOnly: true, timeoutMs: 500 })
    assert.equal(dataOf<{ message: string }>(await command(ctx, 'maintenance.run', { mode: 'run', timeoutMs: 500 })).message, 'done')
    assert.deepEqual(maintCalls[1], { timeoutMs: 500 })
    assert.equal(dataOf<{ message: string }>(await command(ctx, 'maintenance.cancel', { runId: 'r1' })).message, 'cancelled')
    assert.equal(dataOf<{ prompt: string }>(await command(ctx, 'maintenance.handoff', { runId: 'r1' })).prompt, 'PROMPT')
    handoffMode = 'no-live'
    assert.equal(errorOf(await command(ctx, 'maintenance.handoff', { runId: 'r1' })).code, 'NO_LIVE_SESSION')
    assert.equal(errorOf(await command(ctx, 'maintenance.run', { mode: 'bogus' })).code, 'BAD_REQUEST')
    assert.equal(errorOf(await command(ctx, 'maintenance.run', { mode: 'probe' })).code, 'BAD_REQUEST')
    // skillHealth.rows: one assessHealth call supplies both rows and scan (no second full rows pass)
    let assessCalls = 0
    let rowsCalls = 0
    ctx.services.set('evolutionSkillHealth', {
      rows: () => { rowsCalls += 1; return [{ name: 'second-pass', verdict: 'healthy' }] },
      assessHealth: () => { assessCalls += 1; return { rows: [{ name: 'single-pass', verdict: 'healthy' }], scan: { status: 'complete' } } },
    })
    const healthRows = dataOf<{ rows: Array<{ name: string }>; scan: { status: string } }>(await query(ctx, 'skillHealth.rows', {}))
    assert.equal(assessCalls, 1)
    assert.equal(rowsCalls, 0)
    assert.equal(healthRows.rows[0]?.name, 'single-pass')
    assert.equal(healthRows.scan.status, 'complete')
  } finally { await teardown(ctx, dir) }
})

test('version rows: opaque same-round groupKey, label enum, tag-only manual rows', async () => {
  const { ctx, host, dir } = await boot()
  try {
    const writer = new SkillWriteService(domainHost(host))
    const mk = (body: string) => `---\nname: "prov-demo"\ndescription: "provenance demo"\n---\n\n# Demo\n\n${body}\n`
    const sessionActor = { type: 'session', id: 'session-provenance' }
    const write = (action: 'create' | 'update', content: string, provenance?: { kind: 'turn'; source: 'agent-turn'; sessionId: string; turn: number }) =>
      writer.execute({
        args: { action, name: 'prov-demo', content },
        actor: sessionActor, origin: 'foreground',
        ...(provenance === undefined ? {} : { provenance }),
      })
    assert.equal((await write('create', mk('v1'), { kind: 'turn', source: 'agent-turn', sessionId: 'session-provenance', turn: 11 })).ok, true)
    assert.equal((await write('update', mk('v2'), { kind: 'turn', source: 'agent-turn', sessionId: 'session-provenance', turn: 11 })).ok, true)
    assert.equal((await write('update', mk('v3'), { kind: 'turn', source: 'agent-turn', sessionId: 'session-provenance', turn: 12 })).ok, true)
    // A user-operator write has no model round and stays tag-only.
    const manual = await writer.execute({ args: { action: 'update', name: 'prov-demo', content: mk('v4') }, actor: { type: 'user' }, origin: 'command' })
    assert.equal(manual.ok, true)
    const raw = await query(ctx, 'history.versions', { name: 'prov-demo' })
    const rows = dataOf<{ content: Array<{ v: number; provenance?: { label: string; groupKey?: string } }> }>(raw).content
    assert.equal(rows.length, 4)
    assert.deepEqual(rows[0]!.provenance, { label: 'manual' }, 'manual row is tag-only')
    // Newest model row is turn 12 (standalone visible segment); the two turn-11 rows share one opaque key.
    const modelRows = rows.filter((row) => row.provenance?.label === 'this-turn')
    assert.equal(modelRows.length, 3)
    const turn11 = modelRows.filter((row) => row.provenance?.groupKey === modelRows[2]!.provenance?.groupKey)
    assert.equal(turn11.length, 2, 'both turn-11 versions share the group key')
    assert.notEqual(modelRows[0]!.provenance?.groupKey, modelRows[2]!.provenance?.groupKey)
    for (const row of rows) {
      if (row.provenance?.groupKey !== undefined) assert.match(row.provenance.groupKey, /^g\d+$/, 'group keys are opaque, not raw turn/session ids')
    }
    const body = JSON.stringify(raw)
    assert.ok(!body.includes('session-provenance'), 'raw session id must not leak into version rows')
    assert.ok(!body.includes('turn:session-provenance'), 'raw turn group key must not leak into version rows')
  } finally { await teardown(ctx, dir) }
})

test('approval restage of a skill write keeps its original round as a tag-only restaged version', async () => {
  const entries = baseEntries()
  const approval = entries.find((entry) => entry.options.id === 'evolution-approval')!
  approval.options.config = { enabled: false }
  const { ctx, host, dir } = await boot(entries)
  try {
    const mk = (body: string) => `---\nname: demo\ndescription: restage demo\n---\n\n# Demo\n\n${body}\n`
    const seeded = await new SkillWriteService(domainHost(host)).execute({
      args: { action: 'create', name: 'demo', content: mk('body v1') },
      actor: { type: 'session', id: 'session-restage' }, origin: 'foreground',
      provenance: { kind: 'turn', source: 'agent-turn', sessionId: 'session-restage', turn: 4 },
    })
    assert.equal(seeded.ok, true)
    approval.options.config = { enabled: true, stageForeground: true }
    // Stage a model update (turn 5) while approval is on.
    const staged = await new SkillWriteService(domainHost(host)).execute({
      args: { action: 'update', name: 'demo', content: mk('body v2') },
      actor: { type: 'session', id: 'session-restage' }, origin: 'foreground',
      provenance: { kind: 'turn', source: 'agent-turn', sessionId: 'session-restage', turn: 5 },
    })
    assert.equal(staged.pending, true)
    assert.equal(typeof staged.proposalId, 'string')
    // Content moves on while the proposal waits, making it stale; operator restages and approves it.
    approval.options.config = { enabled: false }
    await seed(host, 'update', mk('body v3'))
    approval.options.config = { enabled: true, stageForeground: true }
    assert.equal(errorOf(await command(ctx, 'approval.approve', { id: staged.proposalId })).code, 'PROPOSAL_STALE')
    const restaged = dataOf<{ status: string; proposalId?: string; restagedFrom?: string }>(await command(ctx, 'approval.restage', { id: staged.proposalId }))
    assert.equal(restaged.status, 'pending')
    assert.equal(restaged.restagedFrom, staged.proposalId)
    assert.equal(typeof restaged.proposalId, 'string')
    const approved = dataOf<{ status: string; proposalId?: string }>(await command(ctx, 'approval.approve', { id: restaged.proposalId }))
    assert.equal(approved.status, 'applied')
    const rows = dataOf<{ content: Array<{ txId: string; provenance?: { label: string; groupKey?: string } }> }>(await query(ctx, 'history.versions', { name: 'demo' })).content
    const row = rows.find((entry) => entry.provenance?.label === 'restaged')
    assert.ok(row !== undefined, 'restaged version is present with its tag')
    assert.equal(row.provenance?.groupKey, undefined, 'proposal-mediated version never groups')
    const tx = host.home.read((reader) => reader.getTx(row.txId)) as Record<string, unknown> | null
    assert.equal(tx?.proposalId, restaged.proposalId)
    assert.deepEqual(tx?.editRound, { kind: 'turn', source: 'agent-turn', sessionId: 'session-restage', turn: 5, appliedVia: 'restage' })
  } finally { await teardown(ctx, dir) }
})

test('history.diff change preview: missing old content, throwing port, first version and validation order (stubbed deps)', async () => {
  const fm = (body: string): string => `---\nname: demo\ndescription: "demo"\n---\n\n${body}\n`
  const texts: Record<string, string | null> = { h1: fm('Body one.'), h2: fm('Body two.'), h3: fm('Body three.') }
  const entries = [3, 2, 1].map((version) => ({ version, txId: `t${version}`, unit: 'u', runId: null, at: version, action: version === 1 ? 'create' : 'update', path: 'skills/demo/SKILL.md', hash: `h${version}`, chars: 10, undoable: true }))
  let versionsCalls = 0; let previewCalls = 0; let throwPreview = false
  const history = {
    versions: () => { versionsCalls += 1; return entries },
    changePreview: (oldRaw: string | null, newRaw: string) => {
      previewCalls += 1
      if (throwPreview) throw new Error('preview exploded')
      void newRaw
      return oldRaw === null
        ? { status: 'fallback' as const, reason: 'missing' as const }
        : { status: 'ready' as const, changes: [], totalChanges: 0, metaChanges: [], metaOtherChanged: false, metaTruncated: false, metaDiffHidden: false, metaUnavailable: false, reordered: false, bodyChanged: true, truncated: false }
    },
  }
  const deps = {
    history,
    home: { read: (fn: (reader: { getContent: (hash: string) => { text: string } | undefined }) => unknown) => fn({ getContent: (hash: string) => { const text = texts[hash]; return text === undefined || text === null ? undefined : { text } } }) },
    text: { count: (t: string) => [...t].length, truncate: (t: string, max: number) => [...t].slice(0, max).join(''), displayBody: (t: string) => t },
  } as never
  const reset = (): void => { versionsCalls = 0; previewCalls = 0 }
  // Older content unreadable (hash -> missing): base diff treats it as insertion and the preview reports missing.
  texts.h2 = null; reset()
  const missing = await runQueryOp('history.diff', { name: 'demo', v: 3, includeChanges: true }, deps)
  assert.equal(missing.ok, true)
  if (missing.ok) {
    const data = missing.data as { changes?: { status: string; reason?: string }; against?: number; linesAdded: number }
    assert.deepEqual(data.changes, { status: 'fallback', reason: 'missing' })
    assert.equal(data.against, 2); assert.ok(data.linesAdded > 0)
  }
  texts.h2 = fm('Body two.')
  // A throwing port is contained by the route: preview falls back with reason `error`, the request still succeeds.
  throwPreview = true; reset()
  const errored = await runQueryOp('history.diff', { name: 'demo', v: 3, includeChanges: true }, deps)
  assert.equal(errored.ok, true)
  if (errored.ok) assert.deepEqual((errored.data as { changes?: unknown }).changes, { status: 'fallback', reason: 'error' })
  assert.equal(previewCalls, 1); throwPreview = false
  // First version never calls the preview and never emits `changes`, even with includeChanges: true.
  reset()
  const first = await runQueryOp('history.diff', { name: 'demo', v: 1, includeChanges: true }, deps)
  assert.equal(first.ok, true); assert.equal(previewCalls, 0)
  if (first.ok) assert.equal(Object.hasOwn(first.data as object, 'changes'), false)
  // Validation order: reqName/v -> includeChanges -> against/versions. Non-boolean is rejected before reading versions.
  for (const [params, field] of [
    [{ name: 'demo', v: 3, includeChanges: 'true' }, 'includeChanges'],
    [{ name: 'demo', v: 3, includeChanges: 1 }, 'includeChanges'],
    [{ name: 'demo', v: 3, against: 'x', includeChanges: 1 }, 'includeChanges'],
    [{ name: 'demo', includeChanges: 1 }, 'v'],
    [{ name: 'demo', v: 'x', includeChanges: 1 }, 'v'],
    [{ name: 'demo', v: 1, includeChanges: 1 }, 'includeChanges'],
  ] as Array<[Record<string, unknown>, string]>) {
    reset()
    const out = await runQueryOp('history.diff', params, deps)
    assert.equal(out.ok, false, JSON.stringify(params))
    if (!out.ok) { assert.equal(out.error.code, 'BAD_REQUEST'); assert.equal((out.error.params as { field?: string } | undefined)?.field, field) }
    assert.equal(versionsCalls, 0); assert.equal(previewCalls, 0)
  }
})
