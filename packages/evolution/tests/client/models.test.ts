import test from 'node:test'
import assert from 'node:assert/strict'
import { approvalCardModel, approvalPresentation, parseApprovalMergeRow, parseSkillPlanTitle, SYSTEM_SKILL_ACTIONS } from '../../src/client/models/approval.ts'
import { mergeBodyTextModel, mergeRationale, mergeSides, mergeSummary, mergeTitle } from '../../src/client/models/merge.ts'
import { buildOverviewModel, footnoteText, overviewAttention } from '../../src/client/models/overview.ts'
import { buildMaintenanceModel, hasPartialReason, parseNoIssuesClauses, plainNoIssuesReason, plainPartialNoIssuesReason, factsSignature, summarizeMaintenanceFindings, stableStringify } from '../../src/client/models/maintenance.ts'
import { deriveHealthSignals, signalDisplay } from '../../src/client/models/health.ts'
import { normalizeCuratorRun, plainCuratorResultReason, plainCuratorSummary } from '../../src/client/models/curator.ts'
import { plainReviewFinding, normalizeReview } from '../../src/client/models/review.ts'
import { buildMemoryModel } from '../../src/client/models/memory.ts'
import { makeT } from '../../src/client/i18n/index.ts'
import type { ApprovalRow, MergeRow } from '../../src/shared/contract.ts'

const t = makeT('zh')
const mkRow = (p: Partial<ApprovalRow> = {}): ApprovalRow => ({ id: 'p1', kind: 'skill.patch', title: 'patch r20-demo', summary: '调整 r20-demo 的发布核查说明，补充发布后的核对步骤。', status: 'pending', createdAt: 1000, expiresAt: 2000, expired: false, applicable: true, operationCount: 1, actions: ['approve', 'reject', 'cancel'], ...p })

test('approval: presentation matrix normal/stale/expired/notApplicable/actions=[]/override', () => {
  assert.deepEqual(approvalPresentation(mkRow()), { stale: false, expired: false, notApplicable: false, controls: ['approve', 'reject', 'cancel', 'preview'] })
  assert.deepEqual(approvalPresentation(mkRow({ status: 'stale', actions: [] })), { stale: true, expired: false, notApplicable: false, controls: ['restage', 'preview'] })
  assert.deepEqual(approvalPresentation(mkRow({ expired: true })), { stale: false, expired: true, notApplicable: false, controls: ['reject', 'cancel'] })
  assert.deepEqual(approvalPresentation(mkRow({ applicable: false })), { stale: false, expired: false, notApplicable: true, controls: ['reject', 'cancel', 'preview'] })
  assert.deepEqual(approvalPresentation(mkRow({ actions: [] })), { stale: false, expired: false, notApplicable: false, controls: ['preview'] })
  assert.equal(approvalPresentation(mkRow({ expired: true, status: 'stale' })).expired, true)
  assert.deepEqual(approvalPresentation(mkRow(), { expired: true }).controls, ['reject', 'cancel'])
})

test('approval: skill human summary title/tech; system action keeps neutral raw fields; memory/merge cards; no visible 原始摘要', () => {
  const human = approvalCardModel(mkRow(), t)
  assert.equal(human.title, '调整 r20-demo 的发布核查说明'); assert.equal(human.techText, '调整 r20-demo 的发布核查说明，补充发布后的核对步骤。'); assert.ok(!human.techText.includes('原始摘要'))
  assert.equal(SYSTEM_SKILL_ACTIONS.has('patch'), false); assert.equal(SYSTEM_SKILL_ACTIONS.has('archive'), true)
  const sys = approvalCardModel(mkRow({ kind: 'skill.archive', title: 'archive r20-demo', summary: '一次自定义的人类说明' }), t)
  assert.equal(sys.title, '归档技能 r20-demo'); assert.ok(sys.techText.includes('计划原文：archive r20-demo')); assert.ok(sys.techText.includes('摘要原文：一次自定义的人类说明'))
  const mem = approvalCardModel(mkRow({ kind: 'memory.memory', title: 'memory memory: 2 operation(s)', summary: '', operationCount: 2 }), t)
  assert.equal(mem.title, '更新长期记忆'); assert.ok(mem.visibleSummary?.includes('2 条长期记忆')); assert.ok(!mem.techText.includes('原始摘要'))
  const merge = approvalCardModel(mkRow({ kind: 'merge.pending', title: 'merge into r20-demo', summary: '合并「发布核查清单」到 r20-demo，保留目标技能。' }), t)
  assert.equal(merge.title, '合并「发布核查清单」到 r20-demo'); assert.equal(merge.visibleSummary, '合并「发布核查清单」到 r20-demo，保留目标技能。')
  const parsed = parseApprovalMergeRow(mkRow({ kind: 'merge.pending', title: 'merge into r20-demo', summary: '把「发布核查清单」并入 r20-demo。' }))
  assert.deepEqual(parsed, { sources: ['发布核查清单'], target: 'r20-demo', humanSummary: '把「发布核查清单」并入 r20-demo。' })
  assert.equal(parseSkillPlanTitle('patch r20-demo')?.name, 'r20-demo')
})

