import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { VaultMemoryHome } from '../../src/change/vault-home.ts'
import { freshVault, human } from '../vault/helpers.ts'

const doc = (body: string): string => `---\nname: demo\ndescription: Demo\n---\n\n${body}\n`

test('WP1 reconcile: oversized tracked external edit is held + restored, never committed as delete', async () => {
  const { vault, root } = await freshVault()
  try {
    const original = doc('authoritative')
    const blob = vault.putText(original, 'skill-doc')
    await vault.commit({ base: 0, intent: 'skill.create', summary: 'create demo', changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob }] }, { actor: human, origin: 'ui' })
    const home = new VaultMemoryHome(vault)
    const file = join(root, 'skills', 'demo', 'SKILL.md')
    await writeFile(file, 'x'.repeat(1_100_000))
    const report = await home.syncExternal({})
    assert.equal(report.busy === true, false)
    assert.deepEqual(report.deleted, [])
    assert.ok(report.issues.some((issue) => issue.path === 'skills/demo/SKILL.md' && /oversize/.test(issue.issue)))
    assert.ok(report.repaired.includes('skills/demo/SKILL.md'))
    assert.ok(vault.snapshot().manifest.entries.some((entry) => entry.path === 'skills/demo/SKILL.md'), 'tracked skill stays in the manifest')
    assert.equal(await readFile(file, 'utf8'), original)
    assert.ok(vault.db.heldPaths().includes('skills/demo/SKILL.md'))
  } finally { vault.close() }
})

test('WP1 reconcile: protected external edit reports issues + repaired while restoring authoritative bytes', async () => {
  const { vault, root } = await freshVault()
  try {
    const original = doc('pinned authoritative')
    const blob = vault.putText(original, 'skill-doc')
    await vault.commit({ base: 0, intent: 'skill.create', summary: 'create bundled', changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob, attrs: { bundled: true } }] }, { actor: human, origin: 'ui' })
    const home = new VaultMemoryHome(vault)
    const file = join(root, 'skills', 'demo', 'SKILL.md')
    await writeFile(file, doc('external rewrite'))
    const report = await home.syncExternal({})
    assert.ok(report.issues.some((issue) => issue.path === 'skills/demo/SKILL.md' && issue.issue === 'protected-external-change'))
    assert.ok(report.repaired.includes('skills/demo/SKILL.md'))
    assert.equal(await readFile(file, 'utf8'), original)
    assert.ok(vault.snapshot().manifest.entries.some((entry) => entry.path === 'skills/demo/SKILL.md'))
  } finally { vault.close() }
})

test('WP1 reconcile: ordinary external edit remains imported with no issues', async () => {
  const { vault, root } = await freshVault()
  try {
    const blob = vault.putText(doc('old'), 'skill-doc')
    await vault.commit({ base: 0, intent: 'skill.create', summary: 'create', changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob }] }, { actor: human, origin: 'ui' })
    const home = new VaultMemoryHome(vault)
    await writeFile(join(root, 'skills', 'demo', 'SKILL.md'), doc('ordinary external'))
    const report = await home.syncExternal({})
    assert.ok(report.imported.includes('skills/demo/SKILL.md'))
    assert.deepEqual(report.issues, [])
    assert.deepEqual(report.repaired, [])
  } finally { vault.close() }
})
