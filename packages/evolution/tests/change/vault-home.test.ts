import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createNodeVaultIo } from '../../src/platform/node-io.ts'
import { openVault } from '../../src/vault/vault.ts'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { MemoryService } from '../../src/domain/memory/memory-service.ts'
import { REQUIRED_TABLES } from '../../src/vault/schema.ts'
import { freshVault } from '../vault/helpers.ts'

const USER = { type: 'user', id: 'u1' }

test('VaultMemoryHome s1: pendingTtlMs expires a proposal via E2', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-vault-home-ttl-'))
  let now = 1_000_000
  const base = createNodeVaultIo()
  const io = { ...base, now: () => now }
  const vault = await openVault({ root: join(dir, 'evolution'), heldRoot: join(dir, 'evolution-held'), io })
  try {
    const config = { get: (key: string) => key === 'evolution-approval.pendingTtlMs' ? 50 : undefined }
    const home = new VaultMemoryHome(vault, { config })
    const svc = new MemoryService(home as any)
    const proposed = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'expiring fact' }], actor: USER, requiresApproval: true })
    assert.ok(proposed.proposal)
    now += 100
    await assert.rejects(
      () => home.decide(proposed.proposal.proposalId, 'approve', USER),
      (error: { code?: string }) => error.code === 'PROPOSAL_EXPIRED',
    )
    assert.equal((svc.read('memory').raw ?? '').includes('expiring fact'), false)
    assert.equal(vault.getProposal(proposed.proposal.proposalId)?.state, 'expired')
  } finally {
    vault.close()
  }
})


test('VaultMemoryHome s1: legacy config bridge drives E2 memory budget', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault, { config: { get: (key: string) => key === 'memory.memoryChars' ? 20 : undefined } })
    const svc = new MemoryService(home as any)
    await assert.rejects(
      () => svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'this memory fact is definitely longer than twenty characters' }], actor: USER }),
      (error: { code?: string }) => error.code === 'BUDGET_EXCEEDED',
    )
    assert.equal(vault.headSeq(), 0)
    assert.equal(vault.db.listEvents(20).length, 0)
  } finally {
    vault.close()
  }
})


test('VaultMemoryHome s1: persisted read evidence allows a model replace after reopen', async () => {
  const { vault, root, heldRoot, io } = await freshVault()
  const MODEL = { type: 'session', id: 'persisted-session' }
  try {
    const home = new VaultMemoryHome(vault)
    const svc = new MemoryService(home as any)
    await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'persisted fact' }], actor: USER })
    const current = svc.read('memory')
    assert.ok(current.hash)
    home.evidence.record(MODEL, 'memory:MEMORY.md', current.hash, ['memory/MEMORY.md'], 'memory.inject')
  } finally {
    vault.close()
  }
  const reopened = await openVault({ root, heldRoot, io })
  try {
    const svc = new MemoryService(new VaultMemoryHome(reopened) as any)
    const result = await svc.write({ target: 'memory', operations: [{ action: 'replace', old_text: 'persisted fact', content: 'after reopen' }], actor: MODEL })
    assert.ok(result.receipt)
    assert.match(svc.read('memory').raw ?? '', /after reopen/)
  } finally {
    reopened.close()
  }
})


test('VaultMemoryHome s1: legacy memories root binding and reopen persistence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-vault-home-memroot-'))
  const root = join(dir, 'evolution')
  const heldRoot = join(dir, 'evolution-held')
  const memoryRoot = join(dir, 'memories')
  const io = createNodeVaultIo()
  const first = await openVault({ root, heldRoot, memoryRoot, io })
  try {
    const home = new VaultMemoryHome(first)
    const svc = new MemoryService(home as any)
    const result = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'legacy root fact' }], actor: USER })
    assert.ok(result.receipt)
    assert.equal((await readFile(join(memoryRoot, 'MEMORY.md'), 'utf8')).includes('legacy root fact'), true)
    assert.equal(await stat(join(root, 'memory', 'MEMORY.md')).then(() => true, () => false), false)
  } finally {
    first.close()
  }
  const second = await openVault({ root, heldRoot, memoryRoot, io })
  try {
    const svc = new MemoryService(new VaultMemoryHome(second) as any)
    assert.match(svc.read('memory').raw ?? '', /legacy root fact/)
  } finally {
    second.close()
  }
})


