import { describe, expect, it } from 'vitest'
import {
  FileKernel,
  MemoryFs,
  MemoryKernel,
  StoreConflictError,
  StoreCorruptError,
  StoreNotInitializedError,
  materializeTree,
  normalizeTreePath,
  treeIsMaterialized,
  type BlobRef,
  type DomainCodec,
  type FaultPoint,
  type FencePort,
  type TreeManifest,
  type TxSpec,
} from '../src/kernel/index.ts'

const noFence: FencePort = { run: async body => await body() }

interface Note {
  readonly text: string
  readonly blob?: BlobRef
}

const notes: DomainCodec<Note> = {
  id: 'skills',
  version: 1,
  encode: value => value,
  decode: raw => raw as Note,
  referencedBlobs: value => (value.blob === undefined ? [] : [value.blob]),
}

const keys: DomainCodec<string[]> = {
  id: 'usage',
  version: 1,
  encode: value => value,
  decode: raw => raw as string[],
}

function spec(overrides: Partial<TxSpec> = {}): TxSpec {
  return {
    reads: ['skills'],
    writes: ['skills'],
    idempotencyKey: 'op-1',
    opId: 'op-1',
    ...overrides,
  }
}

function kernelWithFault(point: FaultPoint): { kernel: MemoryKernel; fault: { current: FaultPoint | undefined } } {
  const fault: { current: FaultPoint | undefined } = { current: undefined }
  const kernel = new MemoryKernel({
    hooks: {
      onFault: at => {
        if (at === fault.current) throw new Error(`injected crash at ${at}`)
      },
    },
  })
  return { kernel, fault }
}

