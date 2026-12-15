import { executeOne } from '@deepseek-ai/dsh-evolution-test-support/tool-executor'
// @tier ci-only
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import SkillUsageRegistry from '@deepseek-ai/dsh-evolution-skill-discovery/usage'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import EvolutionApproval from '@deepseek-ai/dsh-evolution-approval'
import * as ToolSkillManage from '../src/index.ts'
import { skillWriteWillMutate } from '../src/index.ts'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SKILLS_GUIDANCE, contentHash, markReviewChannel, clearReviewChannel } from '@deepseek-ai/dsh-evolution-core'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tempHome } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { mountStateStack } from '@deepseek-ai/dsh-evolution-test-support/state-stack'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'

const fakeSessions = new Map<string | undefined, { header: { origin?: string }; append: () => void }>()

function fakeAgent(origin: string | undefined): Agent {
  let session = fakeSessions.get(origin)
  if (session === undefined) {
    session = { header: { origin }, append: () => {} }
    fakeSessions.set(origin, session)
  }
  return { session } as unknown as Agent
}

/** Mount the tool against the testkit's real systemPrompt through the platform port. */
async function mountToolSkillManage(ctx: Context, config?: Record<string, unknown>): Promise<void> {
  ctx.provide('evolutionPlatform', { ports: { systemPrompt: ctx.systemPrompt } })
  await ctx.plugin(ToolSkillManage, config)
}

/** v30: shared approval-replay harness — `executeCore` through the runner, no
 * schema in front (the forged-pending-record route). */
function replayRun(ctx: Context, operation: Record<string, unknown>, libraryOrigin: 'foreground' | 'background_review' = 'foreground') {
  return ctx.evolutionApproval.run('skill', {
    operation,
    origin: 'background_review',
    libraryOrigin,
  }, { interface: 'background_review' })
}

const SKILL = '---\nname: boundary-skill\ndescription: lifecycle boundary test\n---\nBody.\n'

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-skill-manage-'))
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = root
  try {
    const ctx = activationReadyContext()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    // Explicit root keeps the usage sidecar local to this fixture instead of
    // sharing a registry-level default across tests (B7).
    await ctx.plugin(SkillUsageRegistry, { root })
    await mountToolSkillManage(ctx)
    return { ctx, root, previousHome }
  } catch (error) {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    throw error
  }
}

