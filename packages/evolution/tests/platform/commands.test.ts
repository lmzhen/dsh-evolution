/**
 * G3 commands: `/evolution` (29 declarations + parse + text), `/graph`, `/skill-domain`, through the real
 * runtime row (HomeKernel + G1b services) and a fake Cordis context (commands/connection registries).
 * No real host, no real home: OS temp only. Tests assert codes/params/behavior, never wording.
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { MemoryService } from '../../src/domain/memory/memory-service.ts'
import { HistoryService } from '../../src/domain/history.ts'
import { SkillService } from '../../src/domain/skills/skill-service.ts'
import { SkillWriteService } from '../../src/domain/skills/skill-write-service.ts'
import { domainHost } from '../../src/rows/row-kit.ts'
import { apply, type RuntimeHostWithServices } from '../../src/rows/runtime.ts'
import { EVOLUTION_COMMAND_IDS, parseEvolutionLine, registerCommands, renderHelp, renderHint, type CommandResultLike } from '../../src/platform/commands.ts'

const T0 = 1_700_000_000_000
const ROOT = join(tmpdir(), 'evolution-g3-commands')

test('F12 command registration rolls back the first owner when the second registration fails', () => {
  const ctx = new FakeCtx([{ options: { id: 'skills', config: {} } }], join(tmpdir(), 'f12-commands'))
  let calls = 0
  ctx.get = ((name: string) => {
    if (name !== 'commands') return undefined
    return { register: (def: CmdDef) => {
      calls += 1
      if (calls === 2) throw new Error('second registration failed')
      ctx.commands.set(def.name, def)
      return () => { ctx.commands.delete(def.name) }
    } }
  }) as FakeCtx['get']
  const deps = { graph: {}, config: { get: () => undefined }, commands: [], routes: [] }
  assert.throws(() => registerCommands(ctx, deps as never), /second registration failed/)
  assert.equal(ctx.commands.size, 0)
  assert.deepEqual(deps.commands, [])
})

interface Entry { options: { id: string; config?: Record<string, unknown> } }
interface CmdDef { name: string; description: string; input?: { hint: string }; handler: (inv: { rawInput?: string; agent?: unknown; signal?: AbortSignal }) => Promise<CommandResultLike> }
interface RouteDef { path: string; methods: readonly string[]; requestBody: string; fetch: (request: Request) => Promise<Response> }

class FakeCtx {
  readonly provided = new Map<string, unknown>()
  readonly services = new Map<string, unknown>()
  readonly commands = new Map<string, CmdDef>()
  readonly routes = new Map<string, RouteDef>()
  readonly disposers: Array<() => void | Promise<void>> = []
  readonly entries: Entry[]
  readonly dshHome: string
  constructor(entries: Entry[], dshHome: string) { this.entries = entries; this.dshHome = dshHome }
  get(name: string): unknown {
    if (name === 'configEditor') return { entries: () => this.entries }
    if (name === 'profileContext') return { home: this.dshHome }
    if (name === 'commands') return { register: (def: CmdDef) => { this.commands.set(def.name, def); return () => { this.commands.delete(def.name) } } }
    if (name === 'connection') return { fetch: { register: (route: RouteDef) => { this.routes.set(route.path, route); return () => { this.routes.delete(route.path) } } } }
    if (this.provided.has(name)) return this.provided.get(name)
    return this.services.get(name)
  }
  provide(name: string, value: unknown): void { this.provided.set(name, value) }
  on(_name: string, _listener: unknown, _options?: unknown): () => void { return () => {} }
  inject(deps: string[], callback: (scope: FakeCtx) => void): void {
    if (deps.every((name) => this.get(name) !== undefined)) callback(this)
  }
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
  async dispose(): Promise<void> {
    for (const dispose of this.disposers.reverse()) await dispose()
    this.disposers.length = 0
  }
}

const baseEntries = (): Entry[] => [{ options: { id: 'skills', config: {} } }, { options: { id: 'memory', config: {} } }, { options: { id: 'review', config: { reviewEnabled: false } } }, { options: { id: 'evolution-approval', config: { enabled: false, stageForeground: true } } }]

async function boot(entries: Entry[] = baseEntries()): Promise<{ ctx: FakeCtx; host: RuntimeHostWithServices; dir: string }> {
  mkdirSync(ROOT, { recursive: true })
  const dir = mkdtempSync(join(ROOT, 'cmd-'))
  const dshHome = join(dir, 'dsh')
  mkdirSync(dshHome, { recursive: true })
  const ctx = new FakeCtx(entries, dshHome)
  await apply(ctx as unknown as Parameters<typeof apply>[0])
  const host = ctx.provided.get('evolution') as RuntimeHostWithServices
  assert.ok(host !== undefined, 'runtime must provide the evolution host')
  return { ctx, host, dir }
}
async function teardown(ctx: FakeCtx, dir: string): Promise<void> {
  await ctx.dispose()
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }) } catch { /* Windows handle lag */ }
}
async function ev(ctx: FakeCtx, line: string, agent?: unknown): Promise<CommandResultLike> {
  const def = ctx.commands.get('evolution')
  assert.ok(def !== undefined, '/evolution must be registered')
  return def.handler({ rawInput: ` ${line}`, ...(agent === undefined ? {} : { agent }) })
}
async function graphCmd(ctx: FakeCtx, line: string, agent?: unknown): Promise<CommandResultLike> {
  const def = ctx.commands.get('graph')
  assert.ok(def !== undefined, '/graph must be registered')
  return def.handler({ rawInput: line, ...(agent === undefined ? {} : { agent }) })
}
function codeOf(result: CommandResultLike): string | undefined {
  return /^\[([A-Z_]+)\]/.exec(result.text)?.[1]
}
function jsonOf(result: CommandResultLike): Record<string, unknown> {
  assert.equal(result.kind, 'success', `expected success, got: ${result.text}`)
  return JSON.parse(result.text) as Record<string, unknown>
}
const skillV1 = '---\nname: demo\ndescription: A demo skill\n---\n\n# Demo\n\nBody one.\n'
const skillV2 = '---\nname: demo\ndescription: A demo skill\n---\n\n# Demo\n\nBody two.\n'

