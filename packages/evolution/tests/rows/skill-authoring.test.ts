/**
 * `skill_manage` row tests (G3 tools; 28 §6.4): real row `apply` over a real HomeKernel +
 * SkillWriteService, fake Cordis ctx/tools/userQuestions/agents, and synthetic
 * `session/event` frames. Covers all 13 actions, argument validation, confirmation /
 * unavailable / sessionPolicy, approval pending passthrough, typed errors, write+read
 * usage telemetry, and the evidence-driven read-before-write flow.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { ProviderRowsReader } from '../../src/domain/skills/provider-rows.ts'
import { apply } from '../../src/rows/skill-authoring.ts'
import { runWithEditRound } from '../../src/domain/skills/edit-round.ts'
import { registerTaskChild, unregisterTaskChild } from '../../src/agency/child-fence.ts'
import { makeFixture, skillMd, type Fixture } from '../domain/write-fixture.ts'
import type { RowContext, RuntimeHost } from '../../src/rows/row-kit.ts'

interface ToolLike { name: string; execute(args: unknown, exec: unknown): Promise<Record<string, unknown>>; isConcurrencySafe(args: unknown): boolean }
interface FakeCtx {
  ctx: RowContext
  tools: ToolLike[]
  provided: Map<string, unknown>
  listeners: Array<(session: unknown, event: unknown) => void>
  cleanups: Array<() => void>
  services: Map<string, unknown>
}
interface AskCall { questions: Array<{ id: string; question: string; options?: Array<{ label: string }> }>; agent?: unknown }
interface FakeQuestions { calls: AskCall[]; selected: string[]; ask: (request: { questions: AskCall['questions']; agent?: unknown }) => Promise<{ answers: Array<{ id: string; selected: string[] }> }> }

const agentOf = (id: string, origin?: string) => ({ id, session: { id, ...(origin === undefined ? {} : { header: { origin } }) } })
const AGENT = agentOf('session-1')
const AGENT_B = agentOf('session-2')
const SUBAGENT = agentOf('sub-1', 'subagent')
const REVIEWER = agentOf('review-1')

function runtimeOf(f: Fixture): RuntimeHost {
  return { home: f.home, paths: f.paths, config: f.host.config, diagnostics: f.diagnostics, confirm: async () => 'unavailable', now: f.host.now, history: f.history }
}

function fakeQuestions(): FakeQuestions {
  const state: FakeQuestions = {
    calls: [],
    selected: [],
    ask: async (request) => {
      state.calls.push({ questions: request.questions, ...(request.agent === undefined ? {} : { agent: request.agent }) })
      return { answers: [{ id: request.questions[0]!.id, selected: [...state.selected] }] }
    },
  }
  return state
}

function makeCtx(f: Fixture, extras: Record<string, unknown> = {}): FakeCtx {
  const services = new Map<string, unknown>([['evolution', runtimeOf(f)], ...Object.entries(extras)])
  const tools: ToolLike[] = []
  const provided = new Map<string, unknown>()
  const listeners: Array<(session: unknown, event: unknown) => void> = []
  const cleanups: Array<() => void> = []
  const registry = {
    register: (tool: ToolLike) => { tools.push(tool); return () => { const i = tools.indexOf(tool); if (i >= 0) tools.splice(i, 1) } },
  }
  const ctx = {
    get: (name: string) => services.get(name),
    provide: (name: string, value: unknown) => { provided.set(name, value); services.set(name, value); return value },
    effect: (fn: () => (() => void) | void) => { const d = fn(); if (typeof d === 'function') cleanups.push(d); return d },
    inject: (deps: string[], cb: (scope: { get: (n: string) => unknown; effect: (fn: () => (() => void) | void) => unknown }) => void) => {
      if (!deps.includes('tools')) return
      cb({
        get: (n: string) => n === 'tools' ? registry : services.get(n),
        effect: (fn: () => (() => void) | void) => { const d = fn(); if (typeof d === 'function') cleanups.push(d); return d },
      })
    },
    on: (name: string, listener: (session: unknown, event: unknown) => void) => {
      assert.equal(name, 'session/event')
      listeners.push(listener)
      return () => { const i = listeners.indexOf(listener); if (i >= 0) listeners.splice(i, 1) }
    },
  }
  return { ctx: ctx as unknown as RowContext, tools, provided, listeners, cleanups, services }
}

function envelope(name: string, body: string): string {
  return `<skill_content name="${name}">\n<skill_resources>\nResources for this skill are managed by provider "dsh-evolution".\nLoad referenced resources only as needed.\n</skill_resources>\n\n<skill_instructions>\n${body}\n</skill_instructions>\n</skill_content>`
}

function providerBody(f: Fixture, name: string): string {
  const reader = new ProviderRowsReader({ home: f.home, paths: f.paths, config: f.host.config })
  const found = reader.readSkill(name)
  assert.notEqual(found, null, `provider must publish skill ${name}`)
  return found!.content
}

/** Emit a successful `skill` tool read through the row's attached session/event listener. */
function emitSkillRead(fc: FakeCtx, sessionId: string, name: string, body: string, callId = `read-${name}`): void {
  for (const listener of fc.listeners) {
    listener({ id: sessionId }, { type: 'tool/call', data: { callId, name: 'skill', arguments: JSON.stringify({ name }) } })
    listener({ id: sessionId }, { type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, content: [{ type: 'text', text: envelope(name, body) }] } } })
  }
}

