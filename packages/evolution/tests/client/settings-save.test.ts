import test from 'node:test'
import assert from 'node:assert/strict'
import { resetFieldAction, saveFieldAction, type SettingsOpsCtx } from '../../src/client/workbench/settings/settings-ops.ts'
import { PARAM_CARDS, PARAM_FIELDS, invalidReason, saveOps, unsetOp, effectiveValue, isOverridden, controlText, groupCards, invalidateConfig } from '../../src/client/models/params.ts'
import { makeT } from '../../src/client/i18n/index.ts'
import { fieldHint, fieldLabel, valueLabel, groupLabel, unitLabel } from '../../src/client/i18n/param-copy.ts'

const t = makeT('zh'); const lang = 'zh' as const

test('params: 46 fields / 7 cards / 27 number 11 switch 7 select 1 text; only 4 non-live; old namespaces present; order preserved', () => {
  assert.equal(PARAM_CARDS.length, 7); assert.equal(PARAM_FIELDS.length, 46)
  assert.deepEqual(PARAM_CARDS.map((c) => c.row), ['evolution-approval', 'merge', 'skill-authoring', 'curator', 'maintenance', 'review', 'memory'])
  const by = (c: string): number => PARAM_FIELDS.filter((f) => f.control === c).length
  assert.deepEqual([by('number'), by('switch'), by('select'), by('text')], [27, 11, 7, 1])
  assert.deepEqual(PARAM_FIELDS.filter((f) => f.applies !== 'live').map((f) => f.id).sort(), ['memory.maxConsolidationFailures', 'merge.mergeRunTimeoutMinutes', 'merge.mergeSkippedTtlDays', 'skill-authoring.strictCrossSource'].sort())
  assert.deepEqual(PARAM_CARDS.map((c) => c.oldNamespaces), [['evolution-approval'], ['evolution-merge'], ['tool-skill-manage', 'evolution-skills'], ['evolution-curator'], ['evolution-commands'], ['evolution-review'], ['memory-files', 'tool-memory']])
  assert.equal(groupCards().map((g) => g.group).join(','), 'write,organize,memory')
})

test('params: saveOps clears number empties as unset; bounds and stale>=archive rule; override presence; select values', () => {
  const ttl = PARAM_FIELDS.find((f) => f.id === 'evolution-approval.pendingTtlMs')!
  assert.deepEqual(saveOps(ttl, '  '), [unsetOp(ttl)]); assert.deepEqual(saveOps(ttl, '5000'), [{ op: 'set', path: ['pendingTtlMs'], value: 5000 }])
  assert.equal(invalidReason(lang, t, ttl, '-1', undefined, undefined), t('settings.invalidNumber'))
  const stale = PARAM_FIELDS.find((f) => f.id === 'curator.staleAfterDays')!; const archive = PARAM_FIELDS.find((f) => f.id === 'curator.archiveAfterDays')!
  assert.equal(archive.atLeast, 'staleAfterDays'); assert.ok(invalidReason(lang, t, archive, '20', '30', stale) !== null); assert.equal(invalidReason(lang, t, archive, '40', '30', stale), null); assert.ok(invalidReason(lang, t, stale, '40', '30', archive) !== null)
  const confirm = PARAM_FIELDS.find((f) => f.id === 'evolution-approval.approvalConfirm')!; assert.deepEqual(confirm.values, ['auto', 'ask']); assert.ok(invalidReason(lang, t, confirm, 'bogus', undefined, undefined) !== null)
  assert.equal(effectiveValue({ value: { approvalConfirm: 'timeout' } }, confirm), 'ask'); assert.equal(effectiveValue({ base: { enabled: true } }, PARAM_FIELDS.find((f) => f.key === 'enabled')!), true)
  assert.equal(isOverridden({ user: { enabled: false } }, PARAM_FIELDS.find((f) => f.id === 'evolution-approval.enabled')!), true)
  assert.equal(controlText(true), 'true'); assert.equal(controlText(undefined), '')
  assert.deepEqual(invalidateConfig('evolution-approval'), ['params', 'approval', 'merge', 'curator', 'overview'])
  for (const f of PARAM_FIELDS) { assert.ok(fieldLabel(lang, f.copyKey) !== ''); assert.ok(fieldHint(lang, f.copyKey) !== ''); for (const v of f.values ?? []) assert.ok(valueLabel(lang, f.valueCopyKey ?? f.copyKey, v) !== '') }
  assert.ok(groupLabel(lang, PARAM_FIELDS[0]!.group) !== ''); assert.ok(unitLabel(lang, '毫秒') !== '')
})

