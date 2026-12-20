/**
 * QA-05 / QA-01 / QA-08 copy regressions: server detail text and fixed UI hints must render in the
 * reader's language (zh examples), and the skills empty hint must not point at a missing command.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { translate } from '../../src/client/i18n/index.ts'
import { normalizeReview } from '../../src/client/adapters.ts'
import { localizeCuratorRunMessage, localizeCuratorSummary, localizeDiagnosticDetail, localizeHealthDetail } from '../../src/client/localize-server.ts'

test('localize-server: diagnostic facts/runtime details are localized, unknown text passes through', () => {
  assert.equal(localizeDiagnosticDetail('zh', 'runtime', 'diagnostics', '0 diagnostic entry(ies)'), '0 条诊断记录')
  assert.equal(localizeDiagnosticDetail('zh', 'runtime', 'diagnostics', '4 diagnostic entry(ies)'), '4 条诊断记录')
  assert.equal(localizeDiagnosticDetail('en', 'runtime', 'diagnostics', '4 diagnostic entry(ies)'), '4 diagnostic entries')
  assert.equal(localizeDiagnosticDetail('zh', 'runtime', 'host', 'platform runtime version is not exposed through public APIs'), '平台运行时版本未通过公共 API 暴露。')
  assert.equal(localizeDiagnosticDetail('zh', 'fact', 'lock', 'home.lock is held by this process; lock diagnosis is not exposed by the public kernel API'), 'home.lock 由当前进程持有；公共 kernel API 不暴露锁诊断。')
  assert.equal(localizeDiagnosticDetail('zh', 'fact', 'capabilities', '12 rows declared: runtime, memory, ui'), '已声明 12 个能力行：runtime, memory, ui')
  assert.equal(localizeDiagnosticDetail('zh', 'fact', 'dirty', '3 dirty path(s)'), '3 个待修复路径')
  assert.equal(localizeDiagnosticDetail('zh', 'fact', 'home', 'rev=0 skills=0 events=0'), 'rev=0 skills=0 events=0')
  // Unknown shapes never get mangled.
  assert.equal(localizeDiagnosticDetail('zh', 'runtime', 'diagnostics', 'unexpected'), 'unexpected')
  assert.equal(localizeDiagnosticDetail('zh', 'fact', 'capabilities', 'no rows'), 'no rows')
})

test('localize-server: health notes and curator summary are localized', () => {
  assert.equal(localizeHealthDetail('zh', 'usage window status missing'), '尚缺使用窗口状态')
  assert.equal(localizeHealthDetail('en', 'usage window status missing'), 'Usage window status is missing')
  assert.equal(localizeHealthDetail('zh', 'other note'), 'other note')
  assert.equal(
    localizeCuratorSummary('zh', 'run: stale:0 archived:2 pending:1 consolidated:3 failed:0'),
    '运行：过期 0，归档 2，待批 1，合并 3，失败 0',
  )
  assert.equal(
    localizeCuratorSummary('en', 'run: stale:0 archived:0 pending:0 consolidated:0 failed:0'),
    'Run: stale 0, archived 0, pending 0, consolidated 0, failed 0',
  )
  assert.equal(localizeCuratorSummary('zh', 'custom summary'), 'custom summary')
  assert.equal(
    localizeCuratorRunMessage('zh', '完成：stale 0，归档 1，待批 0，合并 0，失败 0。'),
    '完成：过期 0，归档 1，待批 0，合并 0，失败 0。',
  )
  assert.equal(
    localizeCuratorRunMessage('en', '完成：stale 0，归档 0，待批 0，合并 0，失败 0。'),
    'Done: stale 0, archived 0, pending 0, consolidated 0, failed 0.',
  )
  assert.equal(localizeCuratorRunMessage('zh', 'custom ack'), 'custom ack')
})

test('QA-02: review adapter never turns generatedAt (read time) into lastAt', () => {
  const empty = normalizeReview({ feedback: [], view: { generatedAt: 1_700_000_000_000, lastRun: null, enabled: false, findings: [], quality: [], warnings: [] } } as never)
  assert.equal(empty.state?.lastAt, undefined)
  const ran = normalizeReview({ feedback: [], view: { generatedAt: 1_700_000_000_000, lastRun: { status: 'succeeded', at: 1_700_000_001_000 }, enabled: true, findings: [], quality: [], warnings: [] } } as never)
  assert.equal(ran.state?.lastAt, 1_700_000_001_000)
})

test('copy regressions: skills empty hint, curator notice and memory states are fixed', () => {
  for (const lang of ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const) {
    const hint = translate(lang, 'skills.emptyHint')
    const withoutValid = hint.split('/evolution skills health').join('')
    assert.ok(!withoutValid.includes('/evolution skills'), `${lang}: emptyHint points at the removed /evolution skills command (${hint})`)
  }
  const zhHint = translate('zh', 'skills.emptyHint')
  assert.ok(zhHint.includes('/evolution skills health'))
  assert.ok(translate('zh', 'curator.run.done').includes('本次整理结果'))
  assert.ok(!translate('zh', 'curator.run.done').includes('计划里'))
  assert.equal(translate('zh', 'memory.state.empty'), '空')
  assert.equal(translate('zh', 'memory.state.canonical'), '规范')
  assert.equal(translate('en', 'memory.state.empty'), 'Empty')
  assert.equal(translate('en', 'memory.state.canonical'), 'Canonical')
})