function usageMeta(f: Fixture, skillId: string): Record<string, unknown> | undefined {
  const rows = f.home.read((r) => r.getUsage({ prefix: 'skill:' }))
  const row = rows.find((entry) => entry.key === `skill:${skillId}` && entry.window === 'all')
  return row?.meta as Record<string, unknown> | undefined
}

async function waitFor<T>(probe: () => T | undefined | Promise<T | undefined>, label: string): Promise<T> {
  for (let i = 0; i < 200; i += 1) {
    const value = await probe()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`timed out waiting for ${label}`)
}

async function withRow(f: Fixture, extras: Record<string, unknown>, run: (fc: FakeCtx) => Promise<void>): Promise<void> {
  const fc = makeCtx(f, extras)
  apply(fc.ctx)
  try {
    await run(fc)
  } finally {
    for (const cleanup of fc.cleanups.reverse()) {
      try { cleanup() } catch { /* best effort */ }
    }
  }
}

test('skill_manage tool rejects writes from an active Job child session', async () => {
  const f = await makeFixture()
  try {
    await withRow(f, {}, async (fc) => {
      const tool = fc.tools[0]!
      registerTaskChild('job-child-skill')
      try {
        await assert.rejects(
          () => tool.execute({ action: 'create', name: 'alpha', content: skillMd('alpha', 'body') }, { agent: agentOf('job-child-skill') }),
          (error: { code?: string; params?: Record<string, unknown> }) => error.code === 'PROTECTED' && error.params?.reason === 'job-child-read-only',
        )
      } finally {
        unregisterTaskChild('job-child-skill')
      }
      assert.equal(f.skill.read('alpha'), null)
    })
  } finally {
    await f.close()
  }
})

test('row apply: registers the tool, wires userQuestions confirmation, records write+view+support usage and read evidence', async () => {
  const f = await makeFixture({ config: { 'skill-authoring.skillWriteConfirm': 'ask' } })
  const questions = fakeQuestions()
  questions.selected = ['创建']
  try {
    await withRow(f, { userQuestions: questions, agents: { get: (id: string) => id === 'session-1' ? AGENT : undefined } }, async (fc) => {
      assert.equal(fc.provided.has('evolutionSkillAuthoring'), true, 'evolutionSkillAuthoring stays provided')
      assert.equal(fc.tools.length, 1)
      const tool = fc.tools[0]!
      assert.equal(tool.name, 'skill_manage')
      assert.equal(tool.isConcurrencySafe({}), false)
      assert.equal(fc.listeners.length, 1, 'tool-event bridge attached')
      assert.equal((tool.parameters as { type: string; properties: Record<string, unknown>; required: string[] }).required[0], 'action')
      assert.deepEqual((tool.parameters as { properties: { action: { enum: string[] } } }).properties.action.enum, ['review', 'list', 'inspect', 'create', 'update', 'patch', 'delete', 'write_file', 'remove_file', 'restructure', 'extract', 'feedback', 'pin', 'unpin'])

      const content = skillMd('alpha', 'Use alpha well.')
      const created = await tool.execute({ action: 'create', name: 'alpha', content }, { agent: AGENT })
      assert.equal(created.ok, true)
      assert.deepEqual(created.skills, [])
      assert.equal(created.pending, undefined)
      // the real confirm port asked the live agent with the old labels/question shape
      assert.equal(questions.calls.length, 1)
      assert.equal(questions.calls[0]!.agent, AGENT)
      assert.match(questions.calls[0]!.questions[0]!.question, /创建技能「alpha」/)
      assert.deepEqual(questions.calls[0]!.questions[0]!.options, [{ label: '创建' }, { label: '取消' }])
      assert.equal(f.skill.read('alpha'), content)
      // write telemetry: created record, no patch count, no view count
      await waitFor(() => usageMeta(f, 'alpha'), 'created usage row')
      let meta = usageMeta(f, 'alpha')!
      assert.equal(meta.patch_count, 0)
      assert.equal(meta.view_count, 0)
      assert.equal(meta.created_by, null)
      const skillHash = sha256Hex(content)

      // emit a successful `skill` tool read → evidence + view bump (creation-free now satisfied)
      emitSkillRead(fc, 'session-1', 'alpha', providerBody(f, 'alpha'))
      const ev = await waitFor(() => f.home.evidence.get({ type: 'session', id: 'session-1' }, 'skill:alpha') ?? undefined, 'skill evidence')
      assert.equal(ev.hash, skillHash)
      assert.deepEqual(ev.paths, ['skills/alpha/SKILL.md'])
      await waitFor(async () => {
        const current = usageMeta(f, 'alpha')!
        return current.view_count === 1 ? current : undefined
      }, 'view count')
      meta = usageMeta(f, 'alpha')!
      assert.equal(meta.view_count, 1)

      // list / review are read-only and do not bump usage or revision
      const revBefore = f.home.revision()
      const list = await tool.execute({ action: 'list' }, { agent: AGENT })
      assert.deepEqual(list.skills, ['alpha'])
      assert.equal(questions.calls.length, 1, 'read-only actions never ask')
      const review = await tool.execute({ action: 'review' }, { agent: AGENT })
      assert.equal(typeof review.message, 'string')
      assert.ok((review.message as string).length > 0)
      assert.equal(f.home.revision(), revBefore)

      // support write → patch telemetry; support read event → support evidence + support_reads["references/guide.md"]
      const supportText = 'guide line\n'
      const written = await tool.execute({ action: 'write_file', name: 'alpha', file_path: 'references/guide.md', file_content: supportText }, { agent: AGENT })
      assert.equal(written.ok, true)
      await waitFor(() => { const m = usageMeta(f, 'alpha'); return m?.patch_count === 1 ? m : undefined }, 'patch count after write_file')
      const supportPath = join(f.paths.skillsRoot, 'alpha', 'references', 'guide.md').replaceAll('\\', '/')
      const readText = `<path>${supportPath}</path>\n<type>file</type>\n<content>\n1: guide line\n\n(End of file - total 1 lines)\n</content>`
      const readMeta = { path: supportPath, offset: 1, lines: [{ number: 1, text: 'guide line' }], totalLines: 1 }
      for (const listener of fc.listeners) {
        listener({ id: 'session-1' }, { type: 'tool/call', data: { callId: 'sup-1', name: 'read', arguments: JSON.stringify({ file_path: supportPath }) } })
        listener({ id: 'session-1' }, { type: 'tool/result', data: { message: { role: 'tool', source: { kind: 'tool', callId: 'sup-1' }, toolCallId: 'sup-1', content: [{ type: 'text', text: readText }] }, meta: readMeta } })
      }
      const supEv = await waitFor(() => f.home.evidence.get({ type: 'session', id: 'session-1' }, 'support:alpha:references/guide.md') ?? undefined, 'support evidence')
      assert.equal(supEv.hash, sha256Hex(supportText))
      const metaAfter = await waitFor(() => {
        const m = usageMeta(f, 'alpha')!
        const reads = m.support_reads as Record<string, number> | undefined
        return reads?.['references/guide.md'] === 1 ? m : undefined
      }, 'support read count')
      assert.equal(metaAfter.view_count, 1)
    })
  } finally {
    await f.close()
  }
})

