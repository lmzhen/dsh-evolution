/**
 * `/evolution merge <subcommand> [args]` parser + text command surface (13 C1 merge definitions).
 *
 * g3-commands forwards the raw input to `evolutionMerge.run(rawInput)`; this module owns the
 * merge verb grammar and stdout-style text. 1.0 has no pair ledger/run journal: read verbs are
 * derived from pending merge Proposals and committed merge transactions; authoring verbs are
 * honest `NEEDS_LIVE_SESSION` when no live-parent author port is wired (never fake a run).
 */
import type { Actor } from '../../kernel/plan.ts'
import type { MergeRowsQuery, MergeViewData, MergeRowsData, MergeHistoryData, MergeDecisionResult, MergeUndoResult } from './view.ts'

export interface MergeCommandDiscovery {
  candidates: ReadonlyArray<{ a: string; b: string; score: number; reasons: readonly string[]; rowId: string }>
  selected: ReadonlyArray<{ a: string; b: string }>
  excluded: ReadonlyArray<{ a: string; b: string; reason: string }>
  evaluatedPairs: number
  totalPairs?: number
  truncated?: boolean
  maxPairComparisons?: number
  skills: number
  excludedCount?: number
}

export interface MergeCommandStatus {
  authoring: { available: boolean; code: 'NEEDS_LIVE_SESSION' | null; detail: string }
  screening: { auxModel: { available: boolean; code: 'AUX_UNAVAILABLE' | null } }
  config: { approval: boolean; skippedTtlDays: number; runTimeoutMinutes: number; pairTimeoutMinutes: number }
}

export interface MergeCommandContext {
  discovery(): MergeCommandDiscovery
  status(): MergeCommandStatus
  view(): MergeViewData
  rows(query: MergeRowsQuery): MergeRowsData
  history(): MergeHistoryData
  decision(query: { rowId: string; verb: 'approve' | 'reject'; sessionId?: string }): Promise<MergeDecisionResult>
  cancel(rowId: string): Promise<MergeDecisionResult>
  undo(input: { runId?: string; txId?: string; actor: Actor; reason?: string }): Promise<MergeUndoResult>
}

export interface ParsedMergeCommand {
  verb: string | null
  positionals: string[]
  flags: Record<string, string | true>
  raw: string
}

const VALUE_FLAGS = new Set(['clear', 'restore', 'run', 'tx', 'target', 'mode'])
const OPTIONAL_VALUE_FLAGS = new Set(['retry'])
const VERBS = ['scan', 'pair', 'status', 'report', 'cancel', 'runs', 'pending', 'approve', 'reject', 'skipped', 'candidates', 'resume', 'discard', 'undo', 'doctor', 'reconcile'] as const

/** Parse `[/evolution] merge <verb> [positionals] [--flags value]`. Unknown flags are kept as `true`. */
export function parseMergeCommand(rawInput: string): ParsedMergeCommand {
  const tokens = String(rawInput ?? '').trim().split(/\s+/).filter(Boolean)
  if (tokens[0] === '/evolution' || tokens[0] === 'evolution') tokens.shift()
  if (tokens[0] === 'merge') tokens.shift()
  const verb = tokens.shift() ?? null
  const positionals: string[] = []
  const flags: Record<string, string | true> = {}
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] as string
    if (!token.startsWith('--')) {
      positionals.push(token)
      continue
    }
    const eq = token.indexOf('=')
    if (eq > 2) {
      flags[token.slice(2, eq)] = token.slice(eq + 1)
      continue
    }
    const name = token.slice(2)
    const next = tokens[index + 1]
    if (VALUE_FLAGS.has(name) && next !== undefined && !next.startsWith('--')) {
      flags[name] = next
      index += 1
      continue
    }
    if (OPTIONAL_VALUE_FLAGS.has(name) && verb === 'candidates' && next !== undefined && !next.startsWith('--')) {
      flags[name] = next
      index += 1
      continue
    }
    flags[name] = true
  }
  return { verb, positionals, flags, raw: rawInput }
}