/** Seed a skill through the real G1b write service on the runtime's kernel (approval off). */
async function seed(host: RuntimeHostWithServices, action: 'create' | 'update', name: string, content: string): Promise<void> {
  const write = new SkillWriteService(domainHost(host))
  const result = await write.execute({ args: { action, name, content }, actor: { type: 'user' }, origin: 'command' })
  assert.equal(result.ok, true)
}
const skillsOf = (host: RuntimeHostWithServices): SkillService => new SkillService(domainHost(host))

test('command table: 25 ids in help order after DCR-12 retirements, parse failures, flags/arity, merge forwards raw syntax', async () => {
  assert.equal(EVOLUTION_COMMAND_IDS.length, 25)
  assert.deepEqual(EVOLUTION_COMMAND_IDS, [
    'merge', 'pending', 'approve', 'reject', 'doctor', 'curator', 'mutations',
    'skill.restore', 'skill.history', 'skill.undo', 'skill.pin', 'skill.unpin', 'skills.health', 'skills.refresh',
    'learn', 'review', 'maintain', 'maintain.status', 'maintain.report', 'maintain.handoff', 'maintain.cancel', 'params',
    'offload', 'condense', 'replay',
  ])
  const hint = renderHint()
  for (const usage of ['merge <subcommand> [<args>]', 'pending [--detail]', 'doctor [--json]', 'params [--group <name>] [--json]', 'replay']) assert.ok(hint.includes(usage), `hint must include ${usage}`)
  const help = renderHelp()
  for (const usage of ['merge <subcommand> [<args>]', 'pending [--detail]', 'skill undo <name> [--to v<N>] [--unit <id>]', 'params [--group <name>] [--json]', 'replay']) assert.ok(help.includes(usage), `help must list ${usage}`)

  assert.equal(parseEvolutionLine('').def, undefined)
  assert.equal(parseEvolutionLine('bogus').failure?.kind, 'unknown-subcommand')
  const pending = parseEvolutionLine('pending --detail')
  assert.equal(pending.def?.id, 'pending')
  assert.equal(pending.flags.get('detail'), true)
  const maintain = parseEvolutionLine('maintain status abc')
  assert.equal(maintain.def?.id, 'maintain.status')
  assert.deepEqual(maintain.args, ['abc'])
  assert.equal(parseEvolutionLine('maintain status a b').failure?.kind, 'unknown-subcommand')
  assert.equal(parseEvolutionLine('doctor --bogus').failure?.kind, 'unknown-flag')
  const inline = parseEvolutionLine('doctor --json=true')
  assert.equal(inline.failure?.kind, 'unknown-flag')
  assert.equal(inline.failure?.flag, 'json=true')
  const missing = parseEvolutionLine('params --group')
  assert.equal(missing.failure?.kind, 'missing-value')
  assert.equal(missing.failure?.flag, 'group')
  assert.equal(parseEvolutionLine('approve').failure?.kind, 'unknown-subcommand')
  const undo = parseEvolutionLine('skill undo demo --to v2 --unit u-1')
  assert.equal(undo.def?.id, 'skill.undo')
  assert.deepEqual(undo.args, ['demo'])
  assert.equal(undo.flags.get('to'), 'v2')
  assert.equal(undo.flags.get('unit'), 'u-1')
  const merge = parseEvolutionLine('merge pair a b --force')
  assert.equal(merge.def?.id, 'merge')
  assert.deepEqual(merge.args, ['pair', 'a', 'b'])
  assert.equal(merge.flags.get('force'), true)
  assert.equal(parseEvolutionLine('migrate state --dry-run --to v2').failure?.kind, 'unknown-subcommand')
  assert.equal(parseEvolutionLine('skill pin').def?.id, 'skill.pin')
})

test('runtime registration: evolution + graph by default, skill-domain only in mode on; dispose closes home', async () => {
  const { ctx, host, dir } = await boot()
  try {
    assert.deepEqual([...ctx.commands.keys()].sort(), ['evolution', 'graph'])
    assert.equal(ctx.commands.get('evolution')?.input?.hint, renderHint())
    assert.equal(ctx.routes.size, 2, 'both exact routes are registered')
    const help = await ev(ctx, '')
    assert.equal(help.kind, 'success')
    assert.ok(help.text.includes('共 25 项'))
    const unknown = await ev(ctx, 'bogus')
    assert.equal(unknown.kind, 'error')
    assert.equal(codeOf(unknown), 'BAD_REQUEST')
    assert.ok(unknown.text.includes('"reason":"unknown-subcommand"'))
    const badFlag = await ev(ctx, 'doctor --nope')
    assert.equal(codeOf(badFlag), 'BAD_REQUEST')
    assert.ok(badFlag.text.includes('"reason":"unknown-flag"'))
    const missingValue = await ev(ctx, 'params --group')
    assert.equal(codeOf(missingValue), 'BAD_REQUEST')
    assert.ok(missingValue.text.includes('"reason":"missing-value"'))
    const max = await ev(ctx, 'pending --detail')
    assert.equal(max.kind, 'success')
    // dispose order: routes/commands unregistered, home closed
    await ctx.dispose()
    assert.equal(ctx.commands.size, 0)
    assert.equal(ctx.routes.size, 0)
    assert.throws(() => host.home.revision(), (error: { code?: string }) => error.code === 'HOME_CLOSED')
  } finally { await teardown(ctx, dir) }
})

