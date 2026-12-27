/**
 * `memory` row tests (G3 tools; 28 §6.5): real MemoryService over a real HomeKernel +
 * the `memory` tool factory. Covers argument validation (facts/content synonyms and
 * conflict, per-action required fields), add/replace/remove/batch atomicity, preview
 * truncation, typed errors (MEMORY_LIMIT / MEMORY_UNAVAILABLE / MEMORY_PROVIDER_UNAVAILABLE /
 * READ_REQUIRED / SKILL_EDIT_NOT_FOUND / SKILL_AMBIGUOUS_EDIT), ApprovalGate pending
 * passthrough, origin derivation, `apply` registration switches and diagnostics.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { MemoryService } from '../../src/domain/memory/memory-service.ts'
import { createMemoryTool, validateMemoryToolArgs, readEntryPreviewChars, type MemoryToolOutput } from '../../src/rows/memory.ts'
import { apply } from '../../src/rows/memory.ts'
import { registerTaskChild, unregisterTaskChild } from '../../src/agency/child-fence.ts'
import { makeFixture, type Fixture } from '../domain/write-fixture.ts'
import type { RowContext, RuntimeHost } from '../../src/rows/row-kit.ts'

const AGENT = { id: 'session-1', session: { id: 'session-1', header: {} as Record<string, string> } }
const AGENT_B = { id: 'session-2', session: { id: 'session-2', header: {} as Record<string, string> } }
const SUBAGENT = { id: 'sub-1', session: { id: 'sub-1', header: { origin: 'subagent' } } }
const REVIEWER = { id: 'review-1', session: { id: 'review-1', header: {} as Record<string, string> } }
const ACTOR_A = { type: 'session' as const, id: 'session-1' }
const ACTOR_B = { type: 'session' as const, id: 'session-2' }

function serviceOf(f: Fixture): MemoryService {
  return new MemoryService(f.host.home, { config: f.host.config, now: f.host.now })
}

function toolFor(f: Fixture, svc: MemoryService, opts: { get?: (name: string) => unknown; isReviewSession?: (id: string) => boolean } = {}) {
  return createMemoryTool({
    service: svc,
    config: f.host.config,
    get: opts.get ?? (() => undefined),
    isReviewSession: opts.isReviewSession ?? (() => false),
    diagnostics: f.diagnostics,
  })
}

test('memory tool rejects writes from an active Job child session', async () => {
  const f = await makeFixture()
  try {
    const svc = serviceOf(f)
    const tool = toolFor(f, svc)
    registerTaskChild('job-child-memory')
    try {
      await rejectsWithCode(tool.execute({ target: 'memory', action: 'add', facts: 'blocked' }, { agent: { id: 'job-child-memory' } }) as Promise<unknown>, 'PROTECTED')
    } finally {
      unregisterTaskChild('job-child-memory')
    }
    assert.deepEqual(svc.read('memory').entries, [])
  } finally {
    await f.close()
  }
})

async function rejectsWithCode(promise: Promise<unknown>, code: string): Promise<{ code?: string; params?: Record<string, unknown> }> {
  return await promise.then(
    () => { throw new Error(`expected rejection ${code}`) },
    (e: { code?: string; params?: Record<string, unknown> }) => {
      assert.equal(e.code, code, JSON.stringify(e.params))
      return e
    },
  )
}

test('validateMemoryToolArgs: target, synonyms/conflict, per-action required fields, operations batch shape', () => {
  const ok = validateMemoryToolArgs({ target: 'memory', action: 'add', facts: 'a fact' })
  assert.deepEqual(ok, { target: 'memory', operations: [{ action: 'add', facts: 'a fact' }] })
  // facts/content are synonyms: same value accepted once, blank + non-blank is one payload
  assert.deepEqual(validateMemoryToolArgs({ target: 'user', facts: 'same', content: 'same' }).operations, [{ action: 'add', facts: 'same' }])
  assert.deepEqual(validateMemoryToolArgs({ target: 'memory', facts: '', content: 'x' }).operations, [{ action: 'add', facts: 'x' }])
  // missing action defaults to add for a single op
  assert.deepEqual(validateMemoryToolArgs({ target: 'memory', content: 'x' }).operations, [{ action: 'add', facts: 'x' }])
  const bad = (args: unknown, reason: string, extra: Record<string, unknown> = {}): void => {
    assert.throws(() => validateMemoryToolArgs(args), (e: { code?: string; params?: Record<string, unknown> }) => {
      assert.equal(e.code, 'PLAN_INVALID')
      assert.equal(e.params?.reason, reason, JSON.stringify(e.params))
      for (const [k, v] of Object.entries(extra)) assert.equal(e.params?.[k], v)
      return true
    })
  }
  bad(null, 'memory-args-shape')
  bad([], 'memory-args-shape')
  bad({ action: 'add', facts: 'x' }, 'memory-target')
  bad({ target: 'other', facts: 'x' }, 'memory-target')
  bad({ target: 'memory', facts: 'a', content: 'b' }, 'memory-facts-content-conflict')
  bad({ target: 'memory', action: 'add' }, 'memory-args-missing', { position: 1, action: 'add', field: 'facts' })
  bad({ target: 'memory', action: 'add', facts: '   ' }, 'memory-args-missing', { position: 1, field: 'facts' })
  bad({ target: 'memory', action: 'replace', old_text: 'x' }, 'memory-args-missing', { position: 1, action: 'replace', field: 'facts' })
  bad({ target: 'memory', action: 'replace', facts: 'x' }, 'memory-args-missing', { position: 1, action: 'replace', field: 'old_text' })
  bad({ target: 'memory', action: 'remove', facts: 'x' }, 'memory-args-missing', { position: 1, action: 'remove', field: 'old_text' })
  bad({ target: 'memory', action: 'bogus', facts: 'x' }, 'memory-action', { position: 1 })
  bad({ target: 'memory', facts: 42 }, 'memory-args-type', { field: 'facts' })
  bad({ target: 'memory', operations: 'x' }, 'memory-operations')
  bad({ target: 'memory', operations: [] }, 'memory-operations')
  // batch items: action is required per item; conflict is per item; max 64
  assert.throws(() => validateMemoryToolArgs({ target: 'memory', operations: [{ facts: 'x' }] }), (e: { params?: Record<string, unknown> }) => e.params?.reason === 'memory-action' && e.params?.position === 1)
  assert.throws(() => validateMemoryToolArgs({ target: 'memory', operations: [{ action: 'add', facts: 'a' }, { action: 'add', facts: 'b', content: 'c' }] }), (e: { params?: Record<string, unknown> }) => e.params?.reason === 'memory-facts-content-conflict' && e.params?.position === 2)
  assert.throws(() => validateMemoryToolArgs({ target: 'memory', operations: Array.from({ length: 65 }, () => ({ action: 'add', facts: 'x' })) }), (e: { params?: Record<string, unknown> }) => e.params?.reason === 'memory-operations')
  // valid mixed batch normalizes each op
  assert.deepEqual(validateMemoryToolArgs({ target: 'memory', operations: [{ action: 'add', facts: 'new' }, { action: 'replace', old_text: 'old', content: 'rep' }, { action: 'remove', old_text: 'gone' }] }).operations, [
    { action: 'add', facts: 'new' }, { action: 'replace', facts: 'rep', old_text: 'old' }, { action: 'remove', old_text: 'gone' },
  ])
})

test('memory tool: add/batch/replace/remove, preview truncation, output shape/render, evidence gate and atomic failure', async () => {
  const f = await makeFixture({ config: { 'memory.entryPreviewChars': 5, 'memory.memoryChars': 120 } })
  try {
    const svc = serviceOf(f)
    const tool = toolFor(f, svc)
    assert.equal(readEntryPreviewChars(f.host.config), 5)
    // add: output shape + truncated preview + render text
    const added = await tool.execute({ target: 'memory', action: 'add', facts: '123456789' }, { agent: AGENT }) as MemoryToolOutput
    assert.deepEqual(added.entries, ['12345'], 'entries are previews truncated to entryPreviewChars graphemes')
    assert.equal(added.ok, true)
    assert.equal(added.chars, 9)
    assert.equal(added.limit, 120)
    assert.equal(typeof added.tokens, 'number')
    assert.equal(added.tokenLimit, undefined)
    assert.equal(added.pending_id, undefined)
    assert.equal(svc.read('memory').raw, '123456789\n')
    const rendered = tool.output.render({}, added)[0]!
    assert.match(rendered.text, /^OK: memory memory updated \(9\/120 chars\)$/)
    // duplicate add → noop, no tx
    const revBefore = f.home.revision()
    const dup = await tool.execute({ target: 'memory', action: 'add', content: '123456789' }, { agent: AGENT }) as MemoryToolOutput
    assert.equal(dup.ok, true)
    assert.match(dup.message, /noop/)
    assert.equal(f.home.revision(), revBefore)
    // batch: replace keeps position, add appends; add-only second op after replace is fine in one batch
    const batch = await tool.execute({ target: 'memory', operations: [{ action: 'replace', old_text: '123456789', facts: 'replaced' }, { action: 'add', facts: 'second' }] }, { agent: AGENT }) as MemoryToolOutput
    assert.equal(batch.ok, true)
    assert.deepEqual(batch.entries, ['repla', 'secon'])
    assert.equal(svc.read('memory').raw, 'replaced\n§\nsecond\n')
    // another session without evidence cannot replace/remove → READ_REQUIRED; after a read evidence it can
    const denied = await rejectsWithCode(tool.execute({ target: 'memory', action: 'replace', old_text: 'second', facts: 'other' }, { agent: AGENT_B }) as Promise<unknown>, 'READ_REQUIRED')
    assert.equal(denied.params?.resource, 'memory:MEMORY.md')
    assert.equal(svc.read('memory').raw, 'replaced\n§\nsecond\n')
    const viewB = svc.read('memory')
    f.home.evidence.record(ACTOR_B, 'memory:MEMORY.md', viewB.hash!, ['memory/MEMORY.md'], 'memory.inject')
    const replaced = await tool.execute({ target: 'memory', action: 'replace', old_text: 'second', facts: 'third' }, { agent: AGENT_B }) as MemoryToolOutput
    assert.equal(replaced.ok, true)
    assert.equal(svc.read('memory').raw, 'replaced\n§\nthird\n')
    // remove via write-observed evidence from the same actor
    const removed = await tool.execute({ target: 'memory', action: 'remove', old_text: 'third' }, { agent: AGENT_B }) as MemoryToolOutput
    assert.equal(removed.ok, true)
    assert.equal(svc.read('memory').raw, 'replaced\n')
    // batch atomicity: a later failing op aborts the whole batch (no add lands)
    const revAtomic = f.home.revision()
    const miss = await rejectsWithCode(tool.execute({ target: 'memory', operations: [{ action: 'add', facts: 'should-not-land' }, { action: 'replace', old_text: 'nope', facts: 'x' }] }, { agent: AGENT }) as Promise<unknown>, 'SKILL_EDIT_NOT_FOUND')
    assert.equal(miss.params?.position, 2)
    assert.equal(svc.read('memory').raw, 'replaced\n')
    assert.equal(f.home.revision(), revAtomic)
    // ambiguous replace (two entries contain the needle) → SKILL_AMBIGUOUS_EDIT, nothing written
    await tool.execute({ target: 'memory', operations: [{ action: 'add', facts: 'dup alpha' }, { action: 'add', facts: 'dup beta' }] }, { agent: AGENT })
    const beforeAmbiguous = svc.read('memory').raw
    await rejectsWithCode(tool.execute({ target: 'memory', action: 'replace', old_text: 'dup', facts: 'x' }, { agent: AGENT }) as Promise<unknown>, 'SKILL_AMBIGUOUS_EDIT')
    assert.equal(svc.read('memory').raw, beforeAmbiguous)
    // user target is separate
    await tool.execute({ target: 'user', action: 'add', facts: 'user fact' }, { agent: AGENT })
    assert.equal(svc.read('user').raw, 'user fact\n')
    assert.ok((svc.read('memory').raw as string).includes('dup alpha'))
    // isConcurrencySafe false
    assert.equal(tool.isConcurrencySafe({}), false)
  } finally {
    await f.close()
  }

  // MEMORY_LIMIT: the batch budget gate is the service's typed error (no write)
  const g = await makeFixture({ config: { 'memory.memoryChars': 10 } })
  try {
    const svc = serviceOf(g)
    const tool = toolFor(g, svc)
    const err = await rejectsWithCode(tool.execute({ target: 'memory', action: 'add', facts: '0123456789AB' }, { agent: AGENT }) as Promise<unknown>, 'MEMORY_LIMIT')
    assert.equal(err.code, 'MEMORY_LIMIT')
    assert.equal(svc.read('memory').raw, null)
  } finally {
    await g.close()
  }
})

test('memory tool: files.enabled=false and unsupported provider are typed errors; diagnostics surface the mismatch', async () => {
  const f = await makeFixture({ config: { 'memory.files.enabled': false } })
  try {
    const svc = serviceOf(f)
    const tool = toolFor(f, svc)
    const err = await rejectsWithCode(tool.execute({ target: 'memory', action: 'add', facts: 'x' }, { agent: AGENT }) as Promise<unknown>, 'MEMORY_UNAVAILABLE')
    assert.equal(err.params?.reason, 'files-disabled')
    assert.equal(svc.read('memory').raw, null)
  } finally {
    await f.close()
  }
  const g = await makeFixture({ config: { 'memory.provider': 'external', 'memory.providerName': 'files' } })
  try {
    const svc = serviceOf(g)
    const tool = toolFor(g, svc)
    const err = await rejectsWithCode(tool.execute({ target: 'memory', action: 'add', facts: 'x' }, { agent: AGENT }) as Promise<unknown>, 'MEMORY_PROVIDER_UNAVAILABLE')
    assert.equal(err.params?.provider, 'external')
    assert.equal(err.params?.providerName, 'files')
    assert.ok(g.diagnostics.snapshot().some((d) => d.area === 'memory' && d.code === 'memory.provider-unavailable'))
    assert.equal(svc.read('memory').raw, null)
  } finally {
    await g.close()
  }
  // matching provider/providerName is accepted (built-in files provider)
  const h = await makeFixture({ config: { 'memory.provider': 'files', 'memory.providerName': 'files' } })
  try {
    const tool = toolFor(h, serviceOf(h))
    const out = await tool.execute({ target: 'memory', action: 'add', facts: 'ok' }, { agent: AGENT }) as MemoryToolOutput
    assert.equal(out.ok, true)
  } finally {
    await h.close()
  }
})

test('memory tool: ApprovalGate stages foreground writes (pending_id), honours stageForeground/origin/sessionPolicy', async () => {
  const f = await makeFixture({ config: { 'evolution-approval.enabled': true, 'evolution-approval.stageForeground': true } })
  try {
    const svc = serviceOf(f)
    const approvalAsk = { overrideOf: () => 'ask', config: { policy: 'ask' } }
    const tool = toolFor(f, svc, { get: (name) => name === 'approval' ? approvalAsk : undefined })
    const staged = await tool.execute({ target: 'memory', action: 'add', facts: 'staged fact' }, { agent: AGENT }) as MemoryToolOutput
    assert.equal(staged.ok, true)
    assert.equal(typeof staged.pending_id, 'string')
    assert.equal(svc.read('memory').raw, null, 'staged memory write is not applied yet')
    const proposal = f.home.read((r) => r.getProposal(staged.pending_id as string))!
    assert.equal(proposal.status, 'pending')
    assert.equal(proposal.kind, 'memory.write')
    const applied = await f.home.decide(staged.pending_id as string, 'approve', { type: 'user', id: 'operator' })
    assert.equal(applied.status, 'applied')
    assert.equal(svc.read('memory').raw, 'staged fact\n')
    // sessionPolicy 'never' (platform approval override) → auto, no staging even with stageForeground
    const never = toolFor(f, svc, { get: (name) => name === 'approval' ? { overrideOf: () => 'never', config: { policy: 'ask' } } : undefined })
    const direct = await never.execute({ target: 'memory', action: 'add', facts: 'never auto' }, { agent: AGENT }) as MemoryToolOutput
    assert.equal(direct.pending_id, undefined)
    assert.equal(svc.read('memory').raw, 'staged fact\n§\nnever auto\n')
  } finally {
    await f.close()
  }

  // stageForeground=false: foreground and subagent auto-apply; review-channel writes stage (background_review)
  const g = await makeFixture({ config: { 'evolution-approval.enabled': true, 'evolution-approval.stageForeground': false } })
  try {
    const svc = serviceOf(g)
    const review = { isReviewSession: (id: string) => id === 'review-1' }
    const tool = toolFor(g, svc, { isReviewSession: review.isReviewSession })
    const fg = await tool.execute({ target: 'memory', action: 'add', facts: 'fg fact' }, { agent: AGENT }) as MemoryToolOutput
    assert.equal(fg.pending_id, undefined)
    assert.equal(svc.read('memory').raw, 'fg fact\n')
    const sub = await tool.execute({ target: 'memory', action: 'add', facts: 'sub fact' }, { agent: SUBAGENT }) as MemoryToolOutput
    assert.equal(sub.pending_id, undefined, 'subagent origin follows the stageForeground=false truth table')
    const reviewOut = await tool.execute({ target: 'memory', action: 'add', facts: 'review fact' }, { agent: REVIEWER }) as MemoryToolOutput
    assert.equal(typeof reviewOut.pending_id, 'string', 'background_review always stages when approval is enabled')
    assert.equal(svc.read('memory').raw, 'fg fact\n§\nsub fact\n')
  } finally {
    await g.close()
  }
})

test('row apply: modelTool switch, evolutionMemory service, provider diagnostic, memory prompt injection and tool registration', async () => {
  function ctxFor(f: Fixture): { ctx: RowContext; tools: Array<{ name: string; execute(args: unknown, exec: unknown): Promise<Record<string, unknown>> }>; provided: Map<string, unknown>; sections: Array<{ name: string; order: number; text: (context: { session?: { id?: string } }) => string }> } {
    const runtime: RuntimeHost = { home: f.home, paths: f.paths, config: f.host.config, diagnostics: f.diagnostics, confirm: async () => 'unavailable', now: f.host.now, history: f.history }
    const tools: Array<{ name: string; execute(args: unknown, exec: unknown): Promise<Record<string, unknown>> }> = []
    const provided = new Map<string, unknown>()
    const sections: Array<{ name: string; order: number; text: (context: { session?: { id?: string } }) => string }> = []
    const systemPrompt = { section: (definition: { name: string; order: number; text: (context: { session?: { id?: string } }) => string }) => { sections.push(definition); return () => { const at = sections.indexOf(definition); if (at >= 0) sections.splice(at, 1) } } }
    const services = new Map<string, unknown>([['evolution', runtime], ['systemPrompt', systemPrompt]])
    const registry = { register: (tool: { name: string; execute(args: unknown, exec: unknown): Promise<Record<string, unknown>> }) => { tools.push(tool); return () => {} } }
    const ctx = {
      get: (name: string) => services.get(name),
      provide: (name: string, value: unknown) => { provided.set(name, value); services.set(name, value); return value },
      effect: (fn: () => (() => void) | void) => fn(),
      inject: (deps: string[], cb: (scope: { get: (n: string) => unknown; effect: (fn: () => (() => void) | void) => unknown }) => void) => {
        if (!deps.includes('tools') && !deps.includes('systemPrompt')) return
        cb({ get: (n: string) => n === 'tools' ? registry : services.get(n), effect: (fn: () => (() => void) | void) => fn() })
      },
    }
    return { ctx: ctx as unknown as RowContext, tools, provided, sections }
  }

  const on = await makeFixture()
  try {
    const fc = ctxFor(on)
    apply(fc.ctx)
    assert.equal(fc.provided.has('evolutionMemory'), true)
    assert.equal(fc.tools.length, 1)
    assert.equal(fc.tools[0]!.name, 'memory')
    assert.equal((await fc.tools[0]!.execute({ target: 'memory', action: 'add', facts: 'via row' }, { agent: AGENT })).ok, true)
    assert.equal(fc.sections.length, 1)
    assert.equal(fc.sections[0]!.name, 'evolution-memory')
    assert.equal(fc.sections[0]!.order, 700)
    assert.match(fc.sections[0]!.text({ session: { id: 'prompt-session' } }), /via row/)
  } finally {
    await on.close()
  }
  // modelTool=false (host form): no tool registered, service still provided
  const off = await makeFixture({ config: { 'memory.modelTool': false } })
  try {
    const fc = ctxFor(off)
    apply(fc.ctx)
    assert.equal(fc.provided.has('evolutionMemory'), true)
    assert.equal(fc.tools.length, 0)
    assert.equal(fc.sections.length, 1, 'memory prompt injection remains when the model tool is disabled')
  } finally {
    await off.close()
  }
  // provider mismatch recorded at assembly even when the tool is not called
  const bad = await makeFixture({ config: { 'memory.provider': 'nope' } })
  try {
    const fc = ctxFor(bad)
    apply(fc.ctx)
    assert.ok(bad.diagnostics.snapshot().some((d) => d.area === 'memory' && d.code === 'memory.provider-unavailable'))
    assert.equal(fc.tools.length, 1)
  } finally {
    await bad.close()
  }
})