function sessionIdOf(agent: unknown): string | undefined {
  if (typeof agent === 'string' && agent !== '') return agent
  if (typeof agent !== 'object' || agent === null) return undefined
  const session = (agent as { session?: unknown }).session
  if (typeof session === 'object' && session !== null) {
    const id = (session as { id?: unknown }).id
    if (typeof id === 'string' && id !== '') return id
  }
  const sessionId = (agent as { sessionId?: unknown }).sessionId
  return typeof sessionId === 'string' && sessionId !== '' ? sessionId : undefined
}

function flagString(parsed: ParsedMergeCommand, name: string): string | undefined {
  const value = parsed.flags[name]
  return typeof value === 'string' ? value : undefined
}

function usageOf(verb: string): string {
  switch (verb) {
    case 'pair': return 'merge pair [--force] <a> <b>'
    case 'approve': return 'merge approve <rowId>'
    case 'reject': return 'merge reject <rowId>'
    case 'discard': return 'merge discard <rowId>'
    case 'cancel': return 'merge cancel [<rowId>]'
    case 'resume': return 'merge resume [--retry] [--clear <rowId>] [<rowId>]'
    case 'undo': return 'merge undo --run <runId|txId> [<target>]'
    case 'skipped': return 'merge skipped [--restore <rowId>]'
    case 'status': return 'merge status [<rowId>]'
    case 'report': return 'merge report [<rowId>]'
    default: return `merge ${verb}`
  }
}

const AUTHORING_MISSING_TEXT = '需要 live-parent 子代理执行 merge.author Job 的决策与作者'

function scanText(ctx: MergeCommandContext): string {
  const discovery = ctx.discovery()
  const status = ctx.status()
  const budget = discovery.truncated === true
    ? `；已达评估预算（${discovery.evaluatedPairs}/${discovery.totalPairs ?? '?'} 对），候选不完整`
    : ''
  const lines: string[] = [
    `merge scan：确定性预筛候选 ${discovery.candidates.length} 对（评估 ${discovery.evaluatedPairs} 对 / ${discovery.skills} 技能）；准入 ${discovery.selected.length} 对，排除 ${discovery.excluded.length} 对${budget}。`,
  ]
  for (const candidate of discovery.candidates) {
    lines.push(`- ${candidate.a} + ${candidate.b}  score=${candidate.score}  reasons=${candidate.reasons.join(',')}  rowId=${candidate.rowId}`)
  }
  for (const excluded of discovery.excluded) lines.push(`- 排除 ${excluded.a} + ${excluded.b}: ${excluded.reason}`)
  if (discovery.candidates.length === 0) lines.push('未发现候选合并对。')
  if (status.authoring.available) lines.push('作者阶段：live-parent 子代理可用；请在会话中触发 authoring 生成合并计划（TxPlan）。')
  else lines.push(`作者阶段：NEEDS_LIVE_SESSION — ${AUTHORING_MISSING_TEXT}；当前仅展示候选，不伪造合并/作者/模型筛选。`)
  return lines.join('\n')
}

function pendingText(data: MergeRowsData, expired: boolean): string {
  const label = expired ? 'merge pending --expired' : 'merge pending'
  if (data.rows.length === 0) return `${label}：无${expired ? '过期' : '待批'}合并计划。`
  const lines = [`${label}：${data.rows.length} 条（pending=${data.counts.pending}）。`]
  for (const row of data.rows) {
    const who = row.names.length === 2 ? `${row.a} + ${row.b}` : row.id
    const target = row.target === '' ? '' : ` → ${row.target} (${row.mode})`
    lines.push(`- ${row.id} | ${who}${target} | ${row.summary}${row.expired ? ' [expired]' : ''}`)
  }
  return lines.join('\n')
}

function rowsText(ctx: MergeCommandContext, parsed: ParsedMergeCommand, queue?: MergeRowsQuery['queue']): string {
  const expired = parsed.flags.expired === true
  const data = ctx.rows({ ...(queue === undefined ? {} : { queue }), ...(expired ? { expired: true } : {}) })
  if (queue === 'pending' || queue === undefined) return pendingText(data, expired)
  if (data.rows.length === 0) return `merge ${queue}：无记录（1.0 无 pair 账本；合并队列仅来自待批 merge Proposal）。`
  return `merge ${queue}：${data.rows.length} 条。`
}