test('params: 99 catalog rows, live ConfigPort values, --group/--json/unknown group', async () => {
  const entries = baseEntries()
  entries.push({ options: { id: 'curator', config: { autoStart: false } } })
  const { ctx, dir } = await boot(entries)
  try {
    const json = jsonOf(await ev(ctx, 'params --json'))
    const params = json.params as Array<Record<string, unknown>>
    assert.equal(params.length, 99, 'PARAM_CATALOG covers the 99 C2 registry rows')
    const aliases = params.map((row) => row.alias).filter((alias): alias is string => typeof alias === 'string')
    assert.equal(new Set(aliases).size, aliases.length, 'legacy alias ids are unique')
    const approvalRow = params.find((row) => row.id === 'evolution-approval.enabled')
    assert.equal(approvalRow?.tier, 'E3')
    assert.equal(approvalRow?.applies, 'live')
    assert.equal(approvalRow?.source, 'row')
    assert.equal(approvalRow?.value, false)
    const defaultRow = params.find((row) => row.id === 'merge.mergeApproval')
    assert.equal(defaultRow?.source, 'default')
    assert.equal(defaultRow?.value, undefined)
    const curatorRow = params.find((row) => row.id === 'curator.autoStart')
    assert.equal(curatorRow?.source, 'row')
    assert.equal(curatorRow?.value, false)
    assert.equal(curatorRow?.owner, 'curator')
    const removed = params.find((row) => row.id === 'evolution-review.skillsRoot')
    assert.equal(removed?.source, 'unregistered')
    assert.equal(removed?.owner, 'removed')
    const installer = params.find((row) => row.id === 'install.mode')
    assert.equal(installer?.owner, 'installer')
    assert.equal(params.filter((row) => row.applies === 'restart').length, 2)
    const text = await ev(ctx, 'params')
    assert.equal(text.kind, 'success')
    assert.ok(text.text.includes('共 99 项参数'))
    const review = jsonOf(await ev(ctx, 'params --group review --json')).params as Array<Record<string, unknown>>
    assert.ok(review.length > 0 && review.length < 99)
    assert.ok(review.every((row) => row.group === 'review'))
    const unknown = await ev(ctx, 'params --group nope')
    assert.equal(unknown.kind, 'error')
    assert.equal(codeOf(unknown), 'UNKNOWN_GROUP')
    assert.ok(unknown.text.includes('"group":"nope"'))
  } finally { await teardown(ctx, dir) }
})

test('doctor: text and --json share one DiagnosticsView (facts/runtime keys, services, commands, routes)', async () => {
  const { ctx, host, dir } = await boot()
  try {
    const report = jsonOf(await ev(ctx, 'doctor --json')) as { view: { schemaVersion: number; facts: Array<{ key: string; status: string }>; runtime: Array<{ key: string; status: string }> }; home: Record<string, unknown>; services: Record<string, string>; diagnostics: unknown[] }
    assert.equal(report.view.schemaVersion, 2)
    assert.deepEqual(report.view.facts.map((fact) => fact.key), ['home', 'dirty', 'migration', 'lock', 'capabilities', 'services'])
    assert.deepEqual(report.view.runtime.map((fact) => fact.key), ['rows', 'commands', 'routes', 'services', 'diagnostics', 'host'])
    const lock = report.view.facts.find((fact) => fact.key === 'lock')
    assert.equal(lock?.status, 'unknown')
    const hostFact = report.view.runtime.find((fact) => fact.key === 'host')
    assert.equal(hostFact?.status, 'unknown')
    const commands = report.view.runtime.find((fact) => fact.key === 'commands')
    assert.ok(commands?.status === 'ok' && String((commands as { detail?: string }).detail).includes('evolution'))
    assert.equal(report.home.homeDir, host.paths.homeDir)
    assert.equal(report.home.skillsRoot, host.paths.skillsRoot)
    assert.equal(report.home.memoryRoot, host.paths.memoryRoot)
    assert.equal(typeof report.home.revision, 'number')
    assert.equal(report.services.evolution, 'available')
    assert.equal(report.services.evolutionCurator, 'absent')
    assert.ok(Array.isArray(report.diagnostics))
    const text = await ev(ctx, 'doctor')
    assert.equal(text.kind, 'success')
    assert.ok(text.text.includes('Doctor @'))
    assert.ok(text.text.includes('[ok] home'))
    assert.ok(text.text.includes('services:'))
  } finally { await teardown(ctx, dir) }
})

