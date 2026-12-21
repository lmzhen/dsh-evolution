/**
 * CuratorService over a real HomeKernel (temp home + WritePolicy + Archive/History/Usage/Health):
 * deterministic scan/quality write-back (curator-owned pair, feedback pair untouched), archive plans
 * through the shared approval/pin gates, reports/state/events/run, suppressed bookkeeping,
 * dry-run/audit, restore/consolidate plans, and the optional LLM nomination pass (JSON only; typed
 * NEEDS_LIVE_SESSION without a model port).
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { archivedText, makeFixture, rawWrite, skillMd, USER, type Fixture } from '../domain/write-fixture.ts'
import type { CuratorModelPort } from '../../src/domain/curator/service.ts'
import { CuratorService } from '../../src/domain/curator/service.ts'
import { HistoryService } from '../../src/domain/history.ts'

const DAY = 86_400_000
const BASE = 1_700_000_000_000
const isoAgo = (days: number): string => new Date(BASE - days * DAY).toISOString()

function curatorOf(f: Fixture, deps: { model?: CuratorModelPort; activity?: { recentSessionActive(): boolean | null } } = {}): CuratorService {
  return new CuratorService(f.host, { now: f.host.now, ...deps })
}

async function seedSkill(f: Fixture, id: string, body = 'Reusable decision body.'): Promise<void> {
  await rawWrite(f, `skills/${id}/SKILL.md`, skillMd(id, body))
}

async function seedUsage(f: Fixture, id: string, over: Record<string, unknown> = {}): Promise<void> {
  const record: Record<string, unknown> = {
    created_by: 'agent', use_count: 0, view_count: 1, patch_count: 0, last_used_at: null, last_viewed_at: null, last_patched_at: null,
    created_at: isoAgo(1), state: 'active', pinned: false, archived_at: null, ...over,
  }
  await f.home.state({
    kind: 'usage.bump',
    actor: { type: 'system' },
    usage: [{ key: `skill:${id}`, window: 'all', count: Number(record.view_count ?? 0), expectRev: null, meta: record }],
  })
}

async function usageMeta(f: Fixture, id: string): Promise<Record<string, unknown> | null> {
  const rows = f.home.read((reader) => reader.getUsage({ prefix: 'skill:' }))
  const row = rows.find((entry) => entry.key === `skill:${id}` && entry.window === 'all')
  return row === undefined ? null : (row.meta as Record<string, unknown>)
}

async function seedLifecycleSet(f: Fixture): Promise<void> {
  await seedSkill(f, 'fresh-skill')
  await seedUsage(f, 'fresh-skill', { created_at: isoAgo(2), view_count: 1, last_viewed_at: isoAgo(2) })
  await seedSkill(f, 'stale-skill')
  await seedUsage(f, 'stale-skill', { created_at: isoAgo(50), view_count: 3, last_viewed_at: isoAgo(40), feedback_score: -0.5, feedback_warn: true, feedback_count: 2 })
  await seedSkill(f, 'old-archive')
  await seedUsage(f, 'old-archive', { created_at: isoAgo(120), view_count: 5, last_viewed_at: isoAgo(100) })
  await seedSkill(f, 'pinned-old')
  await rawWrite(f, 'markers/pinned-old/.pinned', '')
  await seedUsage(f, 'pinned-old', { created_at: isoAgo(200), view_count: 1, last_viewed_at: isoAgo(180) })
  await seedSkill(f, 'excluded-old')
  await seedUsage(f, 'excluded-old', { created_at: isoAgo(200), view_count: 1, last_viewed_at: isoAgo(180) })
  await seedSkill(f, 'protected-old')
  await seedUsage(f, 'protected-old', { created_at: isoAgo(200), view_count: 1, last_viewed_at: isoAgo(180) })
  await seedSkill(f, 'bundled-old')
  await rawWrite(f, 'markers/bundled-old/.bundled', '')
  await seedUsage(f, 'bundled-old', { created_at: isoAgo(200), view_count: 1, last_viewed_at: isoAgo(180) })
  await seedSkill(f, 'unmanaged-old')
  await seedUsage(f, 'unmanaged-old', { created_by: null, created_at: isoAgo(200), view_count: 1, last_viewed_at: isoAgo(180) })
  await seedSkill(f, 'plan')
  await seedUsage(f, 'plan', { created_at: isoAgo(200), view_count: 1, last_viewed_at: isoAgo(180) })
}

const LIFECYCLE_SCOPE = { curator: { excludeSkillNames: ['excluded-old'], protectedSkillNames: ['protected-old'] } }

test('scan: read-only deterministic classification (lifecycle candidates, pinned/excluded/protected/bundled/unmanaged/builtin gates, scope view, six-factor scores)', async () => {
  const f = await makeFixture({ config: structuredClone(LIFECYCLE_SCOPE) })
  try {
    f.setNow(BASE)
    await seedLifecycleSet(f)
    const curator = curatorOf(f)
    const scan = curator.scan()
    assert.deepEqual(scan.archiveCandidates, ['old-archive'])
    assert.deepEqual(scan.staleCandidates, ['stale-skill'])
    assert.equal(scan.wouldReactivate.length, 0)
    assert.equal(scan.staleCandidates.includes('warned-skill'), false)
    assert.equal(scan.scope.exempted.includes('excluded-old'), true)
    assert.deepEqual(scan.scope.protected, ['bundled-old', 'pinned-old', 'plan', 'protected-old'])
    assert.equal(scan.scope.managed.includes('old-archive'), true)
    assert.equal(scan.scope.managed.includes('unmanaged-old'), false)
    assert.equal(scan.scope.managed.includes('bundled-old'), false, 'pruneBuiltins is off by default')
    assert.equal(scan.scope.watched.includes('stale-skill'), true)
    // Six-factor scores are computed for every live skill; a recently loaded/stale skill scores above an idle one.
    const scores = new Map(scan.quality.map((row) => [row.skillId, row.score]))
    assert.equal(scores.size, 9)
    assert.ok((scores.get('fresh-skill') ?? 0) > (scores.get('old-archive') ?? 0))
    assert.ok(scan.quality.every((row) => Object.keys(row.factors).length === 6))
    // Read-only: nothing persisted (no run, artifact, event, state meta, usage change).
    assert.equal(f.home.read((reader) => reader.listRuns({ kind: 'curator' }).length), 0)
    assert.equal(f.home.read((reader) => reader.listArtifacts({ kind: 'curator.report' }).length), 0)
    assert.equal(f.home.read((reader) => reader.getMeta('curator.state')), null)
    assert.equal((await usageMeta(f, 'fresh-skill'))?.quality_score, undefined)
  } finally {
    await f.close()
  }
})

test('run: first auto pass only seeds the clock; ignoreGates archives the deterministic candidates, writes the quality pair (feedback pair untouched), report artifact/event/state, run row and audit queries', async () => {
  const f = await makeFixture({ config: structuredClone(LIFECYCLE_SCOPE) })
  try {
    f.setNow(BASE)
    await seedLifecycleSet(f)
    const curator = curatorOf(f)
    const deferred = await curator.run()
    assert.equal(deferred.skipped, 'first-run-deferred')
    assert.equal((await usageMeta(f, 'fresh-skill'))?.quality_score, undefined, 'the defer writes no usage/quality')
    assert.equal(f.home.read((reader) => reader.listRuns({ kind: 'curator' }).length), 0)
    const state = curator.status()
    assert.equal(state.lastSummary, 'first-run-deferred')
    assert.equal(state.paused, false)
  const ran = await curator.run({ ignoreGates: true })
  assert.equal(ran.ok, true)
    assert.equal(ran.skipped, undefined)
    assert.deepEqual(ran.archived.map((entry) => entry.name), ['old-archive'])
    const entry = ran.archived[0]!
    assert.equal(entry.reason, 'idle 100d >= 90d')
    assert.equal(entry.archiveDir, 'old-archive')
    assert.match(entry.txId ?? '', /^tx_/)
    assert.equal(f.skill.read('old-archive'), null)
    assert.equal(archivedText(f, 'old-archive', 'SKILL.md'), skillMd('old-archive', 'Reusable decision body.'))
    assert.match(archivedText(f, 'old-archive', '.archive-reason') ?? '', /idle 100d >= 90d/)
    // Curator run provenance: one run identity projected to tx.runId, version grouped by that run.
    const archiveTx = f.home.read((reader) => reader.getTx(entry.txId!))!
    assert.equal(archiveTx.runId, ran.runId)
    assert.deepEqual(archiveTx.editRound, { kind: 'run', source: 'curator' })
    const archivedVersion = f.history.versions({ skillId: 'old-archive', chain: 'content', limit: 5 })[0]!
    assert.deepEqual(archivedVersion.provenance, { label: 'curator', group: `run:${ran.runId}` })
    // Quality pair written for every live-scanned skill; the feedback-owned pair is preserved byte-for-byte.
    const staleMeta = await usageMeta(f, 'stale-skill')
    assert.equal(typeof staleMeta?.quality_score, 'number')
    assert.equal(staleMeta?.quality_warn, (staleMeta?.quality_score as number) < 0.3)
    assert.equal(staleMeta?.feedback_warn, true)
    assert.equal(staleMeta?.feedback_score, -0.5)
    assert.equal(staleMeta?.feedback_count, 2)
    assert.equal(typeof (await usageMeta(f, 'fresh-skill'))?.quality_score, 'number')
    assert.equal(typeof (await usageMeta(f, 'pinned-old'))?.quality_score, 'number')
    // Report artifact + run event + state meta + run row.
    const reportId = ran.reportArtifactId as string
    assert.equal(reportId, `curator-${ran.runId}`)
    assert.equal(ran.resultRef, `artifact:${reportId}`)
    const artifact = f.home.read((reader) => reader.getArtifact(reportId))
    assert.equal(artifact?.kind, 'curator.report')
    const report = curator.report()
    assert.equal(report?.runId, ran.runId)
    assert.equal(report?.report.archived[0]?.name, 'old-archive')
    assert.equal(report?.report.schemaVersion, 1)
    assert.equal(report?.report.dryRun, false)
    assert.equal(curator.report(ran.runId)?.artifactId, reportId)
    const events = f.home.read((reader) => reader.listEvents({ types: ['curator.action'] }))
    assert.ok(events.some((event) => event.payload.action === 'run' && event.payload.reportId === reportId))
    assert.ok(events.some((event) => event.payload.action === 'archive' && event.payload.skillId === 'old-archive'))
    const status = curator.status()
    assert.equal(status.runCount, 1)
    assert.equal(status.reportRunId, ran.runId)
    assert.equal(status.reportArtifactId, reportId)
    assert.equal(status.lastSummary?.includes('archived:1'), true)
    const runRow = f.home.read((reader) => reader.getRun(ran.runId as string))
    assert.equal(runRow?.status, 'succeeded')
    assert.equal(runRow?.result?.reportId, reportId)
    assert.equal(runRow?.result?.resultRef, ran.resultRef)
    // Audit queries: mutations include the archive; report markdown digest is available.
    const mutations = curator.mutations(10)
    assert.ok(mutations.some((item) => item.action === 'archive' && item.skillId === 'old-archive'))
    // The `/evolution curator scope` alias returns the scope view + observation context (no writes).
    const scope = curator.scope()
    assert.equal(scope.usageObserved, true)
    assert.equal(scope.scope.managed.includes('fresh-skill'), true)
    assert.deepEqual(scope.archiveCandidates, [])
    assert.equal(scope.protectedNames['pinned-old'], 'pinned')
    assert.deepEqual(scope.suppressed, [])
    // A second automatic pass is interval-gated.
    const gated = await curator.run()
    assert.equal(gated.skipped, 'interval')
  } finally {
    await f.close()
  }
})

test('gates: pause/resume, activity probe + fail-open/fail-closed, and single-flight via the run claim', async () => {
  const f = await makeFixture({ config: structuredClone(LIFECYCLE_SCOPE) })
  try {
    f.setNow(BASE)
    await seedLifecycleSet(f)
    const curator = curatorOf(f)
    await curator.run({ ignoreGates: true })
    await curator.pause(true)
    assert.equal(curator.status().paused, true)
    assert.equal((await curator.run()).skipped, 'paused', 'a paused curator skips automatic passes')
    await curator.pause(false)
    assert.equal(curator.status().paused, false)
    // Single-flight: an active run row for kind=curator/key=curator blocks a new pass.
    const owner = { instanceId: f.host.home.instanceId, pid: process.pid }
    const claim = await f.host.home.run.claim({ kind: 'curator', key: 'curator', owner, ttlMs: 60_000 })
    assert.equal(claim.claimed, true)
    const busy = await curator.run({ ignoreGates: true })
    assert.equal(busy.skipped, 'already-running')
    await f.host.home.run.finish(claim.runId as string, owner, 'cancelled')
    // Activity probe: active => skip; inactive => run; unknown + fail-closed => skip.
    const active = curatorOf(f, { activity: { recentSessionActive: () => true } })
    assert.equal((await active.run({ ignoreGates: false })).skipped, 'interval', 'interval gate comes before the idle gate')
    const freshConfig = { curator: { ...LIFECYCLE_SCOPE.curator, curatorIntervalHours: 1, minIdleHours: 5 } }
    const f2 = await makeFixture({ config: structuredClone(freshConfig) })
    try {
      f2.setNow(BASE)
      await seedSkill(f2, 'old-archive')
      await seedUsage(f2, 'old-archive', { created_at: isoAgo(120), view_count: 5, last_viewed_at: isoAgo(100) })
      // Seed a persisted state so the first-run defer does not apply.
      await f2.home.state({ kind: 'curator.state', actor: { type: 'system' }, meta: [{ key: 'curator.state', value: JSON.stringify({ schemaVersion: 1, lastRunAt: BASE - 2 * 3_600_000, runCount: 1, lastSummary: 'seed', paused: false }), expect: null }] })
      const probeActive = curatorOf(f2, { activity: { recentSessionActive: () => true } })
      assert.equal((await probeActive.run()).skipped, 'active-session')
      const probeIdle = curatorOf(f2, { activity: { recentSessionActive: () => false } })
      const ran = await probeIdle.run()
      assert.equal(ran.ok, true)
      assert.equal(ran.skipped, undefined)
      // Unknown + fail-closed (no probe, minIdleFailOpen=false) skips; default fail-open proceeds.
      const f3 = await makeFixture({ config: { curator: { ...LIFECYCLE_SCOPE.curator, curatorIntervalHours: 1, minIdleHours: 5, minIdleFailOpen: false } } })
      try {
        f3.setNow(BASE)
        await seedSkill(f3, 'old-archive')
        await seedUsage(f3, 'old-archive', { created_at: isoAgo(120), view_count: 5, last_viewed_at: isoAgo(100) })
        await f3.home.state({ kind: 'curator.state', actor: { type: 'system' }, meta: [{ key: 'curator.state', value: JSON.stringify({ schemaVersion: 1, lastRunAt: BASE - 10 * 3_600_000, runCount: 1, lastSummary: 'seed', paused: false }), expect: null }] })
        const closed = curatorOf(f3)
        assert.equal((await closed.run()).skipped, 'active-session')
      } finally {
        await f3.close()
      }
    } finally {
      await f2.close()
    }
  } finally {
    await f.close()
  }
})

test('approval same source: a staged archive is a pending proposal (no content change), ApproveService applies it and the report records the pending entry', async () => {
  const f = await makeFixture({ config: { ...structuredClone(LIFECYCLE_SCOPE), 'evolution-approval': { enabled: true, stageForeground: true } } })
  try {
    f.setNow(BASE)
    await seedLifecycleSet(f)
    const curator = curatorOf(f)
    const ran = await curator.run({ ignoreGates: true })
    assert.equal(ran.archived.length, 0)
    assert.equal(ran.pending.length, 1)
    const pending = ran.pending[0]!
    assert.equal(pending.name, 'old-archive')
    assert.match(pending.proposalId ?? '', /^prop_/)
    assert.equal(f.skill.read('old-archive') !== null, true, 'nothing is archived while the proposal is pending')
    assert.equal(f.home.read((reader) => reader.listPaths({ kind: 'archive' }).length), 0)
    assert.equal(f.home.read((reader) => reader.getProposal(pending.proposalId as string)?.status), 'pending')
    const decision = await f.home.decide(pending.proposalId as string, 'approve', USER, { now: f.host.now() })
    assert.equal(decision.status, 'applied')
    assert.notEqual(decision.appliedTx, null)
    assert.equal(f.skill.read('old-archive'), null)
    assert.equal(archivedText(f, 'old-archive', 'SKILL.md'), skillMd('old-archive', 'Reusable decision body.'))
    const report = curator.report(ran.runId)
    assert.equal(report?.report.pending[0]?.proposalId, pending.proposalId)
  } finally {
    await f.close()
  }
})

test('pruneBuiltins + suppression: a long-unused bundled skill is archived under pruneBuiltins, added to curator.suppressed, and suppress/unsuppress control the set', async () => {
  const f = await makeFixture({ config: { curator: { pruneBuiltins: true } } })
  try {
    f.setNow(BASE)
    await seedSkill(f, 'bundled-old')
    await rawWrite(f, 'markers/bundled-old/.bundled', '')
    await seedUsage(f, 'bundled-old', { created_at: isoAgo(200), view_count: 1, last_viewed_at: isoAgo(180) })
    await seedSkill(f, 'old-plain')
    await seedUsage(f, 'old-plain', { created_at: isoAgo(200), view_count: 1, last_viewed_at: isoAgo(180) })
    await seedSkill(f, 'newer')
    await seedUsage(f, 'newer', { created_at: isoAgo(2), view_count: 1, last_viewed_at: isoAgo(2) })
    const curator = curatorOf(f)
    assert.deepEqual(curator.scan().archiveCandidates.sort(), ['bundled-old', 'old-plain'])
    // Suppress a candidate before the pass: it is not a lifecycle candidate at all.
    const suppressed = await curator.suppress('old-plain', 'keep me')
    assert.equal(suppressed.ok, true)
    assert.deepEqual(suppressed.names, ['old-plain'])
    assert.deepEqual(curator.suppressed().names, ['old-plain'])
    assert.deepEqual(curator.scan().archiveCandidates, ['bundled-old'])
    const ran = await curator.run({ ignoreGates: true })
    assert.deepEqual(ran.archived.map((entry) => entry.name), ['bundled-old'])
    assert.deepEqual(curator.suppressed().names, ['bundled-old', 'old-plain'], 'an archived bundled skill joins the suppressed set')
    assert.equal(f.skill.read('bundled-old'), null)
    assert.equal(f.skill.read('old-plain') !== null, true)
    const meta = f.home.read((reader) => reader.getMeta('curator.suppressed'))
    assert.deepEqual(JSON.parse(meta ?? '{}'), { version: 1, names: ['bundled-old', 'old-plain'] })
    const removed = await curator.unsuppress('old-plain')
    assert.deepEqual(removed.names, ['bundled-old'])
    assert.equal((await curator.unsuppress('old-plain')).ok, true, 'unsuppressing an absent name is an idempotent no-op')
    assert.equal((await curator.suppress('Bad Name')).ok, false)
  } finally {
    await f.close()
  }
})

test('dryRun: no archive, no quality write-back, no curator.state change; the audit report/event/run still record the computed candidates', async () => {
  const f = await makeFixture({ config: structuredClone(LIFECYCLE_SCOPE) })
  try {
    f.setNow(BASE)
    await seedLifecycleSet(f)
    const curator = curatorOf(f)
    const before = JSON.stringify(await usageMeta(f, 'fresh-skill'))
    const ran = await curator.run({ ignoreGates: true, dryRun: true })
    assert.equal(ran.ok, true)
    assert.equal(ran.dryRun, true)
    assert.equal(ran.archived.length, 0)
    assert.equal(ran.report?.dryRun, true)
    assert.deepEqual(ran.report?.archiveCandidates, ['old-archive'])
    assert.equal(f.skill.read('old-archive') !== null, true, 'dry-run archives nothing')
    assert.equal(JSON.stringify(await usageMeta(f, 'fresh-skill')), before, 'dry-run writes no quality pair')
    assert.equal(f.home.read((reader) => reader.getMeta('curator.state')), null, 'dry-run does not advance the schedule state')
    assert.equal(f.home.read((reader) => reader.getArtifact(`curator-${ran.runId}`))?.kind, 'curator.report')
    assert.equal(curator.status().reportRunId, undefined)
    assert.equal(curator.status().lastRunAt, null)
    // The report is still retrievable by run id (audit), and the run row records dryRun.
    const envelope = curator.report(ran.runId)
    assert.equal(envelope?.report.dryRun, true)
    const runRow = f.home.read((reader) => reader.getRun(ran.runId as string))
    assert.equal(runRow?.status, 'succeeded')
    assert.equal(runRow?.result?.dryRun, true)
  } finally {
    await f.close()
  }
})

test('restore + consolidate: archived skills come back through a plan; consolidate builds/applies one atomic tx; approval stages it; protected names refuse', async () => {
  const f = await makeFixture({ config: structuredClone(LIFECYCLE_SCOPE) })
  try {
    f.setNow(BASE)
    await seedSkill(f, 'umbrella', 'Umbrella body.\n\n## Lessons\n\nBase.')
    await seedSkill(f, 'src-a', 'Lesson A: run the build twice.')
    await seedSkill(f, 'src-b', 'Lesson B: verify the output.')
    const curator = curatorOf(f)
    // Archive src-a through the normal lifecycle path (idle 120d).
    await seedUsage(f, 'src-a', { created_at: isoAgo(120), view_count: 3, last_viewed_at: isoAgo(100) })
    const ran = await curator.run({ ignoreGates: true })
    assert.deepEqual(ran.archived.map((entry) => entry.name), ['src-a'])
    // Restore it: live again, archive rows gone; restoring a non-archived skill is a typed refusal.
    const restored = await curator.restore('src-a', { actor: USER, origin: 'command' })
    assert.equal(restored.ok, true)
    assert.equal(f.skill.read('src-a'), skillMd('src-a', 'Lesson A: run the build twice.'))
    assert.equal(f.home.read((reader) => reader.listPaths({ kind: 'archive' }).length), 0)
    const missing = await curator.restore('src-b', { actor: USER, origin: 'command' })
    assert.equal(missing.ok, false)
    assert.equal(missing.code, 'ARCHIVE_MISSING')
    // Consolidate src-a into umbrella (one tx; sources archived with absorbed-into metadata).
    const merged = await curator.consolidate('umbrella', ['src-a'], { actor: USER, origin: 'command', mode: 'append', referenceRewrite: 'apply' })
    assert.equal(merged.ok, true)
    assert.equal(merged.pending, undefined)
    assert.match(merged.txId ?? '', /^tx_/)
    assert.match(f.skill.read('umbrella') ?? '', /Lesson A: run the build twice\./)
    assert.equal(f.skill.read('src-a'), null)
    assert.match(f.archive.readArchived('src-a')?.reason ?? null ?? '', /Consolidated into umbrella/)
    const tx = f.home.read((reader) => reader.getTx(merged.txId as string))
    assert.equal(tx?.kind, 'skill.consolidate')
    // Whole-tx undo brings the consolidated state back.
    const history = new HistoryService(f.home)
    const undo = history.buildUndoPlan({ txId: merged.txId as string, actor: USER })
    assert.equal(undo.kind, 'plan')
    if (undo.kind === 'plan') await f.home.apply(undo.plan)
    assert.equal(f.skill.read('src-a') !== null, true)
    assert.equal(f.skill.read('umbrella'), skillMd('umbrella', 'Umbrella body.\n\n## Lessons\n\nBase.'))
    // Refusals: self-only sources, invalid names, excluded/gate-blocked names.
    assert.equal((await curator.consolidate('umbrella', ['umbrella'], { actor: USER, origin: 'command' })).code, 'SKILL_INVALID')
    assert.equal((await curator.consolidate('umbrella', ['Bad Name'], { actor: USER, origin: 'command' })).code, 'SKILL_INVALID')
    await seedSkill(f, 'excluded-old', 'Excluded.')
    assert.equal((await curator.consolidate('umbrella', ['excluded-old'], { actor: USER, origin: 'command' })).code, 'PROTECTED')
    // A pinned source is refused by the WritePolicy archive rule (same matrix as the tool path).
    await rawWrite(f, 'markers/src-b/.pinned', '')
    const pinned = await curator.consolidate('umbrella', ['src-b'], { actor: USER, origin: 'command' })
    assert.equal(pinned.ok, false)
    assert.equal(pinned.code, 'PROTECTED')
    assert.equal(f.skill.read('src-b') !== null, true)
  } finally {
    await f.close()
  }
})

test('consolidate under approval: staged as a pending proposal, applied on operator approve', async () => {
  const f = await makeFixture({ config: { 'evolution-approval': { enabled: true, stageForeground: true } } })
  try {
    f.setNow(BASE)
    await seedSkill(f, 'umbrella', 'Umbrella body.')
    await seedSkill(f, 'src-a', 'Lesson A.')
    const curator = curatorOf(f)
    const staged = await curator.consolidate('umbrella', ['src-a'], { actor: USER, origin: 'command' })
    assert.equal(staged.ok, true)
    assert.equal(staged.pending, true)
    assert.equal(f.skill.read('src-a') !== null, true)
    assert.equal(f.skill.readSupport('umbrella', 'x') === null, true)
    const proposal = f.home.read((reader) => reader.getProposal(staged.proposalId as string))
    assert.equal(proposal?.kind, 'skill.consolidate')
    const decision = await f.home.decide(staged.proposalId as string, 'approve', USER, { now: f.host.now() })
    assert.equal(decision.status, 'applied')
    assert.equal(f.skill.read('src-a'), null)
    assert.match(f.skill.read('umbrella') ?? '', /Lesson A\./)
    assert.equal(archivedText(f, 'src-a', 'SKILL.md'), skillMd('src-a', 'Lesson A.'))
  } finally {
    await f.close()
  }
})

test('llmReview: without a model port the deterministic pass still runs with typed NEEDS_LIVE_SESSION; with a port, JSON nominations are gated to the candidate pool and applied/archived', async () => {
  const f = await makeFixture({ config: { curator: { llmReview: true } } })
  try {
    f.setNow(BASE)
    await seedSkill(f, 'fresh-skill')
    await seedUsage(f, 'fresh-skill', { created_at: isoAgo(2), view_count: 1, last_viewed_at: isoAgo(2) })
    await seedSkill(f, 'old-archive')
    await seedUsage(f, 'old-archive', { created_at: isoAgo(120), view_count: 5, last_viewed_at: isoAgo(100) })
    const noModel = await curatorOf(f).run({ ignoreGates: true })
    assert.equal(noModel.ok, true)
    assert.equal(noModel.llm?.status, 'unavailable')
    assert.equal(noModel.llm?.code, 'NEEDS_LIVE_SESSION')
    assert.deepEqual(noModel.archived.map((entry) => entry.name), ['old-archive'], 'deterministic rules still ran')
    assert.equal(noModel.report?.llm?.status, 'unavailable')
    // With a model port: prune a stale candidate + consolidate one stale candidate into another,
    // while an out-of-pool nomination is dropped with a warning.
    const f2 = await makeFixture({ config: { curator: { llmReview: true } } })
    try {
      f2.setNow(BASE)
      await seedSkill(f2, 'umbrella-old', 'Umbrella body.')
      await seedUsage(f2, 'umbrella-old', { created_at: isoAgo(50), view_count: 3, last_viewed_at: isoAgo(40) })
      await seedSkill(f2, 'lesson-old', 'Lesson body with a durable rule.')
      await seedUsage(f2, 'lesson-old', { created_at: isoAgo(50), view_count: 3, last_viewed_at: isoAgo(40) })
      await seedSkill(f2, 'prune-me', 'Stale and obsolete.')
      await seedUsage(f2, 'prune-me', { created_at: isoAgo(50), view_count: 3, last_viewed_at: isoAgo(40) })
      await seedSkill(f2, 'fresh-skill')
      await seedUsage(f2, 'fresh-skill', { created_at: isoAgo(2), view_count: 1, last_viewed_at: isoAgo(2) })
      const prompts: string[] = []
      const model: CuratorModelPort = {
        async complete(input) {
          prompts.push(input.prompt)
          return {
            text: JSON.stringify({
              summary: 'one consolidation, one pruning',
              prunings: [{ name: 'prune-me', reason: 'obsolete' }, { name: 'fresh-skill', reason: 'not stale' }],
              consolidations: [{ from: 'lesson-old', into: 'umbrella-old', mode: 'append', reason: 'same class' }, { from: 'fresh-skill', into: 'umbrella-old' }],
            }),
          }
        },
      }
      const ran = await curatorOf(f2, { model }).run({ ignoreGates: true })
      assert.equal(ran.ok, true)
      assert.equal(ran.llm?.status, 'ran')
      assert.equal(prompts.length, 1)
      assert.match(prompts[0] ?? '', /Candidate pool/)
      assert.match(prompts[0] ?? '', /umbrella-old/)
      // Gating: the fresh-skill pruning and the out-of-pool consolidation were dropped with warnings.
      assert.equal(ran.llm?.warnings?.some((w) => w.includes('fresh-skill')), true)
      assert.deepEqual(ran.archived.map((entry) => entry.name), ['prune-me'])
      assert.equal(ran.consolidated.length, 1)
      assert.equal(ran.consolidated[0]?.from, 'lesson-old')
      assert.equal(ran.consolidated[0]?.into, 'umbrella-old')
      assert.match(ran.consolidated[0]?.txId ?? '', /^tx_/)
      assert.equal(f2.skill.read('lesson-old'), null)
      assert.match(f2.skill.read('umbrella-old') ?? '', /durable rule/)
      assert.equal(f2.skill.read('fresh-skill') !== null, true)
      // Invalid JSON: nothing nominated, warnings reported, deterministic pass unaffected.
      const gated = await curatorOf(f2, { model: { complete: async () => ({ text: 'not json at all' }) } }).run({ ignoreGates: true })
      assert.equal(gated.llm?.status, 'ran')
      assert.ok((gated.llm?.warnings ?? []).some((w) => w.includes('not valid JSON')))
    } finally {
      await f2.close()
    }
  } finally {
    await f.close()
  }
})

test('read models: settings are live', async () => {
  const f = await makeFixture()
  try {
    f.setNow(BASE)
    await seedSkill(f, 'alpha')
    await seedUsage(f, 'alpha', { created_at: isoAgo(2), view_count: 1, last_viewed_at: isoAgo(2) })
    const curator = curatorOf(f)
    // Live config: archiveAfterDays below staleAfterDays is corrected once (with a warning recorded).
    f.config.curator = { staleAfterDays: 20, archiveAfterDays: 10 }
    const live = curator.settings()
    assert.equal(live.archiveAfterDays, 20)
    assert.ok(f.diagnostics.snapshot().some((entry) => entry.area === 'curator' && entry.detail?.includes('archiveAfterDays')))
  } finally {
    await f.close()
  }
})

test('legacy feedback fold (34 G2-4b): a migrated legacy feedback event feeds the curator warn union without a recorded meta pair; the pass never writes the feedback-owned pair', async () => {
  const f = await makeFixture()
  try {
    f.setNow(BASE)
    await seedSkill(f, 'legacy-warned', 'A skill with only migrated legacy feedback.')
    await seedUsage(f, 'legacy-warned', { created_at: isoAgo(10), view_count: 1, last_viewed_at: isoAgo(10) })
    await f.home.state({
      kind: 'meta.set',
      actor: { type: 'system' },
      events: [{ type: 'legacy.record', payload: { legacyType: 'feedback', kind: 'skill', target: 'legacy-warned', rating: 'negative', note: 'old bad', at: BASE - 9 * DAY } }],
      meta: [{ key: 'test.legacy.feedback', value: '1', expect: null }],
    })
    const curator = curatorOf(f)
    const scan = curator.scan()
    assert.equal(scan.feedbackWarned.includes('legacy-warned'), true, 'aggregate folds the legacy feedback event')
    assert.equal(scan.scope.qualityWarned.includes('legacy-warned'), true, 'the warn bucket is the union pair')
    // 10 idle days is below staleAfterDays (30) but at/over the 7-day warn window: the feedback warn shortens it.
    const transition = scan.transitions.transitions.find((item) => item.name === 'legacy-warned')
    assert.equal(transition?.to, 'stale')
    assert.equal(transition?.reason, 'idle 10d >= feedback-warn stale 7d')
    // scan is read-only and the curator pass writes only quality_* (never the feedback pair).
    assert.equal((await usageMeta(f, 'legacy-warned'))?.feedback_warn, undefined)
    await curator.run({ ignoreGates: true })
    const meta = await usageMeta(f, 'legacy-warned')
    assert.equal(typeof meta?.quality_score, 'number')
    assert.equal(meta?.feedback_warn, undefined, 'the curator never writes feedback-owned fields')
    assert.equal(meta?.feedback_score, undefined)
  } finally {
    await f.close()
  }
})

test('WP8 concurrent pause during a curator report write is preserved by merged CAS retry', async () => {
  const f = await makeFixture()
  try {
    f.setNow(BASE)
    await seedSkill(f, 'fresh-skill')
    let entered!: () => void
    let release!: () => void
    const enteredP = new Promise<void>((resolve) => { entered = resolve })
    const releaseP = new Promise<void>((resolve) => { release = resolve })
    const original = f.host.home.state.bind(f.host.home)
    ;(f.host.home as unknown as { state: (input: { kind?: string; artifacts?: unknown[] }) => Promise<unknown> }).state = async (input) => {
      if (input.kind === 'curator.state' && Array.isArray(input.artifacts) && input.artifacts.length > 0) { entered(); await releaseP }
      return original(input as never)
    }
    const svc = curatorOf(f)
    const running = svc.run({ ignoreGates: true })
    await enteredP
    const paused = await svc.pause(true)
    assert.equal(paused.ok, true)
    release()
    const ran = await running
    assert.equal(ran.ok, true)
    const status = svc.status()
    assert.equal(status.paused, true, 'report CAS retry must not overwrite concurrent pause(true)')
    assert.equal(status.reportRunId, (ran as { runId?: string }).runId, 'pause retry must not clobber the latest report pointer')
  } finally { await f.close() }
})
