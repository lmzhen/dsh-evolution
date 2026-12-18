import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { SkillWriteService } from '../../src/domain/skills/skill-write-service.ts'
import { freshVault } from '../vault/helpers.ts'
import { MODEL, skillMd, USER } from '../domain/write-fixture.ts'

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

test('VaultMemoryHome converts old SkillWriteService plans (create/update/write_file/pin/archive) to E2 commits', async () => {
  const { vault, root } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const host = {
      home,
      paths: { homeDir: root, skillsRoot: `${root}/skills`, memoryRoot: `${root}/memory`, archiveRoot: `${root}/archive` },
      config: { get: () => undefined, snapshot: () => ({}) },
      confirm: { ask: async () => 'confirmed' },
      now: () => Date.now(),
      diagnostics: { record: () => {} },
    }
    const writer = new SkillWriteService(host as any)
    const call = (action: string, args: Record<string, unknown>, actor: unknown = USER) => ({ actor, origin: 'foreground' as const, args: { action, ...args } })
    const v1 = skillMd('demo', 'Body v1.')
    const created = await writer.execute(call('create', { name: 'demo', content: v1 }))
    assert.ok(created.txId)
    assert.equal(vault.snapshot().manifest.entries.find((entry) => entry.path === 'skills/demo/SKILL.md')?.blob, sha(v1))
    const v2 = skillMd('demo', 'Body v2.')
    home.evidence.record(MODEL as any, 'skill:demo', sha(v1), ['skills/demo/SKILL.md'], 'tool.skill')
    const updated = await writer.execute(call('update', { name: 'demo', content: v2 }, MODEL))
    assert.ok(updated.txId)
    assert.equal(vault.snapshot().manifest.entries.find((entry) => entry.path === 'skills/demo/SKILL.md')?.blob, sha(v2))
    const support = await writer.execute(call('write_file', { name: 'demo', file_path: 'references/notes.md', file_content: 'notes\n' }))
    assert.ok(support.txId)
    assert.equal(vault.snapshot().manifest.entries.find((entry) => entry.path === 'skills/demo/references/notes.md')?.blob, sha('notes\n'))
    const pinned = await writer.execute(call('pin', { name: 'demo' }))
    assert.ok(pinned.txId)
    assert.equal(vault.snapshot().manifest.entries.find((entry) => entry.path === 'skills/demo/SKILL.md')?.attrs?.pinned, true)
    const markers = home.read((reader: any) => reader.listPaths({ prefix: 'markers/demo/', kind: 'marker' }))
    assert.ok(markers.some((row: { path: string }) => row.path === 'markers/demo/.pinned'))
    const unpinned = await writer.execute(call('unpin', { name: 'demo' }))
    assert.ok(unpinned.txId)
    const archived = await writer.execute(call('delete', { name: 'demo' }))
    assert.ok(archived.txId)
    const entries = vault.snapshot().manifest.entries
    assert.equal(entries.some((entry) => entry.path === 'skills/demo/SKILL.md'), false)
    const archivedDoc = entries.find((entry) => entry.path === 'archive/demo/SKILL.md')
    assert.ok(archivedDoc)
    assert.notEqual(archivedDoc.attrs?.pinned, true)
    const read = home.read((reader: any) => reader.getContent(archivedDoc.blob))
    assert.equal(read?.text, v2)
    const restore = writer.archive.planRestore({ skillId: 'demo', actor: USER, origin: 'foreground' })
    assert.ok(restore.plan)
    if (restore.plan) await home.apply(restore.plan as any)
    const restored = vault.snapshot().manifest.entries.find((entry) => entry.path === 'skills/demo/SKILL.md')
    assert.ok(restored)
    assert.equal(Buffer.from(vault.readBlob(restored.blob) ?? new Uint8Array()).toString('utf8'), v2)
    assert.equal(vault.snapshot().manifest.entries.some((entry) => entry.path === 'archive/demo/SKILL.md'), false)
  } finally {
    vault.close()
  }
})

test('VaultMemoryHome stages and approves a non-memory skill.update proposal with typed metadata', async () => {
  const { vault, root } = await freshVault()
  try {
    const current = skillMd('demo', 'Old body.')
    const blob = vault.putText(current, 'skill-doc')
    await vault.commit({
      base: 0, intent: 'skill.create', summary: 'create demo',
      changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob }],
    }, { actor: { kind: 'human', id: 'u1' }, origin: 'ui' })
    const approvalConfig = { get: (key: string) => key === 'evolution-approval.enabled' || key === 'evolution-approval.stageForeground' ? true : undefined, snapshot: () => ({}) }
    const home = new VaultMemoryHome(vault, { config: approvalConfig })
    const host = {
      home, paths: home.paths,
      config: approvalConfig,
      confirm: { ask: async () => 'confirmed' }, now: () => 1000, diagnostics: { record: () => {} },
    }
    const writer = new SkillWriteService(host as any)
    const next = skillMd('demo', 'New body.')
    const staged = await writer.execute({ actor: USER, origin: 'foreground', args: { action: 'update', name: 'demo', content: next } })
    assert.equal(staged.pending, true)
    assert.ok(staged.proposalId)
    const id = staged.proposalId!
    const stored = vault.getProposal(id)
    assert.equal(stored?.state, 'pending')
    assert.equal(stored?.intent, 'skill.update')
    assert.equal((stored?.policy.proposalMeta as { intent?: string }).intent, 'skill.update')
    const view = home.read((reader: any) => reader.getProposal(id))
    assert.equal(view.plan.kind, 'skill.update')
    assert.equal(view.plan.ops[0]?.path, 'skills/demo/SKILL.md')
    const events: Array<{ kind: string; class: string }> = []
    home.subscribe((event) => events.push(event))
    const decided = await home.decide(id, 'approve', USER)
    assert.equal(decided.status, 'applied')
    assert.ok(events.some((event) => event.kind === 'skill.update' && event.class === 'A'))
    const entry = vault.snapshot().manifest.entries.find((item) => item.path === 'skills/demo/SKILL.md')
    assert.equal(Buffer.from(vault.readBlob(entry!.blob) ?? new Uint8Array()).toString('utf8'), next)
    assert.ok(vault.listEvents({ kinds: ['skill.write'] }).length >= 1)
    assert.ok(root.length > 0)
  } finally {
    vault.close()
  }
})
