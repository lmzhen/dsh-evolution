import { describe, expect, it } from 'vitest'
import { FileStorage, MemoryFs } from '../src/kernel/index.ts'
import { decodeObject, encodeObject, MAX_OBJECT_BYTES } from '../src/kernel/object.ts'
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

  it('rejects malformed envelopes and oversized objects', () => {
    expect(() => decodeObject('not json', '0'.repeat(64))).toThrow(/valid JSON/)
    expect(() => decodeObject('{}', '0'.repeat(64))).toThrow(/version/)
    expect(() => encodeObject(new Uint8Array(MAX_OBJECT_BYTES + 1))).toThrow(/exceeds/)
  })
})
