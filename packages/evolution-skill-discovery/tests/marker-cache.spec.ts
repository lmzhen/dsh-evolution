// @tier fast
/** S1-01: marker facts are cached by root-name stamp + tree epoch, not re-listed per read. */
import { expect, it, vi } from 'vitest'
import { PlatformSource } from '../src/main-entry.ts'

it('reuses marker facts until the root names or tree epoch change', async () => {
  let epoch = 0
  let names = ['alpha']
  const list = vi.fn(async () => [{ name: 'alpha', managed: true, protectedBy: null, protectionUnknown: false }])
  const library = {
    treeNames: async () => names,
    treeEpoch: () => epoch,
    list,
  }
  const source = new PlatformSource({} as never, library as never)
  const first = await source.markerFacts()
  const second = await source.markerFacts()
  expect(second).toBe(first)
  expect(list).toHaveBeenCalledTimes(1)

  epoch = 1
  await source.markerFacts()
  expect(list).toHaveBeenCalledTimes(2)

  names = ['alpha', 'beta']
  await source.markerFacts()
  expect(list).toHaveBeenCalledTimes(3)
})
