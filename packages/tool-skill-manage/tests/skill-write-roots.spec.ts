// @tier fast
import { expect, it } from 'vitest'
import { skillWriteRoots } from '../src/index.ts'

it('T1-04: extract lists both the source name and its owner as write roots', () => {
  expect(skillWriteRoots('extract', { name: 'source', extract: [{ to_skill: 'owner' }, { to_skill: 'owner' }] })).toEqual(['source', 'owner'])
  expect(skillWriteRoots('patch', { name: 'alpha' })).toEqual(['alpha'])
  expect(skillWriteRoots('list', {})).toEqual([])
})