test('real G1b paths: skill history/undo/pin/unpin/restore, skills refresh, replay, skills health', async () => {
  const { ctx, host, dir } = await boot()
  try {
    await seed(host, 'create', 'demo', skillV1)
    await seed(host, 'update', 'demo', skillV2)
    const history = await ev(ctx, 'skill history demo')
    assert.equal(history.kind, 'success')
    assert.ok(history.text.includes('内容 2 条'))
    assert.ok(history.text.includes('update(update)') && history.text.includes('create(create)'), history.text)
    const missing = await ev(ctx, 'skill history missing')
    assert.equal(codeOf(missing), 'NOT_FOUND')

    // undo --to 1 restores v1 content (approval off → applied directly)
    const undo = await ev(ctx, 'skill undo demo --to v1')
    assert.equal(undo.kind, 'success')
    assert.ok(skillsOf(host).read('demo')?.includes('Body one.'))
    assert.equal((new HistoryService(host.home).versions({ skillId: 'demo' }) ?? []).some((entry) => entry.action === 'restore'), true)
    // --to accepts both vN and N; the update version (v2 = its global revision) brings back Body two
    const undo2 = await ev(ctx, 'skill undo demo --to v2')
    assert.equal(undo2.kind, 'success', undo2.text)
    assert.ok(skillsOf(host).read('demo')?.includes('Body two.'), `undo2=${undo2.text} read=${skillsOf(host).read('demo')}`)
    // typed syntax validation (CM-16): non-positive / malformed / mutex
    const badVersion = await ev(ctx, 'skill undo demo --to 0')
    assert.equal(codeOf(badVersion), 'BAD_REQUEST')
    assert.ok(badVersion.text.includes('"version-format"'))
    const mutex = await ev(ctx, 'skill undo demo --to v1 --unit u1')
    assert.equal(codeOf(mutex), 'BAD_REQUEST')
    assert.ok(mutex.text.includes('to-unit-mutex'))
    // no --to / --unit: old semantics restore the latest undoable version (undoing the last restore)
    const noVersion = await ev(ctx, 'skill undo demo')
    assert.equal(noVersion.kind, 'success', noVersion.text)
    assert.ok(skillsOf(host).read('demo')?.includes('Body one.'), 'no-arg undo goes to the previous version')
    const backToTwo = await ev(ctx, 'skill undo demo --to v2')
    assert.equal(backToTwo.kind, 'success', backToTwo.text)
    assert.ok(skillsOf(host).read('demo')?.includes('Body two.'))

    // pin/unpin: direct (NO_APPROVAL kinds), marker state changes
    const pin = await ev(ctx, 'skill pin demo')
    assert.equal(pin.kind, 'success', pin.text)
    assert.equal(skillsOf(host).listSummaries().find((row) => row.name === 'demo')?.pinned, true)
    const unpin = await ev(ctx, 'skill unpin demo')
    assert.equal(unpin.kind, 'success', unpin.text)
    assert.equal(skillsOf(host).listSummaries().find((row) => row.name === 'demo')?.pinned, false)
    assert.equal(codeOf(await ev(ctx, 'skill pin')), 'BAD_REQUEST', 'missing name is a usage error')
    assert.equal(codeOf(await ev(ctx, 'skill pin Bad Name')), 'BAD_REQUEST')

    // restore from archive: no archive → ARCHIVE_MISSING; after archive → live again
    assert.equal(codeOf(await ev(ctx, 'skill restore demo')), 'ARCHIVE_MISSING')
    const write = new SkillWriteService(domainHost(host))
    const archived = await write.execute({ args: { action: 'delete', name: 'demo', summary: 'archive demo' }, actor: { type: 'user' }, origin: 'command' })
    assert.equal(archived.ok, true, JSON.stringify(archived))
    assert.equal(skillsOf(host).read('demo'), null)
    const restored = await ev(ctx, 'skill restore demo')
    assert.equal(restored.kind, 'success', restored.text)
    assert.ok(skillsOf(host).read('demo')?.includes('Body two.'), `restored=${restored.text} read=${skillsOf(host).read('demo')} archived=${JSON.stringify(archived)}`)

    // skills refresh: external edit of the materialized SKILL.md is imported (syncExternal scope all)
    const before = host.home.revision()
    const file = join(host.paths.skillsRoot, 'demo', 'SKILL.md')
    writeFileSync(file, `${skillsOf(host).read('demo') ?? ''}\nExternal addition.\n`, 'utf8')
    const refresh = await ev(ctx, 'skills refresh')
    assert.equal(refresh.kind, 'success', refresh.text)
    assert.ok(refresh.text.includes('imported=1'), refresh.text)
    assert.ok(host.home.revision() > before)
    assert.ok(skillsOf(host).read('demo')?.includes('External addition.'))
    const originalSync = host.home.syncExternal
    host.home.syncExternal = async () => ({ imported: [], deleted: [], repaired: [], issues: [], skipped: [], busy: true, rev: host.home.revision() })
    const busy = await ev(ctx, 'skills refresh')
    assert.equal(busy.kind, 'error')
    assert.ok(busy.text.includes('HOME_BUSY'), busy.text)
    host.home.syncExternal = originalSync

    // skills health: real HealthService rows + the no-usage banner
    const health = await ev(ctx, 'skills health')
    assert.equal(health.kind, 'success', health.text)
    assert.ok(health.text.includes('healthy='))
    assert.ok(health.text.includes('view_count=0'))

    // replay: 0 plans → the DCR-G1b-17 report (not a fabricated winner)
    const replay = await ev(ctx, 'replay')
    assert.equal(replay.kind, 'success', replay.text)
    assert.ok(replay.text.length > 0, `replay text: ${replay.text}`)
    assert.ok(!replay.text.includes('undefined'), replay.text)

    // DCR-12: migrate state is retired from the command surface
    const migrated = await ev(ctx, 'migrate state --dry-run')
    assert.equal(codeOf(migrated), 'BAD_REQUEST')
    assert.ok(migrated.text.includes('unknown-subcommand'))
  } finally { await teardown(ctx, dir) }
})