test('confirm semantics: declined refuses, unavailable proceeds + CONFIRM_UNAVAILABLE, absorbed delete skips, session policy never skips', async () => {
  const f = await makeFixture({ config: { 'skill-authoring.skillWriteConfirm': 'ask' } })
  const questions = fakeQuestions()
  try {
    await withRow(f, { userQuestions: questions, agents: { get: (id: string) => id === 'session-1' ? AGENT : undefined } }, async (fc) => {
      const tool = fc.tools[0]!
      // declined answer → SKILL_CONFIRM_DECLINED, nothing written (never a fake yes)
      questions.selected = ['取消']
      await assert.rejects(
        tool.execute({ action: 'create', name: 'beta', content: skillMd('beta', 'body') }, { agent: AGENT }),
        (e: { code?: string }) => e.code === 'SKILL_CONFIRM_DECLINED',
      )
      assert.equal(f.skill.read('beta'), null)
      assert.equal(questions.calls.length, 1)
      // confirmed answer → written
      questions.selected = ['创建']
      assert.equal((await tool.execute({ action: 'create', name: 'beta', content: skillMd('beta', 'body') }, { agent: AGENT })).ok, true)
      assert.equal(questions.calls.length, 2)
      assert.equal(f.skill.read('beta') !== null, true)
      emitSkillRead(fc, 'session-1', 'beta', providerBody(f, 'beta'))
      await waitFor(() => f.home.evidence.get({ type: 'session', id: 'session-1' }, 'skill:beta') ?? undefined, 'beta evidence')
      // bare delete asks (label 删除); declined keeps the skill
      questions.selected = ['取消']
      await assert.rejects(
        tool.execute({ action: 'delete', name: 'beta', summary: 'remove beta' }, { agent: AGENT }),
        (e: { code?: string }) => e.code === 'SKILL_CONFIRM_DECLINED',
      )
      assert.equal(questions.calls.length, 3)
      assert.deepEqual(questions.calls[2]!.questions[0]!.options, [{ label: '删除' }, { label: '取消' }])
      assert.equal(f.skill.list().includes('beta'), true)
      // delete with absorbed_into is exempt from the confirmation (merge protocol); target must exist
      questions.selected = ['创建']
      assert.equal((await tool.execute({ action: 'create', name: 'umb', content: skillMd('umb', 'umbrella') }, { agent: AGENT })).ok, true)
      emitSkillRead(fc, 'session-1', 'umb', providerBody(f, 'umb'))
      await waitFor(() => f.home.evidence.get({ type: 'session', id: 'session-1' }, 'skill:umb') ?? undefined, 'umb evidence')
      questions.selected = ['取消']
      const before = questions.calls.length
      const absorbed = await tool.execute({ action: 'delete', name: 'umb', absorbed_into: 'beta', summary: 'merge into beta' }, { agent: AGENT })
      assert.equal(absorbed.ok, true)
      assert.equal(questions.calls.length, before, 'absorbed delete does not prompt')
      assert.equal(f.skill.list().includes('umb'), false)
    })
    // separate ctx without userQuestions: create proceeds, diagnostics carry confirm.unavailable
    const fc2 = makeCtx(f, {})
    apply(fc2.ctx)
    const tool2 = fc2.tools[0]!
    const unavailableResult = await tool2.execute({ action: 'create', name: 'delta', content: skillMd('delta', 'body') }, { agent: AGENT })
    assert.equal(unavailableResult.ok, true)
    assert.equal(unavailableResult.warning, 'CONFIRM_UNAVAILABLE')
    assert.equal(f.skill.read('delta') !== null, true)
    assert.ok(f.diagnostics.snapshot().some((d) => d.area === 'confirm' && d.code === 'confirm.unavailable'))
  } finally {
    await f.close()
  }

  // sessionPolicy 'never' (platform approval service override) skips both the tool confirm and staging
  const g = await makeFixture({ config: { 'evolution-approval.enabled': true, 'evolution-approval.stageForeground': true, 'skill-authoring.skillWriteConfirm': 'ask' } })
  const q2 = fakeQuestions()
  q2.selected = ['创建']
  try {
    const approval = { overrideOf: () => 'never', config: { policy: 'ask' } }
    await withRow(g, { userQuestions: q2, approval, agents: { get: (id: string) => id === 'session-1' ? AGENT : undefined } }, async (fc) => {
      const out = await fc.tools[0]!.execute({ action: 'create', name: 'eps', content: skillMd('eps', 'body') }, { agent: AGENT })
      assert.equal(out.ok, true)
      assert.equal(out.pending, undefined)
      assert.equal(q2.calls.length, 0, 'policy never skips the prompt')
      assert.equal(g.skill.read('eps') !== null, true)
    })
  } finally {
    await g.close()
  }
})

