/**
 * Target-design guard: the approved Paper Workbench layout may change the visual form, but it may
 * not drop information or controls that existed in the 0.72.1 surface. Each view is checked for
 * its full data/action vocabulary and for the reuse of the shared target primitives (no page-local
 * redesign). Detailed field coverage stays in the adapter/settings suites; this test is the
 * source-level checklist for the redesign slice.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const read = (rel: string): string => readFileSync(fileURLToPath(new URL('../../src/client/' + rel, import.meta.url)), 'utf8')
const hasAll = (text: string, needles: readonly string[], label: string): void => {
  for (const needle of needles) assert.ok(text.includes(needle), `${label}: missing ${needle}`)
}

test('shell keeps the left grouping, attention badges, landing logic and workbench context copy', () => {
  const shell = read('shell.ts')
  hasAll(shell, ["nav.group.work", "nav.group.govern", "nav.group.ops", "badges.approval", "badges.merge", "resolveLanding", "workbench.title", "workbench.subtitle", "evo-nav-intro", "openSkill"], 'shell')
  assert.equal(shell.includes('evo-workbench-head'), false, 'the drifted global header is deleted; each view owns its page header')
  const styles = read('styles.ts')
  assert.equal(styles.includes('.evo-workbench-head'), false, 'no dead global-header CSS survives')
})

test('overview keeps every count hint, unavailable state, attention item and quiet state without fabricating data', () => {
  const overview = read('views/overview.ts')
  hasAll(overview, ['overview.count.skills', 'overview.count.memory', 'overview.count.approval', 'overview.count.merge', 'overview.count.review', 'overview.count.health', 'memory.unavailable', 'merge.unavailable', 'review.unavailable', 'overview.quiet', 'overview.open', 'overview.attention', 'StatStrip'], 'overview')
  assert.equal(overview.includes('最近变动'), false, 'no fake recent-changes table without an authoritative field')
  assert.equal(overview.includes('整理一个技能'), false, 'no fake overview primary action that the contract cannot execute')
})

test('skills keep filters, paging, empty states and every detail section/action', () => {
  hasAll(read('views/skills.ts'), ['skills.search', 'skills.filter.attention', 'skills.filter.pinned', 'skills.filter.archived', 'skills.empty.pick', 'Pager', 'skills.clearFilter'], 'skills list')
  hasAll(read('views/skill-detail.ts'), ['skills.detail.back', 'skills.description.showAll', 'common.hide', 'skills.detail.editHint', 'skills.detail.body', 'skills.detail.support', 'skills.detail.versions', 'skills.hint', 'skills.versions.failed', 'skills.group.support.note', 'skills.diff.truncated', 'skills.body.truncated', 'skills.archive.at', 'skills.state.protected', 'skills.unknownProtection', 'skills.detail.unreadable', 'skills.detail.noBody', 'skills.detail.noSupport', 'NoticeLine'], 'skill detail')
})

test('memory keeps file, state, both budget modes, overflow, entries, history and write copy', () => {
  hasAll(read('views/memory.ts'), ['memory.kind.memory', 'memory.kind.user', 'memory.entries.title', 'memory.entries.empty', 'memory.entries.emptyHint', 'memory.history.title', 'memory.history.unavailable', 'memory.history.empty', 'memory.write.title', 'memory.write.hint', 'memory.readonly', 'memory.budget.over', 'memory.budget.none', 'memory.chars.label', 'memory.tokens.label', 'memory.file', 'StatStrip', 'BudgetBar'], 'memory')
})

test('review keeps all state, findings, feedback, quality and warning fields', () => {
  hasAll(read('views/review.ts'), ['review.state.title', 'review.state.enabled', 'review.state.disabled', 'review.state.running', 'review.state.lastAt', 'review.state.nextAt', 'review.state.never', 'review.runHint', 'review.findings.title', 'review.findings.count', 'review.findings.empty', 'review.quality.empty', 'review.warnings.title', 'review.warnings.empty', 'review.feedback.avg', 'StatStrip'], 'review')
})

test('approval keeps stale/expired/applicable rules, raw summary, preview, confirm and expiry filter', () => {
  hasAll(read('views/approval.ts'), ['approvalPresentation', 'approvalRawSummary', 'approvalPreview', 'approvalPreviewClose', 'approval.expiredHint', 'approval.notApplicable', 'approvalStale', 'approval.staleHint', 'approvalConfirmNamed', 'approval.onlyExpired', 'approval.emptyFilter', 'approvalHistory', 'approvalRefresh'], 'approval')
  hasAll(read('approval-state.ts'), ['restage', 'expired', 'notApplicable', 'reject', 'cancel', 'preview'], 'approval state table')
})

test('merge keeps underline queues, expired toggle/history, pagination and both-side preview', () => {
  hasAll(read('views/merge.ts'), ["variant: 'underline'", 'merge.expiredOnly', 'merge.showAll', 'merge.history.title', 'merge.row.viewBoth', 'merge.row.noSummary', 'merge.pair.truncated', 'merge.body.empty', 'merge.decide.pending', 'merge.actions.none', 'merge.history.kind.', 'merge.row.failure'], 'merge')
})

test('tidy-up keeps pause/resume, run results, plans, lifecycle, suppressed restore and suppress form', () => {
  hasAll(read('views/curator.ts'), ['curator.run', 'curator.pause', 'curator.plan.title', 'curator.lifecycle.title', 'curator.suppressed.title', 'curator.unsuppress', 'curator.suppress.placeholder', 'curator.runResult.title', 'curator.runResult.failed', 'curator.runResult.skipped', 'curator.runs.title', 'StatStrip'], 'curator')
})

test('maintenance keeps resultRef, failed/over/incomplete states, handoff prompt, raw reachability and signals', () => {
  hasAll(read('views/maintenance.ts'), ['maintenance.report.resultRef', 'maintenance.report.failed', 'maintenance.report.incomplete', 'maintenance.report.noIssues', 'maintenance.handoff.prompt', 'maintenance.reachability.partial', 'maintenance.handoffRun', 'maintenance.probe.empty', 'common.rawDetails', 'evo-table-card'], 'maintenance')
})

test('health keeps scan/unreadable/partial lines, search, counted filters, rules and all signals', () => {
  hasAll(read('views/health.ts'), ['health.filter.all', 'health.filter.attention', 'health.verdict.healthy', 'health.verdict.unreadable', 'health.unreadable.hint', 'health.unreadable.note', 'health.rows.emptyFilter', 'health.rows.empty', 'health.findings.none', 'health.rows.title', 'health.rules.title', 'health.signals.title', 'health.rows.truncated', 'evo-filter-pills'], 'health')
})

test('diagnostics keeps all three tabs, refresh-all, raw keys/copy-remedy, doctor and params details', () => {
  hasAll(read('views/diagnostics.ts'), ['diagnostics.tabs.doctor', 'diagnostics.tabs.params', 'diagnostics.refreshAll', 'diagCopyRemedy', 'diagPurpose', 'diagnostics.runtimeTitle', 'diagnostics.factsTitle', 'diagnostics.home.title', 'diagnostics.services.title', 'params.filter.group', 'params.count', 'evo-table-card'], 'diagnostics')
})

test('settings uses the reviewed accordion while keeping every card, field control, notice, diagnostics and install-scope surface', () => {
  const settings = read('views/settings.ts')
  hasAll(settings, ["createElement('details'", 'evo-acc-head', 'evo-acc-body', 'evo-acc-hint', 'settings.cardCount', 'settings.legacyHint', 'settings.readonly', 'settings.seatMissing', 'settings.declaredOnlyHint', 'joinFieldHelp', 'NoticeLine', 'FieldRow', 'DiagnosticsCard', 'settings.paramsNote', 'InstallScopeRow'], 'settings')
  assert.equal(settings.includes('settings.saved'), true)
  assert.equal(settings.includes('settings.resetDone'), true)
  assert.equal(settings.includes('saveOps(field'), true, 'per-field save stays; switches still commit immediately')
  assert.equal(settings.includes('unsetOp(field)'), true, 'reset only overridden fields stays')
})
