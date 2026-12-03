// @tier fast
import { expect, it } from 'vitest'
import { parseStateDocument, serializeStateDocument, snapshotStateDocument } from '../../src/state/document.ts'

it('C5-04: one invalid row is quarantined instead of making the whole document unreadable', () => {
  const text = JSON.stringify({ version: 1, review: { bad: {} }, pending: {}, curator: null })
  const document = parseStateDocument(text)
  expect(document.review).toEqual({})
  expect(document.quarantined?.length).toBe(1)
  expect(document.quarantined?.[0]).toMatchObject({ table: 'review', key: 'bad' })
  const roundTrip = parseStateDocument(serializeStateDocument(document))
  expect(roundTrip.quarantined?.[0]?.raw).toEqual({})
  expect(snapshotStateDocument(document).quarantined?.length).toBe(1)
})

it('C5-04: structural damage still fails loud', () => {
  expect(() => parseStateDocument('{not json')).toThrow('not valid JSON')
  expect(() => parseStateDocument(JSON.stringify({ version: 2, review: {}, pending: {} }))).toThrow('unsupported store version')
  expect(() => parseStateDocument(JSON.stringify({ version: 1, review: [], pending: {} }))).toThrow('review must be an object')
})
