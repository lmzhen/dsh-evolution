import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { migrateHome, resolveMigrateRoots } from '../../src/migrate.ts'
import { HomeKernel } from '../../src/kernel/home.ts'
import { createInMemoryLockPort } from '../../src/kernel/lock.ts'
import { openHomeDb } from '../../src/kernel/db.ts'
import { HomeReader } from '../../src/kernel/read.ts'
import { resolveHomePaths } from '../../src/shared/paths.ts'
import { OLD_ALPHA, OLD_ARCHIVED, OLD_BETA, OLD_GAMMA, OLD_MEMORY, OLD_PRE067, USER_MEMORY, makeOldHome, type Fixture } from './fixture.ts'

async function openMigrated(f: Fixture): Promise<{ home: HomeKernel; paths: ReturnType<typeof resolveHomePaths>; close: () => Promise<void> }> {
  const paths = resolveHomePaths({ dshHome: f.dshHome })
  const home = new HomeKernel({ paths, lock: createInMemoryLockPort() })
  await home.open()
  return { home, paths, close: async () => { await home.close() } }
}

function dbCounts(f: Fixture): Record<string, number> {
  const db = openHomeDb(join(f.evolutionHome, 'home.db'))
  try {
    const n = (sql: string): number => Number((db.db.prepare(sql).get() as { n?: number } | undefined)?.n ?? 0)
    return { tx: n('SELECT COUNT(*) AS n FROM tx'), path: n('SELECT COUNT(*) AS n FROM path'), event: n('SELECT COUNT(*) AS n FROM event'), artifact: n('SELECT COUNT(*) AS n FROM artifact'), proposal: n('SELECT COUNT(*) AS n FROM proposal'), run: n('SELECT COUNT(*) AS n FROM run'), usage: n('SELECT COUNT(*) AS n FROM usage'), dirty: n('SELECT COUNT(*) AS n FROM dirty') }
  } finally { db.close() }
}