test('approval commands: pending/approve/reject + staged undo/restore + TTL expiry', async () => {
  const entries = baseEntries()
  const approval = entries.find((entry) => entry.options.id === 'evolution-approval')!
  const { ctx, host, dir } = await boot(entries)
  try {
    // stage a write with approval OFF, then flip approval on live (ConfigPort is live)
    await seed(host, 'create', 'demo', skillV1)
    await seed(host, 'update', 'demo', skillV2)
    approval.options.config = { enabled: true, stageForeground: true }
    const staged = await ev(ctx, 'skill undo demo --to v1')
    assert.equal(staged.kind, 'success', staged.text)
    assert.ok(skillsOf(host).read('demo')?.includes('Body two.'), 'approval on: nothing applied yet')
    const pending = await ev(ctx, 'pending')
    assert.equal(pending.kind, 'success')
    assert.ok(pending.text.includes('共 1 条'), pending.text)
    const pendingId = /^(\S+)\t/m.exec(pending.text)?.[1]
    assert.ok(pendingId !== undefined && pendingId.length > 0)
    const detail = await ev(ctx, 'pending --detail')
    assert.ok(detail.text.includes('title=') && detail.text.includes('applicable=true'))
    // approve applies the staged restore and observes the proposal's model actor path
    const approved = await ev(ctx, `approve ${pendingId}`)
    assert.equal(approved.kind, 'success', approved.text)
    assert.ok(skillsOf(host).read('demo')?.includes('Body one.'))
    const afterApprove = await ev(ctx, 'pending')
    assert.ok(afterApprove.text.includes('当前没有待批准的提案'))

    // reject path: stage again, reject, content stays
    approval.options.config = { enabled: true, stageForeground: true }
    await seedUpdateDirect(host, 'demo', skillV2)
    const staged2 = await ev(ctx, 'skill undo demo --to v1')
    assert.equal(staged2.kind, 'success', staged2.text)
    const pending2 = await ev(ctx, 'pending')
    const id2 = /^(\S+)\t/m.exec(pending2.text)?.[1]
    assert.ok(id2 !== undefined)
    const rejected = await ev(ctx, `reject ${id2}`)
    assert.equal(rejected.kind, 'success', rejected.text)
    assert.ok(skillsOf(host).read('demo')?.includes('Body two.'))
    assert.equal(codeOf(await ev(ctx, `reject ${id2}`)), undefined, 'repeat reject returns the terminal row (idempotent)')

    // DCR-12: release command retired from the surface
    const release = await ev(ctx, `release ${id2}`)
    assert.equal(codeOf(release), 'BAD_REQUEST')
    assert.ok(release.text.includes('unknown-subcommand'))
    const unknown = await ev(ctx, 'approve prop_missing')
    assert.equal(codeOf(unknown), 'PROPOSAL_NOT_FOUND')

    // TTL expiry: expired row is hidden from the pending view (query never writes), approve fails typed
    approval.options.config = { enabled: true, stageForeground: true, pendingTtlMs: 1 }
    const staged3 = await ev(ctx, 'skill undo demo --to v1')
    assert.equal(staged3.kind, 'success', staged3.text)
    await new Promise((resolve) => setTimeout(resolve, 10))
    const expiredPending = await ev(ctx, 'pending')
    assert.equal(expiredPending.text.includes('当前没有待批准的提案'), true)
    const expiredId = host.home.read((reader) => reader.listProposals({ status: 'pending', limit: 500 })[0]?.proposalId)
    assert.ok(expiredId !== undefined)
    const approveExpired = await ev(ctx, `approve ${expiredId}`)
    assert.equal(codeOf(approveExpired), 'PROPOSAL_EXPIRED', approveExpired.text)
    assert.equal((await ev(ctx, 'pending')).text.includes('当前没有待批准的提案'), true)

    // approval off runtime: pending is empty, approve unknown is typed
    approval.options.config = { enabled: false, stageForeground: true }
    assert.equal((await ev(ctx, 'pending')).text.includes('当前没有待批准的提案'), true)
  } finally { await teardown(ctx, dir) }
})
/** Direct G1b update (bypasses the approval gate): used to build history while approval is enabled. */
async function seedUpdateDirect(host: RuntimeHostWithServices, name: string, content: string): Promise<void> {
  const write = new SkillWriteService(domainHost(host))
  // approval enabled → update stages; apply it through the pending queue is not what these tests need,
  // so seed the content version through a low-level home.apply of the built plan.
  const built = write.planUpdate({ actor: { type: 'user' }, origin: 'command', name, content } as never)
  const plan = (built as { plan?: { policy?: Record<string, unknown> } }).plan
  assert.ok(plan !== undefined, 'planUpdate must build a plan')
  plan.policy = { ...(plan.policy ?? {}), requiresApproval: false }
  await host.home.apply(plan as never)
}