test('merge: target-first sides/title, machine summary fallback, display body strips frontmatter, grapheme excerpt 51, unclosed truncated frontmatter', () => {
  const row = { id: 'm1', queue: 'pending', state: 'pending', stage: 'decide', pairKey: 'k', a: '发布核查清单', b: 'r20-demo', names: ['发布核查清单', 'r20-demo'], target: 'r20-demo', targetName: 'r20-demo', mode: 'merge-into-existing', summary: 'merged 发布核查清单+r20-demo into r20-demo', rationale: 'Merge A + B into T', createdAt: 1, expiresAt: 2, expired: false, failure: null, reason: null, runId: null, actions: [] } as unknown as MergeRow
  assert.equal(mergeTitle(row, t), 'r20-demo + 发布核查清单')
  assert.deepEqual(mergeSides(row).map((s) => [s.side, s.name, s.isTarget]), [['b', 'r20-demo', true], ['a', '发布核查清单', false]])
  assert.equal(mergeSummary(row, t), '保留 r20-demo，把来源并入其中；旧名字归档后仍可恢复。')
  assert.ok(mergeRationale(row, t).includes('少维护一份重复说明'))
  const body = mergeBodyTextModel('---\nname: x\ndescription: y\n---\n\n# 标题\n正文内容', false, 30)
  assert.equal(body.full, '# 标题\n正文内容'); assert.equal(body.truncated, false)
  const long = '一'.repeat(60) + '二'.repeat(60)
  const ex = mergeBodyTextModel('---\nname: x\n---\n' + long, false, 999)
  assert.equal(ex.excerptChars, 51); assert.equal(ex.totalChars, 120); assert.equal(ex.full, long)
  const unclosed = mergeBodyTextModel('---\nname: x\n' + 'a'.repeat(100), true, 500)
  assert.equal(unclosed.unclosedFrontmatter, true); assert.equal(unclosed.full, '')
})

test('overview: attention counts only >0; unavailable when any attention count unknown; quiet when all zero; first-run requires all zero + empty skills', () => {
  const base = { skills: 0, memoryEntries: 0, pendingApprovals: 0, mergePending: 0, healthWarn: 0, reviewFindings: 0 }
  assert.equal(overviewAttention(base).status, 'quiet')
  assert.deepEqual(overviewAttention({ ...base, pendingApprovals: 1, reviewFindings: 3, healthWarn: 1 }).items.map((i) => i.key), ['pending', 'review', 'health'])
  assert.equal(overviewAttention({ ...base, healthWarn: null }).status, 'unavailable')
  const first = buildOverviewModel({ overview: base, skills: [], approvals: [] }); assert.equal(first?.firstRun, true)
  const notFirst = buildOverviewModel({ overview: { ...base, memoryEntries: 5 }, skills: [], approvals: [] }); assert.equal(notFirst?.firstRun, false)
  const steady = buildOverviewModel({ overview: { ...base, skills: 3, memoryEntries: 5 }, skills: [], approvals: [] }); assert.equal(steady?.steady, true); assert.ok(footnoteText(t, steady!).includes('安静确认'))
})