test('dry-run: reads old home, writes nothing, reports C3 inventory', async () => {
  const f = makeOldHome()
  try {
    const before = readFileSync(join(f.evolutionHome, 'events.json'), 'utf8')
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'dry-run' })
    assert.equal(res.exitCode, 0)
    assert.equal(res.report.status, 'dry-run')
    assert.equal(res.reportPath, null)
    assert.equal(existsSync(join(f.evolutionHome, 'home.db')), false)
    assert.equal(existsSync(join(f.evolutionHome, 'migration')), false)
    assert.equal(existsSync(join(f.dshHome, 'evolution-migration-backup')), false)
    assert.equal(readFileSync(join(f.evolutionHome, 'events.json'), 'utf8'), before)
    const c = res.report.counts
    assert.equal(c.skills, 4) // alpha, beta, gamma, pre067-skill
    assert.equal(c.archivedSkills, 1)
    assert.equal(c.memoryFiles, 2)
    assert.equal(c.events, 4) // 3 active + 1 shadow; archive dup deduped
    assert.equal(c.eventsArchived, 1)
    assert.equal(c.shadowEvents, 1)
    assert.equal(c.activityItems, 1)
    assert.equal(c.activityReviews, 1)
    assert.equal(c.runs, 2)
    assert.equal(c.runMeta, 1)
    assert.equal(c.mergeRows, 3)
    assert.equal(c.approvalPending, 3) // p1, p2, p3; p4 is terminal approved
    assert.equal(c.approvalExecuted, 3)
    assert.equal(c.extractProposals, 4)
    assert.equal(c.usageRecords, 4) // alpha, beta, file-only, unknown_file_field
    assert.equal(c.historyBlobs, 1)
    assert.equal(c.historyIndexes, 1)
    assert.equal(c.mutations, 1)
    assert.equal(c.unitJournals.skills, 1)
    assert.equal(c.unitJournals.unitsSkill, 1)
    assert.equal(c.unitJournals.merge, 1)
    assert.equal(res.report.source.generation, 'store-v2')
    assert.equal(res.report.source.rootsOrigin.skillsRoot, 'default')
    assert.equal(res.report.legacy.plan.length > 0, true)
    const codes = (res.report.migrationNotes as Array<{ code: string }>).map((n) => n.code)
    for (const code of ['pending-approval-converted', 'pending-approval-unreplayable', 'curator-paused-preserved', 'review-in-flight-cancelled', 'review-debt-preserved', 'merge-row-not-replayable', 'merge-staging-archived', 'extract-proposal-converted', 'extract-proposal-review', 'run-orphaned', 'job-debt-carried', 'shadow-events-found', 'memory-stale-legacy', 'usage-legacy-merged', 'history-dangling', 'unsettled-unit-archived', 'state-generation-older', 'skill-root-legacy-entries', 'approval-executed-archived', 'dropped-lock-lease', 'milestone-never']) {
      if (code === 'milestone-never') break
      assert.ok(codes.includes(code), `missing note ${code}; got ${[...new Set(codes)].join(',')}`)
    }
    const unresolved = res.report.unresolved as Array<{ type: string; id: string }>
    assert.ok(unresolved.some((u) => u.id === 'p1'))
    assert.ok(unresolved.some((u) => u.id === 'p2' && u.disposition === 'proposal'))
    assert.ok(unresolved.some((u) => u.id === 'r1' && u.type === 'review-in-flight'))
    assert.ok(unresolved.some((u) => u.type === 'merge-row' && u.id === 'row-2'))
    assert.ok(unresolved.some((u) => u.type === 'extract-proposal'))
    assert.ok(unresolved.some((u) => u.type === 'unit' && u.id === 'old-unit'))
    assert.ok(unresolved.some((u) => u.type === 'unit' && u.id === 'm1'))
    assert.ok(unresolved.some((u) => u.type === 'job-debt'))
    assert.ok(unresolved.some((u) => u.type === 'run' && u.id === 'run-2' && u.note === 'run-orphaned'))
    const rowMap = res.report.mappings.rows as Array<{ legacyRowId: string; targetRow: string | null }>
    assert.ok(rowMap.some((r) => r.legacyRowId === 'evolution-review' && r.targetRow === 'review'))
    assert.ok(rowMap.some((r) => r.legacyRowId === 'evolution-skill-health' && r.targetRow === 'skill-health'))
    assert.ok((res.report.mappings.settings as Array<{ namespace: string }>).some((s) => s.namespace === 'evolution-skills'))
    const div = res.report.divergences as Array<{ item: string }>
    assert.ok(div.some((d) => d.item === 'memory/MEMORY.md'))
    assert.ok(div.some((d) => d.item === 'usage'))
    assert.ok(div.some((d) => d.item === 'feedback'))
    assert.ok(div.some((d) => d.item === 'state.review'))
    const un = res.report.unmapped as Array<{ legacyPath: string; reason: string }>
    assert.ok(un.some((u) => u.reason === 'old-root-entry-not-family-proven'))
    assert.ok(un.some((u) => u.reason === 'skill-entry-without-skill-md'))
  } finally {
    f.cleanup()
  }
})

