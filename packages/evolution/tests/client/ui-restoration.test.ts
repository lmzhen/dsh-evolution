/**
 * Restoration regressions: truthful notices use plain localized copy (no protocol tokens or
 * misleading success), and partial/failed work is not announced as a total failure.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { makeT } from '../../src/client/i18n/index.ts'
import type { ViewFace } from '../../src/client/context.ts'
import { curatorRunNotice, joinFieldHelp, maintenanceRunNotice } from '../../src/client/view-feedback.ts'

const face = (lang: 'zh' | 'en'): Pick<ViewFace, 'lang' | 't'> => ({ lang, t: makeT(lang) })
const emptyRun = { stale: [], archived: [], pending: [], consolidated: [], failed: [] }

test('curator notice tells partial success from total failure and never exposes codes', () => {
  const partial = curatorRunNotice(face('en'), { ...emptyRun, archived: ['one'], failed: ['two (locked)'] }, { ok: true, code: 'PARTIAL' })
  assert.equal(partial.tone, 'error')
  assert.match(partial.text, /finished only in part/i)
  assert.equal(partial.text.includes('PARTIAL'), false)
  assert.equal(partial.text.includes('locked'), false)

  const refused = curatorRunNotice(face('en'), { ...emptyRun, failed: ['one (locked)'] }, { ok: false, code: 'PLAN_INVALID' })
  assert.equal(refused.tone, 'error')
  assert.equal(refused.text, makeT('en')('approval.action.failed'))
  assert.equal(refused.text.includes('PLAN_INVALID'), false)

  const skipped = curatorRunNotice(face('en'), { ...emptyRun, skipped: 'interval' }, { ok: true })
  assert.equal(skipped.tone, 'error')
  assert.match(skipped.text, /Too soon/i)
  assert.equal(skipped.text.includes('interval'), false)

  const done = curatorRunNotice(face('en'), { ...emptyRun, archived: ['one'] }, { ok: true })
  assert.equal(done.tone, 'ok')
})

test('maintenance notice is truthful for skips, cancellation, refusal and success without raw codes', () => {
  const t = makeT('en')
  const cooldown = maintenanceRunNotice(face('en'), { ok: true, skipped: 'cooldown', message: 'raw' }, 'run')
  assert.equal(cooldown.tone, 'error')
  assert.match(cooldown.text, /too soon/i)
  assert.equal(cooldown.text.includes('cooldown'), false)
  assert.equal(cooldown.invalidate, false)

  const busy = maintenanceRunNotice(face('en'), { ok: true, skipped: 'already-running' }, 'run')
  assert.match(busy.text, /already running/i)

  const cancelled = maintenanceRunNotice(face('en'), { ok: false, skipped: 'cancelled', code: 'CANCELLED' }, 'run')
  assert.equal(cancelled.tone, 'error')
  assert.match(cancelled.text, /cancelled/i)
  assert.equal(cancelled.text.includes('CANCELLED'), false)

  const refused = maintenanceRunNotice(face('en'), { ok: false, code: 'RUN_EXPIRED', message: 'raw' }, 'run')
  assert.equal(refused.text, t('approval.action.failed'))
  assert.equal(refused.text.includes('RUN_EXPIRED'), false)

  assert.equal(maintenanceRunNotice(face('en'), { ok: true }, 'run').tone, 'ok')
  assert.equal(maintenanceRunNotice(face('en'), { ok: true }, 'facts').text, t('maintenance.done.facts'))
})

test('declared-only suffix follows the locale sentence spacing', () => {
  assert.equal(joinFieldHelp('zh', '旧说明。', '此字段未接入。'), '旧说明。此字段未接入。')
  assert.equal(joinFieldHelp('ja', '旧説明。', 'この項目は未接続です。'), '旧説明。この項目は未接続です。')
  assert.equal(joinFieldHelp('en', 'Old help.', 'This field is not wired.'), 'Old help. This field is not wired.')
})
