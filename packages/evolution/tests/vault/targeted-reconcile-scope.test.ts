import assert from 'node:assert/strict'
import test from 'node:test'
import { changedPaths } from '../../src/vault/reconcile-scope.ts'
import { freshVault, human } from './helpers.ts'

test('WP1 changedPaths covers put/delete/move from/to', () => {
  assert.deepEqual([...changedPaths([
    { op: 'put', path: 'skills/a/SKILL.md', blob: 'a'.repeat(64) },
    { op: 'delete', path: 'memory/MEMORY.md' },
    { op: 'move', from: 'skills/b/SKILL.md', to: 'archive/b/SKILL.md' },
    { op: 'setAttrs', path: 'skills/c/SKILL.md', attrs: { pinned: true } },
  ])], ['skills/a/SKILL.md', 'memory/MEMORY.md', 'skills/b/SKILL.md', 'archive/b/SKILL.md', 'skills/c/SKILL.md'])
})

test('WP1 commit reconciles only paths touched by the ChangeSet, not unrelated skill files', async () => {
  const { vault, io } = await freshVault()
  try {
    const mk = (name: string, body: string): string => `---\nname: ${name}\ndescription: ${name} skill\n---\n\n# ${name}\n\n${body}\n`
    const a = vault.putText(mk('alpha', 'old'), 'skill-doc')
    const b = vault.putText(mk('other', 'other body'), 'skill-doc')
    await vault.commit({ base: 0, intent: 'skill.create', summary: 'seed', changes: [{ op: 'put', path: 'skills/alpha/SKILL.md', blob: a }, { op: 'put', path: 'skills/other/SKILL.md', blob: b }] }, { actor: human, origin: 'ui' })
    const a2 = vault.putText(mk('alpha', 'new'), 'skill-doc')
    const originalRead = io.readFile.bind(io)
    const readPaths: string[] = []
    io.readFile = async (path: string) => { readPaths.push(String(path).replaceAll('\\', '/')); return originalRead(path) }
    await vault.commit({ base: 1, intent: 'skill.update', summary: 'update alpha', changes: [{ op: 'put', path: 'skills/alpha/SKILL.md', blob: a2 }] }, { actor: human, origin: 'ui' })
    assert.equal(readPaths.some((path) => path.endsWith('/skills/other/SKILL.md')), false, `unrelated skill must not be read during commit reconcile: ${JSON.stringify(readPaths)}`)
    assert.equal(vault.snapshot().manifest.entries.find((entry) => entry.path === 'skills/other/SKILL.md')?.blob, b)
  } finally { vault.close() }
})
