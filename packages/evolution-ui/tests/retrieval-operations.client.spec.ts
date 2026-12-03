// @tier fast
import { expect, it } from 'vitest'
import { createRetrievalOperations } from '../src/panels/settings/retrieval-operations.ts'

it('U1-04: the retrieval operations bind the credential seat lazily', async () => {
  const seam: { get?(name: string): unknown } = {}
  const operations = createRetrievalOperations(seam, () => 'unavailable')
  expect(operations.available).toBe(false)

  seam.get = (name: string) => name === 'remote.credentials' ? {
    describe: async () => ({ ok: true, value: { ref: { configured: true, writable: true } } }),
    set: async () => ({ ok: true }),
    unset: async () => ({ ok: true }),
  } : undefined

  expect(operations.available).toBe(true)
  const answer = await operations.describe(['ref'])
  expect(answer).toEqual({ ok: true, value: { ref: { configured: true, writable: true } } })
})
