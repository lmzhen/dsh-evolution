import { describe, expect, it } from 'vitest'
import { FileStorage, MemoryFs, MemoryKernel, materializeTree, type TreeManifest } from '../src/kernel/index.ts'
import { decodeObject, encodeObject, MAX_OBJECT_BYTES, MAX_ROOT_BYTES } from '../src/kernel/object.ts'
import { sha256Hex } from '../src/kernel/canonical.ts'

describe('text object envelope', () => {
  it('round-trips raw bytes and stores a text envelope', async () => {
    const bytes = new Uint8Array([0, 255, 1, 128, 127])
    const hash = sha256Hex(bytes)
    const text = encodeObject(bytes)
    expect(text.startsWith('{"v":1,"encoding":"base64"')).toBe(true)
    expect(decodeObject(text, hash)).toEqual(bytes)
    const fs = new MemoryFs()
    await new FileStorage(fs, '/home').writeObject(hash, bytes)
    const stored = await fs.readText(`/home/objects/${hash}`)
    expect(stored).toContain('"encoding":"base64"')
    expect(stored).not.toBe(new TextDecoder().decode(bytes))
  })

  it('rejects a tampered hash, data, or size', () => {
    const bytes = new Uint8Array([1, 2, 3])
    const hash = sha256Hex(bytes)
    const parsed = JSON.parse(encodeObject(bytes)) as Record<string, unknown>
    expect(() => decodeObject(JSON.stringify({ ...parsed, sha256: '0'.repeat(64) }), hash)).toThrow(/does not match/)
    expect(() => decodeObject(JSON.stringify({ ...parsed, data: 'AAAA' }), hash)).toThrow(/does not match/)
    expect(() => decodeObject(JSON.stringify({ ...parsed, bytes: 99 }), hash)).toThrow(/size/)
  })

  it('handles empty, one-byte, and size boundaries', () => {
    const empty = new Uint8Array(0)
    expect(decodeObject(encodeObject(empty), sha256Hex(empty))).toEqual(empty)
    const one = new Uint8Array([7])
    expect(decodeObject(encodeObject(one), sha256Hex(one))).toEqual(one)
    const exact = new Uint8Array(8)
    expect(encodeObject(exact, 8)).toContain('"bytes":8')
    expect(() => encodeObject(new Uint8Array(9), 8)).toThrow(/exceeds 8 bytes/)
    expect(encodeObject(new Uint8Array(9), MAX_ROOT_BYTES)).toContain('"bytes":9')
    expect(MAX_ROOT_BYTES).toBeGreaterThan(MAX_OBJECT_BYTES)
  })

  it('rejects malformed envelopes and invalid base64', () => {
    const bytes = new Uint8Array([1, 2, 3])
    const hash = sha256Hex(bytes)
    const parsed = JSON.parse(encodeObject(bytes)) as Record<string, unknown>
    expect(() => decodeObject('not json', hash)).toThrow(/valid JSON/)
    expect(() => decodeObject('{}', hash)).toThrow(/version/)
    expect(() => decodeObject(JSON.stringify({ ...parsed, encoding: 'hex' }), hash)).toThrow(/encoding/)
    expect(() => decodeObject(JSON.stringify({ ...parsed, data: 'A===' }), hash)).toThrow(/base64/)
    expect(() => decodeObject(JSON.stringify({ ...parsed, data: 'AB==' }), hash)).toThrow(/canonical/)
  })

  it('refuses to materialize a non-UTF-8 blob', async () => {
    const kernel = new MemoryKernel()
    const ref = await kernel.transact({
      reads: [],
      writes: [],
      opId: 'blob',
      idempotencyKey: 'blob',
    }, tx => tx.blob(new Uint8Array([0xff, 0xfe])))
    const manifest: TreeManifest = { version: 1, files: [{ path: 'SKILL.md', blob: ref }] }
    await expect(materializeTree(new MemoryFs(), '/tree', 'c1', manifest, blob => kernel.readBlob(blob)))
      .rejects.toThrow(/not UTF-8/)
  })
})
