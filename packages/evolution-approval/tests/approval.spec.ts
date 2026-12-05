// @tier pre-tag
import { afterAll, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import EvolutionApproval from '../src/index.ts'
import { effectiveSessionPolicy } from '../src/index.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { mountStateStack } from '@deepseek-ai/dsh-evolution-test-support/state-stack'

const AUDIT = { channel: 'command', principal: 'owner', deploymentAllowsRemote: false } as const

// v43 FLOW2-1: release's orphan criterion needs a claim whose holder is a LIVE
// pid that is NOT this process — the only honest fixture for "another process
// may be running this approve" (our own pid is the releasable leftover branch).
// Same fixture shape as evolution-core/tests/io.spec.ts.
const liveChildren = new Set<ReturnType<typeof spawn>>()
function spawnLivePid(): number {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  liveChildren.add(child)
  return child.pid!
}
afterAll(() => {
  for (const child of liveChildren) child.kill()
  liveChildren.clear()
})

describe('evolution-approval', () => {
  it('ignores a self-reported "never" when the platform service is mounted without a never stance (S3.1, E-22)', async () => {
    const home = await tempRoot('dsh-approval-s3a-')
    const ctx = await mountStateStack(home, { evolution: true })
    ctx.provide('approval', { overrideOf: () => undefined })
    await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
    const staged = await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'x', args: {}, origin: 'background_review', sessionId: 's1', sessionPolicy: 'never',
    })
    expect(staged.action).toBe('staged') // the self-report lost; default stands
  })

  it('V6-27: a deployment-level config.policy=never allows without a session override (0.3.37)', async () => {
    const home = await tempRoot('dsh-approval-v627-')
    const ctx = await mountStateStack(home, { evolution: true })
    // Platform mounted with NO per-session override: the deployment default
    // applies (overrideOf ?? config.policy ?? 'ask' — the exported chain).
    ctx.provide('approval', { overrideOf: () => undefined, config: { policy: 'never' } })
    await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
    const allowed = await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'z', args: {}, origin: 'background_review', sessionId: 's1', sessionPolicy: 'ask',
    })
    expect(allowed.action).toBe('allow')
  })

  it('V6-27: the platform-shaped overrideOf receives the SESSION OBJECT, never the id string (0.3.40)', async () => {
    const home = await tempRoot('dsh-approval-v627-')
    const ctx = await mountStateStack(home, { evolution: true })
    // REAL platform shape (user-approval): overrideOf resolves the policy from
    // the session log view — `snapshotEvents()` from 0.1.5 on — with NO guard,
    // so a bare id string would throw (`undefined.length`). Record what it saw.
    let probed: unknown
    const overrideOf = (session: unknown): 'ask' | 'never' | undefined => {
      probed = session
      // 0.1.5 removed the `events` getter, so the probe calls the accessor
      // unconditionally: a session without the log view must fail loudly here
      // instead of silently falling through to the config chain (a guarded
      // call kept this case green on BOTH platform lines and lost its edge).
      const snapshot = session as { snapshotEvents: () => Array<{ type: string; data: { policy: string } }> }
      const events = snapshot.snapshotEvents()
      for (let index = events.length - 1; index >= 0; index -= 1) {
        if (events[index]?.type === 'approval/policy') return events[index]!.data.policy as 'ask' | 'never'
      }
      return undefined
    }
    ctx.provide('approval', { overrideOf, config: { policy: 'ask' } })
    await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
    // Caller passes the SESSION object (the session-override is honored).
    const sessionShape = { id: 's1', snapshotEvents: () => [{ type: 'approval/policy', data: { policy: 'never' } }] }
    const allowed = await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'z', args: {}, origin: 'background_review', sessionId: 's1', session: sessionShape,
    })
    expect(allowed.action).toBe('allow')
    expect(probed).toBe(sessionShape)
    // WITHOUT a session object the id is NEVER handed to the platform probe
    // (a string would crash the real implementation) — config chain stands.
    const fallback = await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'w', args: {}, origin: 'background_review', sessionId: 's2',
    })
    expect(fallback.action).toBe('staged')
    expect(probed).toBe(sessionShape) // unchanged — no string probe happened
  })

  it('allows when the platform service derives "never" even if the caller said "ask" (S3.1, E-22)', async () => {
    const home = await tempRoot('dsh-approval-s3b-')
    const ctx = await mountStateStack(home, { evolution: true })
    ctx.provide('approval', { overrideOf: () => 'never' })
    await ctx.plugin(EvolutionApproval, { enabled: true, stageForeground: true })
    const allowed = await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'y', args: {}, origin: 'background_review', sessionId: 's1',
      session: { id: 's1', snapshotEvents: () => [] }, sessionPolicy: 'ask',
    })
    expect(allowed.action).toBe('allow')
  })

  it('a crashed approve is never replayed: executing records block approve and reject cleans up (S3.3, E-24)', async () => {
    const home = await tempRoot('dsh-approval-s3crash-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    let executions = 0
    ctx.evolutionApproval.registerRunner('memory', async () => { executions += 1; return { ok: true, message: 'ok' } })
    await ctx.evolutionApproval.request({ kind: 'memory', summary: 'x', args: {}, origin: 'background_review' })
    const staged = (await ctx.evolutionApproval.list('pending'))[0]!
    // Simulate the crash: the record is claimed (→ executing) and the process
    // dies before the resolve. The runner never ran in this simulation.
    await ctx.evolutionState.claimPending(staged.id, 'crash-claim')
    const retry = await ctx.evolutionApproval.approve(staged.id, AUDIT)
    expect(retry.ok).toBe(false)
    expect(retry.message).toContain('正在执行')
    // V5-18 (0.3.31): the message attributes the execution to a CONCURRENT
    // in-flight approve as well and steers away from rejecting it — the old
    // crash-only wording could misdirect the operator into rejecting a live
    // approve another writer is running.
    expect(retry.message).toContain('不要拒绝')
    expect(executions).toBe(0) // ALWAYS zero duplication
    // Operator cleanup: reject resolves the executing record without a runner.
    const cleanup = await ctx.evolutionApproval.reject(staged.id, AUDIT)
    expect(cleanup.ok).toBe(true)
    expect(await ctx.evolutionApproval.list('pending').then(rows => rows.length)).toBe(0)
  })

  it('reject refuses an executing record whose claim holder is a live foreign process', async () => {
    const home = await tempRoot('dsh-approval-live-holder-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'live', args: {}, origin: 'background_review' })
    const pid = spawnLivePid()
    await ctx.evolutionState.claimPending(decision.pendingId!, pid + ':' + 'a'.repeat(32))
    const rejected = await ctx.evolutionApproval.reject(decision.pendingId!, AUDIT)
    expect(rejected.ok).toBe(false)
    expect(rejected.message).toContain('pid ' + String(pid))
    expect(rejected.message).toContain('不要拒绝它')
  })

  it('stages background writes, keeps audit records and replays through a registered runner', async () => {
    const home = await tempRoot('dsh-approval-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })

    let applied = 0
    ctx.evolutionApproval.registerRunner('memory', async (args) => {
      applied += 1
      return { ok: true, message: `memory ${JSON.stringify(args)}` }
    })

    const decision = await ctx.evolutionApproval.request({
      kind: 'memory',
      summary: 'remember user name',
      args: { action: 'add', facts: 'name: Ada' },
      origin: 'background_review',
    })
    expect(decision.action).toBe('staged')

    const pending = await ctx.evolutionApproval.list('pending')
    expect(pending).toHaveLength(1)
    const approve = await ctx.evolutionApproval.approve(pending[0]!.id, AUDIT)
    expect(approve.ok).toBe(true)
    expect(applied).toBe(1)
    expect(await ctx.evolutionApproval.list('pending')).toHaveLength(0)
    expect(await ctx.evolutionApproval.list('approved')).toHaveLength(1)

  })

  it('tells the runner whether this call is a pending replay', async () => {
    const home = await tempRoot('dsh-approval-replay-context-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    const contexts: Array<{ replayed: boolean } | undefined> = []
    ctx.evolutionApproval.registerRunner('skill', async (_args, context) => {
      contexts.push(context)
      return { ok: true, message: 'ok' }
    })
    const decision = await ctx.evolutionApproval.request({
      kind: 'skill', summary: 'skill write', args: { operation: { action: 'update', name: 'x' } }, origin: 'background_review',
    })
    expect(decision.action).toBe('staged')
    const pending = await ctx.evolutionApproval.list('pending')
    const approved = await ctx.evolutionApproval.approve(pending[0]!.id, AUDIT)
    expect(approved.ok).toBe(true)
    expect(contexts[0]).toEqual({ replayed: true })
    const direct = await ctx.evolutionApproval.run('skill', { operation: { action: 'update', name: 'x' } }, { interface: 'background_review' })
    expect(direct.ok).toBe(true)
    expect(contexts[1]).toBeUndefined()
  })

  it('A2: writes a durable executed marker after a successful replay', async () => {
    const home = await tempRoot('dsh-approval-executed-')
    const previousHome = process.env.DSH_HOME
    process.env.DSH_HOME = home
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    ctx.evolutionApproval.registerRunner('memory', async () => ({ ok: true, message: 'ok' }))
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'mark', args: {}, origin: 'background_review' })
    const approved = await ctx.evolutionApproval.approve(decision.pendingId!, AUDIT)
    expect(approved.ok).toBe(true)
    const markerPath = join(home, 'evolution', 'approval', 'executed', encodeURIComponent(decision.pendingId!))
    expect(existsSync(markerPath)).toBe(true)
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  })

  it('A2: an existing executed marker blocks the replay without calling the runner', async () => {
    const home = await tempRoot('dsh-approval-blocked-')
    const previousHome = process.env.DSH_HOME
    process.env.DSH_HOME = home
    try {
      const ctx = await mountStateStack(home, { evolution: true, approval: true })
      const runner = vi.fn(async () => ({ ok: true, message: 'ok' }))
      ctx.evolutionApproval.registerRunner('memory', runner)
      const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'blocked', args: {}, origin: 'background_review' })
      const markerPath = join(home, 'evolution', 'approval', 'executed', encodeURIComponent(decision.pendingId!))
      await mkdir(join(home, 'evolution', 'approval', 'executed'), { recursive: true })
      await writeFile(markerPath, 'earlier-process\n')
      const blocked = await ctx.evolutionApproval.approve(decision.pendingId!, AUDIT)
      expect(blocked.ok).toBe(false)
      expect(blocked.message).toContain('已执行过')
      expect(runner).not.toHaveBeenCalled()
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
    }
  })

  it('A2/P1: an executed marker also blocks reject, so a stale host cannot overwrite an approved record', async () => {
    const home = await tempRoot('dsh-approval-reject-blocked-')
    const previousHome = process.env.DSH_HOME
    process.env.DSH_HOME = home
    try {
      const ctx = await mountStateStack(home, { evolution: true, approval: true })
      const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'reject-blocked', args: {}, origin: 'background_review' })
      const markerPath = join(home, 'evolution', 'approval', 'executed', encodeURIComponent(decision.pendingId!))
      await mkdir(join(home, 'evolution', 'approval', 'executed'), { recursive: true })
      await writeFile(markerPath, 'earlier-process\n')
      const reload = vi.spyOn(ctx.evolutionState, 'reload')
      const rejected = await ctx.evolutionApproval.reject(decision.pendingId!, AUDIT)
      expect(rejected.ok).toBe(false)
      expect(rejected.message).toContain('已执行过')
      expect(reload).toHaveBeenCalled()
      expect(await ctx.evolutionApproval.list('pending')).toHaveLength(1)
      expect(await ctx.evolutionApproval.list('rejected')).toHaveLength(0)
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previousHome
    }
  })

  it('keeps a pending record when the runner fails and retains rejection audit', async () => {
    const home = await tempRoot('dsh-approval-fail-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    ctx.evolutionApproval.registerRunner('memory', async () => ({ ok: false, message: 'replay failed' }))
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'fail', args: {}, origin: 'background_review' })
    const failed = await ctx.evolutionApproval.approve(decision.pendingId!, AUDIT)
    expect(failed.ok).toBe(false)
    expect(await ctx.evolutionApproval.list('pending')).toHaveLength(1)
    const rejected = await ctx.evolutionApproval.reject(decision.pendingId!, AUDIT)
    expect(rejected.ok).toBe(true)
    expect(await ctx.evolutionApproval.list('rejected')).toHaveLength(1)
  })

  it('a replay failure without a runner code is REPLAY_FAILED and keeps the runner sentence VERBATIM (no regex guesses)', async () => {
    const home = await tempRoot('dsh-approval-traversal-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    // The old service sniffed Chinese words ("不存在", "路径穿越", …) out of the
    // message and appended reject guidance. The runner owns the code now; with no
    // code the sentence is passed through and the record stays pending.
    ctx.evolutionApproval.registerRunner('memory', async () => ({ ok: false, message: 'Path traversal is not allowed.' }))
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'traverse', args: {}, origin: 'background_review' })
    const failed = await ctx.evolutionApproval.approve(decision.pendingId!, AUDIT)
    expect(failed.ok).toBe(false)
    expect(failed.ok === false && failed.code).toBe('REPLAY_FAILED')
    expect(failed.message).toBe('Path traversal is not allowed.')
    expect(failed.message).not.toContain('请驳回该记录')
    // The record stays pending, so a deliberate reject can still act on it.
    expect(await ctx.evolutionApproval.list('pending')).toHaveLength(1)
  })

  it('a runner-declared stale plan maps to STALE_VERSION with the re-stage hint', async () => {
    const home = await tempRoot('dsh-approval-detvocab-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    ctx.evolutionApproval.registerRunner('memory', async () => ({ ok: false, code: 'SKILL_STALE_VERSION', message: '技能「x」在这次写入暂存之后发生了变化。' }))
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'stale', args: {}, origin: 'background_review' })
    const failed = await ctx.evolutionApproval.approve(decision.pendingId!, AUDIT)
    expect(failed.ok).toBe(false)
    expect(failed.ok === false && failed.code).toBe('STALE_VERSION')
    expect(failed.message).toContain('技能「x」在这次写入暂存之后发生了变化。')
    // Only the stale family gets the recovery sentence: a re-stage is the action.
    expect(failed.message).toContain('重新暂存')
  })

  it('a non-stale replay failure stays verbatim and is not offered as re-stageable', async () => {
    const home = await tempRoot('dsh-approval-verbatim-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    ctx.evolutionApproval.registerRunner('memory', async () => ({ ok: false, message: 'replay failed' }))
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'fail', args: {}, origin: 'background_review' })
    const failed = await ctx.evolutionApproval.approve(decision.pendingId!, AUDIT)
    expect(failed.ok).toBe(false)
    expect(failed.ok === false && failed.code).toBe('REPLAY_FAILED')
    expect(failed.message).toBe('replay failed')
  })

  it('issue #29 2b: restage rebuilds the SAME record from current bytes and never approves', async () => {
    const home = await tempRoot('dsh-approval-restage-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    const executions: unknown[] = []
    let rebuilds = 0
    ctx.evolutionApproval.registerRunner(
      'skill',
      async (args) => { executions.push(args); return { ok: true, message: 'applied' } },
      // The preview the approval service validates a rebuilt payload against.
      async args => (args as { fresh?: boolean }).fresh === true
        ? { available: true, path: 'SKILL.md', before: 'old', after: 'new' }
        : { available: false, code: 'STALE_VERSION', reason: 'staged bytes moved' },
      async args => {
        rebuilds += 1
        return { ok: true, args: { ...(args as Record<string, unknown>), fresh: true } }
      },
    )
    const decision = await ctx.evolutionApproval.request({ kind: 'skill', summary: 'restage', args: { stale: true }, origin: 'background_review' })
    const id = decision.pendingId!
    const before = (await ctx.evolutionApproval.list('pending')).find(row => row.id === id)
    const restaged = await ctx.evolutionApproval.restage(id)
    expect(restaged.ok, restaged.message).toBe(true)
    expect(rebuilds).toBe(1)
    const rows = await ctx.evolutionApproval.list('pending')
    const after = rows.find(row => row.id === id)
    expect(after).toBeDefined()
    // Same id (the operator's row), fresh args, and NOTHING ran: re-staging is
    // not an approval, so the runner was never invited.
    expect(after?.args).toEqual({ stale: true, fresh: true })
    expect(Date.parse(after!.createdAt)).toBeGreaterThanOrEqual(Date.parse(before!.createdAt))
    expect(executions).toHaveLength(0)
    expect(await ctx.evolutionApproval.list('executing')).toHaveLength(0)
    const approved = await ctx.evolutionApproval.approve(id, AUDIT)
    expect(approved.ok, approved.message).toBe(true)
    expect(executions).toEqual([{ stale: true, fresh: true }])
  })

  it('issue #29 2b: a rebuilt payload that is not replayable is refused and the stored record is untouched', async () => {
    const home = await tempRoot('dsh-approval-restage-refused-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    ctx.evolutionApproval.registerRunner(
      'skill',
      async () => ({ ok: true, message: 'applied' }),
      async () => ({ available: false, reason: 'the old text is gone from the target' }),
      async () => ({ ok: true, args: { broken: true } }),
    )
    const decision = await ctx.evolutionApproval.request({ kind: 'skill', summary: 'restage', args: { original: true }, origin: 'background_review' })
    const id = decision.pendingId!
    const restaged = await ctx.evolutionApproval.restage(id)
    expect(restaged.ok).toBe(false)
    expect(restaged.ok === false && restaged.code).toBe('RESTAGE_FAILED')
    expect(restaged.message).toContain('old text is gone')
    const kept = (await ctx.evolutionApproval.list('pending')).find(row => row.id === id)
    expect(kept?.args).toEqual({ original: true })
    expect(await ctx.evolutionApproval.list('executing')).toHaveLength(0)
  })

  it('issue #29 2b: restage refuses an EXECUTING record and a kind with no re-stager', async () => {
    const home = await tempRoot('dsh-approval-restage-busy-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    ctx.evolutionApproval.registerRunner('skill', async () => ({ ok: true, message: 'applied' }))
    const decision = await ctx.evolutionApproval.request({ kind: 'skill', summary: 'restage', args: {}, origin: 'background_review' })
    const id = decision.pendingId!
    // No re-stager registered for 'skill' yet.
    const refused = await ctx.evolutionApproval.restage(id)
    expect(refused.ok).toBe(false)
    expect(refused.ok === false && refused.code).toBe('NOT_RESTAGEABLE')
    // A concurrent approve/reject claim makes the row executing; restage is not a
    // second resolution gate and must refuse without touching it.
    await ctx.evolutionState.claimPending(id, `${process.pid}:deadbeef`)
    const executing = await ctx.evolutionApproval.restage(id)
    expect(executing.ok).toBe(false)
    expect(executing.ok === false && executing.code).toBe('EXECUTING')
    expect((await ctx.evolutionApproval.list('pending')).find(row => row.id === id)).toBeUndefined()
  })

  it('issue #29 2b: concurrent restages share ONE rebuild (single-flight)', async () => {
    const home = await tempRoot('dsh-approval-restage-single-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    let rebuilds = 0
    let release: ((result: { ok: true; args: unknown }) => void) | undefined
    const held = new Promise<{ ok: true; args: unknown }>((resolve) => { release = resolve })
    ctx.evolutionApproval.registerRunner(
      'skill',
      async () => ({ ok: true, message: 'applied' }),
      async () => ({ available: true, path: 'SKILL.md', before: 'a', after: 'b' }),
      async () => { rebuilds += 1; return await held },
    )
    const decision = await ctx.evolutionApproval.request({ kind: 'skill', summary: 'restage', args: { n: 1 }, origin: 'background_review' })
    const id = decision.pendingId!
    const first = ctx.evolutionApproval.restage(id)
    const second = ctx.evolutionApproval.restage(id)
    for (let attempt = 0; attempt < 200 && rebuilds === 0; attempt += 1) await new Promise(resolve => setTimeout(resolve, 5))
    expect(rebuilds).toBe(1)
    release!({ ok: true, args: { n: 2 } })
    const [a, b] = await Promise.all([first, second])
    expect(a.ok && b.ok).toBe(true)
    expect(rebuilds).toBe(1)
    expect((await ctx.evolutionApproval.list('pending')).find(row => row.id === id)?.args).toEqual({ n: 2 })
  })

  it('S2-P2-22: release returns an orphaned executing record to the pending window', async () => {
    // An approve that crashed mid-run leaves `executing` + a dead claimId.
    // Simulate exactly that: stage, then claim with a claim id nobody will
    // ever resolve (the "crashed" process). Release must roll the record back
    // to `pending` using the STORED claim as the credential.
    const home = await tempRoot('dsh-approval-release-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'orphan', args: {}, origin: 'background_review' })
    const id = decision.pendingId!
    const claimed = await ctx.evolutionState.claimPending(id, 'dead-claim')
    expect(claimed?.status).toBe('executing')
    const released = await ctx.evolutionApproval.release(id)
    expect(released.ok).toBe(true)
    expect(released.message).toContain('待批准窗口')
    // v43 FLOW2-1: 'dead-claim' carries no pid, so liveness CANNOT be probed.
    // The release is then an explicitly destructive operator action, and the
    // message has to name the replay cost instead of implying a verified orphan.
    expect(released.message).toContain('liveness could NOT be verified')
    expect(released.message).toContain('非幂等的重放')
    const pendingAgain = await ctx.evolutionApproval.list('pending')
    expect(pendingAgain.find(item => item.id === id)).toBeDefined()
    expect(await ctx.evolutionApproval.list('executing')).toHaveLength(0)
  })

  it('S2-P2-22: release refuses while an approve is in flight in this process', async () => {
    const home = await tempRoot('dsh-approval-release-live-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    let releaseHang: (result: { ok: boolean; message: string }) => void = () => {}
    const hung = new Promise<{ ok: boolean; message: string }>((resolve) => { releaseHang = resolve })
    ctx.evolutionApproval.registerRunner('memory', () => hung)
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'live', args: {}, origin: 'background_review' })
    const id = decision.pendingId!
    const running = ctx.evolutionApproval.approve(id, AUDIT)
    // Poll instead of assuming 25 ms is enough on a loaded CI worker; the claim is
    // the state this test needs, not a wall-clock delay.
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if ((await ctx.evolutionApproval.list('executing')).some(item => item.id === id)) break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    const refused = await ctx.evolutionApproval.release(id)
    expect(refused.ok).toBe(false)
    expect(refused.message).toContain('正在运行的批准或拒绝')
    releaseHang({ ok: true, message: 'memory applied' })
    expect((await running).ok).toBe(true)
  })

  it('S2-P2-22: release on a merely-pending record redirects to approve/reject', async () => {
    const home = await tempRoot('dsh-approval-release-pending-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'plain', args: {}, origin: 'background_review' })
    const released = await ctx.evolutionApproval.release(decision.pendingId!)
    expect(released.ok).toBe(false)
    expect(released.message).toContain('已经在待批准窗口里')
  })

  it('v43 FLOW2-1: release REFUSES a claim held by another LIVE process', async () => {
    // The claim release used to rely on was a module-scope Map (core
    // instance-scope.ts) — per PROCESS. "Not running in this process" is
    // therefore NOT evidence that nobody is: a live foreign holder may be an
    // approve in flight, and rolling its record back lets a second approve
    // replay a non-idempotent write over an effect that already landed.
    const home = await tempRoot('dsh-approval-release-foreign-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'foreign', args: {}, origin: 'background_review' })
    const id = decision.pendingId!
    const foreignPid = spawnLivePid()
    // The io write-lock body shape: `<pid>:<hex token>`.
    const claimed = await ctx.evolutionState.claimPending(id, `${foreignPid}:deadbeef`)
    expect(claimed?.status).toBe('executing')
    const refused = await ctx.evolutionApproval.release(id)
    expect(refused.ok).toBe(false)
    expect(refused.message).toContain(`pid ${foreignPid}`)
    expect(refused.message).toContain('该进程仍存活')
    // Untouched: still executing with its claim, and NOT back in the window.
    expect((await ctx.evolutionApproval.list('executing')).map(row => row.id)).toContain(id)
    expect((await ctx.evolutionApproval.list('pending')).map(row => row.id)).not.toContain(id)
  })

  it('v43 FLOW2-1: a claim naming a DEAD pid is a crash orphan and does release', async () => {
    const home = await tempRoot('dsh-approval-release-deadpid-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'crashed elsewhere', args: {}, origin: 'background_review' })
    const id = decision.pendingId!
    const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' })
    liveChildren.add(child)
    const deadPid = child.pid!
    await new Promise(resolve => child.once('exit', resolve))
    await ctx.evolutionState.claimPending(id, `${deadPid}:cafebabe`)
    const released = await ctx.evolutionApproval.release(id)
    expect(released.ok).toBe(true)
    expect(released.message).toContain('待批准窗口')
    // The pid WAS parsed, so this is a verified crash rather than the
    // unverifiable-degradation branch.
    expect(released.message).not.toContain('could NOT be verified')
    expect(released.message).toContain('非幂等的重放')
    expect((await ctx.evolutionApproval.list('pending')).map(row => row.id)).toContain(id)
  })

  it('A1-02: an executing claim past TTL releases even when its pid was reused', async () => {
    const home = await tempRoot('dsh-approval-release-expired-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'reused pid', args: {}, origin: 'background_review' })
    const id = decision.pendingId!
    const foreignPid = spawnLivePid()
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now - 11 * 60_000)
    try {
      await ctx.evolutionState.claimPending(id, `${foreignPid}:deadbeef`)
    } finally {
      clock.mockRestore()
    }
    // The foreign pid is still alive, but the claim is older than any plausible
    // approve: releasing must not depend on that pid being the original holder.
    const released = await ctx.evolutionApproval.release(id)
    expect(released.ok).toBe(true)
    expect((await ctx.evolutionApproval.list('pending')).map(row => row.id)).toContain(id)
  })

  it('v43 FLOW2-1: a failing releasePendingClaim is reported and warned, never silent', async () => {
    const home = await tempRoot('dsh-approval-release-throw-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'stuck', args: {}, origin: 'background_review' })
    const id = decision.pendingId!
    // This process's own leftover claim (the releasable branch), then the state
    // RMW itself fails: lock budget, quarantine, closed domain.
    await ctx.evolutionState.claimPending(id, `${process.pid}:feedface`)
    const spy = vi.spyOn(ctx.evolutionState, 'releasePendingClaim').mockRejectedValue(new Error('lock budget exhausted'))
    const warnSpy = vi.spyOn(ctx.logger, 'warn')
    const failed = await ctx.evolutionApproval.release(id)
    spy.mockRestore()
    expect(failed.ok).toBe(false)
    expect(failed.message).toContain('没有生效')
    expect(failed.message).toContain('EXECUTING')
    expect(failed.message).toContain('lock budget exhausted')
    // The trace requirement: the failure is logged, not only returned.
    expect(warnSpy.mock.calls.map(call => String(call[0])).join(' | ')).toContain('lock budget exhausted')
    warnSpy.mockRestore()
    // Exactly the state the message describes: executing + still claimed.
    expect((await ctx.evolutionApproval.list('executing')).map(row => row.id)).toContain(id)
  })

  it('runs the replay exactly once when approve is called concurrently', async () => {
    const home = await tempRoot('dsh-approval-atomic-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })

    let applied = 0
    ctx.evolutionApproval.registerRunner('memory', async () => {
      await new Promise(resolve => setTimeout(resolve, 25))
      applied += 1
      return { ok: true, message: 'memory applied' }
    })

    const decision = await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'atomic approval', args: { action: 'add', facts: 'x' }, origin: 'background_review',
    })
    const [a, b] = await Promise.all([
      ctx.evolutionApproval.approve(decision.pendingId!, AUDIT),
      ctx.evolutionApproval.approve(decision.pendingId!, AUDIT),
    ])
    // v21 (T-6) correction of the first tightening attempt: CONCURRENT
    // approve calls are coalesced by the in-flight dedupe (`approve:${id}`),
    // so both callers share the SAME single execution and the same ok:true —
    // there is no "loser" to demand ok:false from. The audit-lying shape the
    // original finding worried about is the SEQUENTIAL double approve, and
    // that is pinned separately (V4-18: the second approve reports ok:false
    // "already resolved"). The pin here stays: exactly ONE runner execution,
    // and both concurrent callers observe its success.
    expect(applied).toBe(1)
    expect([a.ok, b.ok].every(Boolean)).toBe(true)

  })

  it('reject on an executing record races an in-flight approve: audit stays honest, write still runs once (S3.3, F-204)', async () => {
    const home = await tempRoot('dsh-approval-race-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })

    let executions = 0
    let releaseRunner: (() => void) | undefined
    // Gate the runner so a reject can interleave while it is "in flight".
    const gate = new Promise<void>((resolve) => { releaseRunner = resolve })
    ctx.evolutionApproval.registerRunner('memory', async () => {
      executions += 1
      await gate
      return { ok: true, message: 'memory applied' }
    })

    const decision = await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'race', args: { action: 'add', facts: 'x' }, origin: 'background_review',
    })
    const id = decision.pendingId!
    // Start the approve runner (claims → 'executing', then blocks on the gate).
    const approve = ctx.evolutionApproval.approve(id, AUDIT)
    // Wait until the record is actually 'executing' so reject hits the
    // executing-rescue path (the claim is held by the in-flight approve).
    for (let i = 0; i < 500; i++) {
      if ((await ctx.evolutionApproval.list('executing')).some(record => record.id === id)) break
      await new Promise(resolve => setTimeout(resolve, 2))
    }
    // The operator rejects while the runner is still in flight.
    const rejected = await ctx.evolutionApproval.reject(id, AUDIT)
    expect(rejected.ok).toBe(true)
    // The message is honest about the race window, not "crashed approve cleaned up".
    expect(rejected.message).toContain('未持有占用声明')
    expect(rejected.message).toMatch(/手动核验写入状态/)
    // Release the runner: the write completes AFTER reject already resolved it.
    releaseRunner!()
    const approved = await approve
    expect(approved.ok).toBe(false) // the claim-scoped resolve refuses — the record is no longer ours
    // P2-2 (v14): the message now names the DIVERGENCE (write landed, audit
    // reads rejected) instead of the generic "already resolved".
    expect(approved.message).toContain('被并发地了结为「rejected」')
    expect(approved.message).toContain('不要重放它')
    // The write ran exactly once (it did land even though the audit reads rejected).
    expect(executions).toBe(1)
    expect(await ctx.evolutionApproval.list('rejected')).toHaveLength(1)
    expect(await ctx.evolutionApproval.list('pending')).toHaveLength(0)
    expect(await ctx.evolutionApproval.list('executing')).toHaveLength(0)
  })

  it('allows writes without staging when the session policy is never', async () => {
    const home = await tempRoot('dsh-approval-never-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })

    const decision = await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'unattended write', args: { action: 'add', facts: 'x' }, origin: 'foreground', sessionPolicy: 'never',
    })
    expect(decision.action).toBe('allow')
    expect(decision.message).toContain('never')
    // Nothing was staged for an unattended session: no unanswerable tail.
    expect(await ctx.evolutionApproval.list('pending')).toHaveLength(0)
    // Default behavior stays: 'ask' still stages.
    const askDecision = await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'interactive write', args: { action: 'add', facts: 'y' }, origin: 'foreground', sessionPolicy: 'ask',
    })
    expect(askDecision.action).toBe('staged')

  })

  it('normalizes approval summaries: truncation, batch label and archive warning', async () => {
    const home = await tempRoot('dsh-approval-summary-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })

    await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'x'.repeat(300), args: { action: 'add', facts: 'a' }, origin: 'background_review',
    })
    await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'memory batch', args: { operations: [{ action: 'add' }, { action: 'add' }, { action: 'remove' }], target: 'user' }, origin: 'background_review',
    })
    await ctx.evolutionApproval.request({
      kind: 'skill', summary: 'skill delete old-skill', args: { operation: { action: 'delete' }, origin: 'background_review' }, origin: 'background_review',
    })
    await ctx.evolutionApproval.request({
      kind: 'memory', summary: 'memory batch', args: { operations: [{ action: 'add' }, { action: 'add' }, { action: 'remove' }] }, origin: 'background_review',
    })
    const pending = await ctx.evolutionApproval.list('pending')
    const bySummary = (suffix: string) => pending.find(item => item.summary.endsWith(suffix))?.summary
    expect(bySummary('...')).toHaveLength(120)
    expect(pending.some(item => item.summary === 'memory user batch of 3 operations')).toBe(true)
    expect(pending.some(item => item.summary === 'memory batch of 3 operations')).toBe(true)
    expect(pending.some(item => item.summary === 'skill delete old-skill (warning: archive)')).toBe(true)

  })
  it('hasRunner mirrors the runner registry for the P1-9 pre-check', async () => {
    const home = await tempRoot('dsh-approval-hasrunner-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    expect(ctx.evolutionApproval.hasRunner('memory')).toBe(false)
    const dispose = ctx.evolutionApproval.registerRunner('memory', async () => ({ ok: true, message: 'ok' }))
    expect(ctx.evolutionApproval.hasRunner('memory')).toBe(true)
    dispose()
    expect(ctx.evolutionApproval.hasRunner('memory')).toBe(false)
  })

  it('V4-18: a rotated/unknown id is reported out of the pending window, not as a live concurrent writer', async () => {
    const home = await tempRoot('dsh-approval-v4-18-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    // A never-staged id (or one rotated past PENDING_RESOLVED_CAP) is NOT a
    // live "another writer" — the old message mis-attributed it. Both approve
    // and reject must name the real cause.
    const missing = '00000000-0000-4000-8000-000000000000'
    const approve = await ctx.evolutionApproval.approve(missing, AUDIT)
    expect(approve.ok).toBe(false)
    expect(approve.message).toContain('不在待批准窗口里')
    const reject = await ctx.evolutionApproval.reject(missing, AUDIT)
    expect(reject.ok).toBe(false)
    expect(reject.message).toContain('不在待批准窗口里')
    // The executing branch stays intact (the crashed-approve cleanup path).
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'x', args: {}, origin: 'background_review' })
    const id = decision.pendingId!
    await ctx.evolutionState.claimPending(id, 'crash-claim')
    const executing = await ctx.evolutionApproval.approve(id, AUDIT)
    expect(executing.ok).toBe(false)
    expect(executing.message).toContain('正在执行')
  })

  it('V9-12: a replay runner that THROWS keeps the record pending with its claim released (distinct from {ok:false})', async () => {
    const home = await tempRoot('dsh-approval-throw-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    ctx.evolutionApproval.registerRunner('memory', async () => { throw new Error('runner backend exploded') })
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'boom', args: {}, origin: 'background_review' })
    const id = decision.pendingId!
    const failed = await ctx.evolutionApproval.approve(id, AUDIT)
    expect(failed.ok).toBe(false)
    // The throw shape (not the runner {ok:false} shape): record stays pending
    // AND the claim is released — a retry or reject can still act on it.
    expect(failed.message).toContain('仍处于待批准状态')
    expect(await ctx.evolutionApproval.list('pending')).toHaveLength(1)
    expect(await ctx.evolutionApproval.list('executing')).toHaveLength(0)
    const retry = await ctx.evolutionApproval.approve(id, AUDIT)
    expect(retry.ok).toBe(false)
    expect(retry.message).not.toContain('already resolved')
    const rejected = await ctx.evolutionApproval.reject(id, AUDIT)
    expect(rejected.ok).toBe(true)
  })

  it('V9-12: approve with NO replay runner releases the claim — record stays pending and rejectable', async () => {
    const home = await tempRoot('dsh-approval-norunner-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    // No registerRunner at all (host-only composition case).
    const decision = await ctx.evolutionApproval.request({ kind: 'memory', summary: 'orphan', args: {}, origin: 'background_review' })
    const id = decision.pendingId!
    const approve = await ctx.evolutionApproval.approve(id, AUDIT)
    expect(approve.ok).toBe(false)
    expect(approve.message).toContain('注册回放运行器')
    expect(await ctx.evolutionApproval.list('pending')).toHaveLength(1)
    expect(await ctx.evolutionApproval.list('executing')).toHaveLength(0)
    const rejected = await ctx.evolutionApproval.reject(id, AUDIT)
    expect(rejected.ok).toBe(true)
    expect(await ctx.evolutionApproval.list('rejected')).toHaveLength(1)
  })

  it('0.3.66: a capability record outlives the retired adapter — stageable and answerable with no runner', async () => {
    const home = await tempRoot('dsh-approval-capability-')
    const ctx = await mountStateStack(home, { evolution: true, approval: true })
    // The adapter that produced capability writes was removed in 0.3.66, so a
    // record staged by a ≤0.3.65 install is the only consumer this kind has left:
    // staging must still work with no runner, and approving must resolve it
    // without executing anything.
    const decision = await ctx.evolutionApproval.request({ kind: 'capability', summary: 'capability demo', args: { name: 'demo' }, origin: 'foreground' })
    expect(decision.action).toBe('staged')
    const approved = await ctx.evolutionApproval.approve(decision.pendingId!, AUDIT)
    expect(approved.ok).toBe(true)
    expect(approved.message).toContain('未执行任何代码')
    expect(await ctx.evolutionApproval.list('approved')).toHaveLength(1)
  })

  describe('effectiveSessionPolicy (G4.8, F-341)', () => {
    it('returns undefined when the platform approval service is not mounted', () => {
      const ctx = new Context()
      expect(effectiveSessionPolicy(ctx, {})).toBeUndefined()
    })

    it('returns undefined when no session is available even with the service mounted', () => {
      const ctx = new Context()
      ctx.provide('approval', { overrideOf: () => 'never', config: { policy: 'ask' } })
      expect(effectiveSessionPolicy(ctx, undefined)).toBeUndefined()
    })

    it('lets the override win over the configured default', () => {
      const ctx = new Context()
      ctx.provide('approval', { overrideOf: () => 'never', config: { policy: 'ask' } })
      expect(effectiveSessionPolicy(ctx, {})).toBe('never')
    })

    it('falls back to config.policy when the override is absent', () => {
      const ctx = new Context()
      ctx.provide('approval', { overrideOf: () => undefined, config: { policy: 'never' } })
      expect(effectiveSessionPolicy(ctx, {})).toBe('never')
    })

    it('defaults to ask when neither override nor config policy is present', () => {
      const ctx = new Context()
      ctx.provide('approval', { overrideOf: () => undefined, config: {} })
      expect(effectiveSessionPolicy(ctx, {})).toBe('ask')
    })

    it('v20 (B-1): a bare platform stub WITHOUT a config field degrades to ask instead of throwing', () => {
      // The runtime platform service can be a bare stub (`config` absent) —
      // the direct `approval.config.policy` deref used to TypeError here on
      // every caller (each /graph write probes this helper), while the
      // in-class deriveSessionPolicy had already been hardened (V6-27).
      const ctx = new Context()
      ctx.provide('approval', { overrideOf: () => undefined })
      expect(effectiveSessionPolicy(ctx, {})).toBe('ask')
    })
  })

})

