import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { sha256Hex } from '../../src/shared/content.ts'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { freshVault } from '../vault/helpers.ts'
import { USER } from '../domain/write-fixture.ts'

test('VaultMemoryHome exposes contentRevision/paths/subscribe and maps syncExternal reconciliation', async () => {
  const { vault, root } = await freshVault()
  try {
    const oldText = '---\nname: demo\ndescription: Demo\n---\n\nold\n'
    const oldBlob = vault.putText(oldText, 'skill-doc')
    await vault.commit({
      base: 0, intent: 'skill.create', summary: 'create demo',
      changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob: oldBlob }],
    }, { actor: { kind: 'human', id: 'u1' }, origin: 'ui' })
    const home = new VaultMemoryHome(vault)
    assert.equal(home.contentRevision(), vault.headSeq())
    assert.equal(home.paths.skillsRoot, `${root.replaceAll('\\', '/')}/skills`)
    const events: Array<{ rev: number; kind: string; class: string }> = []
    const unsubscribe = home.subscribe((event) => events.push(event))
    const externalText = '---\nname: demo\ndescription: Demo\n---\n\nexternal\n'
    await writeFile(join(root, 'skills', 'demo', 'SKILL.md'), externalText)
    const synced = await home.syncExternal({ scope: 'all' })
    assert.equal(synced.busy === true, false)
    assert.ok(synced.imported.includes('skills/demo/SKILL.md'))
    assert.equal(home.contentRevision(), vault.headSeq())
    assert.ok(events.some((event) => event.class === 'A' && event.kind === 'external'))
    const newText = '---\nname: demo\ndescription: Demo\n---\n\nupdated\n'
    await home.apply({
      kind: 'skill.update', baseRevision: vault.headSeq(), actor: USER, title: 'update', rationale: 'test', summary: 'update',
      ops: [{ op: 'write', path: 'skills/demo/SKILL.md', pathKind: 'skill', content: { hash: sha256Hex(newText), kind: 'skill', text: newText }, expectedBefore: sha256Hex(externalText) }],
      events: [], preview: { files: [] }, policy: { requiresApproval: false, pendingOnly: false, reasons: [] },
    })
    assert.ok(events.some((event) => event.kind === 'skill.update' && event.rev === vault.headSeq()))
    const count = events.length
    unsubscribe()
    await home.syncExternal()
    assert.equal(events.length, count)
  } finally {
    vault.close()
  }
})