test('approval pending passthrough + origin derivation (subagent/review markers, staged writes)', async () => {
  const f = await makeFixture({ config: { 'evolution-approval.enabled': true, 'evolution-approval.stageForeground': true } })
  try {
    await withRow(f, { approval: { overrideOf: () => 'ask', config: { policy: 'ask' } } }, async (fc) => {
      const tool = fc.tools[0]!
      // foreground create → staged as a pending proposal; output carries pending/pending_id/proposal_id
      const staged = await tool.execute({ action: 'create', name: 'pending-one', content: skillMd('pending-one', 'body') }, { agent: AGENT })
      assert.equal(staged.ok, true)
      assert.equal(staged.pending, true)
      assert.equal(staged.pending_id, staged.proposal_id)
      assert.equal(typeof staged.proposal_id, 'string')
      assert.equal(f.skill.read('pending-one'), null, 'staged write not applied')
      assert.equal(usageMeta(f, 'pending-one'), undefined, 'no telemetry before apply')
      const proposal = f.home.read((r) => r.getProposal(staged.proposal_id as string))!
      assert.equal(proposal.status, 'pending')
      const decided = await f.home.decide(staged.proposal_id as string, 'approve', { type: 'user', id: 'operator' })
      assert.equal(decided.status, 'applied')
      assert.equal(f.skill.read('pending-one') !== null, true)
    })
  } finally {
    await f.close()
  }

  // approval off: subagent and review-channel creates apply and are agent-authored (managed marker)
  const g = await makeFixture({ config: { 'skill-authoring.skillWriteConfirm': 'ask' } })
  try {
    const questions = fakeQuestions()
    questions.selected = ['创建']
    const review = { isReviewSession: (id: string) => id === 'review-1' }
    await withRow(g, { userQuestions: questions, evolutionReview: review }, async (fc) => {
      const tool = fc.tools[0]!
      const sub = await tool.execute({ action: 'create', name: 'sub-skill', content: skillMd('sub-skill', 'body') }, { agent: SUBAGENT })
      assert.equal(sub.ok, true)
      assert.equal(questions.calls.length, 0, 'subagent create is not foreground → no prompt')
      assert.equal(existsSync(join(g.paths.skillsRoot, 'sub-skill', '.hermes-managed')), true)
      const rev = await tool.execute({ action: 'create', name: 'rev-skill', content: skillMd('rev-skill', 'body') }, { agent: REVIEWER })
      assert.equal(rev.ok, true)
      assert.equal(questions.calls.length, 0, 'review create is background_review → no prompt')
      assert.equal(existsSync(join(g.paths.skillsRoot, 'rev-skill', '.hermes-managed')), true)
      // usage telemetry marks agent-authorship for subagent origin
      const meta = await waitFor(() => usageMeta(g, 'sub-skill'), 'subagent usage row')
      assert.equal(meta.created_by, 'agent')
      assert.equal(meta.patch_count, 0)
      // review-created skill is pinned-protected later: review write-observed evidence lets a review patch land
      emitSkillRead(fc, 'review-1', 'rev-skill', providerBody(g, 'rev-skill'), 'rev-read')
      const patched = await tool.execute({ action: 'patch', name: 'rev-skill', old_string: 'body', new_string: 'body2', summary: 'rev patch' }, { agent: REVIEWER })
      assert.equal(patched.ok, true)
    })
  } finally {
    await g.close()
  }
})

