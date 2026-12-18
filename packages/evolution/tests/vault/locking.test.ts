import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { access, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { freshVault, human, skillDocBlob } from './helpers.ts'

const HOLDER = `
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { writeFileSync } from 'node:fs'
const anchor = process.env.LOCK_ANCHOR
const signal = process.env.LOCK_SIGNAL
await withFileLock(anchor, async () => {
  writeFileSync(signal, 'held')
  await new Promise((resolve) => setTimeout(resolve, 1500))
})
`

async function waitForFile(file: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now()
  for (;;) {
    try { await access(file); return } catch { /* not yet */ }
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for child lock holder')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

async function spawnHolder(anchor: string, signal: string): Promise<ReturnType<typeof spawn>> {
  const child = spawn(process.execPath, ['--input-type=module', '-e', HOLDER], {
    cwd: process.cwd(),
    env: { ...process.env, LOCK_ANCHOR: anchor, LOCK_SIGNAL: signal },
    stdio: 'ignore',
    windowsHide: true,
  })
  await waitForFile(signal)
  return child
}

test('cross-process lock contention maps to HOME_BUSY and later acquisition succeeds', async () => {
  const { io, dir } = await freshVault()
  const anchor = join(dir, 'lock-contention')
  const signal = join(dir, 'lock-held')
  const child = await spawnHolder(anchor, signal)
  try {
    await assert.rejects(
      () => io.withLock(anchor, async () => 'never', { waitMs: 150 }),
      (error: { code?: string }) => error.code === 'HOME_BUSY',
    )
    await new Promise<void>((resolve) => child.once('exit', () => resolve()))
    assert.equal(await io.withLock(anchor, async () => 'acquired', { waitMs: 2000 }), 'acquired')
    await assert.rejects(() => access(`${anchor}.lock`))
  } finally {
    if (child.exitCode === null) child.kill()
  }
})

test('a lock left by a dead PID is taken over', async () => {
  const { io, dir } = await freshVault()
  const anchor = join(dir, 'lock-stale')
  let deadPid = 999996
  for (;;) {
    try { process.kill(deadPid, 0); deadPid += 4 } catch { break }
  }
  await writeFile(`${anchor}.lock`, `${deadPid}\n`)
  assert.equal(await io.withLock(anchor, async () => 42, { waitMs: 2000 }), 42)
  await assert.rejects(() => access(`${anchor}.lock`))
})

test('atomic writes never leave a torn value when used concurrently', async () => {
  const { io, dir } = await freshVault()
  const file = join(dir, 'atomic.txt')
  const values = Array.from({ length: 8 }, (_, index) => `value-${index}-`.repeat(4000))
  await Promise.all(values.map((value) => io.writeFileAtomic(file, new TextEncoder().encode(value))))
  const final = await readFile(file, 'utf8')
  assert.equal(values.includes(final), true)
  for (const value of values) assert.notEqual(final.length, 0)
})

test('snapshot reads do not wait for a writer holding the home lock', async () => {
  const { vault, root, dir, io } = await freshVault()
  const blob = skillDocBlob(vault)
  await vault.commit({ base: 0, intent: 'skill.create', changes: [{ op: 'put', path: 'skills/demo/SKILL.md', blob }], summary: 'create' }, { actor: human, origin: 'cli' })
  const signal = join(dir, 'read-held')
  const child = await spawnHolder(`${root}/home`, signal)
  try {
    const started = Date.now()
    const snapshot = vault.snapshot()
    const elapsed = Date.now() - started
    assert.equal(snapshot.seq, 1)
    assert.equal(snapshot.manifest.entries.length, 1)
    assert.ok(elapsed < 1000, `snapshot read waited for lock: ${elapsed}ms`)
  } finally {
    if (child.exitCode === null) child.kill()
  }
  void io
})

test('WAL snapshots stay readable while another process commits skill updates', async () => {
  const { vault, root, heldRoot } = await freshVault()
  const initial = `---\nname: race\ndescription: Race skill for WAL snapshots\n---\n\n# race\n\nseed\n`
  const blob = vault.putText(initial)
  await vault.commit({ base: 0, intent: 'skill.create', changes: [{ op: 'put', path: 'skills/race/SKILL.md', blob }], summary: 'seed' }, { actor: human, origin: 'cli' })
  const urls = {
    nodeIo: pathToFileURL(join(process.cwd(), 'packages/evolution/src/platform/node-io.ts')).href,
    vault: pathToFileURL(join(process.cwd(), 'packages/evolution/src/vault/vault.ts')).href,
    codec: pathToFileURL(join(process.cwd(), 'packages/evolution/src/shared/codec.ts')).href,
  }
  const script = `
import { createNodeVaultIo } from ${JSON.stringify(urls.nodeIo)}
import { openVault } from ${JSON.stringify(urls.vault)}
import { utf8 } from ${JSON.stringify(urls.codec)}
const io = createNodeVaultIo()
const vault = await openVault({ root: process.env.WAL_ROOT, heldRoot: process.env.WAL_HELD, io })
for (let i = 0; i < 20; i += 1) {
  const base = vault.headSeq()
  const content = '---\\nname: race\\ndescription: Race skill for WAL snapshots\\n---\\n\\n# race\\n\\n' + 'writer ' + i + '\\n'
  const blob = vault.putBlob(utf8(content))
  await vault.commit({ base, intent: 'skill.update', changes: [{ op: 'put', path: 'skills/race/SKILL.md', blob }], summary: 'update ' + i }, { actor: { kind: 'human', id: 'writer' }, origin: 'cli' })
}
vault.close()
`
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(), env: { ...process.env, WAL_ROOT: root, WAL_HELD: heldRoot }, stdio: 'ignore', windowsHide: true,
  })
  let reads = 0
  let exited = false
  child.once('exit', () => { exited = true })
  try {
    while (!exited) {
      const snapshot = vault.snapshot()
      assert.ok(snapshot.seq >= 1)
      assert.equal(snapshot.manifest.entries.length, 1)
      const entry = snapshot.manifest.entries[0]!
      const bytes = vault.readBlob(entry.blob)
      assert.ok(bytes !== null)
      assert.ok(new TextDecoder().decode(bytes).includes('name: race'))
      reads += 1
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    const exitCode = await new Promise<number | null>((resolve) => {
      if (child.exitCode !== null) resolve(child.exitCode)
      else child.once('exit', (code) => resolve(code))
    })
    assert.equal(exitCode, 0)
    assert.ok(reads > 0)
    await vault.reconcile()
    assert.equal(vault.headSeq(), 21)
    assert.equal(vault.headCommit()?.intent, 'skill.update')
  } finally {
    if (child.exitCode === null) child.kill()
  }
})