describe('tool-skill-manage', () => {
  it('V7-12: the schema strips non-finite/out-of-range limits so the clamp warn only covers direct construction (0.3.43)', () => {
    // Empirical: schemastery REMOVES the invalid key (no error) — NaN, 0 and
    // Infinity all come back undefined, so the plugin's numericClamped warn
    // can only fire for values that bypass the schema (direct construction /
    // another resolver). The warn was moved AFTER the limit() calls (0.3.43)
    // — its position is now correct for those direct-construction paths.
    const s = (ToolSkillManage.Config as unknown as { ['~standard']: { validate(input: unknown): { value?: { maxSkillNameLength?: number } } } })['~standard']
    for (const candidate of [Number.NaN, 0, Number.POSITIVE_INFINITY]) {
      const result = s.validate({ maxSkillNameLength: candidate })
      const value = result.value?.maxSkillNameLength
      expect(Number.isFinite(value)).toBe(false) // never a legal number reaches the plugin
    }
  })

  it('T1-01: the one will-mutate predicate treats proposal generation as read-only', () => {
    expect(skillWriteWillMutate({ action: 'extract', extract: [{ heading: 'Details', to_skill: 'owner' }] })).toBe(false)
    expect(skillWriteWillMutate({ action: 'extract' })).toBe(false)
    expect(skillWriteWillMutate({ action: 'extract', proposal_id: 'p1' })).toBe(true)
    expect(skillWriteWillMutate({ action: 'review' })).toBe(false)
    expect(skillWriteWillMutate({ action: 'create', name: 'x', content: SKILL })).toBe(true)
  })

  it('A1-01: a staged operation with an anchor replays without a serialized plan', async () => {
    const { ctx, root } = await setup()
    try {
      const created = await executeOne(ctx, {
        callId: ToolCallId('a1-create'), name: 'skill_manage',
        arguments: { action: 'create', name: 'a1-anchor-skill', content: SKILL.replace('boundary-skill', 'a1-anchor-skill') },
        agent: fakeAgent(undefined), signal: new AbortController().signal,
      })
      expect((created.value as { ok?: boolean } | undefined)?.ok).toBe(true)
      const live = await readFile(join(root, 'evolution', 'skills', 'a1-anchor-skill', 'SKILL.md'), 'utf8')
      const pending: Array<unknown> = []
      ctx.provide('evolutionState', {
        listPending: async () => pending,
        savePending: async (record: unknown) => { pending.push(record) },
        tryResolvePending: async () => ({ record: null, applied: false }),
        claimPending: async () => null,
        releasePendingClaim: async () => {},
        loadReviewState: async () => null,
        saveReviewState: async () => {},
      })
      await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
      const replayed = await replayRun(ctx, {
        action: 'update', name: 'a1-anchor-skill',
        content: SKILL.replace('boundary-skill', 'a1-anchor-skill').replace('Body.', 'Body changed.'),
        staged_from_sha256: contentHash(live),
      }, 'foreground')
      expect(replayed.ok, replayed.message).toBe(true)
      expect(await readFile(join(root, 'evolution', 'skills', 'a1-anchor-skill', 'SKILL.md'), 'utf8')).toContain('Body changed.')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('registers the skill_manage tool', async () => {    const ctx = activationReadyContext()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(SkillUsageRegistry, { root: await mkdtemp(join(tmpdir(), 'dsh-skill-usage-')) })
    await mountToolSkillManage(ctx)
    expect(ctx.tools.get('skill_manage')).toBeDefined()
  })

  it('mounts the Hermes SKILLS_GUIDANCE system-prompt section (alignment)', async () => {
    const ctx = activationReadyContext()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(SkillUsageRegistry, { root: await mkdtemp(join(tmpdir(), 'dsh-skill-usage-guidance-')) })
    await mountToolSkillManage(ctx)
    const assembly = await ctx.systemPrompt.assemble()
    const rendered = (assembly.sections ?? []).map(s => (typeof s === 'string' ? s : s.text)).join('\n')
    expect(rendered).toContain('Skills guidance:')
    expect(rendered).toContain('don\'t wait to be asked')
    await ctx.fiber.dispose()
  })

  it('P2-28: usage bookkeeping failure does not turn a landed create into a tool failure', async () => {
    const { ctx } = await setup()
    try {
      ;(ctx.skillUsage as unknown as { ensureRecordCreated: () => Promise<void> }).ensureRecordCreated = async () => { throw new Error('usage down') }
      const result = await executeOne(ctx, {
        callId: ToolCallId('p2-28'), name: 'skill_manage',
        arguments: { action: 'create', name: 'p2-28-skill', content: SKILL.replace('boundary-skill', 'p2-28-skill') },
        agent: fakeAgent(undefined), signal: new AbortController().signal,
      })
      expect(result.isError).toBe(false)
      expect((result.value as { message?: string } | undefined)?.message ?? '').not.toContain('usage down')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('B4: the guidance carries the policy protected list, and reads it at every assembly', async () => {
    const ctx = activationReadyContext()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(SkillUsageRegistry, { root: await mkdtemp(join(tmpdir(), 'dsh-skill-usage-guard-')) })
    await mountToolSkillManage(ctx)
    let protectedNames: string[] = []
    let policyThrows = false
    ctx.provide('evolutionPolicy', {
      get: () => {
        if (policyThrows) throw new Error('policy unavailable')
        return { protectedSkillNames: protectedNames }
      },
    })
    // renderPrompt is where the platform interpolates sections and drops empty ones — the raw
    // assembly still carries the reference text.
    const rendered = async (): Promise<string> => renderPrompt(await ctx.systemPrompt.assemble())
    // No protected names: the variable renders empty, the section is the guidance verbatim, and no
    // unresolved `{{...}}` reference may survive into a request.
    const bare = await rendered()
    // Byte identity, not merely "no extra line": the section text interpolates to the shared
    // constant itself, which is what keeps the guidance's prefix-cache behaviour unchanged.
    expect(bare).toContain(SKILLS_GUIDANCE)
    expect(bare).not.toContain('Protected skills')
    expect(bare).not.toContain('{{')
    protectedNames = ['alpha', 'beta']
    const guarded = await rendered()
    expect(guarded).toContain('Protected skills (do not edit): alpha, beta')
    expect(guarded).not.toContain('{{')
    // The provider is read at EVERY assembly, so a policy change needs neither a reload nor a
    // restart — and the stale names cannot linger in the next request.
    protectedNames = ['gamma']
    const changed = await rendered()
    expect(changed).toContain('Protected skills (do not edit): gamma')
    expect(changed).not.toContain('alpha')
    // A policy service that throws costs the LINE, never the prompt: the provider runs inside
    // prompt assembly, so an unguarded throw here would fail every request of the deployment.
    policyThrows = true
    const degraded = await rendered()
    expect(degraded).toContain(SKILLS_GUIDANCE)
    expect(degraded).not.toContain('Protected skills')
    await ctx.fiber.dispose()
  })

  it('reports the authoring check on create and refuses under descriptionStrict (P0)', async () => {
    const { ctx, root, previousHome } = await setup()
    const execute = (args: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`authoring-${Math.random()}`),
      name: 'skill_manage',
      arguments: args,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    const over = 'A comprehensive skill that lets the agent search arXiv for academic papers using keywords, authors, and categories. '
    const created = await execute({ action: 'create', name: 'authoring-skill', content: SKILL.replace('boundary-skill', 'authoring-skill').replace('lifecycle boundary test', over) })
    expect(created.isError).toBe(false)
    const message = (created.value as { message?: string } | undefined)?.message ?? ''
    expect(message).toContain('Authoring check:')
    expect(message).toContain('超过 60 字符的作者规范上限')
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('requires a summary for every model patch', async () => {
    const { ctx, root, previousHome } = await setup()
    const execute = (args: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`patch-summary-${Math.random()}`),
      name: 'skill_manage',
      arguments: args,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    try {
      await execute({ action: 'create', name: 'summary-patch', content: SKILL.replace('boundary-skill', 'summary-patch') })
      const missing = await execute({ action: 'patch', name: 'summary-patch', old_string: 'Body.', new_string: 'Changed.' })
      expect((missing.value as { message?: string } | undefined)?.message ?? '').toContain('必须提供 summary')
      const complete = await execute({ action: 'patch', summary: 'change body', name: 'summary-patch', old_string: 'Body.', new_string: 'Changed.' })
      expect((complete.value as { ok?: boolean } | undefined)?.ok).toBe(true)
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  })

  it('V27 G5.1: the description names replace_all/file_path, and a missing argument names itself', async () => {
    const { ctx, root, previousHome } = await setup()
    const tool = ctx.tools.get('skill_manage') as unknown as { description?: string } | undefined
    // The two fields the model could not discover from the tool contract.
    // Model-visible description has a token budget; a cap catches accidental
    // bloat without forcing every copy edit to update an exact pin.
    expect((tool?.description ?? '').length).toBeLessThanOrEqual(6000)
    expect(tool?.description ?? '').toContain('replace_all')
    expect(tool?.description ?? '').toContain('file_path')
    expect(tool?.description ?? '').toContain('extract')
    const execute = (args: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`g51-${Math.random()}`),
      name: 'skill_manage',
      arguments: args,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    await execute({ action: 'create', name: 'g51-skill', content: SKILL.replace('boundary-skill', 'g51-skill') })
    // An omitted argument is named with the action, not surfaced as an empty
    // string downstream ("File not found: ").
    const missing = await execute({ action: 'patch', summary: 'test patch', name: 'g51-skill', new_string: 'x' })
    const missingMessage = (missing.value as { message?: string } | undefined)?.message ?? ''
    expect(missingMessage).toContain('patch requires')
    expect(missingMessage).toContain('old_string')
    // A first-occurrence-only patch reports how many anchors the file carried,
    // so a multi-site edit is never half-applied in silence.
    const content = '---\nname: g51-repeat\ndescription: repeat anchor test\n---\n\nSay hi. Say hi.\n'
    await execute({ action: 'create', name: 'g51-repeat', content })
    const patched = await execute({ action: 'patch', summary: 'test patch', name: 'g51-repeat', old_string: 'Say hi.', new_string: 'Say bye.' })
    const patchMessage = (patched.value as { message?: string } | undefined)?.message ?? ''
    expect(patchMessage).toContain('FIRST of 2 occurrences')
    expect(patchMessage).toContain('replace_all=true')
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('v20 (D-1): a non-string scalar arg is refused structurally, not as a bare TypeError', async () => {
    const { ctx, root, previousHome } = await setup()
    const execute = (args: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`scalar-guard-${Math.random()}`),
      name: 'skill_manage',
      arguments: args,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    // A non-string `name` / `old_string` used to escape as a bare TypeError
    // from SkillLibrary (`name.trim is not a function` / `md.includes`) when
    // garbage slipped past the schema (the F-07/V8-09 class). Whichever line
    // fires — schema validation first, the executeCore scalar guard second —
    // the refusal is STRUCTURED, never a raw TypeError (same shape as the
    // V8-09 restructure test above).
    const badName = await execute({ action: 'create', name: 42, content: SKILL })
    expect(badName.isError).toBe(true)
    const nameBox = badName.value as { message?: string } | undefined
    expect(nameBox?.message ?? '').not.toContain('TypeError')
    const badPatch = await execute({ action: 'patch', summary: 'test patch', name: 'scalar-guard-skill', old_string: 7 })
    expect(badPatch.isError).toBe(true)
    const patchBox = badPatch.value as { message?: string } | undefined
    expect(patchBox?.message ?? '').not.toContain('TypeError')
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('an approved patch replays against the bytes the operator saw, not the current bytes', async () => {
    const { ctx, root } = await setup()
    try {
      const created = await executeOne(ctx, {
        callId: ToolCallId('patch-anchor-create'), name: 'skill_manage',
        arguments: { action: 'create', name: 'patch-anchor-skill', content: SKILL.replace('boundary-skill', 'patch-anchor-skill') },
        agent: fakeAgent(undefined), signal: new AbortController().signal,
      })
      expect((created.value as { ok?: boolean } | undefined)?.ok).toBe(true)
      const pending: Array<unknown> = []
      ctx.provide('evolutionState', {
        listPending: async () => pending,
        savePending: async (record: unknown) => { pending.push(record) },
        tryResolvePending: async () => ({ record: null, applied: false }),
        claimPending: async () => null,
        releasePendingClaim: async () => {},
        loadReviewState: async () => null,
        saveReviewState: async () => {},
      })
      await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
      // The staged anchor is the OLD body; the live target still has it, so this
      // call proves the anchor travels through the replay path. A second replay
      // with the same anchor after the first write must then be refused.
      const live = await readFile(join(root, 'evolution', 'skills', 'patch-anchor-skill', 'SKILL.md'), 'utf8')
      const stale = await replayRun(ctx, {
        action: 'patch', summary: 'stale replay', name: 'patch-anchor-skill',
        old_string: 'Body.', new_string: 'Body changed.', staged_from_sha256: contentHash(live + '\nchanged'),
      })
      expect(stale.ok).toBe(false)
      const message = stale.message
      expect(message).toContain('SKILL_STALE_VERSION')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('an approved section patch replays against the staged body anchor', async () => {
    const { ctx } = await setup()
    try {
      const content = '---\nname: section-anchor-skill\ndescription: section anchor probe\n---\n## Details\nold text\n'
      const created = await executeOne(ctx, {
        callId: ToolCallId('section-anchor-create'), name: 'skill_manage',
        arguments: { action: 'create', name: 'section-anchor-skill', content },
        agent: fakeAgent(undefined), signal: new AbortController().signal,
      })
      expect((created.value as { ok?: boolean } | undefined)?.ok).toBe(true)
      const pending: Array<unknown> = []
      ctx.provide('evolutionState', {
        listPending: async () => pending,
        savePending: async (record: unknown) => { pending.push(record) },
        tryResolvePending: async () => ({ record: null, applied: false }),
        claimPending: async () => null,
        releasePendingClaim: async () => {},
        loadReviewState: async () => null,
        saveReviewState: async () => {},
      })
      await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
      const stale = await replayRun(ctx, {
        action: 'patch', summary: 'stale section replay', name: 'section-anchor-skill',
        section: { heading: 'Details', content: 'replacement' },
        staged_from_sha256: contentHash(content + '\nchanged'),
      })
      expect(stale.ok).toBe(false)
      expect(stale.message).toContain('SKILL_STALE_VERSION')
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('v21 (R-2) + issue #29: a schema-bypassed record WITHOUT a plan is refused before any raw-arg execution', async () => {
    // The tool schema rejects a non-string scalar BEFORE executeCore. The old
    // replay channel re-ran executeCore on the raw stored args, so this test
    // pinned the scalar gate there. Plan-ized replay removed that channel: a
    // record that names no plan (the forged-record route) is refused BEFORE any
    // arg is read, so the raw-arg surface no longer exists at all.
    const { ctx, root, previousHome } = await setup()
    const pending: Array<unknown> = []
    ctx.provide('evolutionState', {
      listPending: async () => pending,
      savePending: async (record: unknown) => { pending.push(record) },
      tryResolvePending: async () => ({ record: null, applied: false }),
      claimPending: async () => null,
      releasePendingClaim: async () => {},
      loadReviewState: async () => null,
      saveReviewState: async () => {},
    })
    await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
    expect(ctx.evolutionApproval.hasRunner('skill')).toBe(true)

    const badName = await replayRun(ctx, { action: 'create', name: 42, content: SKILL })
    expect(badName.ok).toBe(false)
    expect(badName.message).toContain('没有保存可回放的计划')
    const badPatch = await replayRun(ctx, { action: 'patch', summary: 'test patch', name: 'scalar-guard-skill', old_string: 7 })
    expect(badPatch.ok).toBe(false)
    expect(badPatch.message).toContain('没有保存可回放的计划')
    const badMove = await replayRun(ctx, { action: 'restructure', name: 'scalar-guard-skill', restructure: [{ heading: 9, to_file: 'references/x.md' }] })
    expect(badMove.ok).toBe(false)
    expect(badMove.message).toContain('没有保存可回放的计划')
    expect(badMove.message).not.toContain('TypeError')
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('V24-20a: a forged restructure record (null ELEMENT, no plan) is refused structurally, never a TypeError', async () => {
    const { ctx, root, previousHome } = await setup()
    const pending: Array<unknown> = []
    ctx.provide('evolutionState', {
      listPending: async () => pending,
      savePending: async (record: unknown) => { pending.push(record) },
      tryResolvePending: async () => ({ record: null, applied: false }),
      claimPending: async () => null,
      releasePendingClaim: async () => {},
      loadReviewState: async () => null,
      saveReviewState: async () => {},
    })
    await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
    // `restructure: [null]` used to throw reading `.heading` of null inside the
    // map. A forged record has no plan, and a plan-less restructure is refused
    // before the rewrite — the plan is the only replayable form now.
    const nullElement = await ctx.evolutionApproval.run('skill', {
      operation: { action: 'restructure', name: 'element-guard-skill', restructure: [null] },
      origin: 'foreground',
      libraryOrigin: 'foreground',
    }, { interface: 'background_review' })
    expect(nullElement.ok).toBe(false)
    expect(nullElement.message).toContain('没有保存可回放的计划')
    expect(nullElement.message).not.toContain('TypeError')
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('reports the write-point frontmatter auto-quote on create (0.3.11)', async () => {
    const { ctx, root, previousHome } = await setup()
    const execute = (args: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`norm-${Math.random()}`),
      name: 'skill_manage',
      arguments: args,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    const created = await execute({ action: 'create', name: 'norm-skill', content: SKILL.replace('boundary-skill', 'norm-skill').replace('lifecycle boundary test', 'Search: arXiv papers by keyword.') })
    expect(created.isError).toBe(false)
    const message = (created.value as { message?: string } | undefined)?.message ?? ''
    expect(message).toContain('frontmatter auto-quoted (YAML compatibility): description')
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('refuses an over-bar description when descriptionStrict is enabled (P0)', async () => {
    const root = await tempHome('dsh-skill-strict-')
    const ctx = activationReadyContext()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(SkillUsageRegistry, { root })
    await mountToolSkillManage(ctx, { descriptionStrict: true })
    const over = 'A comprehensive skill that lets the agent search arXiv for academic papers using keywords, authors, and categories. '
    const result = await executeOne(ctx, {
      callId: ToolCallId(`strict-${Math.random()}`),
      name: 'skill_manage',
      arguments: { action: 'create', name: 'strict-skill', content: SKILL.replace('boundary-skill', 'strict-skill').replace('lifecycle boundary test', over) },
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    expect(result.isError).toBe(false)
    expect((result.value as { ok?: boolean; message?: string } | undefined)?.ok).toBe(false)
    expect((result.value as { message?: string } | undefined)?.message ?? '').toContain('超过严格上限')
    await ctx.fiber.dispose()
  })

  it('marks review-created skills for curator lifecycle management, but not foreground writes', async () => {
    const { ctx, root, previousHome } = await setup()
    const execute = async (origin: string | undefined, name: string) => executeOne(ctx, {
      callId: ToolCallId(`create-${origin ?? 'foreground'}-${name}`),
      name: 'skill_manage',
      arguments: { action: 'create', name, content: SKILL.replace('boundary-skill', name) },
      agent: fakeAgent(origin),
      signal: new AbortController().signal,
    })
    const background = await execute('subagent', 'review-created')
    expect(background.isError).toBe(false)
    const foreground = await execute(undefined, 'foreground-created')
    expect(foreground.isError).toBe(false)

    const usage = await ctx.skillUsage.report()
    expect(usage.get('review-created')?.created_by).toBe('agent')
    expect(usage.get('foreground-created')?.created_by).toBeNull()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('review and skip are read-only: no counters, no mutation events', async () => {
    const { ctx, root, previousHome } = await setup()
    let mutationEvents = 0
    ctx.on('evolution/skill-mutated', () => { mutationEvents += 1 })
    const execute = (arguments_: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`review-skip-${Math.random()}`),
      name: 'skill_manage',
      arguments: arguments_,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    const created = await execute({ action: 'create', name: 'audit-skill', content: SKILL.replace('boundary-skill', 'audit-skill') })
    expect(created.isError).toBe(false)
    expect(mutationEvents).toBe(1)
    const review = await execute({ action: 'review' })
    expect(review.isError).toBe(false)
    const reviewText = (review.value as { message?: string } | undefined)?.message ?? ''
    expect(reviewText).toContain('Skills:')
    expect(reviewText).toMatch(/audit-skill .*chars:\d+/)
    // Create is authorship, not a patch (rc.44 M3-3.3): the counter stays 0
    // so mutation maturity is not inflated by mere creation.
    const patchesBefore = (await ctx.skillUsage.report()).get('audit-skill')?.patch_count ?? 0
    expect(patchesBefore).toBe(0)
    // P3 (v15): 'skip' was removed from the enum (zero callers, dead surface) —
    // 'list' is the remaining read-only probe for the counter assertion.
    const listing = await execute({ action: 'list' })
    expect(listing.isError).toBe(false)
    expect((listing.value as { message?: string } | undefined)?.message ?? '').toContain('audit-skill')
    // G7.2/F-2 single-criteria fixture: ALL FOUR read-only actions go through the one
    // `isReadOnlyAction` predicate, so each of them must leave the counters and the mutation stream
    // alone. `pin`/`unpin` joined the enum later — this is the half that used to be asserted for
    // `list`/`review` only.
    for (const action of ['pin', 'unpin']) {
      const result = await execute({ action, name: 'audit-skill' })
      expect(result.isError, action).toBe(false)
    }
    // Read-only actions neither bump counters nor emit mutation events. The
    // usage sidecar may be shared across fixtures, so assert on the delta.
    expect(mutationEvents).toBe(1)
    const usage = await ctx.skillUsage.report()
    expect(usage.get('audit-skill')?.patch_count).toBe(patchesBefore)
    expect(usage.get('audit-skill')?.use_count).toBe(0)
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('review text aggregates quality-warned skills into one guidance line', async () => {
    const { ctx, root, previousHome } = await setup()
    const execute = (arguments_: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`quality-warn-${Math.random()}`),
      name: 'skill_manage',
      arguments: arguments_,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    await execute({ action: 'create', name: 'warned-skill', content: SKILL.replace('boundary-skill', 'warned-skill') })
    await ctx.skillUsage.setFeedbackQuality('warned-skill', 0.1, true)
    const review = await execute({ action: 'review' })
    expect(review.isError).toBe(false)
    const message = (review.value as { message?: string } | undefined)?.message ?? ''
    expect(message).toContain('Warning skills (1): warned-skill')
    expect(message).toContain('consider consolidating')
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('review text marks protection with [pinned] (N-1)', async () => {
    const { ctx, root, previousHome } = await setup()
    const execute = (arguments_: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`pin-mark-${Math.random()}`),
      name: 'skill_manage',
      arguments: arguments_,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    await execute({ action: 'create', name: 'pinned-review', content: SKILL.replace('boundary-skill', 'pinned-review') })
    await execute({ action: 'pin', name: 'pinned-review' })
    const review = await execute({ action: 'review' })
    expect(review.isError).toBe(false)
    const message = (review.value as { message?: string } | undefined)?.message ?? ''
    expect(message).toContain('- pinned-review')
    expect(message).toContain('[pinned]')
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('action=update gets the same authoring strict gate as create', async () => {
    const root = await tempHome('dsh-skill-strict-edit-')
    const ctx = activationReadyContext()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(SkillUsageRegistry, { root })
    await mountToolSkillManage(ctx, { descriptionStrict: true })
    const over = 'A comprehensive skill that lets the agent search arXiv for academic papers using keywords, authors, and categories. '
    // update is the one full-content write path; the gate must not be bypassable.
    const result = await executeOne(ctx, {
      callId: ToolCallId(`update-strict-${Math.random()}`),
      name: 'skill_manage',
      arguments: { action: 'update', name: 'update-strict', content: SKILL.replace('boundary-skill', 'update-strict').replace('lifecycle boundary test', over) },
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    expect((result.value as { ok?: boolean } | undefined)?.ok).toBe(false)
    expect((result.value as { message?: string } | undefined)?.message ?? '').toContain('超过严格上限')
    await ctx.fiber.dispose()
  })

  it('action=restructure moves a body section to references/ (B)', async () => {
    const root = await tempHome('dsh-skill-restructure-')
    const ctx = activationReadyContext()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(SkillUsageRegistry, { root })
    await mountToolSkillManage(ctx)
    const body = `---
name: fat-body
description: restructure fixture.
---

# Fat Body

## Details log

- rc.99 detail

## Usage

Use it.
`
    const created = await executeOne(ctx, {
      callId: ToolCallId(`restructure-create-${Math.random()}`),
      name: 'skill_manage',
      arguments: { action: 'create', name: 'fat-body', content: body },
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    expect((created.value as { ok?: boolean } | undefined)?.ok).toBe(true)
    const moved = await executeOne(ctx, {
      callId: ToolCallId(`restructure-move-${Math.random()}`),
      name: 'skill_manage',
      arguments: { action: 'restructure', name: 'fat-body', restructure: [{ heading: 'Details log', to_file: 'references/log.md' }] },
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    expect((moved.value as { ok?: boolean } | undefined)?.ok).toBe(true)
    const md = await readFile(join(root, 'evolution', 'skills', 'fat-body', 'SKILL.md'), 'utf8')
    expect(md).toContain('> 详见 references/log.md')
    expect(md).not.toContain('rc.99')
    const sidecar = await ctx.skillUsage.report()
    expect(sidecar.get('fat-body')?.patch_count).toBe(1)
    await ctx.fiber.dispose()
  })

  it('action=extract is two steps: persist a proposal, then apply its id', async () => {
    const root = await tempHome('dsh-skill-extract-')
    const ctx = activationReadyContext()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(SkillUsageRegistry, { root })
    await mountToolSkillManage(ctx)
    const source = `---
name: extract-source
description: extract fixture.
---

# Source

Intro.

## Details

reusable detail

## Usage

Use it.
`
    const target = `---
name: extract-target
description: owner fixture.
---

# Target

Existing.
`
    const execute = (arguments_: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`extract-${Math.random()}`),
      name: 'skill_manage',
      arguments: arguments_,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    expect((await execute({ action: 'create', name: 'extract-source', content: source })).value?.ok).toBe(true)
    expect((await execute({ action: 'create', name: 'extract-target', content: target })).value?.ok).toBe(true)
    await writeFile(join(root, 'evolution', 'skills', 'extract-target', '.hermes-managed'), '')
    const planned = await execute({ action: 'extract', name: 'extract-source', owner_covers: true, extract: [{ heading: 'Details', to_skill: 'extract-target' }] })
    expect(planned.value?.ok).toBe(true)
    const proposalId = (planned.value as { proposal_id?: string }).proposal_id
    expect(proposalId).toBeTruthy()
    expect((planned.value as { message?: string }).message ?? '').toContain('outcome=extract')
    // Proposal generation never writes the skill.
    expect(await readFile(join(root, 'evolution', 'skills', 'extract-source', 'SKILL.md'), 'utf8')).toContain('reusable detail')
    const extracted = await execute({ action: 'extract', name: 'extract-source', proposal_id: proposalId, summary: 'extract details into target' })
    expect(extracted.value?.ok).toBe(true)
    const sourceMd = await readFile(join(root, 'evolution', 'skills', 'extract-source', 'SKILL.md'), 'utf8')
    const targetMd = await readFile(join(root, 'evolution', 'skills', 'extract-target', 'SKILL.md'), 'utf8')
    expect(sourceMd).toContain('This capability now lives in extract-target')
    expect(sourceMd).not.toContain('reusable detail')
    expect(targetMd).toContain('## Details')
    expect(targetMd).toContain('reusable detail')
    const empty = await execute({ action: 'extract', name: 'extract-source' })
    expect(empty.value?.ok).toBe(false)
    expect((empty.value as { message?: string }).message ?? '').toContain('extract 需要 extract items')
    const gap = await execute({ action: 'extract', name: 'extract-source', extract: [{ heading: 'Usage', to_skill: 'missing-owner' }] })
    expect(gap.value?.ok).toBe(true)
    const gapId = (gap.value as { proposal_id?: string }).proposal_id
    expect(gapId).toBeTruthy()
    const gapApply = await execute({ action: 'extract', name: 'extract-source', proposal_id: gapId, summary: 'apply gap proposal' })
    expect(gapApply.value?.ok).toBe(false)
    expect((gapApply.value as { message?: string }).message ?? '').toContain('owner-gap')
    await ctx.fiber.dispose()
  })

  it('S1: a write over the token soft line gets one neutral size fact, a smaller one does not', async () => {
    const { ctx, root, previousHome } = await setup()
    const execute = (arguments_: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId('s1-' + Math.random()),
      name: 'skill_manage',
      arguments: arguments_,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    const skill = (name: string, chars: number) => '---\nname: ' + name + '\ndescription: size fixture.\n---\n\n' + 'x'.repeat(chars)
    const big = await execute({ action: 'create', name: 'big-write', content: skill('big-write', 22_500) })
    expect((big.value as { ok?: boolean } | undefined)?.ok).toBe(true)
    expect((big.value as { message?: string } | undefined)?.message ?? '').toContain('保持不改是合法的')
    const small = await execute({ action: 'create', name: 'small-write', content: skill('small-write', 21_000) })
    expect((small.value as { ok?: boolean } | undefined)?.ok).toBe(true)
    expect((small.value as { message?: string } | undefined)?.message ?? '').not.toContain('保持不改是合法的')
    await ctx.fiber.dispose()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }, 15_000)

  it('T-13: limit schemas reject zero/negative values at configuration time (0.3.18)', () => {
    const validate = (value: unknown): boolean => {
      const result = (ToolSkillManage.Config as unknown as { ['~standard']: { validate(input: unknown): { value?: unknown; issues?: unknown } } })['~standard'].validate(value)
      return result.issues === undefined
    }
    expect(validate({ maxSkillNameLength: 0 })).toBe(false)
    expect(validate({ maxDescriptionLength: -1 })).toBe(false)
    expect(validate({ skillContentChars: 0 })).toBe(false)
    expect(validate({ maxSkillFileBytes: -5 })).toBe(false)
    expect(validate({})).toBe(true)
    expect(validate({ maxSkillNameLength: 1 })).toBe(true)
  })

  it('V4-27: a no-op update/patch (byte-equivalent, noop:true) is not counted as a modification', async () => {
    const { ctx, root, previousHome } = await setup()
    const execute = (arguments_: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`noop-${Math.random()}`),
      name: 'skill_manage',
      arguments: arguments_,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    await execute({ action: 'create', name: 'noop-skill', content: SKILL.replace('boundary-skill', 'noop-skill') })
    // Create is authorship (not a patch): the counter starts at 0.
    expect((await ctx.skillUsage.report()).get('noop-skill')?.patch_count).toBe(0)
    // An update with byte-equivalent content returns core noop:true; the tool
    // gate `result.noop !== true` must NOT bump the mutation counter.
    const onDisk = await readFile(join(root, 'evolution', 'skills', 'noop-skill', 'SKILL.md'), 'utf8')
    const updated = await execute({ action: 'update', name: 'noop-skill', content: onDisk })
    expect((updated.value as { ok?: boolean } | undefined)?.ok).toBe(true)
    expect((updated.value as { message?: string } | undefined)?.message ?? '').toContain('未变更')
    expect((await ctx.skillUsage.report()).get('noop-skill')?.patch_count).toBe(0)
    // A patch whose old_string already equals the replacement is also noop.
    const patched = await execute({ action: 'patch', summary: 'test patch', name: 'noop-skill', old_string: 'Body.', new_string: 'Body.' })
    expect((patched.value as { ok?: boolean } | undefined)?.ok).toBe(true)
    expect((patched.value as { message?: string } | undefined)?.message ?? '').toContain('未变更')
    expect((await ctx.skillUsage.report()).get('noop-skill')?.patch_count).toBe(0)
    // A real patch still counts exactly once (the gate is noop-only, not
    // suppression of all patches).
    const realPatch = await execute({ action: 'patch', summary: 'test patch', name: 'noop-skill', old_string: 'Body.', new_string: 'Body.\n\nNew content.' })
    expect((realPatch.value as { ok?: boolean } | undefined)?.ok).toBe(true)
    expect((await ctx.skillUsage.report()).get('noop-skill')?.patch_count).toBe(1)
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('V6-06: NaN numeric limits fall back to the defaults and stay enforced (0.3.35)', async () => {
    const root = await tempHome('dsh-skill-manage-nan-')
    const ctx = activationReadyContext()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(SkillUsageRegistry, { root })
    // NaN passes the number schema (`z.number().min(1)`), so the assembly
    // clamp is the net that must keep the DEFAULT limits enforced — a NaN
    // limit would make every comparison false and silently unlimit writes.
    await mountToolSkillManage(ctx, {
      maxSkillNameLength: NaN,
      maxDescriptionLength: NaN,
      skillContentChars: NaN,
      maxSkillFileBytes: NaN,
    })
    const longName = 'n'.repeat(65)
    const created = await executeOne(ctx, {
      callId: ToolCallId(`nan-${Math.random()}`),
      name: 'skill_manage',
      arguments: { action: 'create', name: longName, content: SKILL.replace('boundary-skill', longName) },
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    expect(created.isError).toBe(false)
    expect((created.value as { ok?: boolean } | undefined)?.ok).toBe(false)
  })

  it('V6-15: a byte-equivalent write_file is a no-op — no patch_count bump (0.3.36)', async () => {
    const { ctx, root, previousHome } = await setup()
    const execute = (arguments_: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`wf-${Math.random()}`),
      name: 'skill_manage',
      arguments: arguments_,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    await execute({ action: 'create', name: 'wf-skill', content: SKILL.replace('boundary-skill', 'wf-skill') })
    const first = await execute({ action: 'write_file', name: 'wf-skill', file_path: 'references/notes.md', file_content: 'line one\n' })
    expect((first.value as { ok?: boolean } | undefined)?.ok).toBe(true)
    expect((await ctx.skillUsage.report()).get('wf-skill')?.patch_count).toBe(1)
    // A repeated write with identical content used to re-audit, re-emit the
    // mutation event and bump patch_count (V4-27 discipline covers update/patch
    // only). The noop must keep the counter — the sum is real modification.
    const second = await execute({ action: 'write_file', name: 'wf-skill', file_path: 'references/notes.md', file_content: 'line one\n' })
    expect((second.value as { ok?: boolean } | undefined)?.ok, (second.value as { message?: string } | undefined)?.message).toBe(true)
    expect((second.value as { message?: string } | undefined)?.message ?? '').toContain('未变更')
    expect((await ctx.skillUsage.report()).get('wf-skill')?.patch_count).toBe(1)
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('V8-09: a non-array restructure argument is a structured refusal, not a TypeError (0.3.47)', async () => {
    const { ctx, root, previousHome } = await setup()
    const execute = (arguments_: Record<string, unknown>) => executeOne(ctx, {
      callId: ToolCallId(`v809-${Math.random()}`),
      name: 'skill_manage',
      arguments: arguments_,
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    const result = await execute({ action: 'restructure', name: 'anything', restructure: 5 })
    // The tool schema rejects the malformed value first (isError with a schema
    // message); the executeCore Array.isArray guard is the second line for a
    // value that slips past — either way it is a STRUCTURED refusal, never a
    // bare `.map` TypeError.
    expect(result.isError).toBe(true)
    const box = result.value as { message?: string } | undefined
    expect(box?.message ?? '').not.toContain('TypeError')
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('V10-03 (P2-18): threatExemptLabels defaults to empty (strict scan unchanged) and accepts a label list', () => {
    const s = (ToolSkillManage.Config as unknown as { ['~standard']: { validate(input: unknown): { value?: { threatExemptLabels?: string[] } } } })['~standard']
    // Default: empty list — the ANY-hit-blocks threat behavior is unchanged
    // unless a deployment explicitly opts labels in.
    expect(s.validate({}).value?.threatExemptLabels).toEqual([])
    const configured = s.validate({ threatExemptLabels: ['release-doc-examples', 'authorized-keys-docs'] })
    expect(configured.value?.threatExemptLabels).toEqual(['release-doc-examples', 'authorized-keys-docs'])
  })

  it('V10-03 (P2-18): mounting with threatExemptLabels constructs the library and registers the tool', async () => {
    const ctx = activationReadyContext()
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(SkillUsageRegistry, { root: await mkdtemp(join(tmpdir(), 'dsh-skill-usage-exempt-')) })
    // The pass-through forwards the labels to the SkillLibrary options
    // (`threatExemptLabels` → core ScanOptions.excludeLabels, linked core
    // change in plan batch 3a.3); the construction itself must stay clean.
    await mountToolSkillManage(ctx, { threatExemptLabels: ['release-doc-examples'] })
    expect(ctx.tools.get('skill_manage')).toBeDefined()
  })
})



it('v29 TSM-01: an inherited-name action (`constructor`) yields the structured refusal, not a TypeError', async () => {
  const { ctx, root, previousHome } = await setup()
  // EvolutionApproval's static inject is ['evolutionState'] — without a
  // provider the service never starts and the replay runner is unreachable.
  ctx.provide('evolutionState', {
    listPending: async () => [],
    savePending: async () => {},
    tryResolvePending: async () => ({ record: null, applied: false }),
    claimPending: async () => null,
    releasePendingClaim: async () => {},
    loadReviewState: async () => null,
    saveReviewState: async () => {},
  })
  await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
  // The approval replay runner invokes executeCore with STORED args and no
  // schema in front of it — the exact channel where the un-guarded
  // REQUIRED_ARGS index resolved `constructor`/`toString` to inherited
  // functions, `?? []` never fired, and `.filter` threw a bare TypeError.

  for (const hostile of ['constructor', 'toString', 'hasOwnProperty']) {
    const result = await replayRun(ctx, { action: hostile })
    expect(result.ok).toBe(false)
    expect(result.message).toContain(`未知动作「${hostile}」`)
    expect(result.message).not.toContain('TypeError')
  }
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

it('v30 REV-02: a replayed write onto a policy-protected skill is refused (background origin only)', async () => {
  const { ctx, root, previousHome } = await setup()
  ctx.provide('evolutionState', {
    listPending: async () => [],
    savePending: async () => {},
    tryResolvePending: async () => ({ record: null, applied: false }),
    claimPending: async () => null,
    releasePendingClaim: async () => {},
    loadReviewState: async () => null,
    saveReviewState: async () => {},
  })
  // The plan gate enforces protectedSkillNames at VALIDATION time; the replay
  // channel executes STORED plans — one accepted under an older policy must
  // not land on a skill the CURRENT policy protects.
  ctx.provide('evolutionPolicy', {
    get: () => ({ protectedSkillNames: ['guarded-skill'] }),
  })
  await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
  // Foreground create of the (now-protected) name is operator freedom.
  const created = await replayRun(ctx, { action: 'create', name: 'guarded-skill', content: SKILL.replace('boundary-skill', 'guarded-skill') }, 'foreground')
  expect(created.ok).toBe(true)
  // The replay (autonomous origin) onto the protected name is refused by the
  // CURRENT policy, even though the tool channel itself would allow it. The
  // record carries a plan (here derived from the anchored operation) so the
  // replay reaches the execution-point gates instead of the no-plan refusal.
  const current = await readFile(join(root, 'evolution', 'skills', 'guarded-skill', 'SKILL.md'), 'utf8')
  const replayed = await replayRun(ctx, { action: 'update', name: 'guarded-skill', content: SKILL.replace('boundary-skill', 'guarded-skill').replace('lifecycle boundary test', 'updated body'), staged_from_sha256: contentHash(current) }, 'background_review')
  expect(replayed.ok).toBe(false)
  expect(replayed.message).toContain('protectedSkillNames')
  // C3-07: the library trims skill names, so the gate must trim too — a
  // whitespace-padded name addresses the same protected skill.
  const padded = await replayRun(ctx, { action: 'update', name: ' guarded-skill ', content: SKILL.replace('boundary-skill', 'guarded-skill').replace('lifecycle boundary test', 'padded body'), staged_from_sha256: contentHash(current) }, 'background_review')
  expect(padded.ok).toBe(false)
  expect(padded.message).toContain('protectedSkillNames')
  // The foreground channel stays open.
  const foreground = await replayRun(ctx, { action: 'update', name: 'guarded-skill', content: SKILL.replace('boundary-skill', 'guarded-skill').replace('lifecycle boundary test', 'operator body'), staged_from_sha256: contentHash(current) }, 'foreground')
  expect(foreground.ok, foreground.message).toBe(true)
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

it('P1-2: a plan replay re-checks policy-protection at approve time', async () => {
  const root = await tempHome('dsh-p12-approve-')
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = root
  const ctx = await mountStateStack(root, { evolution: true, approval: true })
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(SkillUsageRegistry, { root })
  await ctx.plugin(ToolSkillManage)
  await mkdir(join(root, 'evolution', 'skills', 'guarded-plan'), { recursive: true })
  const initial = SKILL.replace('boundary-skill', 'guarded-plan')
  await writeFile(join(root, 'evolution', 'skills', 'guarded-plan', 'SKILL.md'), initial)
  const session = {
    id: 'p12-approve',
    header: { origin: 'subagent' },
    readEvents: () => [
      { type: 'tool/call', data: { callId: 'p12-read', name: 'skill', arguments: JSON.stringify({ name: 'guarded-plan' }) } },
      { type: 'tool/result', data: { isError: false, message: { source: { callId: 'p12-read' }, content: [] } } },
    ],
  }
  const staged = await executeOne(ctx, {
    callId: ToolCallId('p12-stage'),
    name: 'skill_manage',
    arguments: { action: 'update', name: 'guarded-plan', content: initial.replace('lifecycle boundary test', 'review body') },
    agent: { session } as unknown as Agent,
    signal: new AbortController().signal,
  })
  expect((staged.value as { pending_id?: string } | undefined)?.pending_id).toBeTruthy()
  const pending = await ctx.evolutionApproval.list('pending')
  expect(pending.length).toBe(1)
  ctx.provide('evolutionPolicy', { get: () => ({ protectedSkillNames: ['guarded-plan'] }) })
  const approved = await ctx.evolutionApproval.approve(pending[0]!.id, { channel: 'command', principal: 'owner', deploymentAllowsRemote: false } as never)
  expect(approved.ok).toBe(false)
  expect(approved.message).toContain('protectedSkillNames')
  expect(await readFile(join(root, 'evolution', 'skills', 'guarded-plan', 'SKILL.md'), 'utf8')).toBe(initial)
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

it('P2-APPROVE: real approve() replays create/update/patch/write_file/remove_file plans', async () => {
  const root = await tempHome('dsh-approve-flow-')
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = root
  const ctx = await mountStateStack(root, { evolution: true, approval: true })
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(SkillUsageRegistry, { root })
  await ctx.plugin(ToolSkillManage)
  const skillPath = (): string => join(root, 'evolution', 'skills', 'approve-flow', 'SKILL.md')
  const supportPath = (): string => join(root, 'evolution', 'skills', 'approve-flow', 'references', 'a.md')
  const skillRead = (name: string): readonly unknown[] => [
    { type: 'tool/call', data: { callId: 'r-' + name, name: 'skill', arguments: JSON.stringify({ name }) } },
    { type: 'tool/result', data: { isError: false, message: { source: { callId: 'r-' + name }, content: [] } } },
  ]
  const fileRead = (path: string): readonly unknown[] => [
    { type: 'tool/call', data: { callId: 'f-' + path, name: 'read', arguments: JSON.stringify({ file_path: path }) } },
    { type: 'tool/result', data: { isError: false, message: { source: { callId: 'f-' + path }, content: [] } } },
  ]
  const session = (events: readonly unknown[]) => ({ id: 'approve-flow', header: { origin: 'subagent' }, readEvents: () => events })
  const stage = async (args: Record<string, unknown>, events: readonly unknown[]): Promise<void> => {
    const result = await executeOne(ctx, {
      callId: ToolCallId('approve-' + Math.random()),
      name: 'skill_manage',
      arguments: args,
      agent: { session: session(events) } as unknown as Agent,
      signal: new AbortController().signal,
    })
    expect((result.value as { pending_id?: string } | undefined)?.pending_id).toBeTruthy()
  }
  const approveOne = async (): Promise<void> => {
    const pending = await ctx.evolutionApproval.list('pending')
    expect(pending.length).toBe(1)
    const approved = await ctx.evolutionApproval.approve(pending[0]!.id, { channel: 'command', principal: 'owner', deploymentAllowsRemote: false } as never)
    expect(approved.ok, approved.message).toBe(true)
  }
  const body = (text: string): string => `---\nname: approve-flow\ndescription: Approve flow fixture.\n---\n\n${text}\n`
  await stage({ action: 'create', name: 'approve-flow', content: body('one') }, [])
  await approveOne()
  expect(await readFile(skillPath(), 'utf8')).toContain('one')
  await stage({ action: 'update', name: 'approve-flow', content: body('two') }, skillRead('approve-flow'))
  await approveOne()
  expect(await readFile(skillPath(), 'utf8')).toContain('two')
  await stage({ action: 'patch', summary: 'approve patch', name: 'approve-flow', old_string: 'two', new_string: 'three' }, skillRead('approve-flow'))
  await approveOne()
  expect(await readFile(skillPath(), 'utf8')).toContain('three')
  await stage({ action: 'write_file', name: 'approve-flow', file_path: 'references/a.md', file_content: 'support' }, fileRead(join(root, 'evolution', 'skills', 'approve-flow', 'references', 'a.md')))
  await approveOne()
  expect(await readFile(supportPath(), 'utf8')).toBe('support')
  await stage({ action: 'remove_file', name: 'approve-flow', file_path: 'references/a.md' }, fileRead(join(root, 'evolution', 'skills', 'approve-flow', 'references', 'a.md')))
  await approveOne()
  await expect(readFile(supportPath(), 'utf8')).rejects.toThrow()
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

it('OPT-01: an update/write_file lands through the REAL runtime with the approval service mounted — the stage anchor must never be written onto the frozen `args` (P0 regression pin)', async () => {
  const { ctx, root, previousHome } = await setup()
  // The DEFAULT bundles (host/all) mount evolution-approval with enabled:false —
  // the service OBJECT is present, so the tool's staging-anchor block runs even
  // though staging is off. The platform ToolRuntime DEEP-FREEZES the arguments
  // object before execute (core/tools `deepFreeze` on the execution context);
  // the old in-place `args.staged_from_sha256 = ...` threw
  // `TypeError: ... not extensible` on EVERY update/edit/write_file/remove_file
  // dispatch. This harness's plain setup() mounts no approval service, so its
  // update tests skipped the block entirely and never saw the freeze — this
  // test mounts it and pins the real dispatch path.
  ctx.provide('evolutionState', {
    listPending: async () => [],
    savePending: async () => {},
    tryResolvePending: async () => ({ record: null, applied: false }),
    claimPending: async () => null,
    releasePendingClaim: async () => {},
    loadReviewState: async () => null,
    saveReviewState: async () => {},
  })
  await ctx.plugin(EvolutionApproval, { enabled: false })
  const execute = (arguments_: Record<string, unknown>) => executeOne(ctx, {
    callId: ToolCallId(`opt01-${Math.random()}`),
    name: 'skill_manage',
    arguments: arguments_,
    agent: fakeAgent(undefined),
    signal: new AbortController().signal,
  })
  const created = await execute({ action: 'create', name: 'frozen-pin', content: SKILL.replace('boundary-skill', 'frozen-pin') })
  expect((created.value as { ok?: boolean } | undefined)?.ok).toBe(true)
  const updated = await execute({ action: 'update', name: 'frozen-pin', content: SKILL.replace('boundary-skill', 'frozen-pin').replace('Body.', 'Updated body.') })
  expect((updated.value as { ok?: boolean } | undefined)?.ok, (updated.value as { message?: string } | undefined)?.message).toBe(true)
  // write_file exercises the 'absent' sentinel assignment branch.
  const written = await execute({ action: 'write_file', name: 'frozen-pin', file_path: 'references/note.md', file_content: 'note' })
  expect((written.value as { ok?: boolean } | undefined)?.ok, (written.value as { message?: string } | undefined)?.message).toBe(true)
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

// P1-13 (v37): the exact defect — a staged update of a skill that does NOT exist
// yet carried no anchor, so a foreground `create` landing between staging and
// approval was overwritten silently on approve. The staging now writes the 'absent'
// sentinel (same form as the support-file path).
it('P1-13: a staged update of a missing skill is refused when the skill appears before approval', async () => {
  const { ctx, root, previousHome } = await setup()
  const pending: Array<{ args?: { operation?: { staged_from_sha256?: string } } }> = []
  ctx.provide('evolutionState', {
    listPending: async () => [],
    savePending: async (record: unknown) => { pending.push(record as { args?: { operation?: { staged_from_sha256?: string } } }) },
    tryResolvePending: async () => ({ record: null, applied: false }),
    claimPending: async () => null,
    releasePendingClaim: async () => {},
    loadReviewState: async () => null,
    saveReviewState: async () => {},
  })
  await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
  const session = { id: 'p113', header: { origin: undefined }, readEvents: () => [] }
  const staged = await executeOne(ctx, {
    callId: ToolCallId(`p113-${Math.random()}`),
    name: 'skill_manage',
    arguments: { action: 'update', name: 'late-skill', content: SKILL.replace('boundary-skill', 'late-skill') },
    agent: { session } as unknown as Agent,
    signal: new AbortController().signal,
  })
  const stagedValue = staged.value as { ok?: boolean; pending_id?: string }
  expect(stagedValue.pending_id).toBeTruthy()
  // The pending record stores the replay wrapper: args.operation is the tool's arg map
  // and args.plan is the ONE complete plan it replays.
  const stagedPlan = (pending[0] as { args?: { plan?: { ops: Array<{ kind: string; expect?: { kind: string } }> } } } | undefined)?.args?.plan
  // The absent target is a first-class anchored state, carried by the plan's expect.
  expect(stagedPlan?.ops[0]).toMatchObject({ kind: 'write', expect: { kind: 'absent' } })
  // The foreground session now creates the same skill.
  const created = await replayRun(ctx, { action: 'create', name: 'late-skill', content: SKILL.replace('boundary-skill', 'late-skill') }, 'foreground')
  expect(created.ok, created.message).toBe(true)
  // Approving the stale plan must be REFUSED — pre-fix this returned ok:true and
  // the freshly created content was replaced by the staged bytes. The record's
  // PLAN (not only its operation) carries the staged bytes; an approval replays
  // the whole wrapper, so that is what this replay hands over.
  const replayed = await ctx.evolutionApproval.run('skill', pending[0]?.args as Record<string, unknown>, { interface: 'background_review' })
  expect(replayed.ok).toBe(false)
  expect(replayed.message).toContain('SKILL_STALE_VERSION')
  const onDisk = await readFile(join(root, 'evolution', 'skills', 'late-skill', 'SKILL.md'), 'utf8')
  expect(onDisk).toContain('lifecycle boundary test')
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

// P1-13 (v37) second half: the same defect through the approval service (approve
// instead of the replay runner) — the sentinel must survive the pending record and
// the approve must be refused, leaving the created content in place.
it('P1-13: approving the staged update is refused once the skill exists', async () => {
  const { ctx, root, previousHome } = await setup()
  let stored: { id?: string } | undefined
  ctx.provide('evolutionState', {
    listPending: async () => [],
    savePending: async (record: unknown) => { stored = record as { id?: string } },
    tryResolvePending: async () => ({ record: null, applied: true }),
    claimPending: async () => stored ?? null,
    releasePendingClaim: async () => {},
    loadReviewState: async () => null,
    saveReviewState: async () => {},
  })
  await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
  // Same staging route as the sibling test (the TOOL), so the anchor under test is the
  // one the product writes, not a hand-built payload.
  const session = { id: 'p113b', header: { origin: undefined }, readEvents: () => [] }
  const toolStaged = await executeOne(ctx, {
    callId: ToolCallId(`p113b-${Math.random()}`),
    name: 'skill_manage',
    arguments: { action: 'update', name: 'no-anchor-skill', content: SKILL.replace('boundary-skill', 'no-anchor-skill') },
    agent: { session } as unknown as Agent,
    signal: new AbortController().signal,
  })
  const decision = toolStaged.value as { pending_id?: string }
  expect(decision.pending_id).toBeTruthy()
  // The foreground session creates the same skill AFTER staging.
  const created = await replayRun(ctx, { action: 'create', name: 'no-anchor-skill', content: SKILL.replace('boundary-skill', 'no-anchor-skill') }, 'foreground')
  expect(created.ok, created.message).toBe(true)
  const approved = await ctx.evolutionApproval.approve(decision.pending_id as string, { channel: 'command', principal: 'owner', deploymentAllowsRemote: false } as never)
  // Pre-fix this returned ok:true and the created content was replaced.
  expect(approved.ok).toBe(false)
  expect(approved.message).toContain('SKILL_STALE_VERSION')
  const onDisk = await readFile(join(root, 'evolution', 'skills', 'no-anchor-skill', 'SKILL.md'), 'utf8')
  expect(onDisk).toContain('lifecycle boundary test')
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

it('v30 REV-03: a staged support-file write refuses to replay when the file changed after staging', async () => {
  const { ctx, root, previousHome } = await setup()
  ctx.provide('evolutionState', {
    listPending: async () => [],
    savePending: async () => {},
    tryResolvePending: async () => ({ record: null, applied: false }),
    claimPending: async () => null,
    releasePendingClaim: async () => {},
    loadReviewState: async () => null,
    saveReviewState: async () => {},
  })
  await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })

  const created = await replayRun(ctx, { action: 'create', name: 'anchor-skill', content: SKILL.replace('boundary-skill', 'anchor-skill') })
  expect(created.ok).toBe(true)
  // The file does NOT exist yet: the honest anchor is the 'absent' sentinel,
  // and the replay proceeds (create-on-write).
  const fresh = await replayRun(ctx, {
    action: 'write_file', name: 'anchor-skill', file_path: 'references/api.md',
    file_content: 'v1\n', staged_from_sha256: 'absent',
  })
  expect(fresh.ok).toBe(true)
  // The file NOW exists (v1 bytes): an anchor claiming 'absent' no longer
  // matches → the stale replay is refused instead of last-writer-wins
  // overwriting the current bytes.
  const staleAbsent = await replayRun(ctx, {
    action: 'write_file', name: 'anchor-skill', file_path: 'references/api.md',
    file_content: 'v2\n', staged_from_sha256: 'absent',
  })
  expect(staleAbsent.ok).toBe(false)
  expect(staleAbsent.message).toContain('SKILL_STALE_VERSION')
  // An anchor matching the CURRENT bytes (v1) still authorizes the overwrite.
  const freshV2 = await replayRun(ctx, {
    action: 'write_file', name: 'anchor-skill', file_path: 'references/api.md',
    file_content: 'v2\n', staged_from_sha256: contentHash('v1\n'),
  })
  expect(freshV2.ok).toBe(true)
  // remove_file is anchored too: removing with the anchor matching the
  // CURRENT bytes (v2) proceeds.
  const removed = await replayRun(ctx, { action: 'remove_file', name: 'anchor-skill', file_path: 'references/api.md', staged_from_sha256: contentHash('v2\n') })
  expect(removed.ok).toBe(true)
  // A content anchor for a file that is now ABSENT refuses (stale).
  const absentStale = await replayRun(ctx, {
    action: 'write_file', name: 'anchor-skill', file_path: 'references/api.md',
    file_content: 'v4\n', staged_from_sha256: contentHash('some-old-bytes\n'),
  })
  expect(absentStale.ok).toBe(false)
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})


it('v32 TEST-05: the tool channel refuses autonomous (subagent-origin) writes onto policy-protected skills', async () => {
  const { ctx, root, previousHome } = await setup()
  // The policy gates AUTONOMOUS (subagent/review-origin) writes onto
  // protected skills; the operator's foreground channel stays open.
  ctx.provide('evolutionPolicy', {
    get: () => ({ protectedSkillNames: ['guarded-skill'] }),
  })
  const subagent = fakeAgent('subagent')
  const execute = (args: Record<string, unknown>) => executeOne(ctx, {
    callId: ToolCallId(`tsm05-${Math.random()}`),
    name: 'skill_manage',
    arguments: args,
    agent: subagent,
    signal: new AbortController().signal,
  })
  const created = await execute({ action: 'create', name: 'guarded-skill', content: SKILL.replace('boundary-skill', 'guarded-skill') })
  expect(created.isError).toBe(false)
  const updated = await execute({ action: 'update', name: 'guarded-skill', content: SKILL.replace('boundary-skill', 'guarded-skill').replace('lifecycle boundary test', '已更新') })
  // The refusal rides the structured payload (isError stays false by the
  // family's tool contract; the model reads the refusal from the message).
  const updatedMessage = (updated.value as { message?: string } | undefined)?.message ?? JSON.stringify(updated.value)
  expect(updatedMessage).toContain('protectedSkillNames')
  expect(updatedMessage).toContain('guarded-skill')
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

// PLAN-R2 P2-7 (2026-09-16): on an approval-enabled deployment a write missing
// a required argument used to be STAGED — an operator approved it and the
// replay then failed inside executeCore (the same defect class GRAPH-03 /
// OPT-05 / V7-07 closed on their surfaces). The stage boundary must refuse
// first, with executeCore's own structured message.
it('P2-7: a patch missing new_string is refused before the approval seam — approval.request never fires', async () => {
  const { ctx, root, previousHome } = await setup()
  const pending: Array<unknown> = []
  ctx.provide('evolutionState', {
    listPending: async () => pending,
    savePending: async (record: unknown) => { pending.push(record) },
    tryResolvePending: async () => ({ record: null, applied: false }),
    claimPending: async () => null,
    releasePendingClaim: async () => {},
    loadReviewState: async () => null,
    saveReviewState: async () => {},
  })
  await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
  // Count the approval asks without changing the service's decisions (the
  // prototype method must be bound — an unbound `this` rejects mid-request).
  let requests = 0
  const approvalBox = ctx.evolutionApproval as unknown as Record<string, unknown>
  const realRequest = (approvalBox.request as (this: unknown, input: unknown) => Promise<unknown>).bind(ctx.evolutionApproval)
  approvalBox.request = async (input: unknown) => {
    requests += 1
    return realRequest(input)
  }
  const session = { id: 'p27', header: { origin: undefined }, readEvents: () => [] }
  const execute = (args: Record<string, unknown>) => executeOne(ctx, {
    callId: ToolCallId(`p27-${Math.random()}`),
    name: 'skill_manage',
    arguments: args,
    agent: { session } as unknown as Agent,
    signal: new AbortController().signal,
  })
  // The defect shape: patch without new_string — the old code asked for
  // approval and staged it (requests 1, ok:true, pending record saved).
  const missing = await execute({ action: 'patch', summary: 'test patch', name: 'p27-skill', old_string: 'Body.' })
  const missingValue = missing.value as { ok?: boolean; message?: string; pending_id?: string }
  expect(requests).toBe(0)
  expect(missingValue.ok).toBe(false)
  expect(missingValue.message).toContain('skill_manage patch requires new_string')
  expect(missingValue.pending_id).toBeUndefined()
  expect(pending).toHaveLength(0)
  // Positive control on the SAME harness: a complete patch still reaches the
  // approval seam and stages — proving the zero above is the pre-check and
  // not a dead approval block (the old code fails here too: it asked twice).
  const complete = await execute({ action: 'patch', summary: 'test patch', name: 'p27-skill', old_string: 'Body.', new_string: 'Patched body.' })
  const completeValue = complete.value as { ok?: boolean; pending_id?: string; message?: string }
  expect(requests).toBe(1)
  expect(completeValue.ok, completeValue.message).toBe(true)
  expect(completeValue.pending_id).toBeTruthy()
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

// PLAN-R2 P2-5 (2026-09-16): bodies the library cannot produce are not
// content — two of them must not hash-collide into a fake near-duplicate
// group that invites a merge. The ghost dirs use names SKILL_NAME_RE refuses:
// list() (tree-sourced names, unvalidated on purpose) still reports them but
// read() returns null — the exact no-body shape the old `body ?? ''` turned
// into '' (a caught read error feeds the same null through .catch).
it('P2-5: skills whose body cannot be read are excluded from review dedup grouping and counted in the output', async () => {
  const { ctx, root, previousHome } = await setup()
  // A real exact-duplicate pair pins the normal path: genuine groups survive.
  const shared = '---\nname: shared-body\ndescription: real near-duplicate pair.\n---\n\nShared body for the dedup pin.\n'
  for (const name of ['same-a', 'same-b']) {
    await mkdir(join(root, 'evolution', 'skills', name), { recursive: true })
    await writeFile(join(root, 'evolution', 'skills', name, 'SKILL.md'), shared)
  }
  // Two tree-visible skills the library yields NO body for. The mechanism is the NAME: `Ghost_C`/`Ghost_D`
  // carry uppercase, core rejects them at the read boundary (skill-store read → badName → null), so this is
  // the ABSENT side of the three-state read, not the unreadable one - the empty-body line below is the
  // truthful assertion for it (before G0/0.7 the message said "unreadable/empty" over one counter, which is
  // exactly the conflation that let an unreadable body read as an empty one).
  for (const name of ['Ghost_C', 'Ghost_D']) {
    await mkdir(join(root, 'evolution', 'skills', name), { recursive: true })
    await writeFile(join(root, 'evolution', 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: unreadable body probe.\n---\n\nBody.\n`)
  }
  const review = await executeOne(ctx, {
    callId: ToolCallId(`p25-${Math.random()}`),
    name: 'skill_manage',
    arguments: { action: 'review' },
    agent: fakeAgent(undefined),
    signal: new AbortController().signal,
  })
  expect(review.isError).toBe(false)
  const message = (review.value as { message?: string } | undefined)?.message ?? ''
  // The real exact-duplicate group is still detected (normal path unchanged).
  // The pair's ORDER is the scan's first-seen name, which the directory listing
  // decides — assert the pair, not a direction, or this flakes on name order.
  expect(message).toMatch(/- same-a ~ same-b|- same-b ~ same-a/)
  // The two unreadable bodies no longer merge into a fake group — in EITHER
  // direction (an order-sensitive check would miss the reverse rendering).
  expect(message).not.toMatch(/Ghost_[CD] ~|~ Ghost_[CD]/)
  // ... and the exclusion is visible instead of silent.
  expect(message).toContain('2 skill bodies were empty and excluded from dedup grouping.')
  expect(message).toContain('Near-duplicate groups (1)')
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

// C (2026-09-27, design §3C-2): the create-time near-duplicate hint. Three
// properties are pinned, and the third is the falsifiable one: the hint is asked
// over core's SUMMARY projection, so a candidate whose body is nearly a byte copy
// of an existing skill stays silent — which is only possible if no body was read
// or weighed. The same library DOES group those two bodies in review, so the two
// projections are observed side by side, not asserted from a comment.
it('C: create reports a near-duplicate hint, writes anyway, and cannot see bodies', async () => {
  const { ctx, root, previousHome } = await setup()
  const execute = (args: Record<string, unknown>) => executeOne(ctx, {
    callId: ToolCallId(`dup-hint-${Math.random()}`),
    name: 'skill_manage',
    arguments: args,
    agent: fakeAgent(undefined),
    signal: new AbortController().signal,
  })
  const message = (result: { value?: unknown }): string =>
    (result.value as { message?: string } | undefined)?.message ?? ''
  const md = (name: string, description: string, body: string): string =>
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`

  const target = md('amp-ranker', 'Rank guitar amplifiers by their clean headroom.', 'Body A.')
  expect((await execute({ action: 'create', name: 'amp-ranker', content: target })).isError).toBe(false)

  // (1) A near-copy: same description, hyphen-extended name.
  const clone = await execute({ action: 'create', name: 'amp-ranker-clone', content: md('amp-ranker-clone', 'Rank guitar amplifiers by their clean headroom.', 'Body B.') })
  expect(clone.isError).toBe(false)
  expect(message(clone)).toContain('Near-duplicate of existing skill(s): amp-ranker')
  expect(message(clone)).toContain('prefer patch/update')
  // HINT ONLY (G4): the hint changed no verdict — the write landed.
  expect(await readFile(join(root, 'evolution', 'skills', 'amp-ranker-clone', 'SKILL.md'), 'utf8')).toContain('Body B.')

  // (2) An unrelated create: not one extra line.
  const unrelated = await execute({ action: 'create', name: 'kitchen-remodel', content: md('kitchen-remodel', 'Plan a kitchen remodel around a load-bearing wall.', 'Body K.') })
  expect(unrelated.isError).toBe(false)
  expect(message(unrelated)).not.toContain('Near-duplicate')

  // (3) FALSIFIABLE: near-identical BODIES, unrelated summaries. The summary
  // projection cannot see the shared body, so the hint stays silent; review's
  // body projection groups exactly those two.
  const sharedProse = Array.from({ length: 400 }, (_, index) => `tt${index}`).join(' ')
  await mkdir(join(root, 'evolution', 'skills', 'zucchini-tides'), { recursive: true })
  await writeFile(
    join(root, 'evolution', 'skills', 'zucchini-tides', 'SKILL.md'),
    md('zucchini-tides', 'Notes about tides and turbines.', sharedProse),
  )
  const bodyTwin = await execute({
    action: 'create',
    name: 'harvest-log',
    content: md('harvest-log', 'Notes about seasonal zucchini harvests.', sharedProse),
  })
  expect(bodyTwin.isError).toBe(false)
  expect(message(bodyTwin)).not.toContain('Near-duplicate of existing skill')
  const review = await execute({ action: 'review' })
  expect(message(review)).toMatch(/- (zucchini-tides ~ harvest-log|harvest-log ~ zucchini-tides)/)
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

it('records negative feedback through the existing service without touching skill history', async () => {
  const { ctx, root, previousHome } = await setup()
  const calls: unknown[][] = []
  ctx.provide('evolutionFeedback', { record: (...args: unknown[]) => { calls.push(args) } })
  try {
    const result = await executeOne(ctx, {
      callId: ToolCallId(`feedback-${Math.random()}`),
      name: 'skill_manage',
      arguments: { action: 'feedback', name: 'boundary-skill', problem: 'wrong' },
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    expect(result.isError).toBe(false)
    expect(calls).toEqual([['boundary-skill', 'negative', 'wrong', 'skill']])
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

it('limits the optional negative report note to 20 characters', async () => {
  const { ctx, root, previousHome } = await setup()
  const calls: unknown[][] = []
  ctx.provide('evolutionFeedback', { record: (...args: unknown[]) => { calls.push(args) } })
  try {
    const oldRating = await executeOne(ctx, {
      callId: ToolCallId(`feedback-rating-${Math.random()}`),
      name: 'skill_manage',
      arguments: { action: 'feedback', name: 'boundary-skill', rating: 'positive', note: 'ok' },
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    expect((oldRating.value as { message?: string } | undefined)?.message ?? '').toContain('不支持正反馈')
    expect(calls).toHaveLength(0)

    const tooLong = await executeOne(ctx, {
      callId: ToolCallId(`feedback-long-${Math.random()}`),
      name: 'skill_manage',
      arguments: { action: 'feedback', name: 'boundary-skill', note: 'x'.repeat(21) },
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    expect((tooLong.value as { message?: string } | undefined)?.message ?? '').toContain('超过 20 上限')
    expect(calls).toHaveLength(0)

    const noted = await executeOne(ctx, {
      callId: ToolCallId(`feedback-note-${Math.random()}`),
      name: 'skill_manage',
      arguments: { action: 'feedback', name: 'boundary-skill', note: 'trigger misses' },
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    expect(noted.isError).toBe(false)
    expect(calls[0]).toEqual(['boundary-skill', 'negative', 'trigger misses', 'skill'])

    const combining = await executeOne(ctx, {
      callId: ToolCallId(`feedback-combining-${Math.random()}`),
      name: 'skill_manage',
      arguments: { action: 'feedback', name: 'boundary-skill', note: 'e\u0301'.repeat(20) },
      agent: fakeAgent(undefined),
      signal: new AbortController().signal,
    })
    expect(combining.isError).toBe(false)
    expect(calls[1]).toEqual(['boundary-skill', 'negative', 'e\u0301'.repeat(20), 'skill'])
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

it('requires a summary for model-origin structural writes and accepts a valid one', async () => {
  const { ctx, root, previousHome } = await setup()
  const reviewSession = 'summary-review'
  const reviewAgent = { session: { id: reviewSession, header: {} } } as unknown as Agent
  markReviewChannel(reviewSession)
  const run = (args: Record<string, unknown>) => executeOne(ctx, {
    callId: ToolCallId(`summary-${Math.random()}`),
    name: 'skill_manage',
    arguments: args,
    agent: reviewAgent,
    signal: new AbortController().signal,
  })
  const ok = (result: { value?: unknown }): boolean => (result.value as { ok?: boolean } | undefined)?.ok === true
  const message = (result: { value?: unknown }): string => (result.value as { message?: string } | undefined)?.message ?? ''
  try {
    const created = await run({ action: 'create', name: 'summary-skill', content: SKILL.replace('boundary-skill', 'summary-skill').replace('Body.', '## Body\n\nBody.') })
    expect(ok(created), message(created)).toBe(true)
    const missing = await run({ action: 'restructure', name: 'summary-skill', restructure: [{ heading: 'Body', to_file: 'references/body.md' }] })
    expect(ok(missing)).toBe(false)
    expect(message(missing)).toContain('必须提供 summary')
    const accepted = await run({ action: 'restructure', name: 'summary-skill', summary: 'moved body to references', restructure: [{ heading: 'Body', to_file: 'references/body.md' }] })
    expect(ok(accepted), message(accepted)).toBe(true)
  } finally {
    clearReviewChannel(reviewSession)
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

it('patches one section in place without resending the old text', async () => {
  const { ctx, root, previousHome } = await setup()
  const run = (args: Record<string, unknown>) => executeOne(ctx, {
    callId: ToolCallId(`section-${Math.random()}`),
    name: 'skill_manage',
    arguments: args,
    agent: fakeAgent(undefined),
    signal: new AbortController().signal,
  })
  const ok = (result: { value?: unknown }): boolean => (result.value as { ok?: boolean } | undefined)?.ok === true
  const message = (result: { value?: unknown }): string => (result.value as { message?: string } | undefined)?.message ?? ''
  try {
    const content = '---\nname: section-skill\ndescription: section edit probe.\n---\n\n## One\n\nA\n\n## Two\n\nB\n'
    const created = await run({ action: 'create', name: 'section-skill', content })
    expect(ok(created), message(created)).toBe(true)
    const patched = await run({ action: 'patch', summary: 'test patch', name: 'section-skill', section: { heading: 'One', content: 'X' } })
    expect(ok(patched), message(patched)).toBe(true)
    const md = await readFile(join(root, 'evolution', 'skills', 'section-skill', 'SKILL.md'), 'utf8')
    expect(md).toContain('## One')
    expect(md).toContain('X')
    expect(md).not.toContain('\nA\n')
    expect(md).toContain('## Two')
    expect(md).toContain('B')
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

const STAGE_BODY = `---
name: stage-skill
description: staged restructure fixture.
---

# Stage

## Details log

- detail

## Usage

Use it.
`

/** Mount the full state+approval stack with the staged skill written directly:
 * these tests drive the STAGING decision, not skill creation. */
async function setupRestructureStaging(): Promise<{ ctx: Context; root: string; previousHome: string | undefined }> {
  const root = await tempHome('dsh-restructure-stage-')
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = root
  const ctx = await mountStateStack(root, { evolution: true, approval: true })
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(SkillUsageRegistry, { root })
  await ctx.plugin(ToolSkillManage)
  await mkdir(join(root, 'evolution', 'skills', 'stage-skill'), { recursive: true })
  await writeFile(join(root, 'evolution', 'skills', 'stage-skill', 'SKILL.md'), STAGE_BODY)
  return { ctx, root, previousHome }
}

it('R65/#28 1a: an un-replayable restructure is refused at STAGE — no pending item is created', async () => {
  const { ctx, root, previousHome } = await setupRestructureStaging()
  const execute = (arguments_: Record<string, unknown>) => executeOne(ctx, {
    callId: ToolCallId(`stage-refuse-${Math.random()}`),
    name: 'skill_manage',
    arguments: arguments_,
    agent: fakeAgent(undefined),
    signal: new AbortController().signal,
  })
  // The projection the write path and the preview run is applied AT STAGING:
  // a heading that matches nothing can never be approved, so it must never
  // become a pending record that fails identically forever.
  const typo = await execute({ action: 'restructure', name: 'stage-skill', restructure: [{ heading: '## No such section', to_file: 'references/nope.md' }] })
  expect((typo.value as { ok?: boolean } | undefined)?.ok).toBe(false)
  expect((typo.value as { message?: string } | undefined)?.message ?? '').toContain('heading in the body')
  expect(await ctx.evolutionApproval.list('pending')).toHaveLength(0)
  expect(await readFile(join(root, 'evolution', 'skills', 'stage-skill', 'SKILL.md'), 'utf8')).toBe(STAGE_BODY)
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

it('R65/#28 1a: a "## "-prefixed heading stages and replays through real approval', async () => {
  const { ctx, root, previousHome } = await setupRestructureStaging()
  const staged = await executeOne(ctx, {
    callId: ToolCallId(`stage-prefixed-${Math.random()}`),
    name: 'skill_manage',
    arguments: { action: 'restructure', name: 'stage-skill', restructure: [{ heading: '## Details log', to_file: 'references/log.md' }] },
    agent: fakeAgent(undefined),
    signal: new AbortController().signal,
  })
  expect((staged.value as { pending_id?: string } | undefined)?.pending_id).toBeTruthy()
  const pending = await ctx.evolutionApproval.list('pending')
  expect(pending).toHaveLength(1)
  const approved = await ctx.evolutionApproval.approve(pending[0]!.id, { channel: 'command', principal: 'owner', deploymentAllowsRemote: false } as never)
  expect(approved.ok, approved.message).toBe(true)
  const md = await readFile(join(root, 'evolution', 'skills', 'stage-skill', 'SKILL.md'), 'utf8')
  expect(md).toContain('> 详见 references/log.md')
  expect(await readFile(join(root, 'evolution', 'skills', 'stage-skill', 'references', 'log.md'), 'utf8')).toContain('## Details log')
  if (previousHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = previousHome
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
})

/**
 * Issue #29 end to end: a staged restructure stores a complete `SkillWritePlan`,
 * a sibling patch landing first turns the old record into a STRUCTURED stale
 * refusal, re-staging rebuilds the same record against the current bytes, and the
 * approval writes exactly the bytes the operator previewed.
 */
it('issue #29: stage → sibling approval → STALE_VERSION → restage (same id) → preview → approve writes the previewed bytes', async () => {
  const { ctx, root, previousHome } = await setupRestructureStaging()
  const audit = { channel: 'command', principal: 'owner', deploymentAllowsRemote: false } as never
  const stage = async (arguments_: Record<string, unknown>) => await executeOne(ctx, {
    callId: ToolCallId(`issue29-${Math.random()}`),
    name: 'skill_manage',
    arguments: arguments_,
    agent: fakeAgent(undefined),
    signal: new AbortController().signal,
  })
  const bodyPath = join(root, 'evolution', 'skills', 'stage-skill', 'SKILL.md')
  const logPath = join(root, 'evolution', 'skills', 'stage-skill', 'references', 'log.md')
  try {
    // 1. Stage the restructure. The record carries a PLAN, not only an operation.
    const staged = await stage({ action: 'restructure', name: 'stage-skill', summary: 'move the log', restructure: [{ heading: 'Details log', to_file: 'references/log.md' }] })
    const id = (staged.value as { pending_id?: string } | undefined)?.pending_id
    expect(id, JSON.stringify(staged.value)).toBeTruthy()
    const record = (await ctx.evolutionApproval.list('pending')).find(row => row.id === id)!
    const args = record.args as { operation: { staged_tree_sha256?: string }; plan?: { ops: Array<{ kind: string; expect?: { kind: string; version?: string }; content?: string }> } }
    expect(args.plan).toBeDefined()
    // Per-target expects replace the retired tree digest: body + every destination.
    expect(args.plan?.ops).toHaveLength(2)
    for (const op of args.plan!.ops) expect(op.expect, JSON.stringify(op)).toBeDefined()
    expect(args.plan?.ops[0]?.expect).toEqual({ kind: 'present', version: contentHash(STAGE_BODY) })
    expect(args.plan?.ops[0]?.content).toContain('> 详见 references/log.md')
    expect(args.plan?.ops[1]?.expect).toEqual({ kind: 'absent' })
    expect(args.operation.staged_tree_sha256).toBeUndefined()

    // preview = replay bytes: capture what the operator would see BEFORE any change.
    const preview = ctx.evolutionApproval.previewOf('skill')!
    const planned = await preview(record.args) as unknown as { available: boolean; after: string; files: Array<{ path: string; after: string | null }> }
    expect(planned.available).toBe(true)
    const plannedLog = planned.files.find(file => file.path === 'stage-skill/references/log.md')?.after
    expect(plannedLog).toContain('## Details log')

    // 2. A sibling write lands first: stage + approve a one-line patch.
    const sibling = await stage({ action: 'patch', name: 'stage-skill', old_string: 'Use it.', new_string: 'Use it well.', summary: 'sibling edit' })
    const siblingId = (sibling.value as { pending_id?: string } | undefined)?.pending_id
    expect(siblingId).toBeTruthy()
    const siblingApproved = await ctx.evolutionApproval.approve(siblingId!, audit)
    expect(siblingApproved.ok, siblingApproved.message).toBe(true)
    const bodyAfterSibling = await readFile(bodyPath, 'utf8')
    expect(bodyAfterSibling).toContain('Use it well.')

    // 3. The OLD restructure is now structurally stale: preview says so, approve
    //    answers the CODE (no re-plan, no bytes written, record still pending).
    const stalePreview = await preview(record.args) as { available: boolean; code?: string }
    expect(stalePreview.available).toBe(false)
    expect(stalePreview.code).toBe('STALE_VERSION')
    const refused = await ctx.evolutionApproval.approve(id!, audit)
    expect(refused.ok).toBe(false)
    expect(refused.ok === false && refused.code).toBe('STALE_VERSION')
    expect(await readFile(bodyPath, 'utf8')).toBe(bodyAfterSibling)
    expect((await ctx.evolutionApproval.list('pending')).some(row => row.id === id)).toBe(true)

    // 4. Re-stage the SAME record: fresh plan from today's bytes, fresh preview,
    //    still NOT approved (the runner must not have run).
    const restaged = await ctx.evolutionApproval.restage(id!)
    expect(restaged.ok, restaged.message).toBe(true)
    const refreshed = (await ctx.evolutionApproval.list('pending')).find(row => row.id === id)!
    const freshPlan = (refreshed.args as { plan: { ops: Array<{ expect: { kind: string; version?: string } }> } }).plan
    expect(freshPlan.ops[0]?.expect).toEqual({ kind: 'present', version: contentHash(bodyAfterSibling) })
    const fresh = await preview(refreshed.args) as unknown as { available: boolean; after: string; files: Array<{ path: string; after: string | null }> }
    expect(fresh.available).toBe(true)
    const freshLog = fresh.files.find(file => file.path === 'stage-skill/references/log.md')?.after
    expect(freshLog).toContain('## Details log')

    // 5. Approve: the files on disk are byte-identical to the fresh preview.
    const approved = await ctx.evolutionApproval.approve(id!, audit)
    expect(approved.ok, approved.message).toBe(true)
    expect(await readFile(bodyPath, 'utf8')).toBe(fresh.after)
    expect(await readFile(logPath, 'utf8')).toBe(freshLog)
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

// P0-01: a staged extract must replay the SAVED ExtractPlan, not fall into the
// model-input guard that refuses `staged_extract_plan`. This is the real
// stage→approve path, not a preview-only assertion.
it('P0-G3: stage → approve applies the saved extract plan', async () => {
  const root = await tempHome('dsh-approve-extract-')
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = root
  try {
    const ctx = await mountStateStack(root, { evolution: true, approval: true })
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(SkillUsageRegistry, { root })
    await ctx.plugin(ToolSkillManage)
    const sourceBody = ['---', 'name: extract-source', 'description: Source fixture for extract.', '---', '', '# Source', '', 'Intro.', '', '## Details', '', 'A reusable detail line.', '', '## Usage', '', 'Use it.'].join('\n')
    const targetBody = ['---', 'name: extract-target', 'description: Target covers reusable details.', '---', '', '# Target', '', 'Existing.'].join('\n')
    await mkdir(join(root, 'evolution', 'skills', 'extract-source'), { recursive: true })
    await mkdir(join(root, 'evolution', 'skills', 'extract-target'), { recursive: true })
    await writeFile(join(root, 'evolution', 'skills', 'extract-source', 'SKILL.md'), sourceBody)
    await writeFile(join(root, 'evolution', 'skills', 'extract-target', 'SKILL.md'), targetBody)
    await writeFile(join(root, 'evolution', 'skills', 'extract-target', '.hermes-managed'), '')
    const reads = [sourceBody, targetBody].flatMap((_body, index) => {
      const name = index === 0 ? 'extract-source' : 'extract-target'
      return [
        { type: 'tool/call', data: { callId: 'extract-read-' + name, name: 'skill', arguments: JSON.stringify({ name }) } },
        { type: 'tool/result', data: { isError: false, message: { source: { callId: 'extract-read-' + name }, content: [] } } },
      ]
    })
    const session = { id: 'approve-extract', header: { origin: 'subagent' }, readEvents: () => reads }
    const proposed = await executeOne(ctx, {
      callId: ToolCallId('extract-propose'),
      name: 'skill_manage',
      arguments: { action: 'extract', name: 'extract-source', extract: [{ heading: 'Details', to_skill: 'extract-target' }], owner_covers: true },
      agent: { session } as unknown as Agent,
      signal: new AbortController().signal,
    })
    const proposalId = (proposed.value as { proposal_id?: string } | undefined)?.proposal_id
    expect(proposalId, JSON.stringify(proposed.value)).toBeTruthy()
    const staged = await executeOne(ctx, {
      callId: ToolCallId('extract-stage'),
      name: 'skill_manage',
      arguments: { action: 'extract', summary: 'extract details into target', name: 'extract-source', proposal_id: proposalId },
      agent: { session } as unknown as Agent,
      signal: new AbortController().signal,
    })
    expect((staged.value as { pending_id?: string } | undefined)?.pending_id, JSON.stringify(staged.value)).toBeTruthy()
    const pending = await ctx.evolutionApproval.list('pending')
    expect(pending.length).toBe(1)
    const approved = await ctx.evolutionApproval.approve(pending[0]!.id, { channel: 'command', principal: 'owner', deploymentAllowsRemote: false } as never)
    expect(approved.ok, approved.message).toBe(true)
    expect(await readFile(join(root, 'evolution', 'skills', 'extract-source', 'SKILL.md'), 'utf8')).toContain('Use it.')
    expect(await readFile(join(root, 'evolution', 'skills', 'extract-target', 'SKILL.md'), 'utf8')).toContain('A reusable detail line.')
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
