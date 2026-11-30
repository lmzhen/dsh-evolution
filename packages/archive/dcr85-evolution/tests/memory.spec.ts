import { describe, expect, it } from 'vitest'
import { MemoryKernel } from '../src/kernel/index.ts'
import { MemoryService } from '../src/domains/memory/index.ts'

function service(): { kernel: MemoryKernel; memory: MemoryService } {
  const kernel = new MemoryKernel()
  return { kernel, memory: new MemoryService(kernel, { now: () => 1_000, newId: () => 'm1' }) }
}

describe('MemoryService', () => {
  it('creates, reads, updates, filters and deletes a document blob', async () => {
    const { kernel, memory } = service()
    await kernel.bootstrap()
    const created = await memory.create({ title: 'Note', body: 'hello', tags: ['b', 'a', 'a'] }, { opId: 'create' })
    expect(created.tags).toEqual(['a', 'b'])
    expect(await memory.readBody('m1')).toBe('hello')
    const updated = await memory.update('m1', { body: 'world', tags: ['x'] }, { opId: 'update' })
    expect(updated.body).not.toEqual(created.body)
    expect(await memory.readBody('m1')).toBe('world')
    expect(await memory.list({ tag: 'x' })).toHaveLength(1)
    expect(await memory.list({ tag: 'a' })).toEqual([])
    await memory.delete('m1', { opId: 'delete' })
    expect(await memory.get('m1')).toBeUndefined()
    await expect(memory.readBody('m1')).rejects.toThrow(/not found/)
  })

  it('rejects empty titles and missing ids', async () => {
    const { kernel, memory } = service()
    await kernel.bootstrap()
    await expect(memory.create({ title: ' ', body: 'x' }, { opId: 'empty' })).rejects.toThrow(/title is required/)
    await expect(memory.get('../bad')).rejects.toThrow(/invalid memory id/)
  })
})
