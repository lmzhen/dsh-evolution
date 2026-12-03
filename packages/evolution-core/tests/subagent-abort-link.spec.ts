// @tier fast
import { expect, it } from 'vitest'
import { abortLink } from '../src/subagent/run.ts'

it('C4-02: an already-aborted signal aborts the child link immediately', () => {
  const upstream = new AbortController()
  const reason = new Error('cancelled before launch')
  upstream.abort(reason)
  const link = abortLink(upstream.signal, 1_000)
  expect(link.controller.signal.aborted).toBe(true)
  expect(link.controller.signal.reason).toBe(reason)
  link.cleanup()
})

it('C4-02: a later abort still propagates to the child link', () => {
  const upstream = new AbortController()
  const link = abortLink(upstream.signal, 1_000)
  expect(link.controller.signal.aborted).toBe(false)
  upstream.abort(new Error('cancelled later'))
  expect(link.controller.signal.aborted).toBe(true)
  link.cleanup()
})