test('VaultMemoryHome s1: old MemoryService apply/propose/decide over Vault', async () => {
  const { vault, root } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const svc = new MemoryService(home as any)
    const first = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'fact one' }], actor: USER })
    assert.equal(first.ok, true)
    assert.equal(first.noop, false)
    assert.ok(first.receipt)
    assert.match(svc.read('memory').raw ?? '', /fact one/)
    const changed = home.read((reader: any) => reader.listEvents({ types: ['memory.changed'] }))
    assert.equal(changed.length, 1)
    assert.equal(changed[0]?.type, 'memory.changed')
    assert.equal(changed[0]?.payload?.target, 'memory')
    const paths = home.read((reader: { listPaths(q: { prefix: string }): Array<{ path: string; kind: string }> }) => reader.listPaths({ prefix: 'memory/' }))
    assert.equal(paths.length, 1)
    assert.equal(paths[0]?.path, 'memory/MEMORY.md')
    assert.equal(paths[0]?.kind, 'memory')
    const second = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'fact two' }], actor: USER })
    assert.ok(second.receipt)
    assert.match(svc.read('memory').raw ?? '', /fact two/)
    const proposed = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'fact three' }], actor: USER, requiresApproval: true })
    assert.ok(proposed.proposal)
    assert.equal(proposed.proposal.status, 'pending')
    assert.equal(svc.read('memory').raw?.includes('fact three'), false)
    const pending = home.read((reader: any) => reader.listProposals({ status: 'pending' }))
    assert.equal(pending.length, 1)
    assert.equal(pending[0]?.proposalId, proposed.proposal.proposalId)
    const got = home.read((reader: any) => reader.getProposal(proposed.proposal.proposalId))
    assert.equal(got?.status, 'pending')
    const view = await home.decide(proposed.proposal.proposalId, 'approve', USER)
    assert.equal(view.status, 'applied')
    assert.match(svc.read('memory').raw ?? '', /fact three/)
    const events = vault.db.listEvents(30)
    assert.ok(events.some((event: { kind: string }) => event.kind === 'memory.write'))
    assert.ok(events.some((event: { kind: string }) => event.kind === 'proposal.staged'))
    assert.ok(events.some((event: { kind: string }) => event.kind === 'proposal.approved'))
    const files = await readdir(root)
    assert.equal(files.includes('state.db'), true)
    assert.equal(files.includes('home.db'), false)
    const db = new DatabaseSync(join(root, 'state.db'), { readOnly: true })
    try {
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>).map((row) => row.name).sort()
      assert.deepEqual(tables, [...REQUIRED_TABLES].sort())
    } finally { db.close() }
  } finally {
    vault.close()
  }
})