test('commit: backup → staging → ACTIVATE → new home opens and reads imported content', async () => {
  const f = makeOldHome()
  try {
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'commit' })
    assert.equal(res.exitCode, 0, JSON.stringify(res.report.error ?? res.report.warnings))
    assert.equal(res.report.status, 'success')
    assert.equal(res.report.verification.ok, true)
    assert.ok(res.report.backup?.dir)
    assert.equal(existsSync(join(res.report.backup.dir as string, 'BACKUP_COMPLETE')), true)
    assert.equal(existsSync(join(f.evolutionHome, 'home.db')), true)
    assert.equal(existsSync(join(f.evolutionHome, 'migration')), false)
    assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69', 'skills', 'alpha', 'SKILL.md')), true)
    assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69', 'memories', 'MEMORY.md')), true)
    assert.equal(existsSync(join(f.evolutionHome, 'legacy-0.69', 'evolution', 'events.json')), true)
    assert.equal(existsSync(join(f.dshHome, 'skills', 'pre067-skill')), false)
    assert.equal(existsSync(join(f.dshHome, 'skills', 'native-skill', 'SKILL.md')), true) // platform-native stays
    const counts = dbCounts(f)
    assert.equal(counts.dirty, 0)
    assert.ok(counts.tx >= 3)
    const { home, close } = await openMigrated(f)
    try {
      assert.deepEqual(home.warnings, [])
      const md = home.read((r) => r.listPaths({ kind: 'skill' }))
      assert.deepEqual(md.map((p) => p.path).sort(), ['skills/alpha/SKILL.md', 'skills/beta/SKILL.md', 'skills/gamma/SKILL.md', 'skills/pre067-skill/SKILL.md'])
      const alphaRow = home.read((r) => r.getPath('skills/alpha/SKILL.md'))!
      assert.equal(home.read((r) => r.getContent(alphaRow.contentHash)?.text), OLD_ALPHA)
      const gammaRow = home.read((r) => r.getPath('skills/gamma/SKILL.md'))!
      const gammaText = home.read((r) => r.getContent(gammaRow.contentHash)?.text)
      assert.equal(gammaText, OLD_GAMMA) // BOM/CRLF preserved
      assert.equal(readFileSync(join(f.skillsRoot, 'gamma', 'SKILL.md'), 'utf8'), OLD_GAMMA)
      assert.equal(readFileSync(join(f.skillsRoot, 'alpha', 'SKILL.md'), 'utf8'), OLD_ALPHA)
      assert.equal(readFileSync(join(f.skillsRoot, 'alpha', 'references', 'guide.md'), 'utf8'), '# Guide\n\nsee also\n')
      assert.equal(readFileSync(join(f.skillsRoot, 'pre067-skill', 'SKILL.md'), 'utf8'), OLD_PRE067)
      // markers materialized
      assert.equal(existsSync(join(f.skillsRoot, 'alpha', '.pinned')), true)
      assert.equal(existsSync(join(f.skillsRoot, 'alpha', '.hermes-managed')), true)
      assert.equal(existsSync(join(f.skillsRoot, 'beta', '.bundled')), true)
      assert.equal(home.read((r) => r.listPaths({ kind: 'marker' })).length, 5)
      // archive + archive markers sidecar (DCR-G1b-13)
      assert.equal(readFileSync(join(f.skillsRoot, '.archive', 'old-skill', 'SKILL.md'), 'utf8'), OLD_ARCHIVED)
      assert.equal(readFileSync(join(f.skillsRoot, '.archive', 'old-skill', '.archive-name'), 'utf8'), 'old-skill\n')
      assert.equal(readFileSync(join(f.skillsRoot, '.archive', 'old-skill', '.archive-markers'), 'utf8'), '.hermes-managed\n.pinned\n')
      assert.equal(existsSync(join(f.skillsRoot, '.archive', 'old-skill', '.pinned')), false)
      assert.equal(home.read((r) => r.getPath('archive/old-skill/SKILL.md'))?.skillId, 'old-skill')
      assert.equal(home.read((r) => r.listPaths({ kind: 'archive' })).length, 4)
      // memory: store-v2 domain wins over stale disk copy
      const memRow = home.read((r) => r.getPath('memory/MEMORY.md'))!
      assert.equal(home.read((r) => r.getContent(memRow.contentHash)?.text), '# Memory\n\nfact one\n§\nfact two\n')
      assert.equal(readFileSync(join(f.memoryRoot, 'MEMORY.md'), 'utf8'), '# Memory\n\nfact one\n§\nfact two\n')
      assert.equal(readFileSync(join(f.memoryRoot, 'USER.md'), 'utf8'), USER_MEMORY)
      // usage rows: domain wins, file fills, legacy window for file-only/diverged
      const usage = home.read((r) => r.getUsage())
      const u = (key: string, window: string) => usage.find((x) => x.key === key && x.window === window)
      assert.equal(u('skill:beta', 'all')?.count, 3)
      assert.equal((u('skill:beta', 'all')?.meta as Record<string, unknown>).archived_at, '2026-12-01T00:00:00.000Z')
      assert.equal(u('skill:alpha', 'all')?.count, 2)
      assert.equal(u('skill:alpha', 'legacy')?.count, 1)
      assert.equal(u('skill:file-only', 'legacy')?.count, 4)
      assert.equal((u('skill:file-only', 'legacy')?.meta as Record<string, unknown>).custom_unknown, undefined)
      assert.equal((u('skill:unknown_file_field', 'legacy')?.meta as Record<string, unknown>).weird instanceof Object, true)
      // meta: curator paused/suppressed/review/debt; in-flight cleared
      assert.equal(JSON.parse(home.read((r) => r.getMeta('curator.state') ?? '{}')).paused, true)
      assert.deepEqual(JSON.parse(home.read((r) => r.getMeta('curator.suppressed') ?? '{}')).names, ['builtin-a', 'builtin-b'])
      const s1 = JSON.parse(home.read((r) => r.getMeta('review_state:s1') ?? '{}'))
      assert.equal(s1.inFlightReview, undefined)
      assert.deepEqual(s1.pendingDebt, { memory: true, skill: false })
      assert.equal(home.read((r) => r.getMeta('review_state:s2')) !== null, true)
      // proposals: p2 pending memory.write applicable; others cancelled; extract pending applicable=0; merge cancelled; stale/dismissed terminal
      const props = home.read((r) => r.listProposals({ limit: 100 }))
      const byId = new Map(props.map((p) => [p.proposalId, p]))
      const p2 = byId.get('migrated:approval:p2')!
      assert.equal(p2.status, 'pending'); assert.equal(p2.applicable, true); assert.equal(p2.kind, 'memory.write'); assert.ok(p2.plan)
      const p1 = byId.get('migrated:approval:p1')!
      assert.equal(p1.status, 'cancelled'); assert.equal(p1.applicable, false); assert.ok(p1.reportArtifactId)
      assert.equal(byId.get('migrated:approval:p3')?.status, 'cancelled')
      assert.equal(byId.get('migrated:approval:p4'), undefined) // terminal → event only
      const e1 = byId.get('migrated:extract:e1')!
      assert.equal(e1.status, 'pending'); assert.equal(e1.applicable, false); assert.equal(e1.kind, 'extract'); assert.ok(e1.reportArtifactId)
      assert.equal(byId.get('migrated:extract:x 1')?.status, 'pending')
      assert.equal(byId.get('migrated:extract:stale-1')?.status, 'stale')
      assert.equal(byId.get('migrated:extract:dismissed-1')?.status, 'rejected')
      assert.equal(byId.get('migrated:merge:row-1')?.status, 'cancelled')
      assert.equal(byId.get('migrated:merge:row-2')?.status, 'cancelled')
      assert.equal(byId.get('migrated:merge:row-2')?.reason, 'merge-staging-archived')
      // runs + result
      const run = home.read((r) => r.getRun('run-1'))!
      assert.equal(run.status, 'failed'); assert.equal(run.result?.legacyResultRef, 'D:/old/reports/merge-r1.json')
      const run2 = home.read((r) => r.getRun('run-2'))!
      assert.equal(run2.status, 'interrupted'); assert.equal(run2.result?.legacyState, 'running')
      // events: legacy seqs preserved; record categories present
      const events = home.read((r) => r.listEvents({ limit: 1000 }))
      const legacy = events.filter((e) => e.type === 'legacy.record')
      const oldEvents = legacy.filter((e) => e.payload.category === 'events')
      assert.deepEqual(oldEvents.map((e) => e.seq).sort((a, b) => a - b), [1, 2, 3, 4])
      assert.equal(oldEvents.find((e) => e.seq === 1)?.payload.legacyType, 'feedback')
      assert.equal(oldEvents.find((e) => e.seq === 4)?.payload.legacyType, 'hard-cap')
      assert.ok(legacy.some((e) => e.payload.category === 'report'))
      const cats = new Set(legacy.map((e) => String(e.payload.category)))
      for (const cat of ['events', 'activity.item', 'activity.review', 'report', 'approval.executed', 'approval.resolved', 'merge.row', 'run', 'archive', 'history.index', 'mutations']) {
        assert.ok(cats.has(cat), `missing legacy category ${cat}`)
      }
      // artifacts: activity review full text, approval executed list, history index, extract proposals, reports
      const arts = home.read((r) => r.listArtifacts({ limit: 500 }))
      const artKinds = new Set(arts.map((a) => a.kind))
      for (const k of ['curator-report', 'merge-report', 'extract-proposal', 'activity-review', 'approval-executed', 'history-index', 'mutations', 'migration.legacy_map', 'migration.profile']) assert.ok(artKinds.has(k), `missing artifact kind ${k}`)
      const approved = JSON.parse(home.read((r) => r.getMeta('approval.executed') ?? '{}'))
      assert.equal(approved.count, 3)
      assert.equal(home.read((r) => r.getMeta('migration.state')), 'active')
      assert.equal(home.read((r) => r.getMeta('migration.source_fingerprint'))!.length, 64)
      assert.equal(home.read((r) => r.getMeta('merge.legacy_skipped')) !== null, true)
      assert.ok(Object.keys(home.read((r) => r.listMeta('job.debt:'))).length > 0)
      assert.equal(home.read((r) => r.getPath('memory/MEMORY.md.bak')), null)
    } finally {
      await close()
    }
  } finally {
    f.cleanup()
  }
})