test('G3-backed commands: typed SERVICE_UNAVAILABLE without services; fake services drive curator/maintenance/merge', async () => {
  const { ctx, host, dir } = await boot()
  try {
    for (const line of ['curator status', 'mutations', 'maintain', 'maintain status', 'merge scan']) {
      const result = await ev(ctx, line)
      assert.equal(result.kind, 'error', `${line} must fail without its G3 service`)
      assert.equal(codeOf(result), 'SERVICE_UNAVAILABLE', `${line}: ${result.text}`)
    }
    assert.ok((await ev(ctx, 'curator status')).text.includes('"service":"evolutionCurator"'))
    assert.ok((await ev(ctx, 'maintain')).text.includes('"service":"evolutionMaintenance"'))
    assert.ok((await ev(ctx, 'merge scan')).text.includes('"service":"evolutionMerge"'))

    const curatorCalls: unknown[] = []
    const curatorRecoveryCalls: unknown[] = []
    let curatorFailure: { ok: false; code?: string; message: string } | undefined
    ctx.services.set('evolutionCurator', {
      run: (input: unknown) => { curatorCalls.push(input); return curatorFailure ?? { ok: true, message: 'curator ran' } },
      pause: (paused: boolean) => ({ ok: true, state: paused ? 'paused' : 'running' }),
      status: () => ({ paused: false, runs: 3 }),
      report: (runId?: string) => (runId === undefined ? null : { runId, report: '# report' }),
      scope: () => ({ scope: { managed: 2 } }),
      restore: (skillId: string, opts: unknown) => { curatorRecoveryCalls.push({ verb: 'restore', skillId, opts }); return curatorFailure ?? { ok: true, archived: [skillId] } },
      consolidate: (target: string, sources: readonly string[], opts: unknown) => { curatorRecoveryCalls.push({ verb: 'consolidate', target, sources, opts }); return curatorFailure ?? { ok: true, message: `consolidated to ${target}`, archived: [...sources] } },
      mutations: () => [{ at: T0, skillId: 'demo', action: 'update', summary: 'edited' }],
    })
    assert.equal((await ev(ctx, 'curator run')).text, 'curator ran')
    assert.deepEqual(curatorCalls[0], { ignoreGates: true })
    assert.ok((await ev(ctx, 'curator pause')).text.includes('"paused"'))
    assert.ok((await ev(ctx, 'curator resume')).text.includes('"running"'))
    assert.ok((await ev(ctx, 'curator status')).text.includes('"runs": 3'))
    assert.equal((await ev(ctx, 'curator report r1')).text, '# report')
    assert.ok((await ev(ctx, 'curator report')).text.includes('（无）'))
    assert.ok((await ev(ctx, 'curator scope')).text.includes('"managed": 2'))
    assert.ok((await ev(ctx, 'curator restore demo')).text.includes('demo'))
    assert.ok((await ev(ctx, 'curator consolidate umbrella src-a src-b')).text.includes('umbrella'))
    assert.equal(curatorRecoveryCalls.length, 2)
    assert.equal(codeOf(await ev(ctx, 'curator restore')), 'BAD_REQUEST')
    assert.equal(codeOf(await ev(ctx, 'curator consolidate umbrella')), 'BAD_REQUEST')
    assert.equal(codeOf(await ev(ctx, 'curator bogus')), 'BAD_REQUEST')
    curatorFailure = { ok: false, code: 'PLAN_INVALID', message: 'disk error' }
    const failedRun = await ev(ctx, 'curator run')
    assert.equal(failedRun.kind, 'error')
    assert.equal(codeOf(failedRun), 'PLAN_INVALID')
    assert.ok(failedRun.text.includes('disk error'))
    curatorFailure = { ok: false, code: 'PROTECTED', message: 'protected target' }
    const failedRestore = await ev(ctx, 'curator restore demo')
    assert.equal(failedRestore.kind, 'error')
    assert.equal(codeOf(failedRestore), 'PROTECTED')
    assert.ok(failedRestore.text.includes('protected target'))
    curatorFailure = { ok: false, code: 'SKILL_INVALID', message: 'bad name' }
    const failedConsolidate = await ev(ctx, 'curator consolidate umbrella src-a')
    assert.equal(failedConsolidate.kind, 'error')
    assert.equal(codeOf(failedConsolidate), 'SKILL_INVALID')
    curatorFailure = undefined
    const mutations = await ev(ctx, 'mutations')
    assert.ok(mutations.text.includes('demo') && mutations.text.includes('update'))

    const maintCalls: unknown[] = []
    ctx.services.set('evolutionMaintenance', {
      run: (input: unknown) => { maintCalls.push(input); return { ok: true, message: 'maintenance done', report: '# full report' } },
      facts: () => ({ ok: true, detail: [] }),
      status: (runId?: string) => (runId === undefined ? null : { runId, status: 'succeeded' }),
      report: (runId?: string) => ({ runId: runId ?? 'latest', report: '# report body' }),
      handoff: () => ({ ok: true, runId: 'r1', prompt: 'HANDOFF PROMPT' }),
      cancel: () => ({ ok: true, message: 'cancelled' }),
    })
    assert.equal((await ev(ctx, 'maintain')).text, 'maintenance done')
    assert.deepEqual(maintCalls[0], {})
    await ev(ctx, 'maintain --facts')
    assert.deepEqual(maintCalls[1], { factsOnly: true })
    await ev(ctx, 'maintain --timeout=5000')
    assert.deepEqual(maintCalls[2], { timeoutMs: 5000 })
    assert.equal(codeOf(await ev(ctx, 'maintain --timeout=abc')), 'BAD_REQUEST')
    assert.equal(codeOf(await ev(ctx, 'maintain foo')), 'BAD_REQUEST')
    assert.ok((await ev(ctx, 'maintain status')).text.includes('没有维护运行记录'))
    assert.ok((await ev(ctx, 'maintain status r1')).text.includes('"runId": "r1"'))
    assert.equal((await ev(ctx, 'maintain report')).text, '# report body')
    assert.equal((await ev(ctx, 'maintain handoff')).text, 'HANDOFF PROMPT')
    assert.equal((await ev(ctx, 'maintain cancel')).text, 'cancelled')

    const mergeCalls: Array<{ raw: string; opts: Record<string, unknown> }> = []
    ctx.services.set('evolutionMerge', { run: async (raw: string, opts: Record<string, unknown>) => { mergeCalls.push({ raw, opts }); return 'merge output' } })
    assert.equal((await ev(ctx, 'merge scan', { id: 'agent-1' })).text, 'merge output')
    assert.deepEqual(mergeCalls[0]?.raw, 'merge scan')
    assert.deepEqual(mergeCalls[0]?.opts, { agent: { id: 'agent-1' } })
    await ev(ctx, 'merge pair a b --force')
    assert.equal(mergeCalls[1]?.raw, 'merge pair a b --force', 'merge forwards raw syntax including flags')
    ctx.services.set('evolutionMerge', { run: async () => ({ ok: false, text: 'merge refused' }) })
    const refused = await ev(ctx, 'merge scan')
    assert.equal(refused.kind, 'error')
    assert.equal(refused.text, 'merge refused')
  } finally { await teardown(ctx, dir) }
})

