import { describe, expect, it } from 'vitest'
import {
  PlatformFence,
  PlatformFsPort,
  StoreUnavailableError,
  type PlatformFsLike,
  type PlatformLock,
} from '../src/kernel/index.ts'

class FakePlatformFs implements PlatformFsLike<string> {
  readonly text = new Map<string, string>()
  readonly dirs = new Set<string>()
  readonly bytes = new Map<string, Uint8Array>()

  async resolve(path: string): Promise<string> { return path }
  async readText(target: string): Promise<string> {
    const value = this.text.get(target)
    if (value === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    return value
  }
  async writeText(target: string, content: string): Promise<void> { this.text.set(target, content) }
  async listDir(target: string): Promise<ReadonlyArray<{ readonly name: string }>> {
    const prefix = target.endsWith('/') ? target : target + '/'
    const names = new Set<string>()
    for (const key of [...this.text.keys(), ...this.bytes.keys(), ...this.dirs]) {
      if (!key.startsWith(prefix)) continue
      const rest = key.slice(prefix.length)
      if (rest.length === 0) continue
      const [first] = rest.split('/')
      if (first !== undefined) names.add(first)
    }
    return [...names].map(name => ({ name }))
  }
  async deleteFile(target: string): Promise<void> {
    if (this.text.delete(target) || this.bytes.delete(target)) return
    throw Object.assign(new Error('missing'), { code: 'ENOENT' })
  }
  async readBytes(target: string): Promise<Uint8Array> {
    const value = this.bytes.get(target)
    if (value === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    return new Uint8Array(value)
  }
}

describe('PlatformFsPort', () => {
  it('maps text/list/exists/remove and treats missing as absent', async () => {
    const fs = new FakePlatformFs()
    const port = new PlatformFsPort(fs)
    expect(await port.readText('/a')).toBeUndefined()
    await port.writeTextAtomic('/a', 'one')
    expect(await port.readText('/a')).toBe('one')
    expect(await port.exists('/a')).toBe(true)
    expect(await port.list('/')).toEqual(['a'])
    await port.remove('/a')
    expect(await port.exists('/a')).toBe(false)
  })

  it('retries retryable platform write failures', async () => {
    const fs = new FakePlatformFs()
    let attempts = 0
    const original = fs.writeText.bind(fs)
    fs.writeText = async (target, content) => {
      attempts += 1
      if (attempts === 1) throw Object.assign(new Error('locked'), { code: 'EPERM' })
      await original(target, content)
    }
    const port = new PlatformFsPort(fs)
    await port.writeTextAtomic('/a', 'one')
    expect(attempts).toBe(2)
    expect(await port.readText('/a')).toBe('one')
  })

  it('retries a transient missing read before returning absent', async () => {
    const fs = new FakePlatformFs()
    await fs.writeText('/a', 'one')
    let attempts = 0
    const original = fs.readText.bind(fs)
    fs.readText = async (target) => {
      attempts += 1
      if (attempts <= 2) throw Object.assign(new Error('transient'), { code: 'ENOENT' })
      return await original(target)
    }
    const port = new PlatformFsPort(fs)
    expect(await port.readText('/a')).toBe('one')
    expect(attempts).toBe(3)
  })

  it('fails loud when the platform has no binary write', async () => {
    const port = new PlatformFsPort(new FakePlatformFs())
    await expect(port.writeBytesAtomic('/object', new Uint8Array([1, 2, 3]))).rejects.toBeInstanceOf(StoreUnavailableError)
    await expect(port.writeBytesAtomic('/object', new Uint8Array([1]))).rejects.toThrow(/P-ADR-02/)
  })

  it('uses the optional binary write when the platform provides it', async () => {
    const fs = new FakePlatformFs()
    const withBytes = Object.assign(fs, {
      writeBytes: async (target: string, bytes: Uint8Array) => { fs.bytes.set(target, new Uint8Array(bytes)) },
    })
    const port = new PlatformFsPort(withBytes)
    await port.writeBytesAtomic('/objects/x', new Uint8Array([7, 8]))
    expect(await port.readBytes('/objects/x')).toEqual(new Uint8Array([7, 8]))
  })
})

describe('PlatformFence', () => {
  it('passes the configured wait budget through the platform lock', async () => {
    const calls: Array<{ path: string; waitMs?: number }> = []
    const lock: PlatformLock = async (path, body, options) => {
      calls.push({ path, ...(options?.waitMs === undefined ? {} : { waitMs: options.waitMs }) })
      return await body()
    }
    const fence = new PlatformFence(lock, '/home/.authority/home.lock', 5_000)
    expect(await fence.run(async () => 'ok')).toBe('ok')
    expect(calls).toEqual([{ path: '/home/.authority/home.lock', waitMs: 5_000 }])
  })
})