test('idempotent second run: already-migrated, no rev/disk change', async () => {
  const f = makeOldHome()
  try {
    const first = await migrateHome({ dshHome: f.dshHome, mode: 'commit' })
    assert.equal(first.report.status, 'success')
    const before = dbCounts(f)
    const rev = statSync(join(f.evolutionHome, 'home.db')).mtimeMs
    const second = await migrateHome({ dshHome: f.dshHome, mode: 'commit' })
    assert.equal(second.exitCode, 0)
    assert.equal(second.report.status, 'already-migrated')
    assert.deepEqual(dbCounts(f), before)
    assert.equal(statSync(join(f.evolutionHome, 'home.db')).mtimeMs, rev)
    const third = await migrateHome({ dshHome: f.dshHome, mode: 'resume' })
    assert.equal(third.report.status, 'already-migrated')
  } finally {
    f.cleanup()
  }
})

test('empty old home: commit is a no-op empty result; no home.db created', async () => {
  const f = makeOldHome()
  try {
    f.cleanup()
    const { mkdtempSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const dir = mkdtempSync(join(tmpdir(), 'evolution-g2-empty-'))
    try {
      const res = await migrateHome({ dshHome: dir, mode: 'commit' })
      assert.equal(res.exitCode, 0)
      assert.equal(res.report.status, 'empty')
      assert.equal(existsSync(join(dir, 'evolution', 'home.db')), false)
    } finally {
      const { rmSync } = await import('node:fs')
      try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore */ }
    }
  } finally {
    f.cleanup()
  }
})

