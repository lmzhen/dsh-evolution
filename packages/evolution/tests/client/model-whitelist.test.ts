import assert from 'node:assert/strict'
import test from 'node:test'
import { makeT } from '../../src/client/i18n/index.ts'
import { curatorLlmLine, normalizeCurator, normalizeCuratorRun, plainCuratorSummary } from '../../src/client/models/curator.ts'
import type { CuratorViewData } from '../../src/shared/contract.ts'

const en = makeT('en')
const zh = makeT('zh')

test('curator client: skip line localizes op×reason, keeps route and deterministic counts; missing op/reason uses generic sentence', () => {
  const llm = { enabled: true, status: 'skipped' as const, code: 'MODEL_WHITELIST', op: 'nominate' as const, reason: 'not-allowed', route: 'q/b', message: '自动整理已跳过模型挑选：负责挑选的模型（q/b）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。' }
  const line = curatorLlmLine(en, llm, 'run: stale:2 archived:0 pending:1 consolidated:0 failed:0')
  assert.ok(line?.includes('q/b')); assert.ok(line?.includes('is not on the whitelist')); assert.ok(line?.includes('2')); assert.ok(!line?.includes('自动整理'))
  const generic = curatorLlmLine(en, { enabled: true, status: 'skipped', code: 'MODEL_WHITELIST' }, 'first-run-deferred')
  assert.equal(generic, 'The model step was skipped (whitelist restriction).')
  assert.equal(curatorLlmLine(en, { enabled: true, status: 'ran' }, 'run: stale:1 archived:0 pending:0 consolidated:0 failed:0'), undefined)
  assert.equal(zh('过期 {stale} · 归档 {archived} · 待批 {pending} · 合并 {consolidated} · 失败 {failed}', { stale: 2, archived: 0, pending: 1, consolidated: 0, failed: 0 }), '过期 2 · 归档 0 · 待批 1 · 合并 0 · 失败 0')
  assert.equal(plainCuratorSummary(en, 'first-run-deferred'), 'The first tidy-up starts later; no action needed')
  assert.equal(plainCuratorSummary(en, 'run: stale:2 archived:0 pending:1 consolidated:0 failed:0'), 'Stale 2 · Archived 0 · Pending 1 · Merged 0 · Failed 0')
  assert.equal(plainCuratorSummary(en, 'custom-summary'), 'custom-summary')
})

test('curator client: normalizeCuratorRun/Curator preserve llm and reportDegraded', () => {
  const run = normalizeCuratorRun({ message: 'skip', llm: { enabled: true, status: 'skipped', code: 'MODEL_WHITELIST', op: 'nominate', reason: 'empty-list', message: 'x' }, stale: [], archived: [], pending: [], consolidated: [], failed: [] })
  assert.equal(run.llm?.status, 'skipped'); assert.equal(run.llm?.op, 'nominate'); assert.equal(run.message, 'skip')
  const view = normalizeCurator({ status: { schemaVersion: 1, lastRunAt: 1, runCount: 1, lastSummary: 'run: stale:0 archived:0 pending:0 consolidated:0 failed:0', paused: false, runs: [] }, suppressed: { names: [], version: null, future: false }, llm: { enabled: true, status: 'skipped', code: 'MODEL_WHITELIST', message: '中文' }, reportDegraded: true } as CuratorViewData)
  assert.equal(view.llm?.status, 'skipped'); assert.equal(view.reportDegraded, true)
})
