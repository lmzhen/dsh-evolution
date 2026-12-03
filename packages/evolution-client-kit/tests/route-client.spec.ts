// @tier fast
import { expect, it } from 'vitest'
import { requestJson } from '../src/generated/route-client.generated.ts'

it('T1-06: a non-2xx family envelope keeps its code/message as the server detail', async () => {
  const doFetch = async () => new Response(JSON.stringify({ ok: false, code: 'method-not-allowed', message: 'use GET' }), {
    status: 405,
    headers: { 'content-type': 'application/json' },
  })
  const answer = await requestJson(doFetch, '/api/x')
  expect(answer.ok).toBe(false)
  if (answer.ok) return
  expect(answer.failure).toMatchObject({ kind: 'server', status: 405, detail: 'method-not-allowed: use GET' })
})

it('U2-03: a 404 carrying a family envelope is a business refusal, not "not mounted"', async () => {
  const doFetch = async () => new Response(JSON.stringify({ code: 'merge-body-not-found', message: 'merge body not found' }), {
    status: 404,
    headers: { 'content-type': 'application/json' },
  })
  const answer = await requestJson(doFetch, '/api/x')
  expect(answer.ok).toBe(false)
  if (answer.ok) return
  expect(answer.failure).toMatchObject({ kind: 'refused', code: 'http-404', message: 'merge-body-not-found: merge body not found' })
})
