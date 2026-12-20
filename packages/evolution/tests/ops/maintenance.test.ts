/**
 * MaintenanceService over a real HomeKernel: deterministic facts (health snapshot/drift + the
 * three DB reachability readings), the report artifact/event/state/run path (`resultRef` is a
 * queryable artifact, not a path — CM-03), single-flight via the kernel run unique constraint
 * (CM-05), cooldown, `noIssues` only on a complete audit (CM-08), handoff payload, probe data,
 * timeout and cancel semantics.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { makeFixture, rawWrite, skillMd, type Fixture } from '../domain/write-fixture.ts'
import { MaintenanceService, type MaintenanceHealthPort } from '../../src/domain/ops/maintenance.ts'
import { ArchiveService } from '../../src/domain/skills/archive-service.ts'
import type { HealthReport } from '../../src/domain/skills/health/health-model.ts'
import { validatePlanShape } from '../../src/kernel/plan.ts'
import { sha256Hex } from '../../src/shared/content.ts'

const NOW = 1_700_000_000_000

function serviceOf(f: Fixture, deps: { health?: MaintenanceHealthPort; now?: () => number } = {}): MaintenanceService {
  return new MaintenanceService(f.host, { now: deps.now ?? f.host.now, ...(deps.health === undefined ? {} : { health: deps.health }) })
}

async function seedSkill(f: Fixture, id: string, body = 'Reusable decision body.\n'): Promise<void> {
  await rawWrite(f, `skills/${id}/SKILL.md`, skillMd(id, body))
}

const BAD_BODY = '## Notes\nfirst note\n\n## Notes\nsecond note\n\nSee `references/missing.md` for details.\n'

test('facts: deterministic, read-only health snapshot + three reachability readings (history content, report artifacts, archive packages)', async () => {
  const f = await makeFixture()
  try {
    f.setNow(NOW)
    await seedSkill(f, 'healthy', 'A clean class-level skill body with one clear procedure.\n')
    await seedSkill(f, 'messy', BAD_BODY)
    // One archived package (reachable), one broken archive group (unreachable), one orphan report artifact.
    await seedSkill(f, 'archived-ok', 'Archived body.\n')
    const archive = new ArchiveService(f.host)
    const built = archive.planArchive({ actor: { type: 'user', id: 'u' }, origin: 'command', skillId: 'archived-ok' })
    assert.ok(built.plan !== undefined)
    await f.home.apply(built.plan!)
    // A malformed archive group: two rows disagree on the original skill identity -> not restorable.
    const brokenSkill = skillMd('broken', 'no .archive-name and mismatched id')
    const brokenSupport = 'orphan support\n'
    await f.home.apply(validatePlanShape({
      kind: 'test', actor: { type: 'system' }, title: 'seed-broken-archive', rationale: 'seed', baseRevision: f.home.revision(), inputs: [],
      ops: [
        { op: 'write', path: 'archive/broken/SKILL.md', pathKind: 'archive', skillId: 'broken', content: { kind: 'archive', hash: sha256Hex(brokenSkill), text: brokenSkill }, expectedBefore: null },
        { op: 'write', path: 'archive/broken/references/x.md', pathKind: 'archive', skillId: 'other', content: { kind: 'archive', hash: sha256Hex(brokenSupport), text: brokenSupport }, expectedBefore: null },
      ],
      events: [], preview: { files: [] }, policy: { requiresApproval: false },
    }))
    await f.home.state({ kind: 'artifact.put', actor: { type: 'system' }, artifacts: [{ id: 'orphan-report', kind: 'report', content: { text: '{"orphan":true}' } }] })
    const svc = serviceOf(f)
    const facts = svc.facts()
    assert.equal(facts.health.scan.status, 'complete')
    assert.equal(facts.health.usageObserved, 'unknown', 'no usage window: unknown, never a fabricated observed/unobserved')
    assert.equal(facts.counts.skills, 2)
    const signals = new Set(facts.health.skills.filter((row) => row.name === 'messy').flatMap((row) => row.signals.filter((signal) => signal.verdict === 'over').map((signal) => signal.id)))
    assert.equal(signals.has('dup_heading'), true, 'duplicate headings are measured as over')
    assert.equal(signals.has('citation_resolution'), true, 'the dangling citation is measured as over')
    assert.equal(facts.health.skills.find((row) => row.name === 'healthy')?.signals.some((signal) => signal.verdict === 'over'), false)
    // Three reachability readings, all measured from real DB state.
    const byDomain = new Map(facts.reachability.readings.map((reading) => [reading.domain, reading]))
    assert.deepEqual([...byDomain.keys()].sort(), ['archive.packages', 'history.content', 'reports.artifacts'])
    assert.equal(facts.reachability.allMeasured, true)
    const history = byDomain.get('history.content')!
    assert.equal(history.unmeasured, undefined)
    assert.ok(history.total > 0)
    assert.equal(history.unreachable, 0, 'every referenced content hash resolves')
    assert.equal(history.detail.orphanContent, 'unknown')
    const reports = byDomain.get('reports.artifacts')!
    assert.equal(reports.total, 1)
    assert.equal(reports.unreachable, 1, 'the orphan report artifact is counted as unreachable')
    assert.deepEqual(reports.detail.orphanSample, ['orphan-report'])
    const packages = byDomain.get('archive.packages')!
    assert.equal(packages.total, 2)
    assert.equal(packages.reachable, 1)
    assert.equal(packages.unreachable, 1, 'the broken archive group without a consistent identity is not restorable')
    assert.equal((packages.detail.broken as Array<{ dir: string; reason: string }>)[0]?.dir, 'broken')
    // Read-only: facts() writes nothing.
    assert.equal(f.home.read((reader) => reader.listRuns({ kind: 'maintain' }).length), 0)
    assert.equal(f.home.read((reader) => reader.listArtifacts({ kind: 'maintain.report' }).length), 0)
    assert.equal(f.home.read((reader) => reader.getMeta('maintenance.last')), null)
  } finally {
    await f.close()
  }
})

test('run: report artifact/event/state/run with a queryable resultRef; findings and noIssues reflect the audit; report/status/handoff read models', async () => {
  const f = await makeFixture()
  try {
    f.setNow(NOW)
    await seedSkill(f, 'healthy', 'A clean class-level skill body with one clear procedure.\n')
    await seedSkill(f, 'messy', BAD_BODY)
    const svc = serviceOf(f)
    const ran = await svc.run({ actor: { type: 'system' } })
    assert.equal(ran.ok, true)
    assert.equal(ran.skipped, undefined)
    assert.equal(ran.mode, 'run')
    const report = ran.report!
    assert.equal(report.schemaVersion, 1)
    assert.equal(report.reportId, `maintain-${ran.runId}`)
    assert.equal(report.resultRef, `artifact:maintain-${ran.runId}`)
    assert.equal(report.noIssues, false)
    assert.match(report.noIssuesReason ?? '', /signal\(s\) over threshold/)
    assert.ok(report.findings.some((finding) => finding.skillId === 'messy' && finding.signal === 'dup_heading'))
    assert.ok(report.findings.some((finding) => finding.skillId === 'messy' && finding.signal === 'citation_resolution'))
    assert.deepEqual(report.failed, [], 'every skill was readable and audited')
    assert.equal(report.handoff.enabled, false)
    // Artifact + event + meta + run row.
    const artifact = f.home.read((reader) => reader.getArtifact(report.reportId))
    assert.equal(artifact?.kind, 'maintain.report')
    const events = f.home.read((reader) => reader.listEvents({ types: ['maintenance.report'] }))
    assert.equal(events.length, 1)
    assert.equal(events[0]?.payload.runId, ran.runId)
    assert.equal(events[0]?.payload.reportId, report.reportId)
    assert.equal(events[0]?.payload.resultRef, report.resultRef)
    assert.equal(events[0]?.payload.noIssues, false)
    assert.equal(events[0]?.payload.scan, 'complete')
    assert.equal(f.home.read((reader) => reader.getMeta('maintenance.last'))?.includes(report.reportId), true)
    const runRow = f.home.read((reader) => reader.getRun(ran.runId as string))
    assert.equal(runRow?.status, 'succeeded')
    assert.equal(runRow?.result?.reportId, report.reportId)
    assert.equal(runRow?.result?.resultRef, report.resultRef)
    assert.equal(runRow?.result?.noIssues, false)
    // Read models: report/latestReport/status by id and latest.
    const envelope = svc.report()
    assert.equal(envelope?.artifactId, report.reportId)
    assert.equal(envelope?.resultRef, report.resultRef)
    assert.equal(svc.latestReport()?.report.runId, ran.runId)
    assert.equal(svc.report(ran.runId as string)?.report.reportId, report.reportId)
    assert.equal(svc.report('run_missing'), null)
    const status = svc.status()
    assert.equal(status?.runId, ran.runId)
    assert.equal(status?.status, 'succeeded')
    assert.equal(status?.active, false)
    assert.equal(status?.reportId, report.reportId)
    assert.equal(status?.resultRef, report.resultRef)
    assert.equal(svc.status(ran.runId as string)?.reportId, report.reportId)
    assert.equal(svc.status('run_missing'), null)
    // Handoff payload: run/report/resultRef pointers + report-only prompt; domain never injects.
    const handoff = svc.handoff()
    assert.equal(handoff.ok, true)
    assert.equal(handoff.runId, ran.runId)
    assert.equal(handoff.reportId, report.reportId)
    assert.equal(handoff.resultRef, report.resultRef)
    assert.match(handoff.prompt ?? '', /Maintenance handoff/)
    assert.match(handoff.prompt ?? '', /REPORT-ONLY/)
    assert.match(handoff.prompt ?? '', new RegExp(report.reportId))
    assert.equal(svc.handoff('run_missing').ok, false)
    assert.equal(svc.handoff('run_missing').code, 'NOT_FOUND')
  } finally {
    await f.close()
  }
})

test('noIssues is true only for a complete audit with no over signal; partial scans list failures explicitly (CM-08)', async () => {
  const f = await makeFixture()
  try {
    f.setNow(NOW)
    await seedSkill(f, 'healthy', 'A clean class-level skill body with one clear procedure.\n')
    const svc = serviceOf(f)
    const clean = await svc.run()
    assert.equal(clean.ok, true)
    assert.equal(clean.report?.noIssues, true)
    assert.equal(clean.report?.noIssuesReason, undefined)
    assert.deepEqual(clean.report?.findings, [])
    assert.deepEqual(clean.report?.failed, [])
    // A health port reporting an unreadable skill + an unknown support listing: explicit failures,
    // noIssues false, and the report still lands (audit covers what was readable).
    const partialReport: HealthReport = {
      rows: [{ name: 'broken-skill', verdict: 'unreadable', findings: [{ rule: 'unreadable-skill', count: 1, line: null, countIsMeaningful: true, severity: 'error' }] }],
      library: [],
      skills: [{ name: 'broken-skill', readable: false, signals: [] }],
      warned: [],
      warnUnknown: [],
      usageObserved: 'unknown',
      scan: {
        status: 'partial',
        unreadable: ['broken-skill'],
        supportUnknown: ['unknown-support'],
        supportIncomplete: [],
        truncated: false,
        reasons: ['1 skill(s) unreadable: broken-skill', '1 skill(s) have an unknown support listing: unknown-support'],
      },
      signalsVersion: '3',
      rev: 7,
    }
    const stub: MaintenanceHealthPort = {
      assessHealth: () => partialReport,
      probe: (signal, target) => ({ signal, ...(target === undefined ? {} : { target }), detail: ['stub'] }),
    }
    const f2 = await makeFixture()
    try {
      f2.setNow(NOW)
      const partial = serviceOf(f2, { health: stub })
      const ran = await partial.run({ actor: { type: 'system' } })
      assert.equal(ran.ok, true)
      assert.equal(ran.report?.noIssues, false)
      assert.match(ran.report?.noIssuesReason ?? '', /unreadable/)
      assert.match(ran.report?.noIssuesReason ?? '', /unknown support listing/)
      assert.deepEqual(ran.report?.failed.map((item) => item.name).sort(), ['broken-skill', 'unknown-support'])
      assert.match(ran.report?.failed.find((item) => item.name === 'broken-skill')?.reason ?? '', /unreadable/)
      assert.equal(ran.report?.facts.health.scan.status, 'partial')
      // The partial report is still queryable: the operator sees the failures instead of "no issues".
      const events = f2.home.read((reader) => reader.listEvents({ types: ['maintenance.report'] }))
      assert.equal(events[0]?.payload.noIssues, false)
      assert.equal(events[0]?.payload.failed, 2)
      assert.equal(events[0]?.payload.scan, 'partial')
    } finally {
      await f2.close()
    }
  } finally {
    await f.close()
  }
})

test('single-flight + cooldown: an active maintain run blocks a second scan; a recent scan within maintainCooldownMs is skipped unless ignoreCooldown', async () => {
  const f = await makeFixture({ config: { maintenance: { maintainCooldownMs: 60_000, maintainTimeoutMs: 120_000 } } })
  try {
    f.setNow(NOW)
    await seedSkill(f, 'healthy', 'A clean body.\n')
    const svc = serviceOf(f)
    // Single-flight: pre-claim the maintain run key.
    const owner = { instanceId: f.host.home.instanceId, pid: process.pid }
    const claim = await f.host.home.run.claim({ kind: 'maintain', key: 'maintain', owner, ttlMs: 60_000 })
    assert.equal(claim.claimed, true)
    const busy = await svc.run()
    assert.equal(busy.ok, true)
    assert.equal(busy.skipped, 'already-running')
    assert.equal(busy.busy, true)
    assert.equal(busy.activeRunId, claim.runId)
    await f.host.home.run.finish(claim.runId as string, owner, 'cancelled')
    // Cooldown: the just-finished run has no result.at -> first real run is allowed; the next is skipped.
    const first = await svc.run()
    assert.equal(first.ok, true)
    assert.equal(first.skipped, undefined)
    const cooldown = await svc.run()
    assert.equal(cooldown.ok, true)
    assert.equal(cooldown.skipped, 'cooldown')
    const forced = await svc.run({ ignoreCooldown: true })
    assert.equal(forced.skipped, undefined)
    assert.equal(forced.ok, true)
    assert.equal(svc.status()?.runs.length, 3, 'cancelled claim + first run + forced run')
  } finally {
    await f.close()
  }
})

test('factsOnly bypasses the run/cooldown; timeout ends the run failed with RUN_EXPIRED; run({timeoutMs}) is the budget', async () => {
  const f = await makeFixture()
  try {
    f.setNow(NOW)
    await seedSkill(f, 'healthy', 'A clean body.\n')
    const svc = serviceOf(f)
    const quick = await svc.run({ factsOnly: true })
    assert.equal(quick.ok, true)
    assert.equal(quick.mode, 'facts')
    assert.ok(quick.facts !== undefined, 'factsOnly must return the computed facts, not only a message')
    assert.equal(typeof (quick.facts as { counts?: { skills?: number } }).counts?.skills, 'number')
    assert.equal(f.home.read((reader) => reader.listRuns({ kind: 'maintain' }).length), 0)
    assert.equal(f.home.read((reader) => reader.listArtifacts({ kind: 'maintain.report' }).length), 0)
    // timeoutMs=1: the fixture clock advances per call, so the post-assess deadline check fires.
    const timedOut = await svc.run({ timeoutMs: 1, ignoreCooldown: true })
    assert.equal(timedOut.ok, false)
    assert.equal(timedOut.code, 'RUN_EXPIRED')
    assert.equal(timedOut.report, undefined)
    const runRow = f.home.read((reader) => reader.getRun(timedOut.runId as string))
    assert.equal(runRow?.status, 'failed')
    assert.equal(runRow?.result?.status, 'timeout')
    assert.equal(f.home.read((reader) => reader.listArtifacts({ kind: 'maintain.report' }).length), 0, 'a timed-out scan writes no report')
  } finally {
    await f.close()
  }
})

test('cancel: the in-process abort ends the run cancelled (no report); cancelling with nothing active is typed RUN_NOT_ACTIVE', async () => {
  const f = await makeFixture()
  try {
    f.setNow(NOW)
    await seedSkill(f, 'healthy', 'A clean body.\n')
    let svc: MaintenanceService | undefined
    const stub: MaintenanceHealthPort = {
      assessHealth: () => {
        void svc?.cancel()
        return {
          rows: [], library: [], skills: [], warned: [], warnUnknown: [], usageObserved: 'unknown',
          scan: { status: 'complete', unreadable: [], supportUnknown: [], supportIncomplete: [], truncated: false, reasons: [] },
          signalsVersion: '3', rev: 1,
        }
      },
      probe: (signal) => ({ signal, detail: [] }),
    }
    svc = serviceOf(f, { health: stub })
    const cancelled = await svc.run()
    assert.equal(cancelled.ok, false)
    assert.equal(cancelled.skipped, 'cancelled')
    assert.equal(cancelled.code, 'CANCELLED')
    const runRow = f.home.read((reader) => reader.getRun(cancelled.runId as string))
    assert.equal(runRow?.status, 'cancelled')
    assert.equal(f.home.read((reader) => reader.listArtifacts({ kind: 'maintain.report' }).length), 0)
    const nothing = await svc.cancel()
    assert.equal(nothing.ok, false)
    assert.equal(nothing.code, 'RUN_NOT_ACTIVE')
    const missing = await svc.cancel('run_missing')
    assert.equal(missing.ok, false)
    assert.equal(missing.code, 'RUN_NOT_FOUND')
  } finally {
    await f.close()
  }
})

test('handoffOnSettle: with maintainHandoffOnSettle=true the run result and report carry the handoff prompt; probe data comes from the shared calculators', async () => {
  const f = await makeFixture({ config: { maintenance: { maintainHandoffOnSettle: true } } })
  try {
    f.setNow(NOW)
    await seedSkill(f, 'alpha', 'A clean body.\n')
    const svc = serviceOf(f)
    const ran = await svc.run()
    assert.equal(ran.ok, true)
    assert.equal(ran.handoff?.enabled, true)
    assert.match(ran.handoff?.prompt ?? '', /Maintenance handoff/)
    assert.equal(ran.report?.handoff.enabled, true)
    assert.equal(ran.report?.handoff.prompt, ran.handoff?.prompt)
    // probe: library-level signals ignore target; skill-level signals need a target; unknown signal is explicit.
    const usage = svc.probe('usage_observed')
    assert.equal(usage.signal, 'usage_observed')
    assert.equal(usage.detail[0], 'usage_observed=unknown')
    const size = svc.probe('body_size', 'alpha')
    assert.equal(size.target, 'alpha')
    assert.match(size.detail[0] ?? '', /^body=\d+ chars$/)
    const noTarget = svc.probe('body_size')
    assert.match(noTarget.detail[0] ?? '', /requires a target/)
    const unknown = svc.probe('not-a-signal')
    assert.match(unknown.detail[0] ?? '', /^unknown-signal 'not-a-signal'/)
    const missing = svc.probe('body_size', 'ghost')
    assert.match(missing.detail[0] ?? '', /not found in snapshot/)
  } finally {
    await f.close()
  }
})

test('WP8 maintenance cancel during report commit is typed ALREADY_COMMITTING and report/run stay consistent', async () => {
  const f = await makeFixture()
  try {
    f.setNow(NOW)
    await seedSkill(f, 'alpha', 'A clean body.\n')
    let entered!: () => void
    let release!: () => void
    const enteredP = new Promise<void>((resolve) => { entered = resolve })
    const releaseP = new Promise<void>((resolve) => { release = resolve })
    const original = f.host.home.state.bind(f.host.home)
    ;(f.host.home as unknown as { state: (input: { kind?: string }) => Promise<unknown> }).state = async (input) => {
      if (input.kind === 'report.put') { entered(); await releaseP }
      return original(input as never)
    }
    const svc = serviceOf(f)
    const running = svc.run()
    await enteredP
    const runId = f.home.read((reader) => reader.listRuns({ kind: 'maintain', status: 'running' }))[0]?.runId
    assert.ok(runId)
    const cancelled = await svc.cancel(runId)
    assert.equal(cancelled.ok, false)
    assert.equal(cancelled.code, 'ALREADY_COMMITTING')
    release()
    const finished = await running
    assert.equal(finished.ok, true)
    assert.equal(f.home.read((reader) => reader.getRun(runId!))?.status, 'succeeded')
    assert.equal(f.home.read((reader) => reader.listArtifacts({ kind: 'maintain.report' }).length), 1)
    assert.ok(f.home.read((reader) => reader.getMeta('maintenance.last')) !== null)
  } finally { await f.close() }
})