test('VaultMemoryHome s1: model evidence, STALE and reject semantics', async () => {
  const { vault } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const svc = new MemoryService(home as any)
    const MODEL = { type: 'session', id: 's1' }
    await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'fact one' }], actor: USER })
    const current = svc.read('memory')
    assert.ok(current.hash)
    home.evidence.record(MODEL, 'memory:MEMORY.md', current.hash, ['memory/MEMORY.md'], 'memory.inject')
    const replaced = await svc.write({ target: 'memory', operations: [{ action: 'replace', old_text: 'fact one', content: 'fact two' }], actor: MODEL })
    assert.ok(replaced.receipt)
    assert.match(svc.read('memory').raw ?? '', /fact two/)
    const MODEL2 = { type: 'session', id: 's2' }
    await assert.rejects(
      () => svc.write({ target: 'memory', operations: [{ action: 'replace', old_text: 'fact two', content: 'fact three' }], actor: MODEL2 }),
      (error: { code?: string }) => error.code === 'READ_REQUIRED',
    )
    const stalePlan = svc.buildPlan({ target: 'memory', operations: [{ action: 'add', facts: 'stale fact' }], actor: USER }).plan
    await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'concurrent fact' }], actor: USER })
    await assert.rejects(
      () => home.apply(stalePlan as any),
      (error: { code?: string }) => error.code === 'STALE',
    )
    const staleProposalPlan = svc.buildPlan({ target: 'memory', operations: [{ action: 'add', facts: 'stale proposed' }], actor: USER, requiresApproval: true }).plan
    await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'after stale proposal plan' }], actor: USER })
    await assert.rejects(() => home.propose(staleProposalPlan as any), (error: { code?: string }) => error.code === 'STALE')
    const proposed = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'rejected fact' }], actor: USER, requiresApproval: true })
    assert.ok(proposed.proposal)
    const rejected = await home.decide(proposed.proposal.proposalId, 'reject', USER)
    assert.equal(rejected.status, 'rejected')
    assert.equal(svc.read('memory').raw?.includes('rejected fact'), false)
    const again = await home.decide(proposed.proposal.proposalId, 'reject', USER)
    assert.equal(again.status, 'rejected')
    const toCancel = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'cancelled fact' }], actor: USER, requiresApproval: true })
    assert.ok(toCancel.proposal)
    const modelApprove = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'model cannot approve' }], actor: USER, requiresApproval: true })
    assert.ok(modelApprove.proposal)
    await assert.rejects(() => home.decide(modelApprove.proposal.proposalId, 'approve', MODEL), (error: { code?: string }) => error.code === 'PROTECTED')
    assert.equal(svc.read('memory').raw?.includes('model cannot approve'), false)
    assert.equal((await home.decide(toCancel.proposal.proposalId, 'cancel', USER)).status, 'cancelled')
    assert.equal(svc.read('memory').raw?.includes('cancelled fact'), false)
    assert.equal((await home.decide(toCancel.proposal.proposalId, 'cancel', USER)).status, 'cancelled')
  } finally {
    vault.close()
  }
})

test('VaultMemoryHome s1: general reader projects skill paths, markers, blobs and commit history', async () => {
  const { vault } = await freshVault()
  try {
    const skillText = '---\nname: demo\ndescription: Demo skill\n---\n\n# Demo\n'
    const skillBlob = vault.putText(skillText, 'skill-doc')
    const created = await vault.commit({
      base: 0, intent: 'skill.create', summary: 'create demo',
      changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob: skillBlob, attrs: { pinned: true, bundled: true } }],
    }, { actor: { kind: 'human', id: 'u1' }, origin: 'ui' })
    const supportBlob = vault.putText('support notes', 'support')
    const added = await vault.commit({
      base: created.commit.seq, intent: 'skill.writeFile', summary: 'add support',
      changes: [{ op: 'put', path: 'skills/demo/references/notes.md', blob: supportBlob }],
    }, { actor: { kind: 'model', id: 's1', sessionId: 's1' }, origin: 'tool' })
    const updatedBlob = vault.putText('---\nname: demo\ndescription: Updated\n---\n\n# Demo\n', 'skill-doc')
    const updated = await vault.commit({
      base: added.commit.seq, intent: 'skill.update', summary: 'update demo',
      changes: [
        { op: 'delete', path: 'skills/demo/references/notes.md' },
        { op: 'put', path: 'skills/demo/SKILL.md', blob: updatedBlob },
      ],
    }, { actor: { kind: 'human', id: 'u1' }, origin: 'ui' })
    const home = new VaultMemoryHome(vault)
    const read = home.read((reader: any) => ({
      skills: reader.listPaths({ kind: 'skill' }),
      support: reader.listPaths({ kind: 'support' }),
      markers: reader.listPaths({ prefix: 'markers/demo/', kind: 'marker' }),
      doc: reader.getPath('skills/demo/SKILL.md'),
      marker: reader.getPath('markers/demo/.pinned'),
      content: reader.getContent(skillBlob),
      tx: reader.getTx(created.commit.id),
      byKind: reader.listTx({ kind: 'skill.create' }),
      before: reader.listTx({ beforeRev: updated.commit.seq }),
      ops: reader.listTxOps(updated.commit.id),
    }))
    assert.equal(read.skills.length, 1)
    assert.equal(read.skills[0].kind, 'skill')
    assert.equal(read.skills[0].skillId, 'demo')
    assert.equal(read.skills[0].contentHash, updatedBlob)
    assert.equal(read.support.length, 0)
    assert.deepEqual(read.markers.map((row: { path: string }) => row.path), ['markers/demo/.bundled', 'markers/demo/.pinned'])
    assert.equal(read.doc?.skillId, 'demo')
    assert.equal(read.marker?.kind, 'marker')
    assert.equal(read.content?.text, skillText)
    assert.equal(read.tx.kind, 'skill.create')
    assert.equal(read.tx.actor.type, 'user')
    assert.equal(read.tx.baseRevision, 0)
    assert.equal(read.tx.rev, created.commit.seq)
    assert.equal(read.byKind.length, 1)
    assert.equal(read.byKind[0].txId, created.commit.id)
    assert.deepEqual(read.before.map((tx: { kind: string }) => tx.kind), ['skill.writeFile', 'skill.create'])
    assert.deepEqual(read.ops.map((op: { op: string; path: string }) => [op.op, op.path]), [
      ['delete', 'skills/demo/references/notes.md'],
      ['write', 'skills/demo/SKILL.md'],
    ])
    assert.equal(read.ops[0].beforeHash, supportBlob)
    assert.equal(read.ops[0].afterHash, null)
    assert.equal(read.ops[1].beforeHash, skillBlob)
    assert.equal(read.ops[1].afterHash, updatedBlob)
    const stats = home.read((reader: any) => reader.quickStats())
    assert.equal(stats.revision, vault.headSeq())
    assert.equal(stats.skills, 1)
    assert.equal(stats.paths, vault.snapshot().manifest.entries.length)
    assert.equal(stats.events, vault.listEvents().length)
    assert.equal(stats.dirty, 0)
  } finally {
    vault.close()
  }
})