test('13 actions: update/patch/section/support/restructure/extract/pin/unpin/feedback/delete with write-observed evidence and usage counters', async () => {
  const f = await makeFixture()
  try {
    await withRow(f, {}, async (fc) => {
      const tool = fc.tools[0]!
      const alphaBody = '## One\n\nold one\n\n## Details\n\nSome detail.\n\n## Two\n\nold two'
      const ownerBody = '## Base\n\nbase'
      assert.equal((await tool.execute({ action: 'create', name: 'alpha', content: skillMd('alpha', alphaBody) }, { agent: AGENT })).ok, true)
      // owner is created by a delegated subagent so it carries `.hermes-managed` (extract target gate)
      assert.equal((await tool.execute({ action: 'create', name: 'owner', content: skillMd('owner', ownerBody) }, { agent: SUBAGENT })).ok, true)
      // create telemetry: alpha patch 0, owner patch 0 + created_by agent
      assert.equal((await waitFor(() => usageMeta(f, 'alpha'), 'alpha usage')).patch_count, 0)
      assert.equal((await waitFor(() => usageMeta(f, 'owner'), 'owner usage')).created_by, 'agent')

      // patch body (write-observed from create satisfies the evidence gate)
      const p1 = await tool.execute({ action: 'patch', name: 'alpha', old_string: 'old one', new_string: 'new one', summary: 'edit one' }, { agent: AGENT })
      assert.equal(p1.ok, true)
      assert.equal(f.skill.read('alpha'), skillMd('alpha', alphaBody.replace('old one', 'new one')))
      // patch section (heading kept; content replaced)
      const p2 = await tool.execute({ action: 'patch', name: 'alpha', section: { heading: 'Two', content: '\nnew two\n' }, summary: 'edit two' }, { agent: AGENT })
      assert.equal(p2.ok, true)
      assert.ok((f.skill.read('alpha') as string).includes('## Two\n\nnew two'))
      // support write → patch → remove (write-observed support evidence chains)
      assert.equal((await tool.execute({ action: 'write_file', name: 'alpha', file_path: 'references/guide.md', file_content: 'guide text\n' }, { agent: AGENT })).ok, true)
      assert.equal((await tool.execute({ action: 'patch', name: 'alpha', file_path: 'references/guide.md', old_string: 'guide', new_string: 'GUIDE', summary: 'support patch' }, { agent: AGENT })).ok, true)
      assert.equal(f.skill.readSupport('alpha', 'references/guide.md'), 'GUIDE text\n')
      assert.equal((await tool.execute({ action: 'remove_file', name: 'alpha', file_path: 'references/guide.md' }, { agent: AGENT })).ok, true)
      assert.equal(f.skill.readSupport('alpha', 'references/guide.md'), null)

      // restructure: Details → references/details.md with pointer + rewritten body
      const restructured = await tool.execute({ action: 'restructure', name: 'alpha', restructure: [{ heading: 'Details', to_file: 'references/details.md' }], summary: 'move details' }, { agent: AGENT })
      assert.equal(restructured.ok, true)
      assert.equal(f.skill.readSupport('alpha', 'references/details.md') !== null, true)
      assert.ok((f.skill.read('alpha') as string).includes('references/details.md'))
      // update: full replacement after another read (content changed by restructure; evidence is write-observed)
      const currentBody = f.skill.read('alpha') as string
      const updated = await tool.execute({ action: 'update', name: 'alpha', content: currentBody.replace('new two', 'two updated') }, { agent: AGENT })
      assert.equal(updated.ok, true)
      assert.ok((f.skill.read('alpha') as string).includes('two updated'))
      // noop update: same content → noop output, no tx, no patch bump
      const revBefore = f.home.revision()
      const patchBefore = usageMeta(f, 'alpha')!.patch_count
      const noop = await tool.execute({ action: 'update', name: 'alpha', content: f.skill.read('alpha') as string }, { agent: AGENT })
      assert.equal(noop.ok, true)
      assert.equal(f.home.revision(), revBefore)
      assert.equal(usageMeta(f, 'alpha')!.patch_count, patchBefore)

      // extract (two steps): step 1 returns proposal_id and writes nothing; step 2 applies (same actor)
      const extract1 = await tool.execute({ action: 'extract', name: 'alpha', extract: [{ heading: 'Two', to_skill: 'owner' }], owner_covers: true, summary: 'extract two' }, { agent: AGENT })
      assert.equal(extract1.ok, true)
      assert.equal(typeof extract1.proposal_id, 'string')
      assert.equal(extract1.pending, undefined, 'approval off → proposal step is not a staged approval')
      assert.equal((f.skill.read('owner') as string).includes('## Two'), false, 'step 1 writes nothing')
      const extract2 = await tool.execute({ action: 'extract', proposal_id: extract1.proposal_id }, { agent: AGENT })
      assert.equal(extract2.ok, true)
      assert.equal(extract2.proposal_id, extract1.proposal_id)
      assert.ok((f.skill.read('owner') as string).includes('## Two'))
      assert.equal((f.skill.read('alpha') as string).includes('## Two'), false)

      // pin / unpin / feedback: no patch counter, marker/event effects only
      const patchAfterExtract = usageMeta(f, 'alpha')!.patch_count
      assert.equal((await tool.execute({ action: 'pin', name: 'alpha' }, { agent: AGENT })).ok, true)
      assert.equal(f.home.read((r) => r.getPath('markers/alpha/.pinned')?.contentHash), sha256Hex(''))
      assert.equal((await tool.execute({ action: 'unpin', name: 'alpha' }, { agent: AGENT })).ok, true)
      assert.equal(f.home.read((r) => { const row = r.getPath('markers/alpha/.pinned'); return row === null || row.deleted }), true)
      const feedback = await tool.execute({ action: 'feedback', name: 'alpha', problem: 'wrong', note: 'did not help' }, { agent: AGENT })
      assert.equal(feedback.ok, true)
      assert.equal(f.home.read((r) => r.listEvents({ types: ['feedback.recorded'], limit: 10 })).length, 1)
      assert.equal(usageMeta(f, 'alpha')!.patch_count, patchAfterExtract)

      // delete: read evidence required for the model; then archived + usage markArchived (not a patch)
      emitSkillRead(fc, 'session-1', 'alpha', providerBody(f, 'alpha'), 'alpha-before-delete')
      await waitFor(() => f.home.evidence.get({ type: 'session', id: 'session-1' }, 'skill:alpha') ?? undefined, 'alpha evidence before delete')
      const deleted = await tool.execute({ action: 'delete', name: 'alpha', summary: 'archive alpha' }, { agent: AGENT })
      assert.equal(deleted.ok, true)
      assert.equal(f.skill.read('alpha'), null)
      assert.equal(f.skill.list().includes('alpha'), false)
      const archivedMeta = await waitFor(() => { const m = usageMeta(f, 'alpha'); return m?.state === 'archived' ? m : undefined }, 'archived usage state')
      assert.equal(archivedMeta.patch_count, patchAfterExtract, 'delete never bumps patch count')
      assert.equal(typeof archivedMeta.archived_at, 'string')
      // final patch count: patch(body), patch(section), write_file, patch(support), remove_file, restructure, update, extract = 8
      assert.equal(archivedMeta.patch_count, 8)
      // feedback/delete etc. did not ask (confirm default auto)
      const list = await tool.execute({ action: 'list' }, { agent: AGENT })
      assert.deepEqual(list.skills, ['owner'])
    })
  } finally {
    await f.close()
  }
})