test('deep review and curator nomination start only from explicit live-session commands', async () => {
  const { ctx, dir } = await boot()
  try {
    const deepCalls: Array<{ skills: readonly string[]; sessionId: string }> = []
    ctx.services.set('evolutionReview', {
      runDeep: async (skills: readonly string[], opts: { sessionId: string }) => {
        deepCalls.push({ skills, sessionId: opts.sessionId })
        return { ok: true, text: '深度复核完成（run-1）：\nsummary' }
      },
    })
    const nominateCalls: Array<{ skills: readonly string[]; sessionId: string }> = []
    ctx.services.set('evolutionCuratorJobs', {
      runNominate: async (skills: readonly string[], opts: { sessionId: string }) => {
        nominateCalls.push({ skills, sessionId: opts.sessionId })
        return { ok: true, text: '整理提名完成（run-2）：\nsummary' }
      },
    })
    const live = { id: 'sess-live' }
    const deep = await ev(ctx, 'review skill --deep --skills=alpha,beta', live)
    assert.equal(deep.kind, 'success')
    assert.ok(deep.text.includes('深度复核完成'))
    assert.deepEqual(deepCalls, [{ skills: ['alpha', 'beta'], sessionId: 'sess-live' }])
    assert.equal(codeOf(await ev(ctx, 'review skill --deep --skills=alpha')), 'SESSION_REQUIRED')
    assert.equal(codeOf(await ev(ctx, 'review skill --skills=alpha')), 'BAD_REQUEST')
    assert.equal(codeOf(await ev(ctx, 'review memory --deep --skills=alpha', live)), 'BAD_REQUEST')
    assert.equal(codeOf(await ev(ctx, 'review --deep', live)), 'BAD_REQUEST')

    const nominated = await ev(ctx, 'curator nominate alpha beta', live)
    assert.equal(nominated.kind, 'success')
    assert.ok(nominated.text.includes('整理提名完成'))
    assert.deepEqual(nominateCalls, [{ skills: ['alpha', 'beta'], sessionId: 'sess-live' }])
    assert.equal(codeOf(await ev(ctx, 'curator nominate alpha')), 'SESSION_REQUIRED')
    assert.equal(codeOf(await ev(ctx, 'curator nominate', live)), 'BAD_REQUEST')
  } finally {
    await teardown(ctx, dir)
  }
})

test('/graph: directory, detail, edit/delete through G1b plans, session requirement, disabled config', async () => {
  const { ctx, host, dir } = await boot()
  try {
    await seed(host, 'create', 'demo', skillV1)
    const memory = new MemoryService(host.home, { config: host.config, now: host.now })
    const wrote = await memory.write({ target: 'memory', operations: [{ action: 'add', facts: 'alpha memory entry' }], actor: { type: 'user' }, origin: 'command' })
    assert.equal(wrote.ok, true, wrote.message)

    const directory = await graphCmd(ctx, '')
    assert.equal(directory.kind, 'success', directory.text)
    assert.ok(directory.text.includes('demo'))
    assert.ok(directory.text.includes('memory:memory:0'), 'graph lists memory nodes')

    const detail = await graphCmd(ctx, 'detail demo')
    assert.equal(detail.kind, 'success', detail.text)
    assert.ok(detail.text.includes('Body one.'))
    const memDetail = await graphCmd(ctx, 'detail memory:memory:0')
    assert.equal(memDetail.kind, 'success', memDetail.text)
    assert.equal(memDetail.text, 'alpha memory entry')
    assert.equal(codeOf(await graphCmd(ctx, 'detail not-a-skill')), 'NOT_FOUND')
    assert.equal(codeOf(await graphCmd(ctx, 'detail bogus!!')), 'BAD_REQUEST')
    assert.equal(codeOf(await graphCmd(ctx, 'bogus')), 'BAD_REQUEST')

    // edit/delete require an agent (old E-305 semantics)
    assert.equal(codeOf(await graphCmd(ctx, 'edit demo New body')), 'SESSION_REQUIRED')
    assert.equal(codeOf(await graphCmd(ctx, 'delete demo')), 'SESSION_REQUIRED')

    // skill edit = full SKILL.md update through SkillWriteService (approval off → applied)
    const edited = await graphCmd(ctx, 'edit demo ---\nname: demo\ndescription: A demo skill\n---\n\n# Demo\n\nEdited body.', { id: 'agent-1' })
    assert.equal(edited.kind, 'success', edited.text)
    assert.ok(skillsOf(host).read('demo')?.includes('Edited body.'))
    // memory edit = MemoryService replace; delete = remove (index checked against live entries)
    const memEdited = await graphCmd(ctx, 'edit memory:memory:0 beta memory entry', { id: 'agent-1' })
    assert.equal(memEdited.kind, 'success', memEdited.text)
    assert.deepEqual(new MemoryService(host.home, { config: host.config, now: host.now }).read('memory').entries, ['beta memory entry'])
    const memDeleted = await graphCmd(ctx, 'delete memory:memory:0', { id: 'agent-1' })
    assert.equal(memDeleted.kind, 'success', memDeleted.text)
    assert.deepEqual(new MemoryService(host.home, { config: host.config, now: host.now }).read('memory').entries, [])
    assert.equal(codeOf(await graphCmd(ctx, 'edit memory:memory:0 x', { id: 'agent-1' })), 'STALE')
    // skill delete archives the skill
    const deleted = await graphCmd(ctx, 'delete demo', { id: 'agent-1' })
    assert.equal(deleted.kind, 'success', deleted.text)
    assert.equal(skillsOf(host).read('demo'), null)
  } finally { await teardown(ctx, dir) }

  // learning graph disabled: /graph is not registered (default config is enabled)
  const disabledEntries = baseEntries()
  disabledEntries.find((entry) => entry.options.id === 'review')!.options.config = { reviewEnabled: false, analyzers: { learningGraph: { enabled: false } } }
  const second = await boot(disabledEntries)
  try {
    assert.equal(second.ctx.commands.has('graph'), false)
    assert.equal(second.ctx.commands.has('evolution'), true)
  } finally { await teardown(second.ctx, second.dir) }
})

