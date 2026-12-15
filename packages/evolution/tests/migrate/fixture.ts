/** Build a minimal but broad 0.69.1 old home in an OS temp dir (no real home, no lab absolute paths). */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { stableStringify } from '../../src/migrate/store-v2.ts'

const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex')
export const ISO = '2026-12-01T00:00:00.000Z'
export const OLD_ALPHA = '---\nname: alpha\ndescription: Alpha skill\n---\n# Alpha\n\nAlpha body v2.\n'
export const OLD_BETA = '---\nname: beta\ndescription: Beta skill\n---\n# Beta\n\nBeta body.\n'
export const OLD_GAMMA = '\uFEFF---\r\nname: gamma\r\ndescription: Gamma CRLF\r\n---\r\n# Gamma\r\n\r\nCRLF body line.\r\n'
export const OLD_PRE067 = '---\nname: pre067-skill\ndescription: Old root skill\n---\n# Pre\n\nfrom old root\n'
export const NEW_MEMORY = '# Memory\n\nfact one\n§\nfact two\n'
export const OLD_MEMORY = '# Memory\n\nold fact\n'
export const USER_MEMORY = 'user prefers terse answers\n'
export const OLD_ARCHIVED = '---\nname: old-skill\ndescription: Archived skill\n---\n# Old\n\narchived body\n'
export const USAGE_FILE = JSON.stringify({
  alpha: { created_by: 'agent', use_count: 1, view_count: 1, patch_count: 0, last_used_at: null, last_viewed_at: null, last_patched_at: null, created_at: ISO, state: 'active', pinned: true, archived_at: null, custom_unknown: 'keep-me' },
  'file-only': { created_by: null, use_count: 4, view_count: 7, patch_count: 1, last_used_at: null, last_viewed_at: null, last_patched_at: null, created_at: ISO, state: 'active', pinned: false, archived_at: null },
  unknown_file_field: { use_count: 0, state: 'active', pinned: false, created_at: ISO, archived_at: null, weird: { nested: true } },
}, null, 2)
export const USAGE_DOMAIN = { text: JSON.stringify({
  alpha: { created_by: 'agent', use_count: 2, view_count: 9, patch_count: 1, last_used_at: null, last_viewed_at: null, last_patched_at: null, created_at: ISO, state: 'active', pinned: true, archived_at: null },
  beta: { created_by: 'agent', use_count: 3, view_count: 3, patch_count: 0, last_used_at: null, last_viewed_at: null, last_patched_at: null, created_at: ISO, state: 'active', pinned: false, archived_at: ISO },
}) }
export const OLD_HASH = sha('alpha v1\n')
export const EVENTS = { version: 1, events: [
  { seq: 1, at: ISO, type: 'feedback', kind: 'skill', rating: 'positive', target: 'alpha', note: 'good' },
  { seq: 2, at: ISO, type: 'usage', counts: { skills: 2, views: 3 } },
  { seq: 3, at: ISO, type: 'learn', summary: 'learned' },
] }

export interface Fixture { root: string; dshHome: string; evolutionHome: string; skillsRoot: string; memoryRoot: string; profileDir: string; cleanup: () => void; read: (rel: string) => string; write: (rel: string, text: string) => void; exists: (rel: string) => boolean }

function storeV2(dir: string, domains: Record<string, unknown>): void {
  const sd = join(dir, 'store-v2'), objects: Record<string, string> = {}, domainIds: Record<string, string> = {}
  for (const [id, value] of Object.entries(domains)) {
    const text = stableStringify(value), id2 = sha(text)
    objects[id2] = text
    domainIds[id] = id2
  }
  const commit = { schemaVersion: 1, commitId: '', parent: null, createdAt: ISO, domains: domainIds, tree: null, source: 'bootstrap' }
  const payload = { schemaVersion: 1, parent: null, createdAt: ISO, domains: domainIds, tree: null, source: 'bootstrap' }
  commit.commitId = sha(stableStringify(payload))
  const commitText = stableStringify(commit)
  mkdirSync(join(sd, 'commits'), { recursive: true })
  mkdirSync(join(sd, 'objects'), { recursive: true })
  for (const [id, text] of Object.entries(objects)) writeFileSync(join(sd, 'objects', `${id}.json`), text)
  writeFileSync(join(sd, 'commits', `${commit.commitId}.json`), commitText)
  writeFileSync(join(sd, 'head.json'), JSON.stringify({ schemaVersion: 1, commitId: commit.commitId, commitSha256: sha(commitText), updatedAt: ISO }, null, 2))
}

