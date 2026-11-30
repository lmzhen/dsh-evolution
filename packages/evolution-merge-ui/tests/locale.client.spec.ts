// @tier fast
import { expect, it } from 'vitest'
import { dictionaries } from '../src/client/messages.ts'
const en = dictionaries.en
const zh = dictionaries.zh

it('maps the command surfaces to the three queue labels', () => {
  expect(zh['tab.verify']).toBe('待复核')
  expect(zh['tab.fuse']).toBe('待合并')
  expect(zh['tab.pending']).toBe('待我确认')
})

it('zh and en have the same complete key set', () => {
  const zhKeys = Object.keys(zh).sort()
  const enKeys = Object.keys(en).sort()
  expect(enKeys).toEqual(zhKeys)
  expect(zhKeys).toEqual(expect.arrayContaining([
    'stage.screening', 'stage.settle', 'origin.system',
    'failureWireVersion', 'failureBadQuery', 'failureBodyMissing', 'failureRefused',
    'settings.title', 'settings.mergeApproval', 'settings.platformWrite', 'settings.capabilityMissing',
    'run.endedAt', 'run.failure', 'run.report', 'run.resultRef',
    'stage.state.lost', 'stage.state.expired',
    'history.reason.target-taken', 'history.reason.validation-failed', 'history.reason.merge-over-limit',
  ]))
  expect(zh['history.reason.merge-over-limit']).toBe('合并后超出字符上限')
  expect(zh['settings.mergeApproval']).toContain('技能自动合并')
  expect(zh['settings.platformWrite']).toContain('写入审批')
  expect(zh['action.approve']).toBe('复制批准命令')
  expect(zh['action.reject']).toBe('复制拒绝命令')
  expect(zh['action.discard']).toBe('复制丢弃命令')
  expect(zh['history.sourceRunId']).toBe('来源运行')
})