async function decisionText(ctx: MergeCommandContext, parsed: ParsedMergeCommand, verb: 'approve' | 'reject', sessionId: string | undefined): Promise<string> {
  const id = parsed.positionals[0]
  if (id === undefined) return `${usageOf(verb)}：缺少 rowId。`
  if (sessionId === undefined) return `merge ${verb}：需要会话上下文（SESSION_REQUIRED）——请在会话内执行，或在合并面板/审批页处理 ${id}。`
  const result = await ctx.decision({ rowId: id, verb, sessionId })
  return result.ok ? `merge ${verb}：${result.message}` : `merge ${verb} 失败（${result.code ?? 'ERROR'}）：${result.message}`
}

async function cancelText(ctx: MergeCommandContext, parsed: ParsedMergeCommand, all: boolean): Promise<string> {
  const id = parsed.positionals[0]
  if (id !== undefined) {
    const result = await ctx.cancel(id)
    return result.ok ? `merge ${all ? 'discard' : 'cancel'}：${result.message}` : `merge ${all ? 'discard' : 'cancel'} 失败（${result.code ?? 'ERROR'}）：${result.message}`
  }
  // `discard` requires an explicit row id; `cancel` without one cancels every pending merge plan.
  if (all) return usageOf('discard')
  let cancelled = 0
  let failures = 0
  let attempted = 0
  for (;;) {
    const rows = ctx.rows({ queue: 'pending', limit: 50 }).rows
    if (rows.length === 0) break
    let progressed = 0
    for (const row of rows) {
      attempted += 1
      const result = await ctx.cancel(row.id)
      if (result.ok) { cancelled += 1; progressed += 1 } else failures += 1
    }
    if (progressed === 0) break
  }
  if (attempted === 0) return 'merge cancel：无待批合并计划可取消。'
  const remaining = ctx.rows({ queue: 'pending', limit: 1 }).rows.length
  return `merge cancel：已取消 ${cancelled} 条待批合并计划${failures > 0 ? `，${failures} 条取消失败` : ''}${remaining > 0 ? '，仍有待批计划' : ''}。`
}

async function undoText(ctx: MergeCommandContext, parsed: ParsedMergeCommand, sessionId: string | undefined): Promise<string> {
  const runId = flagString(parsed, 'run')
  const txId = flagString(parsed, 'tx')
  if (runId === undefined && txId === undefined) return `${usageOf('undo')}：缺少 --run <runId>（1.0 按事务撤销，target 仅作提示）。`
  const actor: Actor = sessionId === undefined ? { type: 'system' } : { type: 'session', id: sessionId }
  const result = await ctx.undo({ ...(runId === undefined ? {} : { runId }), ...(txId === undefined ? {} : { txId }), actor })
  if (!result.ok) return `merge undo 失败（${result.code ?? 'ERROR'}）：${result.message}`
  return `merge undo：已撤销合并事务 ${result.undoOf ?? '?'}（undo tx ${result.txId ?? '?'}，rev ${result.rev ?? '?'}）；目标与来源已恢复，归档目录已回滚。`
}

function statusText(ctx: MergeCommandContext, parsed: ParsedMergeCommand): string {
  const id = parsed.positionals[0]
  const view = ctx.view()
  if (id !== undefined) {
    const row = [...view.active, ...view.expired].find((item) => item.id === id)
    if (row === undefined) return `merge status：未找到待批行 ${id}（1.0 无 pair 账本；已应用的合并见 merge history / tx）。`
    return [
      `merge status ${row.id}：${row.queue}/${row.state}/${row.stage ?? '-'}${row.expired ? ' [expired]' : ''}`,
      `- pair: ${row.pairKey === '' ? '(unknown)' : row.names.join(' + ')} → ${row.target} (${row.mode})`,
      `- summary: ${row.summary}`,
      ...(row.rationale === '' ? [] : [`- rationale: ${row.rationale}`]),
      ...(row.runId === null ? [] : [`- run: ${row.runId}`]),
    ].join('\n')
  }
  const lines = [`merge status：pending=${view.counts.pending} verify=${view.counts.verify} fuse=${view.counts.fuse} skipped=${view.counts.skipped}；expired=${view.expired.length}。`]
  for (const row of view.active) lines.push(`- ${row.id} | ${row.names.join(' + ')} → ${row.target} (${row.mode}) | ${row.summary}`)
  lines.push('1.0 无 pair 账本/unit journal；合并队列来自待批 merge Proposal。')
  return lines.join('\n')
}

