// @tier fast
import { expect, it } from 'vitest'
import { isUnreadWrite } from '../src/skill-reads.ts'

it('C2b-04: an action outside the schema fails closed as a read-required write', () => {
  expect(isUnreadWrite({ action: 'rename', name: 'alpha' }, new Set())).toBe(true)
  expect(isUnreadWrite({ action: 'update', name: 'alpha' }, new Set())).toBe(true)
  expect(isUnreadWrite({ name: 'alpha' }, new Set())).toBe(true)
  expect(isUnreadWrite({ action: 'create', name: 'alpha' }, new Set())).toBe(false)
  expect(isUnreadWrite({ action: 'list', name: 'alpha' }, new Set())).toBe(false)
  expect(isUnreadWrite({ action: 'pin', name: 'alpha' }, new Set())).toBe(false)
  expect(isUnreadWrite({ action: 'update', name: 'alpha' }, new Set(['alpha']))).toBe(false)
})