test('edit-round provenance: direct turn, PTC rootCallId, aux ALS priority, review prompt/notice facts, cleanup', async () => {
  const f = await makeFixture()
  try {
    await withRow(f, {}, async (fc) => {
      const tool = fc.tools[0]!
      const emit = (session: unknown, event: unknown): void => { for (const listener of fc.listeners) listener(session, event) }
      const session = { id: 'session-1' }
      const patch = (from: string, to: string, summary: string, exec: Record<string, unknown> = {}) =>
        tool.execute({ action: 'patch', name: 'alpha', old_string: from, new_string: to, summary }, { agent: AGENT, ...exec })
      const latest = () => f.history.versions({ skillId: 'alpha', chain: 'content', limit: 20 })[0]!

      // turn 1: native call + second native call + PTC nested call all share turn:session-1:1
      emit(session, { type: 'turn/start', data: { turn: 1 } })
      emit(session, { type: 'user/message', data: { id: 'm1', role: 'user', content: [{ type: 'text', text: 'edit alpha' }], source: { kind: 'user' } } })
      emit(session, { type: 'tool/call', data: { turn: 1, step: 1, callId: 'call-0', name: 'skill_manage' } })
      assert.equal((await tool.execute({ action: 'create', name: 'alpha', content: skillMd('alpha', 'body v1') }, { agent: AGENT, callId: 'call-0', rootCallId: 'call-0' })).ok, true)
      emit(session, { type: 'tool/result', data: { turn: 1, step: 1, message: { role: 'tool', toolCallId: 'call-0', content: [] } } })
      emit(session, { type: 'tool/call', data: { turn: 1, step: 2, callId: 'call-1', name: 'skill_manage' } })
      assert.equal((await patch('body v1', 'body v2', 'v2', { callId: 'call-1', rootCallId: 'call-1' })).ok, true)
      emit(session, { type: 'tool/result', data: { turn: 1, step: 2, message: { role: 'tool', toolCallId: 'call-1', content: [] } } })
      emit(session, { type: 'tool/call', data: { turn: 1, step: 3, callId: 'call-2', name: 'run_code' } })
      assert.equal((await patch('body v2', 'body v3', 'ptc v3', { callId: 'call-2:ptc:1', rootCallId: 'call-2' })).ok, true)
      const direct = latest()
      assert.deepEqual(direct.provenance, { label: 'this-turn', group: 'turn:session-1:1' })
      const tx = f.home.read((reader) => reader.getTx(direct.txId))!
      assert.deepEqual(tx.editRound, { kind: 'turn', source: 'agent-turn', sessionId: 'session-1', turn: 1 })
      assert.equal(tx.runId, null)
      assert.equal(tx.proposalId, null)
      emit(session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })

      // turn 2: a live foreground call-0 exists, but the aux ALS run must win (and keep its runId identity).
      emit(session, { type: 'turn/start', data: { turn: 2 } })
      emit(session, { type: 'tool/call', data: { turn: 2, step: 1, callId: 'call-0', name: 'skill_manage' } })
      const aux = await runWithEditRound({ kind: 'run', source: 'review-aux', runId: 'run_aux_test' }, () =>
        patch('body v3', 'body v4', 'aux v4', { callId: 'call-0', rootCallId: 'call-0' }))
      assert.equal(aux.ok, true)
      const auxVersion = latest()
      assert.deepEqual(auxVersion.provenance, { label: 'review-aux', group: 'run:run_aux_test' })
      assert.equal(auxVersion.runId, 'run_aux_test')
      const auxTx = f.home.read((reader) => reader.getTx(auxVersion.txId))!
      assert.deepEqual(auxTx.editRound, { kind: 'run', source: 'review-aux' })
      assert.equal(auxTx.runId, 'run_aux_test')

      // Same live call-0 outside ALS resolves to the foreground turn 2 as usual.
      emit(session, { type: 'tool/call', data: { turn: 2, step: 2, callId: 'call-1', name: 'skill_manage' } })
      assert.equal((await patch('body v4', 'body v5', 'fg v5', { callId: 'call-1', rootCallId: 'call-1' })).ok, true)
      assert.deepEqual(latest().provenance, { label: 'this-turn', group: 'turn:session-1:2' })
      emit(session, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })

      // turn 3: injected review prompt only, then the same turn also claims a real user message.
      emit(session, { type: 'turn/start', data: { turn: 3 } })
      emit(session, { type: 'user/message', data: { id: 'p1', role: 'user', content: [{ type: 'text', text: 'review' }], source: { kind: 'evolution-review', form: 'notice', summary: 'auto-review:skill' } } })
      emit(session, { type: 'tool/call', data: { turn: 3, step: 1, callId: 'r-0', name: 'skill_manage' } })
      assert.equal((await patch('body v5', 'body v6', 'prompt v6', { callId: 'r-0', rootCallId: 'r-0' })).ok, true)
      assert.deepEqual(latest().provenance, { label: 'review-prompt', group: 'turn:session-1:3' })
      emit(session, { type: 'user/message', data: { id: 'u3', role: 'user', content: [{ type: 'text', text: 'also do this' }], source: { kind: 'user' } } })
      emit(session, { type: 'tool/call', data: { turn: 3, step: 2, callId: 'r-1', name: 'skill_manage' } })
      assert.equal((await patch('body v6', 'body v7', 'mixed v7', { callId: 'r-1', rootCallId: 'r-1' })).ok, true)
      assert.deepEqual(latest().provenance, { label: 'this-turn-review', group: 'turn:session-1:3' })
      emit(session, { type: 'turn/end', data: { turn: 3, reason: { kind: 'completed' } } })

      // turn 4: aux result notice (followup/inject) is its own turn source.
      emit(session, { type: 'turn/start', data: { turn: 4 } })
      emit(session, { type: 'user/message', data: { id: 'n4', role: 'user', content: [{ type: 'text', text: 'review finished' }], source: { kind: 'evolution-review', form: 'notice', summary: 'self-improvement review' } } })
      emit(session, { type: 'tool/call', data: { turn: 4, step: 1, callId: 'n-0', name: 'skill_manage' } })
      assert.equal((await patch('body v7', 'body v8', 'notice v8', { callId: 'n-0', rootCallId: 'n-0' })).ok, true)
      assert.deepEqual(latest().provenance, { label: 'review-notice', group: 'turn:session-1:4' })
      emit(session, { type: 'turn/end', data: { turn: 4, reason: { kind: 'completed' } } })

      // After turn end, the stale call id no longer resolves: the write succeeds but is ungrouped/unknown.
      assert.equal((await patch('body v8', 'body v9', 'stale v9', { callId: 'n-0', rootCallId: 'n-0' })).ok, true)
      assert.deepEqual(latest().provenance, { label: 'unknown' })
    })
  } finally {
    await f.close()
  }
})