interface Op { readonly op: string; readonly path: readonly string[]; readonly value?: unknown }
interface FakeState { revision: number; pendingRevision: number | null; user: Record<string, unknown>; busy: Set<string>; errors: Record<string, string>; drafts: Record<string, string>; notices: Record<string, string>; invalidated: Array<readonly string[]> }
interface FakeServer {
  readonly state: FakeState
  readonly mutateCalls: { value: number }
  mutate(ops: readonly Op[], expectedRevision?: number): Promise<boolean>
  fail: boolean
}
function makeServer(): FakeServer {
  const state: FakeState = { revision: 7, pendingRevision: null, user: {}, busy: new Set(), errors: {}, drafts: {}, notices: {}, invalidated: [] }
  const mutateCalls = { value: 0 }
  let queue: Promise<void> = Promise.resolve()
  const server: FakeServer = {
    state, mutateCalls, fail: false,
    mutate(ops: readonly Op[], expectedRevision?: number): Promise<boolean> {
      mutateCalls.value += 1
      const run = async (): Promise<boolean> => {
        if (server.fail) throw new Error('transport down')
        const expected = expectedRevision ?? state.pendingRevision ?? state.revision
        state.pendingRevision = expected + 1
        if (expected !== state.revision) return false
        for (const op of ops) { if (op.op === 'set') state.user[op.path[0] ?? ''] = op.value; else delete state.user[op.path[0] ?? ''] }
        state.revision = expected + 1; state.pendingRevision = null
        return true
      }
      const next = queue.then(run, run)
      queue = next.then(() => undefined, () => undefined)
      return next
    },
  }
  return server
}
function makeCtx(server: FakeServer): SettingsOpsCtx {
  const runtime = {
    configForms: { get: (row: string) => row === 'evolution-approval' ? server : undefined },
    invalidate: (tags: readonly string[]) => { server.state.invalidated.push([...tags]) },
  } as never
  return {
    runtime, t,
    busyRef: { get current() { return server.state.busy } },
    setBusy: (key, on) => { if (on) server.state.busy.add(key); else server.state.busy.delete(key) },
    setFieldError: (key, msg) => { if (msg === undefined) delete server.state.errors[key]; else server.state.errors[key] = msg },
    setDraft: (key, v) => { if (v === undefined) delete server.state.drafts[key]; else server.state.drafts[key] = v },
    setNotice: (row, msg) => { if (msg === undefined) delete server.state.notices[row]; else server.state.notices[row] = msg },
  }
}

test('settings save: no explicit expectedRevision; concurrent different-field saves both commit; per-field busy/notice/invalidate', async () => {
  const server = makeServer(); const ctx = makeCtx(server)
  const f1 = PARAM_FIELDS.find((f) => f.id === 'evolution-approval.enabled')!; const f2 = PARAM_FIELDS.find((f) => f.id === 'evolution-approval.pendingTtlMs')!
  const p1 = saveFieldAction(ctx, 'evolution-approval', f1, true); const p2 = saveFieldAction(ctx, 'evolution-approval', f2, '5000')
  assert.equal(server.state.busy.size, 2)
  const [r1, r2] = await Promise.all([p1, p2])
  assert.equal(r1, true); assert.equal(r2, true); assert.equal(server.state.revision, 9); assert.deepEqual(server.state.user, { enabled: true, pendingTtlMs: 5000 })
  assert.equal(server.state.busy.size, 0); assert.equal(server.state.notices['evolution-approval'], '已保存。'); assert.deepEqual(server.state.invalidated[0], ['params', 'approval', 'merge', 'curator', 'overview'])
})

test('settings save: explicit stale revision is why accepted!==true matters; reset uses unset only; write failure maps to generic sentence', async () => {
  const server = makeServer(); const ctx = makeCtx(server); const f = PARAM_FIELDS.find((f) => f.id === 'evolution-approval.enabled')!
  // The old buggy pattern sends expectedRevision=7 while another save already moved the pending revision to 8.
  server.state.pendingRevision = null; server.state.revision = 8
  const stale = await server.mutate(saveOps(f, 'true'), 7); assert.equal(stale, false)
  server.state.pendingRevision = null
  // reset via unsetOp path succeeds with no explicit revision and clears the override
  server.state.user.enabled = true; server.state.revision = 9
  const ok = await resetFieldAction(ctx, 'evolution-approval', f); assert.equal(ok, true); assert.equal(Object.hasOwn(server.state.user, 'enabled'), false); assert.equal(server.state.notices['evolution-approval'], '已恢复默认值。')
  server.fail = true
  const failed = await saveFieldAction(ctx, 'evolution-approval', f, 'true'); assert.equal(failed, false); assert.equal(server.state.busy.size, 0); assert.equal(server.state.errors.enabled, t('保存没有成功，请稍后重试；如果一直失败，可以刷新页面后再试。'))
  // busy guard is per entry and re-entrant calls do not start a second mutation
  server.fail = false; const callsBefore = server.mutateCalls.value
  const a = saveFieldAction(ctx, 'evolution-approval', f, 'true'); const b = saveFieldAction(ctx, 'evolution-approval', f, 'false')
  assert.equal(await b, false); assert.equal(await a, true); assert.equal(server.mutateCalls.value, callsBefore + 1)
})