describe('MemoryKernel', () => {
  it('commits and reads a domain', async () => {
    const kernel = new MemoryKernel()
    await kernel.transact(spec(), tx => {
      tx.put(notes, 'a', { text: 'hello' })
    })
    const snapshot = (await kernel.snapshot())
    expect(snapshot.query(notes, 'a')).toEqual({ text: 'hello' })
    expect(snapshot.keys(notes)).toEqual(['a'])
    expect((await kernel.head()).kind).toBe('ok')
  })

  it('reports not-initialized before the first commit', async () => {
    const kernel = new MemoryKernel()
    expect(await kernel.head()).toEqual({ kind: 'not-initialized' })
    await expect(kernel.snapshot()).rejects.toBeInstanceOf(StoreNotInitializedError)
  })

  it('rejects an expected-head mismatch without changing data', async () => {
    const kernel = new MemoryKernel()
    await kernel.transact(spec({ idempotencyKey: 'a', opId: 'a' }), tx => {
      tx.put(notes, 'a', { text: 'one' })
    })
    const head = (await kernel.snapshot()).head
    await expect(kernel.transact(spec({ expectedHead: '0'.repeat(64) as never, idempotencyKey: 'b', opId: 'b' }), tx => {
      tx.put(notes, 'a', { text: 'two' })
    })).rejects.toBeInstanceOf(StoreConflictError)
    expect((await kernel.snapshot()).query(notes, 'a')).toEqual({ text: 'one' })
    expect((await kernel.snapshot()).head).toBe(head)
  })

  it('returns the same result for an idempotent retry', async () => {
    const kernel = new MemoryKernel()
    const first = await kernel.transact(spec(), tx => {
      tx.put(notes, 'a', { text: 'one' })
      return 'ok'
    })
    const second = await kernel.transact(spec(), tx => {
      tx.put(notes, 'a', { text: 'two' })
      return 'different'
    })
    expect(first).toBe('ok')
    expect(second).toBe('ok')
    expect((await kernel.snapshot()).query(notes, 'a')).toEqual({ text: 'one' })
  })

  it('does not publish a transaction whose mutator throws', async () => {
    const kernel = new MemoryKernel()
    await kernel.transact(spec({ idempotencyKey: 'a', opId: 'a' }), tx => {
      tx.put(notes, 'a', { text: 'one' })
    })
    const head = (await kernel.snapshot()).head
    await expect(kernel.transact(spec({ idempotencyKey: 'b', opId: 'b' }), tx => {
      tx.put(notes, 'a', { text: 'two' })
      throw new Error('rejected')
    })).rejects.toThrow('rejected')
    expect((await kernel.snapshot()).head).toBe(head)
    expect((await kernel.snapshot()).query(notes, 'a')).toEqual({ text: 'one' })
  })

  it('leaves the old head visible when crash is injected before head publication', async () => {
    const { kernel, fault } = kernelWithFault('before-head')
    await kernel.transact(spec({ idempotencyKey: 'a', opId: 'a' }), tx => {
      tx.put(notes, 'a', { text: 'one' })
    })
    const oldHead = (await kernel.snapshot()).head
    fault.current = 'before-head'
    await expect(kernel.transact(spec({ idempotencyKey: 'b', opId: 'b' }), tx => {
      tx.put(notes, 'a', { text: 'two' })
    })).rejects.toThrow('injected crash')
    expect((await kernel.snapshot()).head).toBe(oldHead)
    expect((await kernel.snapshot()).query(notes, 'a')).toEqual({ text: 'one' })
    // The abandoned commit/objects are garbage, not visible state.
    expect((await kernel.inspect()).commits).toBeGreaterThan(1)
  })

  it('makes the new state visible when crash is injected after head publication', async () => {
    const { kernel, fault } = kernelWithFault('after-head')
    await kernel.transact(spec({ idempotencyKey: 'a', opId: 'a' }), tx => {
      tx.put(notes, 'a', { text: 'one' })
    })
    fault.current = 'after-head'
    await expect(kernel.transact(spec({ idempotencyKey: 'b', opId: 'b' }), tx => {
      tx.put(notes, 'a', { text: 'two' })
    })).rejects.toThrow('injected crash')
    expect((await kernel.snapshot()).query(notes, 'a')).toEqual({ text: 'two' })
  })

  it('keeps referenced blobs and removes unreachable generations on GC', async () => {
    const kernel = new MemoryKernel()
    const firstBlob = new TextEncoder().encode('first')
    await kernel.transact(spec({ idempotencyKey: 'a', opId: 'a' }), tx => {
      tx.put(notes, 'a', { text: 'one', blob: tx.blob(firstBlob) })
    })
    const secondBlob = new TextEncoder().encode('second')
    await kernel.transact(spec({ idempotencyKey: 'b', opId: 'b' }), tx => {
      tx.put(notes, 'a', { text: 'two', blob: tx.blob(secondBlob) })
    })
    const second = (await kernel.snapshot()).query(notes, 'a')
    expect(second?.blob).toBeDefined()
    expect(new TextDecoder().decode(await (await kernel.snapshot()).blob(second!.blob!))).toBe('second')
    const before = (await kernel.inspect())
    const gc = await kernel.collectGarbage(1)
    expect(gc.removedCommits).toBe(1)
    expect(gc.removedObjects).toBeGreaterThanOrEqual(2)
    expect((await kernel.inspect()).objects).toBeLessThan(before.objects)
    expect(new TextDecoder().decode(await (await kernel.snapshot()).blob(second!.blob!))).toBe('second')
  })

  it('returns immutable snapshots', async () => {
    const kernel = new MemoryKernel()
    await kernel.transact(spec(), tx => {
      tx.put(notes, 'a', { text: 'one' })
    })
    const value = (await kernel.snapshot()).query(notes, 'a') as Note
    expect(Object.isFrozen(value)).toBe(true)
    expect(() => { (value as { text: string }).text = 'mutated' }).toThrow()
    expect((await kernel.snapshot()).query(notes, 'a')).toEqual({ text: 'one' })
  })

  it('does not lose a concurrent commit when a transaction awaits', async () => {
    const kernel = new MemoryKernel()
    await kernel.transact(spec({ idempotencyKey: 'base', opId: 'base' }), tx => {
      tx.put(notes, 'a', { text: 'base' })
    })
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const slow = kernel.transact(spec({ idempotencyKey: 'slow', opId: 'slow' }), async tx => {
      await gate
      tx.put(notes, 'a', { text: 'slow' })
      return 'slow'
    })
    await kernel.transact(spec({ idempotencyKey: 'fast', opId: 'fast' }), tx => {
      tx.put(notes, 'b', { text: 'fast' })
    })
    release()
    await expect(slow).rejects.toBeInstanceOf(StoreConflictError)
    expect((await kernel.snapshot()).query(notes, 'b')).toEqual({ text: 'fast' })
    expect((await kernel.snapshot()).query(notes, 'a')).toEqual({ text: 'base' })
  })

  it('carries unchanged domains forward across commits', async () => {
    const kernel = new MemoryKernel()
    await kernel.transact(spec({ idempotencyKey: 'a', opId: 'a' }), tx => {
      tx.put(notes, 'a', { text: 'one' })
    })
    await kernel.transact(spec({
      reads: ['usage'],
      writes: ['usage'],
      idempotencyKey: 'b',
      opId: 'b',
    }), tx => {
      tx.put(keys, 'x', ['a'])
    })
    const snapshot = await kernel.snapshot()
    expect(snapshot.query(notes, 'a')).toEqual({ text: 'one' })
    expect(snapshot.query(keys, 'x')).toEqual(['a'])
  })

  it('dedupes a retry from the durable commit after an after-head failure', async () => {
    const { kernel, fault } = kernelWithFault('after-head')
    fault.current = 'after-head'
    await expect(kernel.transact(spec({ idempotencyKey: 'durable', opId: 'durable' }), tx => {
      tx.put(notes, 'a', { text: 'one' })
      return 'done'
    })).rejects.toThrow('injected crash')
    fault.current = undefined
    const commitsAfterFailure = (await kernel.inspect()).commits
    expect(await kernel.transact(spec({ idempotencyKey: 'durable', opId: 'durable' }), () => 'second')).toBe('done')
    expect((await kernel.inspect()).commits).toBe(commitsAfterFailure)
  })

  it('rejects an unsafe blob reference before touching storage', async () => {
    const kernel = new MemoryKernel()
    await expect(kernel.readBlob({ sha256: '../outside', bytes: 1 })).rejects.toBeInstanceOf(StoreCorruptError)
  })

  it('does not publish an in-flight transaction after close', async () => {
    const kernel = new MemoryKernel()
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const inFlight = kernel.transact(spec(), async tx => {
      await gate
      tx.put(notes, 'a', { text: 'late' })
    })
    await kernel.close()
    release()
    await expect(inFlight).rejects.toThrow(/closed/)
  })

  it('keeps in-flight objects when GC starts during commit', async () => {
    let kernel: MemoryKernel
    let started = false
    kernel = new MemoryKernel({
      hooks: {
        onFault: point => {
          if (point === 'after-objects' && !started) {
            started = true
            void kernel.collectGarbage(1)
          }
        },
      },
    })
    await kernel.transact(spec(), tx => { tx.put(notes, 'a', { text: 'one' }) })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect((await kernel.snapshot()).query(notes, 'a')).toMatchObject({ text: 'one' })
  })

  it('rejects blob reads after close', async () => {
    const kernel = new MemoryKernel()
    const ref = await kernel.transact(spec(), tx => tx.blob(new Uint8Array([1, 2, 3])))
    await kernel.close()
    await expect(kernel.readBlob(ref)).rejects.toThrow(/closed/)
  })

  it('rejects writes to an undeclared domain and requires reads for writes', async () => {
    const kernel = new MemoryKernel()
    await expect(kernel.transact(spec({ reads: [], writes: ['meta'] }), tx => {
      tx.put(notes, 'a', { text: 'one' })
    })).rejects.toThrow(/must also be declared in reads/)
    await expect(kernel.transact(spec({ reads: ['meta'], writes: ['meta'] }), tx => {
      tx.put(keys, 'x', ['a'])
    })).rejects.toThrow(/not declared for write/)
  })
})

