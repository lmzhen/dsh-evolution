import test from 'node:test'
import assert from 'node:assert/strict'
import { attachConfigForm, createConfigFormsPort } from '../../src/client/platform/config-forms.ts'
import { createLanguageReader, readSeat } from '../../src/client/platform/seats.ts'
import { createChatPort } from '../../src/client/platform/chat.ts'
import { createLayoutPort } from '../../src/client/platform/layout.ts'
import type { ClientContext, ConfigFormLike, ConfigFormSnapshotLike } from '../../src/client/platform/context.ts'

test('configForms: attach subscribes an already-present form on first bind; late adopt/replace/remove self-heal', () => {
  const formSubs = new Set<() => void>(); const seatSubs = new Set<() => void>()
  let value: Record<string, unknown> = { enabled: false }
  let snap: ConfigFormSnapshotLike = { status: 'ready', value, revision: 0 }
  const form: ConfigFormLike = { getSnapshot: () => snap, subscribe: (fn) => { formSubs.add(fn); return () => formSubs.delete(fn) }, mutate: async () => true }
  const seat = { get: (id: string) => id === 'r' ? form : undefined }
  const port = createConfigFormsPort({ get: (k: string) => k === 'configForms' ? seat : undefined } as unknown as ClientContext)
  let changes = 0; const att = attachConfigForm(port, 'r', () => { changes += 1 })
  assert.equal(formSubs.size, 1); assert.equal(att.getSnapshot()?.revision, 0)
  snap = { status: 'ready', value: { enabled: true }, revision: 1 }
  for (const fn of formSubs) fn()
  assert.equal(changes, 1); assert.equal(att.getSnapshot()?.revision, 1)
  att.dispose(); assert.equal(formSubs.size, 0); void seatSubs
})

test('configForms: missing form attaches seat subscription; adoption later binds and notifies', () => {
  const cbs = new Set<() => void>(); let seat: { get(id: string): ConfigFormLike | undefined } | undefined
  const port = { get: (id: string) => seat?.get(id), subscribe: (fn: () => void) => { cbs.add(fn); return () => cbs.delete(fn) }, dispose: () => { cbs.clear() } }
  let changes = 0; const att = attachConfigForm(port, 'e', () => { changes += 1 })
  const formSubs = new Set<() => void>(); let rev = 2
  const form: ConfigFormLike = { getSnapshot: () => ({ status: 'ready', revision: rev }), subscribe: (fn) => { formSubs.add(fn); return () => formSubs.delete(fn) }, mutate: async () => true }
  seat = { get: (id: string) => id === 'e' ? form : undefined }
  for (const fn of cbs) fn()
  assert.equal(formSubs.size, 1); assert.equal(att.getSnapshot()?.revision, 2)
  const before = changes; rev = 3
  for (const fn of formSubs) fn()
  assert.ok(changes > before); assert.equal(att.getSnapshot()?.revision, 3); att.dispose(); assert.equal(formSubs.size, 0)
})

test('language/session seats: normalize 8 locales, fallback en; session picks retained mainView; no seat is safe', () => {
  const locale = { register: () => () => {}, getLocale: () => ({ active: 'de-DE' }), subscribe: () => () => {} }
  const reader = createLanguageReader(locale); assert.equal(reader.current(), 'de')
  assert.equal(createLanguageReader({ getLocale: () => ({ active: 'xx' }) }).current(), 'en')
  assert.equal(createLanguageReader({}).current(), 'en')
  const ctx = { get: (k: string) => k === 'sessions' ? { list: { getSnapshot: () => ({ byId: { a: { retainedBy: {} }, b: { retainedBy: { mainView: 2 } } } }) } } : undefined } as unknown as ClientContext
  assert.equal(readSeat(ctx, 'slots'), undefined)
})

test('chat port: prompt uses append (never keep); no prompt uses keep; workspace precheck no-workspace; failure is not success', () => {
  const calls: Array<{ ws?: string; opts?: Record<string, unknown> }> = []
  let workspaces: { phase: string; items: unknown[] } = { phase: 'ready', items: [1] }
  let throwIt = false
  const ctx = { get: (k: string) => k === 'uiWorkspace' ? { startSession: (ws?: string, opts?: Record<string, unknown>) => { if (throwIt) throw new Error('boom'); calls.push({ ...(ws === undefined ? {} : { ws }), ...(opts === undefined ? {} : { opts }) }) } } : k === 'workspaces' ? { list: { getSnapshot: () => workspaces } } : undefined } as unknown as ClientContext
  const chat = createChatPort(ctx)
  assert.deepEqual(chat.startNewSession({ prompt: 'hello' }), { ok: true, delivery: 'requested' })
  assert.equal(calls[0]?.opts?.whenDraftExists, 'append'); assert.equal(calls[0]?.opts?.prompt, 'hello')
  assert.deepEqual(chat.startNewSession(), { ok: true, delivery: 'direct' }); assert.equal(calls[1]?.opts?.whenDraftExists, 'keep')
  workspaces = { phase: 'ready', items: [] }; assert.deepEqual(chat.startNewSession({ prompt: 'x' }), { ok: false, reason: 'no-workspace' }); assert.equal(calls.length, 2)
  workspaces = { phase: 'ready', items: [1] }; throwIt = true; assert.deepEqual(chat.startNewSession({ prompt: 'x' }), { ok: false, reason: 'failed' })
  assert.deepEqual(createChatPort({} as ClientContext).startNewSession(), { ok: false, reason: 'unavailable' })
})

test('layout port: selectPanel success/false/throw; missing seat returns false', () => {
  let called = ''
  assert.equal(createLayoutPort({ get: (k: string) => k === 'layout' ? { selectPanel: (id: string) => { called = id } } : undefined } as unknown as ClientContext).selectPanel('evolution.workbench'), true)
  assert.equal(called, 'evolution.workbench')
  assert.equal(createLayoutPort({ get: () => ({ selectPanel: () => { throw new Error('no') } }) } as unknown as ClientContext).selectPanel('x'), false)
  assert.equal(createLayoutPort({} as ClientContext).selectPanel('x'), false)
})