test('maintenance: clauses consume bounded-read sentence with "; " intact; partial reason excludes over/failed; six states', () => {
  const parsed = parseNoIssuesClauses('a bounded read hit its limit; the audit is partial; 2 signal(s) over threshold; 1 skill(s) unreadable')
  assert.equal(parsed.bounded, true); assert.equal(parsed.signalsOver, 2); assert.equal(parsed.unreadable, 1); assert.deepEqual(parsed.unknown, [])
  assert.equal(plainNoIssuesReason('a bounded read hit its limit; the audit is partial', t), '有界读取达到上限，本次检查仅覆盖已读取部分。')
  const mixed = '1 skill(s) unreadable; a bounded read hit its limit; the audit is partial; 2 signal(s) over threshold'
  assert.equal(plainPartialNoIssuesReason(mixed, t), '1 个技能无法读取。有界读取达到上限，本次检查仅覆盖已读取部分。')
  assert.equal(plainPartialNoIssuesReason('2 signal(s) over threshold', t), '部分检查未完成。')
  assert.equal(plainNoIssuesReason('1 skill(s) with unknown support listing', t), '1 个技能的附件清单未知。')
  assert.equal(plainNoIssuesReason('something totally new', t), '部分检查未完成。')
  const facts = { health: { scan: { truncated: false } } } as never
  assert.equal(hasPartialReason([], facts), false); assert.equal(hasPartialReason([{ name: 'x', reason: 'unreadable: x' }], facts), true); assert.equal(hasPartialReason([], { health: { scan: { truncated: true } } } as never), true)
})

test('maintenance: signature ignores rev/reachability/generatedAt; clean model never reads noIssuesReason; over-only complete has no partial banner', () => {
  const facts: Record<string, unknown> = { counts: { skills: 3 }, health: { library: [], rows: [], scan: { truncated: false, status: 'complete' }, warned: 1, generatedAt: 1 }, generatedAt: 1, rev: 1, reachability: { a: 1 } }
  const sig = factsSignature(facts as never); facts.rev = 2; facts.reachability = { a: 2 }; assert.equal(factsSignature(facts as never), sig)
  ;(facts.health as Record<string, unknown>).warned = 2; assert.notEqual(factsSignature(facts as never), sig)
  assert.equal(stableStringify({ b: 1, a: 2 }), '{"a":2,"b":1}')
  const report = { noIssues: false, findings: [{ signal: 'description_chars', verdict: 'over', value: '1', detail: 'over in: r20-demo' }, { signal: 'description_chars', verdict: 'over', value: '180', skillId: 'r20-demo', threshold: '60' }], failed: [], noIssuesReason: '2 signal(s) over threshold', startedAt: 1, finishedAt: 2, resultRef: 'artifact:x', facts: { counts: { skills: 3 }, health: { library: [{ id: 'description_chars', verdict: 'over', value: '1', detail: 'over in: r20-demo' }], rows: [], scan: { truncated: false } }, generatedAt: 2, rev: 2, reachability: { readings: [] } }, handoff: { enabled: false }, mode: 'run', schemaVersion: 1, runId: 'r', reportId: 'id' }
  const data = { status: null, report: { runId: 'r', artifactId: 'a', resultRef: 'artifact:x', report }, facts: report.facts, reachability: report.facts.reachability } as never
  const m = buildMaintenanceModel(data, t)
  assert.equal(m.over, true); assert.equal(m.hasPartialReason, false); assert.equal(m.partialBanner, undefined); assert.ok(m.overBanner?.includes('发现 2 项记录')); assert.equal(m.clean, false)
  const cleanReport = { ...report, noIssues: true, findings: [], failed: [], resultRef: 'clean' }
  Object.defineProperty(cleanReport, 'noIssuesReason', { get() { throw new Error('clean must not read noIssuesReason') }, enumerable: true })
  const cleanData = { ...data, report: { ...data.report, report: cleanReport } } as never
  const cm = buildMaintenanceModel(cleanData, t); assert.equal(cm.clean, true); assert.equal(cm.partialBanner, undefined); assert.equal(cm.rawReason, undefined)
  assert.ok(summarizeMaintenanceFindings(report.facts as never, report.findings as never, t).includes('同一处问题'))
})

test('health: target signal labels and unknown usage; empty library yields 3 checked/10 not-run', () => {
  const lib = [{ id: 'dedup_group', verdict: 'pass', value: 'none' }, { id: 'prefix_cluster', verdict: 'pass', value: 'none' }, { id: 'usage_observed', verdict: 'unknown', value: 'not-observed' }]
  const sig = deriveHealthSignals(lib as never, t)
  assert.deepEqual(sig.key.map((s) => s.label), ['重复技能组', '同前缀聚集', '使用记录', '正文时间戳密度', '描述长度'])
  assert.deepEqual(sig.folded.map((s) => s.label), ['正文体量', '重复标题', '过长行', '缺少指引', '引用可达性', '使用需求', '名字过窄', '质量偏低'])
  assert.equal(sig.key[0]?.value, '—'); assert.equal(sig.key[2]?.result, '未知'); assert.equal(sig.key[2]?.value, '尚未观测'); assert.equal(sig.notRun, 10); assert.equal(sig.normal, 2); assert.equal(sig.unknown, 1)
  const desc = signalDisplay({ id: 'description_chars', verdict: 'over', value: '1', detail: 'over in: r20-demo' } as never, t, { descriptionChars: { 'r20-demo': 180 }, descriptionRef: 60 })
  assert.ok(desc.note.includes('r20-demo（180 字，参考线 60 字）'))
})