test('review/learn inject prompts through a live agent (DCR-12)', async () => {
  const { ctx, dir } = await boot()
  try {
    const injected: Array<{ content?: Array<{ text?: string }> }> = []
    const agent = { inject: (message: { content?: Array<{ text?: string }> }) => { injected.push(message) } }
    const memory = await ev(ctx, 'review memory', agent)
    assert.equal(memory.kind, 'success', memory.text)
    assert.ok((injected.at(-1)?.content?.[0]?.text ?? '').includes('Auto-review — Memory'))
    const combined = await ev(ctx, 'review', agent)
    assert.equal(combined.kind, 'success', combined.text)
    assert.ok((injected.at(-1)?.content?.[0]?.text ?? '').length > 0)
    const learn = await ev(ctx, 'learn remember this', agent)
    assert.equal(learn.kind, 'success', learn.text)
    assert.ok((injected.at(-1)?.content?.[0]?.text ?? '').includes('remember this'))
    const noAgent = await ev(ctx, 'review skill')
    assert.equal(codeOf(noAgent), 'SESSION_REQUIRED')
  } finally { await teardown(ctx, dir) }
})
test('commands without a 1.0 port answer typed NOT_IMPLEMENTED (no fake injection)', async () => {
  const { ctx, dir } = await boot()
  try {
    const condense = await ev(ctx, 'condense demo')
    assert.equal(condense.kind, 'error')
    assert.equal(codeOf(condense), 'SERVICE_UNAVAILABLE', condense.text)
    assert.equal(codeOf(await ev(ctx, 'offload demo')), 'BAD_REQUEST')
    const badTarget = await ev(ctx, 'review bogus')
    assert.equal(codeOf(badTarget), 'BAD_REQUEST')
    assert.ok(badTarget.text.includes('"field":"target"'))
  } finally { await teardown(ctx, dir) }
})

test('offload: dry-run and real restructure move first H2 into references', async () => {
  const { ctx, host, dir } = await boot()
  try {
    await seed(host, 'create', 'demo', '---\nname: demo\ndescription: A demo skill\n---\n\n# Demo\n\n## Section A\n\nBody.\n')
    const dry = await ev(ctx, 'offload demo --dry-run')
    assert.equal(dry.kind, 'success', dry.text)
    const skills = new SkillService(domainHost(host))
    assert.ok(skills.read('demo')?.includes('## Section A'))
    const real = await ev(ctx, 'offload demo')
    assert.equal(real.kind, 'success', real.text)
    const after = skills.read('demo')
    assert.ok(after?.includes('references/section-a.md'))
    assert.ok(!after?.includes('Body.'))
    const listing = skills.listSupportFiles('demo')
    assert.equal(listing.kind, 'present')
    assert.ok(listing.files.includes('references/section-a.md'))
  } finally {
    await teardown(ctx, dir)
  }
})

test('condense: uses mounted platform llm for dry-run and update', async () => {
  const { ctx, host, dir } = await boot()
  try {
    await seed(host, 'create', 'demo', '---\nname: demo\ndescription: A demo skill\n---\n\n# Demo\n\nLong body.\n')
    const compressed = '---\nname: demo\ndescription: A demo skill\n---\n\n# Demo\n\nShort.\n'
    ctx.services.set('llm', {
      async *stream() {
        yield { type: 'text-delta', index: 0, text: compressed }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    })
    const { CondenseService } = await import('../../src/domain/condense/service.ts')
    const { createCuratorModelPort } = await import('../../src/platform/curator-model.ts')
    const { SkillWriteService } = await import('../../src/domain/skills/skill-write-service.ts')
    const write = new SkillWriteService(domainHost(host))
    ctx.services.set('evolutionCondense', new CondenseService({
      model: createCuratorModelPort(host.config, ctx.services.get('llm')),
      skill: new SkillService(domainHost(host)),
      write: { execute: (request) => write.execute({ args: { ...request.args, action: 'update' }, actor: request.actor, origin: 'command' }) },
      settings: () => ({ maxTokens: 2_048, timeoutMs: 300_000 }),
      formatResult: (value: unknown) => (value as { message?: string }).message ?? JSON.stringify(value),
    }))
    const dry = await ev(ctx, 'condense demo --dry-run')
    assert.equal(dry.kind, 'success', dry.text)
    assert.ok(dry.text.includes('Short.'))
    const real = await ev(ctx, 'condense demo')
    assert.equal(real.kind, 'success', real.text)
    const skills = new SkillService(domainHost(host))
    assert.ok(skills.read('demo')?.includes('Short.'))
  } finally {
    await teardown(ctx, dir)
  }
})
