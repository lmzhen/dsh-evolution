import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FileKernel, materializeTree, type BlobRef, type DomainCodec, type FencePort, type TxSpec } from '../src/kernel/index.ts'
import { NodeFsPort } from './support/node-fs-port.ts'

const noFence: FencePort = { run: async body => await body() }

interface Note {
  readonly text: string
  readonly blob?: BlobRef
}

const notes: DomainCodec<Note> = {
  id: 'meta',
  version: 1,
  encode: value => value,
  decode: raw => raw as Note,
  referencedBlobs: value => (value.blob === undefined ? [] : [value.blob]),
}

function spec(): TxSpec {
  return { reads: ['meta'], writes: ['meta'], idempotencyKey: 'node-op', opId: 'node-op' }
}

describe('FileKernel over NodeFsPort', () => {
  it('persists a real home and materializes a tree from committed blobs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-kernel-'))
    try {
      const root = join(dir, 'evolution')
      const kernel = new FileKernel(new NodeFsPort(), root, { fence: noFence })
      const bytes = new TextEncoder().encode('real-file-body')
      await kernel.transact(spec(), tx => {
        tx.put(notes, 'a', { text: 'one', blob: tx.blob(bytes) })
      })
      const reopened = new FileKernel(new NodeFsPort(), root, { fence: noFence })
      const snapshot = await reopened.snapshot()
      const note = snapshot.query(notes, 'a')!
      expect(note.text).toBe('one')
      expect(new TextDecoder().decode(await reopened.readBlob(note.blob!))).toBe('real-file-body')
      expect(JSON.parse(await readFile(join(root, 'head.json'), 'utf8')).commitId).toBe(snapshot.head)

      const manifest = { version: 1 as const, files: [{ path: 'SKILL.md', blob: note.blob! }] }
      await materializeTree(new NodeFsPort(), join(dir, 'materialized'), snapshot.head, manifest, ref => reopened.readBlob(ref))
      expect(new TextDecoder().decode(await readFile(join(dir, 'materialized', 'SKILL.md')))).toBe('real-file-body')
      expect(await reopened.converge()).toMatchObject({ head: { commitId: snapshot.head } })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