test('edit-round provenance: proposal approval keeps original round as tag-only approved version', async () => {
  const f = await makeFixture({ config: { 'evolution-approval.enabled': true, 'evolution-approval.stageForeground': true } })
  try {
    await withRow(f, { approval: { overrideOf: () => 'ask', config: { policy: 'ask' } } }, async (fc) => {
      const tool = fc.tools[0]!
      const emit = (session: unknown, event: unknown): void => { for (const listener of fc.listeners) listener(session, event) }
      emit({ id: 'session-1' }, { type: 'turn/start', data: { turn: 7 } })
      emit({ id: 'session-1' }, { type: 'tool/call', data: { turn: 7, step: 1, callId: 'call-0', name: 'skill_manage' } })
      const staged = await tool.execute({ action: 'create', name: 'pending-one', content: skillMd('pending-one', 'body') }, { agent: AGENT, callId: 'call-0', rootCallId: 'call-0' })
      assert.equal(staged.pending, true)
      const proposalId = staged.proposal_id as string
      const proposal = f.home.read((reader) => reader.getProposal(proposalId))!
      assert.equal(proposal.status, 'pending')
      assert.deepEqual((proposal.plan?.meta as { editRound?: unknown }).editRound, { kind: 'turn', source: 'agent-turn', sessionId: 'session-1', turn: 7 })
      const decided = await f.home.decide(proposalId, 'approve', { type: 'user', id: 'operator' })
      assert.equal(decided.status, 'applied')
      const version = f.history.versions({ skillId: 'pending-one', chain: 'content', limit: 5 })[0]!
      assert.deepEqual(version.provenance, { label: 'approved' })
      const tx = f.home.read((reader) => reader.getTx(version.txId))!
      assert.equal(tx.proposalId, proposalId)
      assert.deepEqual(tx.editRound, { kind: 'turn', source: 'agent-turn', sessionId: 'session-1', turn: 7, appliedVia: 'approval' })
      assert.equal(tx.runId, null)
    })
  } finally {
    await f.close()
  }
})