describe('FileKernel', () => {
  it('persists commits and reloads from the same FsPort', async () => {
    const fs = new MemoryFs()
    const first = new FileKernel(fs, '/home/evolution', { fence: noFence })
    await first.transact(spec(), tx => {
      tx.put(notes, 'a', { text: 'persisted' })
    })
    const reopened = new FileKernel(fs, '/home/evolution', { fence: noFence })
    const snapshot = await reopened.snapshot()
    expect(snapshot.query(notes, 'a')).toEqual({ text: 'persisted' })
    expect(await fs.exists('/home/evolution/head.json')).toBe(true)
    expect((await fs.list('/home/evolution/commits')).length).toBe(1)
    expect((await fs.list('/home/evolution/objects')).length).toBeGreaterThan(0)
  })

  it('fails closed when the head commit object is missing', async () => {
    const fs = new MemoryFs()
    const kernel = new FileKernel(fs, '/home/evolution', { fence: noFence })
    await kernel.transact(spec(), tx => {
      tx.put(notes, 'a', { text: 'one' })
    })
    const commits = await fs.list('/home/evolution/commits')
    for (const commit of commits) await fs.remove(`/home/evolution/commits/${commit}`)
    expect((await kernel.head()).kind).toBe('corrupt')
    await expect(kernel.snapshot()).rejects.toBeInstanceOf(StoreCorruptError)
  })

  it('collects file garbage across generations', async () => {
    const fs = new MemoryFs()
    const kernel = new FileKernel(fs, '/home/evolution', { fence: noFence })
    await kernel.transact(spec({ idempotencyKey: 'a', opId: 'a' }), tx => {
      tx.put(notes, 'a', { text: 'one' })
    })
    await kernel.transact(spec({ idempotencyKey: 'b', opId: 'b' }), tx => {
      tx.put(notes, 'a', { text: 'two' })
    })
    const before = await kernel.inspect()
    const gc = await kernel.collectGarbage(1)
    expect(gc.removedCommits).toBe(1)
    expect((await kernel.inspect()).commits).toBe(1)
    expect((await kernel.inspect()).objects).toBeLessThan(before.objects)
    expect((await kernel.snapshot()).query(notes, 'a')).toEqual({ text: 'two' })
  })

  it('converges a healthy head and fails closed on a missing head commit', async () => {
    const fs = new MemoryFs()
    const kernel = new FileKernel(fs, '/home/evolution', { fence: noFence })
    await kernel.transact(spec(), tx => {
      tx.put(notes, 'a', { text: 'one' })
    })
    const report = await kernel.converge()
    expect(report.domainObjects).toBeGreaterThanOrEqual(1)
    expect(report.head.commitId).toBe((await kernel.snapshot()).head)
    const commits = await fs.list('/home/evolution/commits')
    for (const commit of commits) await fs.remove(`/home/evolution/commits/${commit}`)
    await expect(kernel.converge()).rejects.toBeInstanceOf(StoreCorruptError)
  })
})