test('live old runtime (fresh run-owner heartbeat) blocks commit but not dry-run', async () => {
  const f = makeOldHome()
  try {
    const now = Date.now()
    writeFileSync(join(f.evolutionHome, 'merge', 'run-owners', 'inst-live.json'), JSON.stringify({ instanceId: 'inst-live', pid: 999999, heartbeatAt: now }))
    const dry = await migrateHome({ dshHome: f.dshHome, mode: 'dry-run', now: () => now })
    assert.equal(dry.report.status, 'dry-run')
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'commit', now: () => now })
    assert.equal(res.exitCode, 1)
    assert.equal(res.report.status, 'failed')
    assert.equal(res.report.error.code, 'HOME_BUSY')
    assert.equal(existsSync(join(f.evolutionHome, 'migration')), false)
    assert.equal(existsSync(join(f.dshHome, 'evolution-migration-backup')), false)
    assert.equal(existsSync(join(f.evolutionHome, 'home.db')), false)
  } finally {
    f.cleanup()
  }
})

test('pending memory approval replays: approve applies memory.write through a registered handler', async () => {
  const f = makeOldHome()
  try {
    const res = await migrateHome({ dshHome: f.dshHome, mode: 'commit' })
    assert.equal(res.report.status, 'success')
    const { home, paths, close } = await openMigrated(f)
    try {
      home.registerPlanHandler({ kind: 'memory.write', validate() { /* structural replay check covered by plan shape + content */ } })
      const decided = await home.decide('migrated:approval:p2', 'approve', { type: 'user', id: 'u1' })
      assert.equal(decided.status, 'applied')
      const text = readFileSync(join(paths.memoryRoot, 'MEMORY.md'), 'utf8')
      assert.ok(text.includes('remember this fact'))
      assert.equal(home.read((r) => { const row = r.getPath('memory/MEMORY.md')!; return r.getContent(row.contentHash)?.text?.includes('remember this fact') }), true)
      // non-applicable proposal cannot be approved
      await assert.rejects(() => home.decide('migrated:extract:e1', 'approve', { type: 'user' }), (e: { code?: string }) => e.code === 'PLAN_NOT_APPLICABLE')
      // p1 was cancelled and is not applicable → approve refuses with PLAN_NOT_APPLICABLE
      await assert.rejects(() => home.decide('migrated:approval:p1', 'approve', { type: 'user' }), (e: { code?: string }) => e.code === 'PLAN_NOT_APPLICABLE')
    } finally {
      await close()
    }
  } finally {
    f.cleanup()
  }
})

void OLD_BETA
void OLD_MEMORY
void readdirSync
void resolveMigrateRoots