test('curator: run normalization keeps name+reason; plain reasons localize PLAN_INVALID prefix; summary maps run counters', () => {
  const r = normalizeCuratorRun({ stale: [], archived: [{ name: 'a' }], pending: [], consolidated: [{ from: 'x', into: 'y' }], failed: [{ name: 'z', reason: 'PLAN_INVALID: bad' }], runId: 'run_1' } as never)
  assert.deepEqual(r.failed, ['z (PLAN_INVALID: bad)']); assert.deepEqual(r.consolidated, ['x → y'])
  assert.equal(plainCuratorResultReason(t, 'PLAN_INVALID: bad'), '整理计划已失效'); assert.equal(plainCuratorResultReason(t, 'idle 31d >= 30d'), '闲置超过整理间隔'); assert.equal(plainCuratorResultReason(t, 'consolidate into target'), '准备并入 target')
  assert.equal(plainCuratorSummary(t, 'first-run-deferred'), '首次整理稍后开始，无需操作'); assert.equal(plainCuratorSummary(t, 'run: stale:1 archived:2 pending:3 consolidated:4 failed:5'), '过期 1 · 归档 2 · 待批 3 · 合并 4 · 失败 5')
})

test('review: health warn/library/signal plain mapping and unknown code never fixed to description length', () => {
  const data = normalizeReview({ view: { enabled: true, mode: 'aux', lastRun: null, findings: [{ area: 'health', level: 'warn', code: 'health.warn', skillId: 'r20-demo' }, { area: 'health', level: 'warn', code: 'health.signal.description_chars', skillId: 'r20-demo', detail: '180' }, { area: 'threat', level: 'warn', code: 'threat.scan', detail: 'detail-x' }], feedback: [], warnings: [] }, feedback: [], quality: [] } as never)
  const chars = { 'r20-demo': 180 }
  const all = data.findings
  assert.equal(plainReviewFinding(all[0]!, all, [], t).title, 'r20-demo 有一项健康警告')
  assert.equal(plainReviewFinding(all[0]!, all, [{ name: 'r20-demo', description: 'x'.repeat(180) }] as never, t).desc.includes('描述偏长（180 字）'), true)
  assert.equal(plainReviewFinding(all[1]!, all, [], t).title, '描述长度信号 180 字')
  const unknown = plainReviewFinding(all[2]!, all, [], t); assert.ok(!unknown.title.includes('描述偏长')); assert.equal(unknown.desc, '复核给出的说明：detail-x')
  void chars
})

test('review: non-description health.warn uses generic guidance, never tells the user to shorten the description', () => {
  const bodyWarn = { area: 'health', level: 'warn', code: 'health.warn', skill: 'big-body', detail: 'body oversize' } as never
  const plain = plainReviewFinding(bodyWarn, [bodyWarn], [{ name: 'big-body', description: 'tiny desc', bodyChars: 5000, supportFiles: 0 }] as never, t)
  assert.equal(plain.title, 'big-body 有一项健康警告')
  assert.ok(!plain.desc.includes('描述偏长')); assert.ok(!plain.desc.includes('精简描述'))
  assert.ok(plain.desc.includes('健康检查里查看具体问题'))
})
test('memory: state/budget/percent/empty copy; token mode uses real tokens and tokenLimit only', () => {
  const m = buildMemoryModel({ state: 'canonical', tokens: 145, tokenLimit: 800, chars: 199, limit: 0, path: 'memory/MEMORY.md', entries: [{ index: 1, text: 'a', chars: 1 }] } as never, 'memory', t)
  assert.equal(m.budgetText, '约 145 / 800 token'); assert.equal(m.percent, 18); assert.equal(m.entries.length, 1)
  const empty = buildMemoryModel({ state: 'empty', tokens: 0, tokenLimit: 0, chars: 0, limit: 500, path: '', entries: [] } as never, 'memory', t)
  assert.equal(empty.empty, true); assert.equal(empty.emptyTitle, '还没有记住任何事。')
})