function doctorText(ctx: MergeCommandContext): string {
  const view = ctx.view()
  const status = ctx.status()
  return [
    'merge doctor：',
    `- queue: pending=${view.counts.pending} expired=${view.expired.length} verify=0 fuse=0 skipped=0（无 pair 账本，1.0 设计）`,
    `- screening: deterministic（可解释特征；AuxModel 复核 ${status.screening.auxModel.available ? 'available' : 'AUX_UNAVAILABLE'}）`,
    `- authoring: ${status.authoring.available ? 'live-parent 子代理可用' : `NEEDS_LIVE_SESSION（${AUTHORING_MISSING_TEXT}）`}`,
    `- config: mergeApproval=${String(status.config.approval)} skippedTtlDays=${status.config.skippedTtlDays} runTimeoutMinutes=${status.config.runTimeoutMinutes} pairTimeoutMinutes=${status.config.pairTimeoutMinutes}`,
    `- recovery: 无 unit journal/暂存索引/独立报告文件；事件与事务为唯一权威（无需 reconcile）。`,
  ].join('\n')
}

async function pairText(ctx: MergeCommandContext, parsed: ParsedMergeCommand, sessionId: string | undefined): Promise<string> {
  const [a, b] = parsed.positionals
  if (a === undefined || b === undefined) return `${usageOf('pair')}：需要两个技能名。`
  if (sessionId === undefined) return `merge pair：需要会话上下文（SESSION_REQUIRED）——请在会话内执行 ${a} + ${b}。`
  const status = ctx.status()
  if (!status.authoring.available) return `merge pair：${a} + ${b} ${AUTHORING_MISSING_TEXT}；当前未接线（NEEDS_LIVE_SESSION），未创建暂存/行，未伪造合并。`
  const target = flagString(parsed, 'target')
  const mode = flagString(parsed, 'mode')
  if (target === undefined || target === '' || (mode !== 'merge-into-existing' && mode !== 'create-umbrella')) {
    return 'merge pair：需要 --target <name> 与 --mode <merge-into-existing|create-umbrella> 才能启动作者阶段。'
  }
  const runtime = ctx as unknown as {
    runAuthoring?: (input: Record<string, unknown>) => Promise<Record<string, unknown>>
    submit?: (plan: unknown) => Promise<Record<string, unknown>>
  }
  if (typeof runtime.runAuthoring !== 'function' || typeof runtime.submit !== 'function') {
    return 'merge pair：作者端口缺少 runAuthoring/submit，无法创建待批 Proposal。'
  }
  try {
    const result = await runtime.runAuthoring({
      actor: { type: 'user' },
      origin: 'command',
      pair: { a, b },
      decision: { shouldMerge: true, target, mode, sources: [a, b], rationale: 'merge pair command' },
      childId: sessionId,
    })
    if (result.ok !== true) return `merge pair 失败（${String(result.code ?? 'ERROR')}）：${String(result.message ?? '')}`
    if (typeof result.proposalId === 'string' && result.proposalId !== '') {
      return `merge pair：已生成待批合并 Proposal（${result.proposalId}），批准后生效。`
    }
    const plan = result.plan as { policy?: Record<string, unknown> } | undefined
    if (plan === undefined) return 'merge pair 失败（PLAN_INVALID）：作者阶段未生成计划。'
    plan.policy = { ...(plan.policy ?? {}), requiresApproval: true, pendingOnly: false }
    const submitted = await runtime.submit(plan)
    if (submitted.ok !== true) return `merge pair 提交失败（${String(submitted.code ?? 'ERROR')}）：${String(submitted.message ?? '')}`
    return submitted.pending === true
      ? `merge pair：已生成待批合并 Proposal（${String(submitted.proposalId ?? '')}），批准后生效。`
      : `merge pair：已生成并应用合并（${String(submitted.txId ?? '')}）。`
  } catch (error) {
    return `merge pair 失败：${error instanceof Error ? error.message : String(error)}`
  }
}