it('v28 G1.3 (APPR-01): a failed resolve after a successful runner reports the landed write instead of throwing', async () => {
  const home = await tempRoot('dsh-approval-g13-')
  const ctx = await mountStateStack(home, { evolution: true, approval: true })
  ctx.evolutionApproval.registerRunner('memory', async () => ({ ok: true, message: 'memory written' }))
  const decision = await ctx.evolutionApproval.request({
    kind: 'memory', summary: 'x', args: {}, origin: 'background_review', sessionId: 's1', sessionPolicy: 'ask',
  })
  expect(decision.action).toBe('staged')
  const pendingId = decision.pendingId!
  // Fault: the state resolve throws (quarantine / lock-budget class) AFTER the
  // runner has landed its effect.
  const state = ctx.evolutionState as unknown as { tryResolvePending: () => Promise<never> }
  const original = state.tryResolvePending
  state.tryResolvePending = async () => { throw new Error('corrupt pending-state.json (quarantined)') }
  try {
    const result = await ctx.evolutionApproval.approve(pendingId, AUDIT)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('已经落地')
    expect(result.message).toContain('corrupt pending-state.json')
  } finally {
    state.tryResolvePending = original
  }
  // The claim stays 'executing' — approve refuses to re-run it (no double write).
  const again = await ctx.evolutionApproval.approve(pendingId, AUDIT)
  expect(again.ok).toBe(false)
  expect(again.message).toMatch(/executing|already/i)
})