describe('tree materialization', () => {
  it('writes manifest files atomically, removes stale files, and marks the commit', async () => {
    const fs = new MemoryFs()
    const kernel = new FileKernel(fs, '/home/evolution', { fence: noFence })
    const bytes = new TextEncoder().encode('tree-body')
    await kernel.transact(spec(), tx => {
      tx.put(notes, 'tree', { text: 'tree', blob: tx.blob(bytes) })
    })
    const snapshot = await kernel.snapshot()
    const note = snapshot.query(notes, 'tree')!
    const manifest: TreeManifest = {
      version: 1,
      files: [
        { path: 'SKILL.md', blob: note.blob! },
        { path: 'nested/body.txt', blob: note.blob! },
      ],
    }
    const marker = await materializeTree(fs, '/materialized', snapshot.head, manifest, ref => kernel.readBlob(ref))
    expect(marker.commitId).toBe(snapshot.head)
    expect(await fs.exists('/materialized/SKILL.md')).toBe(true)
    expect(await fs.exists('/materialized/nested/body.txt')).toBe(true)
    expect(new TextDecoder().decode(await fs.readBytes('/materialized/SKILL.md'))).toBe('tree-body')
    expect(await treeIsMaterialized(fs, '/materialized', snapshot.head, manifest)).toBe(true)

    await fs.writeTextAtomic('/materialized/stale.txt', 'old')
    const smaller: TreeManifest = { version: 1, files: [{ path: 'SKILL.md', blob: note.blob! }] }
    const second = await materializeTree(fs, '/materialized', snapshot.head, smaller, ref => kernel.readBlob(ref))
    expect(second.manifestHash).not.toBe(marker.manifestHash)
    expect(await fs.exists('/materialized/stale.txt')).toBe(false)
    expect(await fs.exists('/materialized/nested/body.txt')).toBe(false)
    expect(await treeIsMaterialized(fs, '/materialized', snapshot.head, smaller)).toBe(true)
    expect(await treeIsMaterialized(fs, '/materialized', snapshot.head, manifest)).toBe(false)
  })

  it('rejects traversal and absolute tree paths', () => {
    expect(() => normalizeTreePath('../escape')).toThrow()
    expect(() => normalizeTreePath('/absolute')).toThrow()
    expect(() => normalizeTreePath('C:/drive')).toThrow()
    expect(() => normalizeTreePath('a/../../b')).toThrow()
  })
})