test('VaultMemoryHome DCR-19: typed proposal metadata and stale-on-validation failure', async () => {
  const { vault } = await freshVault()
  let limit = 1000
  try {
    const home = new VaultMemoryHome(vault, { config: { get: (key: string) => key === 'memory.memoryChars' ? limit : undefined } })
    const svc = new MemoryService(home as any)
    const proposed = await svc.write({ target: 'memory', operations: [{ action: 'add', facts: 'fact requiring later approval' }], actor: USER, requiresApproval: true })
    assert.ok(proposed.proposal)
    const stored = vault.getProposal(proposed.proposal.proposalId)
    assert.ok(stored)
    assert.equal('legacyPlan' in stored.policy, false)
    assert.equal((stored.policy.proposalMeta as { intent?: string }).intent, 'memory.write')
    const view = home.read((reader: any) => reader.getProposal(proposed.proposal.proposalId))
    assert.equal(view.plan.meta.operations[0].action, 'add')
    assert.deepEqual(view.plan.events.map((event: { type: string; payload: { target: string; action: string } }) => [event.type, event.payload.target, event.payload.action]), [
      ['memory.changed', 'memory', 'created'],
    ])
    limit = 5
    await assert.rejects(
      () => home.decide(proposed.proposal.proposalId, 'approve', USER),
      (error: { code?: string; params?: { code?: string } }) => error.code === 'PROPOSAL_STALE' && error.params?.code === 'BUDGET_EXCEEDED',
    )
    assert.equal(vault.getProposal(proposed.proposal.proposalId)?.state, 'superseded')
    assert.equal(vault.getProposal(proposed.proposal.proposalId)?.decidedReason, 'BUDGET_EXCEEDED')
    await assert.rejects(
      () => home.decide(proposed.proposal.proposalId, 'approve', USER),
      (error: { code?: string }) => error.code === 'PROPOSAL_STALE',
    )
    assert.equal((svc.read('memory').raw ?? '').includes('fact requiring later approval'), false)
  } finally {
    vault.close()
  }
})
