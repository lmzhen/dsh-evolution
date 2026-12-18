import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createNodeVaultIo } from '../../src/platform/node-io.ts'
import { openVault } from '../../src/vault/vault.ts'
import { human } from './helpers.ts'

test('Vault skillsRoot maps live skills and .archive, adopts external edits and reopens', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-vault-skills-root-'))
  const root = join(dir, 'evolution')
  const heldRoot = join(dir, 'held')
  const skillsRoot = join(dir, 'custom-skills')
  const io = createNodeVaultIo()
  const skillText = '---\nname: demo\ndescription: Demo\n---\n\n# Demo\n'
  let vault = await openVault({ root, heldRoot, skillsRoot, io })
  try {
    const docBlob = vault.putText(skillText, 'skill-doc')
    const scriptBlob = vault.putText('#!/bin/sh\necho hi\n', 'blob')
    await vault.commit({
      base: 0, intent: 'skill.create', summary: 'create demo',
      changes: [
        { op: 'put', path: 'skills/demo/SKILL.md', blob: docBlob },
        { op: 'put', path: 'skills/demo/scripts/run.sh', blob: scriptBlob, mode: 0o755 },
      ],
    }, { actor: human, origin: 'ui' })
    assert.equal(await readFile(join(skillsRoot, 'demo', 'SKILL.md'), 'utf8'), skillText)
    assert.equal(await stat(join(root, 'skills')).then(() => true, () => false), false)
    await vault.commit({
      base: vault.headSeq(), intent: 'skill.archive', summary: 'archive demo',
      changes: [
        { op: 'move', from: 'skills/demo/SKILL.md', to: 'archive/demo/SKILL.md' },
        { op: 'move', from: 'skills/demo/scripts/run.sh', to: 'archive/demo/scripts/run.sh' },
      ],
    }, { actor: human, origin: 'ui' })
    assert.equal(await readFile(join(skillsRoot, '.archive', 'demo', 'SKILL.md'), 'utf8'), skillText)
    assert.equal(await stat(join(root, 'archive')).then(() => true, () => false), false)
  } finally {
    vault.close()
  }
  vault = await openVault({ root, heldRoot, skillsRoot, io })
  try {
    assert.equal(vault.skillsRoot, skillsRoot.replaceAll('\\', '/'))
    assert.equal(vault.headSeq(), 2)
    assert.equal(vault.snapshot().manifest.entries.find((entry) => entry.path === 'archive/demo/scripts/run.sh')?.mode, 0o755)
  } finally {
    vault.close()
  }
})
