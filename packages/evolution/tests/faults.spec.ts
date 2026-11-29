import { describe, expect, it } from 'vitest'
import {
  FileKernel,
  MemoryFs,
  StoreConflictError,
  type FencePort,
  type FsPort,
} from '../src/kernel/index.ts'
import type { DomainCodec } from '../src/kernel/types.ts'

interface Note { readonly text: string }
const notes: DomainCodec<Note> = {
  id: 'meta',
  version: 1,
  encode: value => value,
  decode: raw => raw as Note,
}
const spec = (op: string) => ({ reads: ['meta'] as const, writes: ['meta'] as const, opId: op, idempotencyKey: op })
const noFence: FencePort = { run: async body => await body() }

class FaultyFs implements FsPort {
  readonly inner = new MemoryFs()
  fail?: (path: string) => boolean

  async readText(path: string) { return await this.inner.readText(path) }
  async writeTextAtomic(path: string, text: string) {
    if (this.fail?.(path) === true) throw new Error(`injected fs failure: ${path}`)
    await this.inner.writeTextAtomic(path, text)
  }
  async readBytes(path: string) { return await this.inner.readBytes(path) }
  async writeBytesAtomic(path: string, bytes: Uint8Array) {
    if (this.fail?.(path) === true) throw new Error(`injected fs failure: ${path}`)
    await this.inner.writeBytesAtomic(path, bytes)
  }
  async list(path: string) { return await this.inner.list(path) }
  async remove(path: string) { await this.inner.remove(path) }
  async exists(path: string) { return await this.inner.exists(path) }
}

class SerialFence implements FencePort {
  private chain: Promise<void> = Promise.resolve()
  async run<T>(body: () => Promise<T>): Promise<T> {
    const next = this.chain.then(body, body)
    this.chain = next.then(() => undefined, () => undefined)
    return await next
  }
}

describe('FileKernel fault injection', () => {
  it('keeps the old head when the head write fails, then GC removes the orphan commit', async () => {
    const fs = new FaultyFs()
    const kernel = new FileKernel(fs, '/home', { fence: noFence })
    await kernel.transact(spec('a'), tx => { tx.put(notes, 'a', { text: 'one' }) })
    const oldHead = (await kernel.snapshot()).head
    fs.fail = path => path.endsWith('/head.json')
    await expect(kernel.transact(spec('b'), tx => { tx.put(notes, 'a', { text: 'two' }) })).rejects.toThrow(/injected fs failure/)
    fs.fail = undefined
    expect((await kernel.snapshot()).head).toBe(oldHead)
    expect((await kernel.snapshot()).query(notes, 'a')).toEqual({ text: 'one' })
    const gc = await kernel.collectGarbage(1)
    expect(gc.removedCommits).toBe(1)
    expect((await kernel.inspect()).commits).toBe(1)
    expect((await kernel.snapshot()).query(notes, 'a')).toEqual({ text: 'one' })
  })

  it('leaves no head when the commit write fails', async () => {
    const fs = new FaultyFs()
    const kernel = new FileKernel(fs, '/home', { fence: noFence })
    fs.fail = path => path.includes('/commits/')
    await expect(kernel.transact(spec('a'), tx => { tx.put(notes, 'a', { text: 'one' }) })).rejects.toThrow(/injected fs failure/)
    fs.fail = undefined
    expect((await kernel.head()).kind).toBe('not-initialized')
  })

  it('recovers the genesis head after a first-commit crash', async () => {
    const fs = new MemoryFs()
    const kernel = new FileKernel(fs, '/home', { fence: noFence })
    await kernel.transact(spec('a'), tx => { tx.put(notes, 'a', { text: 'one' }) })
    await fs.remove('/home/head.json')
    expect((await kernel.head()).kind).toBe('corrupt')
    const recovered = await kernel.bootstrap()
    expect(recovered.commitId).toBeDefined()
    expect((await kernel.snapshot()).query(notes, 'a')).toMatchObject({ text: 'one' })
  })

  it('fails closed when head is missing after multiple commits', async () => {
    const fs = new MemoryFs()
    const kernel = new FileKernel(fs, '/home', { fence: noFence })
    await kernel.transact(spec('a'), tx => { tx.put(notes, 'a', { text: 'one' }) })
    await kernel.transact(spec('b'), tx => { tx.put(notes, 'b', { text: 'two' }) })
    await fs.remove('/home/head.json')
    await expect(kernel.bootstrap()).rejects.toThrow(/head is missing/)
    await expect(kernel.collectGarbage(1)).rejects.toThrow(/head is missing/)
  })

  it('fails closed when a domain root object is tampered', async () => {
    const fs = new MemoryFs()
    const kernel = new FileKernel(fs, '/home', { fence: noFence })
    await kernel.transact(spec('a'), tx => { tx.put(notes, 'a', { text: 'one' }) })
    const commits = await fs.list('/home/commits')
    const commitText = await fs.readText(`/home/commits/${commits[0]}`)
    const commit = JSON.parse(commitText!) as { domains: { meta: string } }
    const path = `/home/objects/${commit.domains.meta}`
    const bytes = await fs.readBytes(path)
    const text = new TextDecoder().decode(bytes).replace('"one"', '"two"')
    await fs.writeBytesAtomic(path, new TextEncoder().encode(text))
    await expect(kernel.snapshot()).rejects.toThrow(/hash does not match/)
  })

  it('refuses to GC when the head commit is missing', async () => {
    const fs = new MemoryFs()
    const kernel = new FileKernel(fs, '/home', { fence: noFence })
    await kernel.transact(spec('a'), tx => { tx.put(notes, 'a', { text: 'one' }) })
    const commits = await fs.list('/home/commits')
    for (const commit of commits) await fs.remove(`/home/commits/${commit}`)
    await expect(kernel.collectGarbage(1)).rejects.toThrow(/commit chain is missing/)
  })

  it('serializes two kernels with one fence and rejects the stale writer', async () => {
    const fs = new MemoryFs()
    const fence = new SerialFence()
    const first = new FileKernel(fs, '/home', { fence })
    const second = new FileKernel(fs, '/home', { fence })
    await first.transact(spec('base'), tx => { tx.put(notes, 'a', { text: 'base' }) })
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const slow = first.transact(spec('slow'), async tx => {
      await gate
      tx.put(notes, 'a', { text: 'slow' })
    })
    await second.transact(spec('fast'), tx => { tx.put(notes, 'a', { text: 'fast' }) })
    release()
    await expect(slow).rejects.toBeInstanceOf(StoreConflictError)
    expect((await second.snapshot()).query(notes, 'a')).toEqual({ text: 'fast' })
  })
})
