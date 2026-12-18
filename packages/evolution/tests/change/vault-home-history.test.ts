import assert from 'node:assert/strict'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { HistoryService } from '../../src/domain/history.ts'
import { SkillWriteService } from '../../src/domain/skills/skill-write-service.ts'
import { freshVault } from '../vault/helpers.ts'
import { skillMd, USER } from '../domain/write-fixture.ts'

test('old HistoryService builds versions and a working undo plan over VaultMemoryHome', async () => {
  const { vault, root } = await freshVault()
  try {
    const home = new VaultMemoryHome(vault)
    const host = {
      home, paths: home.paths,
      config: { get: () => undefined, snapshot: () => ({}) },
      confirm: { ask: async () => 'confirmed' }, now: () => 1000, diagnostics: { record: () => {} },
    }
    const writer = new SkillWriteService(host as any)
    const call = (action: string, args: Record<string, unknown>) => ({ actor: USER, origin: 'foreground' as const, args: { action, ...args } })
    const v1 = skillMd('demo', 'Body v1.')
    const v2 = skillMd('demo', 'Body v2.')
    await writer.execute(call('create', { name: 'demo', content: v1 }))
    const updated = await writer.execute(call('update', { name: 'demo', content: v2 }))
    const history = new HistoryService(home as any)
    const versions = history.versions({ skillId: 'demo', limit: 10 })
    assert.ok(versions.length >= 2)
    const updateTx = home.read((reader: any) => reader.listTx({ kind: 'skill.update' }))[0]
    assert.ok(updateTx?.txId)
    const undo = history.buildUndoPlan({ txId: updateTx.txId as string, actor: USER as any, reason: 'undo test' })
    assert.equal(undo.kind, 'plan')
    if (undo.kind === 'plan') await home.apply(undo.plan as any)
    const entry = vault.snapshot().manifest.entries.find((item) => item.path === 'skills/demo/SKILL.md')
    assert.equal(Buffer.from(vault.readBlob(entry!.blob) ?? new Uint8Array()).toString('utf8'), v1)
    assert.ok(updated.txId)
  } finally {
    vault.close()
  }
})
