import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { applyChanges } from '../../src/shared/codec.ts'
import { createNodeVaultIo } from '../../src/platform/node-io.ts'
import { openVault } from '../../src/vault/vault.ts'
import { importV1Home, readV1Home } from '../../src/migrate/v1-source.ts'
import { freshVault, human } from './helpers.ts'

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

test('Entry.mode is normalized and preserved across put/setAttrs/move', () => {
  let manifest = applyChanges({ entries: [] }, [{ op: 'put', path: 'skills/demo/scripts/run.sh', blob: 'a'.repeat(64), mode: 0o755 }])
  assert.equal(manifest.entries[0]?.mode, 0o755)
  manifest = applyChanges(manifest, [{ op: 'setAttrs', path: 'skills/demo/scripts/run.sh', attrs: { pinned: true } }])
  assert.equal(manifest.entries[0]?.mode, 0o755)
  manifest = applyChanges(manifest, [{ op: 'put', path: 'skills/demo/scripts/run.sh', blob: 'b'.repeat(64) }])
  assert.equal(manifest.entries[0]?.mode, 0o755)
  manifest = applyChanges(manifest, [{ op: 'move', from: 'skills/demo/scripts/run.sh', to: 'skills/demo/scripts/run2.sh' }])
  assert.equal(manifest.entries[0]?.path, 'skills/demo/scripts/run2.sh')
  assert.equal(manifest.entries[0]?.mode, 0o755)
  assert.throws(() => applyChanges({ entries: [] }, [{ op: 'put', path: 'skills/demo/scripts/run.sh', blob: 'a'.repeat(64), mode: 0o1000 }]), (error: { code?: string }) => error.code === 'PLAN_INVALID')
})

test('Vault materializes a committed support mode through the io chmod port', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-vault-mode-'))
  const base = createNodeVaultIo()
  const modes: number[] = []
  const io = { ...base, chmod: async (file: string, mode: number) => { modes.push(mode); await base.chmod?.(file, mode) } }
  const vault = await openVault({ root: join(dir, 'evolution'), heldRoot: join(dir, 'held'), io })
  try {
    const blob = vault.putText('#!/bin/sh\necho hi\n', 'blob')
    await vault.commit({
      base: 0, intent: 'skill.writeFile', summary: 'add script',
      changes: [{ op: 'put', path: 'skills/demo/scripts/run.sh', blob, mode: 0o755 }],
    }, { actor: human, origin: 'ui' })
    assert.equal(vault.headCommit()?.manifest.entries[0]?.mode, 0o755)
    assert.equal(modes.includes(0o755), true)
  } finally {
    vault.close()
  }
})

test('V1 migration preserves a non-default support mode in the manifest', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'evo-v1-mode-'))
  const oldRoot = join(dir, 'old-evolution')
  await mkdir(oldRoot, { recursive: true })
  const content = 'echo run\n'
  const db = new DatabaseSync(join(oldRoot, 'home.db'))
  try {
    db.exec('CREATE TABLE content(hash TEXT PRIMARY KEY, text TEXT, bytes BLOB); CREATE TABLE path(path TEXT PRIMARY KEY, kind TEXT, skill_id TEXT, content_hash TEXT, mode INTEGER, deleted INTEGER); PRAGMA application_id = 0x45564f4c; PRAGMA user_version = 1;')
    db.prepare('INSERT INTO content(hash, text) VALUES(?, ?)').run(sha(content), content)
    db.prepare('INSERT INTO path(path, kind, skill_id, content_hash, mode, deleted) VALUES(?, ?, ?, ?, ?, 0)').run('skills/demo/scripts/run.sh', 'support', 'demo', sha(content), 0o755)
  } finally {
    db.close()
  }
  const { vault } = await freshVault()
  try {
    const report = readV1Home(oldRoot, (bytes) => sha(Buffer.from(bytes).toString('utf8')))
    assert.equal(report.items[0]?.mode, 0o755)
    await importV1Home(vault, oldRoot)
    assert.equal(vault.headCommit()?.manifest.entries.find((entry) => entry.path === 'skills/demo/scripts/run.sh')?.mode, 0o755)
  } finally {
    vault.close()
  }
})