async function resumeText(ctx: MergeCommandContext, parsed: ParsedMergeCommand): Promise<string> {
  const clearId = flagString(parsed, 'clear') ?? parsed.positionals[0]
  if (clearId !== undefined) {
    const result = await ctx.cancel(clearId)
    return result.ok ? `merge resume --clear：已清除待批合并计划 ${clearId}（${result.message}）。` : `merge resume --clear 失败（${result.code ?? 'ERROR'}）：${result.message}`
  }
  return 'merge resume：1.0 不保留暂存树/unit journal（崩溃只丢 authoring，可重跑）；无缓存运行可恢复。待批 proposal 请用 approve/reject 处理。'
}

function reportText(ctx: MergeCommandContext, parsed: ParsedMergeCommand): string {
  const id = parsed.positionals[0]
  const lines = ['merge report：1.0 不写独立报告文件；合并结果记录在 tx + merge.applied 事件与 merge history 中（见 /evolution merge status / 历史）。']
  if (id !== undefined) {
    const view = ctx.view()
    const row = [...view.active, ...view.expired].find((item) => item.id === id)
    if (row === undefined) lines.push(`- ${id}: 未找到待批行（已应用的合并见 history / tx）。`)
    else {
      lines.push(`- ${row.id} | ${row.names.join(' + ')} → ${row.target} (${row.mode})`)
      lines.push(`- summary: ${row.summary}`)
      lines.push(`- rationale: ${row.rationale}`)
    }
  }
  return lines.join('\n')
}

/**
 * Execute one `/evolution merge ...` raw input against the merge service and return user-facing
 * text (old stdout semantics; typed failures are reported in text, never faked as success).
 */
export async function runMergeCommand(ctx: MergeCommandContext, rawInput: string, opts: { agent?: unknown; signal?: AbortSignal } = {}): Promise<string> {
  const parsed = parseMergeCommand(rawInput)
  const sessionId = sessionIdOf(opts.agent)
  const verb = parsed.verb
  switch (verb) {
    case null:
    case 'help':
      return `merge 子命令：${VERBS.join(' | ')}（1.0：确定性预筛 + merge.author Job 作者 + TxPlan/Proposal；无 pair 账本/unit journal）`
    case 'scan':
    case 'candidates':
      return scanText(ctx)
    case 'pending':
      return rowsText(ctx, parsed, 'pending')
    case 'status':
      return statusText(ctx, parsed)
    case 'report':
      return reportText(ctx, parsed)
    case 'doctor':
      return doctorText(ctx)
    case 'runs':
      return 'merge runs：1.0 无 pair/run 账本与独立运行记录；合并由 TxPlan/Proposal/tx 记录（无历史 run 可列）。'
    case 'skipped':
      return flagString(parsed, 'restore') !== undefined
        ? 'merge skipped --restore：1.0 无 skipped 账本，无可恢复项。'
        : 'merge skipped：1.0 无 skipped 账本；未合并的候选不会被写入跳过队列。'
    case 'reconcile':
      return 'merge reconcile：1.0 无 pair 账本/暂存索引/unit journal，无需清理；event/tx 为唯一权威。'
    case 'approve':
      return decisionText(ctx, parsed, 'approve', sessionId)
    case 'reject':
      return decisionText(ctx, parsed, 'reject', sessionId)
    case 'cancel':
      return cancelText(ctx, parsed, false)
    case 'discard':
      return cancelText(ctx, parsed, true)
    case 'undo':
      return undoText(ctx, parsed, sessionId)
    case 'resume':
      return resumeText(ctx, parsed)
    case 'pair':
      return pairText(ctx, parsed, sessionId)
    default:
      return `merge：未知子命令 ${verb}。可用：${VERBS.join('|')}`
  }
}