export function makeOldHome(now = Date.now()): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'evolution-g2-'))
  const dshHome = join(root, 'dsh')
  const evolutionHome = join(dshHome, 'evolution')
  const skillsRoot = join(evolutionHome, 'skills')
  const memoryRoot = join(dshHome, 'memories')
  const profileDir = join(dshHome, 'profiles', 'desktop')
  const w = (rel: string, text: string): void => { const abs = join(dshHome, rel); mkdirSync(dirname(abs), { recursive: true }); writeFileSync(abs, text) }
  // ── skills tree ───────────────────────────────────────────────────────────
  w('evolution/skills/alpha/SKILL.md', OLD_ALPHA)
  w('evolution/skills/alpha/references/guide.md', '# Guide\n\nsee also\n')
  w('evolution/skills/alpha/.hermes-managed', '')
  w('evolution/skills/alpha/.pinned', '')
  w('evolution/skills/beta/SKILL.md', OLD_BETA)
  w('evolution/skills/beta/.hermes-managed', '')
  w('evolution/skills/beta/.bundled', '')
  w('evolution/skills/gamma/SKILL.md', OLD_GAMMA)
  w('evolution/skills/.history/blobs/' + OLD_HASH, 'alpha v1\n')
  w('evolution/skills/.history/skills/alpha/index.json', JSON.stringify({ version: 1, versions: [
    { v: 1, at: 1700000000000, action: 'create', hash: OLD_HASH, chars: 10 },
    { v: 2, at: 1700000001000, action: 'update', hash: 'b'.repeat(64), chars: 12 },
  ] }))
  w('evolution/skills/.mutations.json', JSON.stringify({ version: 1, records: [{ skillName: 'alpha', action: 'update', beforeHash: OLD_HASH, afterHash: 'c'.repeat(64), summary: 'edit', at: 1700000000000 }] }))
  w('evolution/skills/.usage.json', USAGE_FILE)
  w('evolution/skills/.curator-suppressed.json', JSON.stringify({ version: 1, names: ['builtin-a', 'builtin-b'] }))
  w('evolution/skills/.root-migration.json', JSON.stringify({ version: 1, status: 'done', oldRoot: join(dshHome, 'skills'), newRoot: skillsRoot, startedAt: ISO, entries: [], moved: ['x'] }))
  w('evolution/skills/.archive/old-skill/SKILL.md', OLD_ARCHIVED)
  w('evolution/skills/.archive/old-skill/.archive-name', 'old-skill\n')
  w('evolution/skills/.archive/old-skill/.archive-reason', `${ISO}: Archived by self-evolution curator\n`)
  w('evolution/skills/.archive/old-skill/.hermes-managed', '')
  w('evolution/skills/.archive/old-skill/.pinned', '')
  w('evolution/skills/.unit-journal-abc.json', JSON.stringify({ schemaVersion: 1, unitId: 'u1', phase: 'committed', kind: 'tree-change' }))
  w('evolution/skills/.unit-snapshot-abc.json', JSON.stringify({ schemaVersion: 2, unitId: 'u1', mutationState: 'committed' }))
  w('evolution/skills/README-notes.txt', 'unknown top-level file\n')
  w('evolution/skills/not-a-skill/notes.md', 'no SKILL.md here\n')
  // ── old 0.67 root ────────────────────────────────────────────────────────
  w('skills/pre067-skill/SKILL.md', OLD_PRE067)
  w('skills/pre067-skill/.hermes-managed', '')
  w('skills/native-skill/SKILL.md', '---\nname: native-skill\ndescription: platform native\n---\n# Native\n')
  w('skills/.unit-journal-old.json', JSON.stringify({ schemaVersion: 1, unitId: 'old-unit', phase: 'prepared', kind: 'tree-change' }))
  w('skills/.unit-snapshot-old.json', JSON.stringify({ schemaVersion: 2, unitId: 'old-unit', mutationState: 'prepared' }))
  // ── memories ─────────────────────────────────────────────────────────────
  w('memories/MEMORY.md', OLD_MEMORY)
  w('memories/USER.md', USER_MEMORY)
  w('memories/MEMORY.md.bak', '# old backup\n')
  w('memories/note.tmp', 'temp\n')
  // ── state media ──────────────────────────────────────────────────────────
  const stateDoc = {
    version: 1,
    review: {
      s1: { turnsSinceMemory: 2, turnsSinceSkill: 3, lastTurn: 5, pendingDebt: { memory: true, skill: false }, inFlightReview: [{ reviewId: 'r1', kind: 'memory', startedAt: 100, boundarySeq: 4 }], updatedAt: 1700000000000 },
      s2: { turnsSinceMemory: 0, turnsSinceSkill: 0, lastTurn: 1, updatedAt: 1700000000000 },
    },
    curator: { lastRunAt: 1700000000000, runCount: 4, lastSummary: 'last run ok', paused: true },
    pending: {
      p1: { id: 'p1', kind: 'memory', summary: 'm', args: {}, createdAt: '2026-01-01T00:00:00.000Z', status: 'pending' },
      p2: { id: 'p2', kind: 'memory', summary: 'remember', args: { target: 'memory', action: 'add', facts: 'remember this fact' }, createdAt: '2026-01-02T00:00:00.000Z', status: 'pending' },
      p3: { id: 'p3', kind: 'skill', summary: 'skill change', args: { name: 'alpha' }, createdAt: '2026-01-03T00:00:00.000Z', status: 'pending' },
      p4: { id: 'p4', kind: 'memory', summary: 'done', args: {}, createdAt: '2026-01-04T00:00:00.000Z', status: 'approved', resolvedAt: '2026-01-05T00:00:00.000Z' },
    },
  }
  const runsDoc = { schemaVersion: 2, runs: [
    { id: 'run-1', kind: 'merge', state: 'failed', startedAt: 1700000000000, endedAt: 1700000005000, command: 'merge', resultRef: 'D:/old/reports/merge-r1.json', failure: 'boom', pid: 4321, owner: { instanceId: 'inst-old', pid: 4321 } },
    { id: 'run-2', kind: 'curator', state: 'running', startedAt: 1700000000000, stage: 'scan', pid: 4321 },
  ], foreign: [{ weird: true }] }
  const mergeState = {
    schemaVersion: 4,
    rows: [
      { id: 'row-1', pairKey: 'pair-1', a: 'alpha', b: 'beta', version: 1, createdAt: ISO, updatedAt: ISO, origin: 'agent', state: 'verify', verifySubState: 'screened', attempts: 0 },
      { id: 'row-2', pairKey: 'pair-2', a: 'alpha', b: 'gamma', version: 2, createdAt: ISO, updatedAt: ISO, origin: 'agent', state: 'fuse', target: 'gamma', decision: { kind: 'absorb' }, stagingRef: 'fuse-1', stagingExpiresAt: 1700000000000, attempts: 0 },
      { id: 'row-3', pairKey: 'pair-3', a: 'alpha', b: 'beta', version: 1, createdAt: ISO, updatedAt: ISO, origin: 'agent', state: 'skipped', reason: 'already related', attempts: 0 },
    ],
    pre1b: { backupRef: 'pre-1b-abc', at: ISO },
  }
  const runMeta = { version: 1, runId: 'run-1', pid: 4321, revision: 3, pairCount: 2, phase: 'settled', approval: 'mergeApproval', stopReason: 'failed', reportRef: 'D:/old/reports/merge-r1.json', createdAt: ISO, updatedAt: ISO }
  const feedback = { version: 2, lastSeq: 5, skills: { alpha: { positive: 1 } }, sessions: {} }
  storeV2(evolutionHome, {
    state: stateDoc,
    runs: runsDoc,
    merge: { text: JSON.stringify(mergeState) },
    mergeMeta: { 'merge/run-meta/run-1.json': JSON.stringify(runMeta) },
    usage: USAGE_DOMAIN,
    memoryFile: { text: NEW_MEMORY },
    userFile: { text: USER_MEMORY },
    feedback: { text: JSON.stringify(feedback) },
    jobDebts: [{ kind: 'maintain', key: 'k1', status: 'failed', message: 'old timeout', attempts: 2, updatedAt: 1700000000000 }],
    domainMap: { text: JSON.stringify({ schemaVersion: 1, domains: ['alpha'], edges: [] }) },
  })
  w('evolution/state/.migrated-to-store-v2.json', JSON.stringify({ mode: 'store-v2', generation: 1700000000000, migratedAt: ISO, source: 'store', target: 'store-v2', commitId: 'x', lastActiveCommitId: 'x', reviewSessions: 2, pending: 4, curator: true }))
  w('evolution/state/.migrated-from-domain.json', JSON.stringify({ migratedAt: ISO, source: 'domain', target: 'store', reviewSessions: 2, pending: 0, curator: false }))
  w('evolution/state/store.json', JSON.stringify({ version: 1, review: { s1: { turnsSinceMemory: 1, turnsSinceSkill: 1, lastTurn: 1 }, s2: { turnsSinceMemory: 0, turnsSinceSkill: 0, lastTurn: 0 } }, curator: null, pending: {} }))
  w('evolution/review-state.json', JSON.stringify({ s1: {}, s2: {}, s3: {}, s4: {} }))
  w('storages/evolution.json', JSON.stringify({ unit: { name: 'evolution', version: 1 }, global: null, tables: { review_state: { s1: {}, s2: {}, s3: {} }, curator_state: { primary: { paused: false } }, pending: {} } }))
  w('storages/other-plugin.json', '{"x":1}')
  // ── merge family ─────────────────────────────────────────────────────────
  w('evolution/merge/merge-state.json', JSON.stringify(mergeState))
  w('evolution/merge/run-meta/run-1.json', JSON.stringify(runMeta))
  w('evolution/merge/reconcile.json', JSON.stringify({ version: 1, at: ISO, state: 'ok', actions: [], notes: [] }))
  w('evolution/merge/run-owners/inst-stale.json', JSON.stringify({ instanceId: 'inst-stale', pid: 999999, heartbeatAt: now - 600_000 }))
  w('evolution/merge/runs/fuse-1/.stage', '')
  w('evolution/merge/runs/fuse-1/manifest.json', JSON.stringify({ schemaVersion: 1, runId: 'fuse-1', target: 'gamma', mode: 'absorb', sources: ['alpha'], promptVersion: 'v1', createdAt: ISO, expiresAt: 1700000000000 }))
  w('evolution/merge/claims/claim.json', '{}')
  w('evolution/merge/receipts/r1.json', '{}')
  w('evolution/merge/undo-journal/run-9.json', '{}')
  w('evolution/merge/undo-receipts/run-8/r.json', '{}')
  w('evolution/merge/.backup/pre-1b/pre-1b-abc/manifest.json', '{"ok":true}')
  w('evolution/merge/.tree-lock', JSON.stringify({ token: 't', epoch: 1, pid: 999999, startedAt: 1 }))
  // ── reports / audit ──────────────────────────────────────────────────────
  w('evolution/reports/curator-r1.json', JSON.stringify({ schemaVersion: 1, runId: 'r1', startedAt: 1700000000000, finishedAt: 1700000001000, archived: ['old-skill'] }))
  w('evolution/reports/curator-r1.md', '# Curator report r1\n')
  w('evolution/reports/merge-r1.json', JSON.stringify({ schemaVersion: 2, runId: 'r1', command: 'merge', startedAt: 1700000000000, endedAt: 1700000005000, notes: ['@lmzhen/models/registry.json ENOENT'] }))
  w('evolution/reports/merge-r1.md', '# Merge report r1\n')
  w('evolution/reports/extract-proposal-e1.json', JSON.stringify({ version: 1, id: 'e1', outcome: 'owner-gap', owner: { mode: 'owner-gap', neededOwner: 'x' }, status: 'proposed', provenance: { promptVersion: 'v1', at: '2026-12-02T00:00:00.000Z' } }))
  w('evolution/reports/extract-proposal-x%201.json', JSON.stringify({ version: 1, id: 'x 1', outcome: 'extract', owner: { mode: 'covered' }, status: 'proposed', provenance: { at: '2026-12-02T00:00:00.000Z' } }))
  w('evolution/reports/extract-proposal-stale-1.json', JSON.stringify({ version: 1, id: 'stale-1', outcome: 'keep', owner: { mode: 'covered' }, status: 'stale', provenance: { at: '2026-12-02T00:00:00.000Z' } }))
  w('evolution/reports/extract-proposal-dismissed-1.json', JSON.stringify({ version: 1, id: 'dismissed-1', outcome: 'keep', owner: { mode: 'covered' }, status: 'dismissed' }))
  w('evolution/reports/unknown.txt', 'x')
  w('evolution/approval/executed/p1', `${ISO}\n`)
  w('evolution/approval/executed/p%202', `2026-12-02T00:00:00.000Z\n`)
  w('evolution/approval/executed/p3', `2026-12-03T00:00:00.000Z\n`)
  w('evolution/events.json', JSON.stringify(EVENTS))
  w('evolution/events-1.json', JSON.stringify({ version: 1, events: [{ seq: 1, at: ISO, type: 'learn', dup: true }] }))
  w('evolution/evolution/events.json', JSON.stringify({ version: 1, events: [{ seq: 4, at: ISO, type: 'hard-cap', target: 'alpha', bodyChars: 99999 }] }))
  w('evolution/activity.json', JSON.stringify({ version: 3, items: [{ sessionId: 's1', planId: 'plan-1', memoryApplied: 1, skillApplied: 0, rejectedOps: 0, at: 1700000000000 }], reviews: [{ reviewId: 'rev1', sessionId: 's1', kind: 'memory', status: 'completed', trigger: 'turn-end', finalText: 'x'.repeat(2500), finalTextChars: 2500, actions: [], startedAt: 1700000000000, finishedAt: 1700000001000, at: 1700000001000 }] }))
  w('evolution/feedback.json', JSON.stringify({ version: 2, lastSeq: 4, skills: {}, sessions: {} }))
  w('evolution/runs.json', JSON.stringify(runsDoc))
  w('evolution/leases/curator-state.json', JSON.stringify({ id: 'l1', owner: 'foreground', runId: 'curator-state', pid: 999999, epoch: 1, issuedAt: 1, expiresAt: 2, heartbeatAt: 1, state: 'active' }))
  w('evolution/.evolution-owner.json', JSON.stringify({ pid: 999999, startedAt: 1 }))
  w('evolution/.authority/.keep', '')
  w('evolution/projection-journal.json', JSON.stringify({ schemaVersion: 1, records: [] }))
  w('evolution/view-snapshots.json', JSON.stringify({ schemaVersion: 1, sessions: { s1: { x: 1 } } }))
  w('evolution/session-query.db', 'not-evolution')
  // ── profile ──────────────────────────────────────────────────────────────
  w('profiles/desktop/cordis.patch.yml', [
    '- id: evolution-review',
    '  name: "@lmzhen/dsh-evolution-review"',
    '  config:',
    '    sessionScoped: true',
    '    reviewSkillInterval: 100',
    '    reviewMemoryInterval: 100',
    '- id: evolution-curator',
    '  config:',
    '    manageUnmanaged: true',
    '- id: evolution-skill-health',
    '  disabled: false',
    '- id: evolution-policy',
    '  config:',
    '    reviewMemoryInterval: 100',
    '    archiveAfterDays: 30',
    '- id: some-other-evolution-row',
    '  config:',
    '    x: 1',
    '',
  ].join('\n'))
  w('profiles/desktop/package.json', JSON.stringify({ name: 'profile', dependencies: { '@lmzhen/dsh-evolution-all': '0.69.1' } }))
  w('profiles/desktop/.evolution-install.json', JSON.stringify({ dependencyRange: '0.54.0', mode: 'pnpm-bundle' }))
  w('profiles/desktop/settings.yaml', 'evolution-memory:\n  memoryChars: 3000\nmemory-files:\n  memoryTokens: 800\nunknown-ns:\n  a: 1\n')
  w('profiles/desktop/settings.yaml.imported', 'evolution-skills:\n  skillContentChars: 50000\n')
  // ── units/skill + merge units ────────────────────────────────────────────
  w('units/skill/journals/u1.json', JSON.stringify({ schemaVersion: 1, unitId: 'u1', phase: 'committed', kind: 'tree-change' }))
  w('units/skill/snapshots/u1.json', JSON.stringify({ schemaVersion: 2, unitId: 'u1', mutationState: 'committed' }))
  w('merge/unit-journals/m1.json', JSON.stringify({ schemaVersion: 1, unitId: 'm1', phase: 'prepared' }))
  w('merge/unit-snapshots/m1.json', JSON.stringify({ schemaVersion: 2, unitId: 'm1', mutationState: 'prepared' }))
  return {
    root, dshHome, evolutionHome, skillsRoot, memoryRoot, profileDir,
    cleanup: () => { try { rmSync(root, { recursive: true, force: true }) } catch { /* best effort */ } },
    read: (rel: string): string => readFileSync(join(dshHome, rel), 'utf8'),
    write: w,
    exists: (rel: string): boolean => existsSync(join(dshHome, rel)),
  }
}