test('argument validation + typed errors: UNKNOWN_ACTION, required fields from the domain table, READ_REQUIRED, FEEDBACK_UNAVAILABLE', async () => {
  const f = await makeFixture()
  try {
    await withRow(f, {}, async (fc) => {
      const tool = fc.tools[0]!
      const expectErr = async (args: unknown, code: string, params?: Record<string, unknown>): Promise<void> => {
        await assert.rejects(tool.execute(args, { agent: AGENT }), (e: { code?: string; params?: Record<string, unknown> }) => {
          assert.equal(e.code, code, JSON.stringify(e.params))
          if (params !== undefined) for (const [k, v] of Object.entries(params)) assert.equal(e.params?.[k], v)
          return true
        })
      }
      await expectErr(null, 'PLAN_INVALID', { reason: 'args-shape' })
      await expectErr([], 'PLAN_INVALID', { reason: 'args-shape' })
      await expectErr({}, 'UNKNOWN_ACTION', { action: null })
      await expectErr({ action: 'nope' }, 'UNKNOWN_ACTION', { action: 'nope' })
      await expectErr({ action: 42 }, 'UNKNOWN_ACTION', { action: null })
      // required fields table (tool layer, before the service)
      await expectErr({ action: 'create', name: 'x' }, 'PLAN_INVALID', { reason: 'args-missing', field: 'content' })
      await expectErr({ action: 'create', content: 'x' }, 'PLAN_INVALID', { reason: 'args-missing', field: 'name' })
      await expectErr({ action: 'write_file', name: 'x', file_path: 'references/a.md' }, 'PLAN_INVALID', { reason: 'args-missing', field: 'file_content' })
      await expectErr({ action: 'remove_file', name: 'x' }, 'PLAN_INVALID', { reason: 'args-missing', field: 'file_path' })
      await expectErr({ action: 'feedback', name: 'x' }, 'PLAN_INVALID', { reason: 'args-missing', field: 'problem' })
      await expectErr({ action: 'restructure', name: 'x', restructure: [] }, 'PLAN_INVALID', { reason: 'args-missing', field: 'restructure' })
      await expectErr({ action: 'extract', name: 'x' }, 'PLAN_INVALID', { reason: 'args-missing', field: 'extract' })
      await expectErr({ action: 'delete' }, 'PLAN_INVALID', { reason: 'args-missing', field: 'name' })
      // type checks
      await expectErr({ action: 'create', name: 'x', content: 42 }, 'PLAN_INVALID', { reason: 'args-type', field: 'content' })
      await expectErr({ action: 'patch', name: 'x', old_string: 'a', new_string: 'b', replace_all: 'yes' }, 'PLAN_INVALID', { reason: 'args-type', field: 'replace_all' })
      await expectErr({ action: 'patch', name: 'x', section: 'x' }, 'PLAN_INVALID', { reason: 'args-type', field: 'section' })
      // `extract` step 2 accepts proposal_id without name (table's `name` requirement is step-1 only)
      await assert.rejects(tool.execute({ action: 'extract', proposal_id: 'missing-proposal' }, { agent: AGENT }), (e: { code?: string }) => e.code === 'PROPOSAL_NOT_FOUND')
      // patch without old/new/section → service-level PLAN_INVALID with the field
      const created = await tool.execute({ action: 'create', name: 'solo', content: skillMd('solo', 'unique body token') }, { agent: AGENT })
      assert.equal(created.ok, true)
      await assert.rejects(tool.execute({ action: 'patch', name: 'solo', summary: 'x' }, { agent: AGENT }), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'PLAN_INVALID' && e.params?.field === 'old_string')
      // evidence gate: another session never read solo → READ_REQUIRED; read → succeeds
      await assert.rejects(tool.execute({ action: 'patch', name: 'solo', old_string: 'unique', new_string: 'UNIQUE', summary: 'x' }, { agent: AGENT_B }), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'READ_REQUIRED' && e.params?.resource === 'skill:solo')
      emitSkillRead(fc, 'session-2', 'solo', providerBody(f, 'solo'))
      await waitFor(() => f.home.evidence.get({ type: 'session', id: 'session-2' }, 'skill:solo') ?? undefined, 'session-2 evidence')
      assert.equal((await tool.execute({ action: 'patch', name: 'solo', old_string: 'unique', new_string: 'UNIQUE', summary: 'x' }, { agent: AGENT_B })).ok, true)
      assert.ok((f.skill.read('solo') as string).includes('UNIQUE body token'))
    })
    // feedback disabled → FEEDBACK_UNAVAILABLE typed error (old row-off equivalence)
    const g = await makeFixture({ config: { 'review.analyzers.feedback.enabled': false } })
    try {
      await withRow(g, {}, async (fc) => {
        const tool = fc.tools[0]!
        assert.equal((await tool.execute({ action: 'create', name: 'fb', content: skillMd('fb', 'body') }, { agent: AGENT })).ok, true)
        await assert.rejects(tool.execute({ action: 'feedback', name: 'fb', problem: 'unsafe' }, { agent: AGENT }), (e: { code?: string }) => e.code === 'FEEDBACK_UNAVAILABLE')
      })
    } finally {
      await g.close()
    }
  } finally {
    await f.close()
  }
})
