import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { freshVault, human } from './helpers.ts'

test('WP1 commit stays accepted when projection fails, records pending/error, and retries materialization', async () => {
  const { vault, io, root } = await freshVault()
  try {
    const old = '---\nname: demo\ndescription: Demo\n---\n\nold\n'
    const next = '---\nname: demo\ndescription: Demo\n---\n\nnew\n'
    const originalAtomic = io.writeFileAtomic.bind(io)
    let failures = 1
    io.writeFileAtomic = async (path: string, bytes: Uint8Array) => {
      if (failures > 0 && String(path).replaceAll('\\', '/').endsWith('/skills/demo/SKILL.md')) {
        failures -= 1
        throw new Error('injected projection IO failure')
      }
      return originalAtomic(path, bytes)
    }
    const blob = vault.putText(old, 'skill-doc')
    const committed = await vault.commit({ base: 0, intent: 'skill.create', summary: 'accepted despite projection failure', changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob }] }, { actor: human, origin: 'ui' })
    assert.equal(committed.commit.seq, 1)
    assert.equal(committed.headSeq, 1)
    assert.equal(committed.projection, 'pending')
    assert.match(committed.projectionError ?? '', /injected projection IO failure/)
    assert.equal(vault.getCommit(1)?.id, committed.commit.id)
    assert.equal(vault.materializedSeq(), 0)
    assert.match(vault.db.getMeta('projection_error') ?? '', /injected projection IO failure/)
    await assert.rejects(() => readFile(join(root, 'skills', 'demo', 'SKILL.md'), 'utf8'))

    await vault.reconcile()
    assert.equal(vault.materializedSeq(), 1)
    assert.equal(await readFile(join(root, 'skills', 'demo', 'SKILL.md'), 'utf8'), old)
    assert.equal(vault.db.getMeta('projection_error'), '')
    const blob2 = vault.putText(next, 'skill-doc')
    const second = await vault.commit({ base: 1, intent: 'skill.update', summary: 'next commit after recovery', changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob: blob2 }] }, { actor: human, origin: 'ui' })
    assert.equal(second.projection, 'done')
    assert.equal(second.headSeq, 2)
    assert.equal(await readFile(join(root, 'skills', 'demo', 'SKILL.md'), 'utf8'), next)
  } finally { vault.close() }
})
