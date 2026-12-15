import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { createPlatformLockPort, lockPathFor } from '../../src/platform/lock.ts'
import { LockContentionError, LockReleaseError } from '../../src/kernel/lock.ts'
import { HomeKernel } from '../../src/kernel/home.ts'
import { resolveHomePaths } from '../../src/shared/paths.ts'

function tempAnchor(prefix: string): { base: string; anchor: string } {
  const root = join(tmpdir(), 'evolution-lock-tests')
  mkdirSync(root, { recursive: true })
  const base = mkdtempSync(join(root, `${prefix}-`))
  return { base, anchor: join(base, 'home') }
}

test('platform lock: real withFileLock serializes, maps timeout to HOME_BUSY and leaves no lock residue', async () => {
  const { base, anchor } = tempAnchor('serialize')
  try {
    const port = createPlatformLockPort()
    assert.equal(await port.withLock(anchor, { waitMs: 1000 }, async () => 'ok'), 'ok')
    assert.equal(existsSync(lockPathFor(anchor)), false)
    let release!: () => void
    const first = port.withLock(anchor, { waitMs: 1000 }, () => new Promise<string>((resolve) => {
      release = () => resolve('first')
    }))
    await new Promise((r) => setTimeout(r, 50))
    await assert.rejects(
      () => port.withLock(anchor, { waitMs: 100 }, async () => 'second'),
      (e: { code?: string }) => e instanceof LockContentionError && e.code === 'HOME_BUSY',
    )
    release()
    assert.equal(await first, 'first')
    assert.equal(existsSync(lockPathFor(anchor)), false)
  } finally {
    try { rmSync(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }) } catch { /* Windows may briefly hold the dir handle */ }
  }
})

test('platform lock: own-PID residual is repaired; other/malformed/absent are never removed', async () => {
  const { base, anchor } = tempAnchor('repair')
  try {
    const port = createPlatformLockPort()
    assert.equal(await port.tryRepairOwnStaleLock(anchor), 'absent')
    writeFileSync(lockPathFor(anchor), `${process.pid}\n`)
    assert.equal(await port.tryRepairOwnStaleLock(anchor), 'repaired')
    assert.equal(existsSync(lockPathFor(anchor)), false)
    writeFileSync(lockPathFor(anchor), '999999\n')
    assert.equal(await port.tryRepairOwnStaleLock(anchor), 'unsafe')
    assert.equal(existsSync(lockPathFor(anchor)), true)
    writeFileSync(lockPathFor(anchor), 'garbage')
    assert.equal(await port.tryRepairOwnStaleLock(anchor), 'unsafe')
    assert.equal(existsSync(lockPathFor(anchor)), true)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('platform lock: release failure after fn returns is LockReleaseError; operation error stays primary', async () => {
  const { base, anchor } = tempAnchor('release')
  try {
    const failingRelease = createPlatformLockPort({
      withFileLockImpl: (async (_anchor: unknown, fn: unknown) => {
        await (fn as () => Promise<unknown>)()
        const e = Object.assign(new Error('rm-failed'), { code: 'EPERM' })
        throw e
      }) as never,
    })
    await assert.rejects(
      () => failingRelease.withLock(anchor, {}, async () => 'done'),
      (e: { code?: string }) => e instanceof LockReleaseError && e.code === 'LOCK_RELEASE_FAILED',
    )
    const masked = createPlatformLockPort({
      withFileLockImpl: (async (_anchor: unknown, fn: unknown) => {
        try {
          await (fn as () => Promise<unknown>)()
        } catch (e) {
          throw new Error(`masked:${(e as Error).message}`)
        }
        throw Object.assign(new Error('rm-failed'), { code: 'EPERM' })
      }) as never,
    })
    await assert.rejects(
      () => masked.withLock(anchor, {}, async () => { throw new Error('op-boom') }),
      /op-boom/,
    )
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})

test('platform lock: HomeKernel.open repairs own-PID stale lock once; other-PID residual stays HOME_BUSY', async () => {
  const root = join(tmpdir(), 'evolution-lock-tests')
  mkdirSync(root, { recursive: true })
  const base = mkdtempSync(join(root, 'home-repair-'))
  try {
    const dshHome = join(base, 'dsh')
    mkdirSync(dshHome, { recursive: true })
    const paths = resolveHomePaths({ dshHome })
    mkdirSync(paths.homeDir, { recursive: true })
    const lockFile = lockPathFor(paths.lockAnchor)
    writeFileSync(lockFile, `${process.pid}\n`)
    const home = new HomeKernel({ paths, lock: createPlatformLockPort(), defaultLockWaitMs: 500 })
    await home.open()
    assert.equal(home.isOpen, true)
    assert.equal(existsSync(lockFile), false)
    await home.close()
    // A live other PID's lock is never repaired by this process (dead-PID takeover is withFileLock's own job).
    const otherPid = process.ppid
    writeFileSync(lockFile, `${otherPid}\n`)
    const home2 = new HomeKernel({ paths, lock: createPlatformLockPort(), defaultLockWaitMs: 300 })
    await assert.rejects(() => home2.open(), (e: { code?: string; params?: Record<string, unknown> }) => e.code === 'HOME_BUSY' && e.params?.repair === 'unsafe')
    assert.equal(existsSync(lockFile), true)
    assert.equal(readFileSync(lockFile, 'utf8'), `${otherPid}\n`)
  } finally {
    try { rmSync(lockFile, { force: true }) } catch { /* ignore */ }
    try { rmSync(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }) } catch { /* Windows may briefly hold the dir handle */ }
  }
})

test('platform lock: cross-process hold blocks HomeKernel.open with HOME_BUSY, then opens after the child exits', async () => {
  const root = join(tmpdir(), 'evolution-lock-tests')
  mkdirSync(root, { recursive: true })
  const base = mkdtempSync(join(root, 'multiproc-'))
  try {
    const dshHome = join(base, 'dsh')
    mkdirSync(dshHome, { recursive: true })
    const paths = resolveHomePaths({ dshHome })
    mkdirSync(paths.homeDir, { recursive: true })
    const resolved = createRequire(import.meta.url).resolve('@deepseek-ai/dsh-atomic-write')
    const moduleUrl = pathToFileURL(resolved).href
    const script = `import { withFileLock } from ${JSON.stringify(moduleUrl)}; await withFileLock(${JSON.stringify(paths.lockAnchor)}, async () => { console.log('HELD'); await new Promise((r) => setTimeout(r, 900)); }, { waitMs: 3000 });`
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('child did not acquire lock in time')), 8000)
      child.stdout.on('data', (d: Buffer) => {
        out += d.toString()
        if (out.includes('HELD')) { clearTimeout(timer); resolve() }
      })
      child.on('error', reject)
      child.on('exit', (code) => { if (!out.includes('HELD')) { clearTimeout(timer); reject(new Error(`child exited before HELD: ${code}`)) } })
    })
    const busy = new HomeKernel({ paths, lock: createPlatformLockPort(), defaultLockWaitMs: 200 })
    await assert.rejects(() => busy.open(), (e: { code?: string }) => e.code === 'HOME_BUSY')
    await new Promise<void>((resolve) => child.on('exit', () => resolve()))
    assert.equal(existsSync(lockPathFor(paths.lockAnchor)), false)
    const home = new HomeKernel({ paths, lock: createPlatformLockPort(), defaultLockWaitMs: 3000 })
    await home.open()
    assert.equal(home.isOpen, true)
    await home.close()
  } finally {
    try { rmSync(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }) } catch { /* ignore */ }
  }
})
