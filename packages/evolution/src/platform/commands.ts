/**
 * Platform commands: `/evolution` (the 29 declarations of C1 §A), `/graph [detail|edit|delete] <nodeId> [text]`
 * and `/skill-domain status|generate`. Parsing, text rendering and service/op dispatch only: reads/writes go
 * through the shared op layer (platform/routes.ts — same code the exact routes use) or a G3 row service
 * resolved lazily via `deps.services`; a missing/disabled service answers a typed error, never a fake result.
 * Errors are `[CODE] {json params}`; wording/8-language rendering belongs to the client layer.
 */
import {
  type ApprovalPendingData, type ContractErrorCode, type DoctorReport, type HealthRowsData, type HistoryVersionsData,
  type ParamsViewData,
} from '../shared/contract.ts'
import { isEvolutionError } from '../shared/errors.ts'
import { OpError, approvalGateOn, runCommandOp, runQueryOp, serviceOf, type ApiDeps, type GraphNodeReadLike } from './routes.ts'

export interface CommandFlagDef { name: string; kind: 'boolean' | 'value' }
export interface CommandPosDef { name: string; required: boolean; variadic?: boolean }
export interface EvolutionCommandDef { id: string; words: readonly string[]; flags: readonly CommandFlagDef[]; positionals: readonly CommandPosDef[]; usage: string; summary: string; forwards?: boolean }

const f = (spec: string): CommandFlagDef => spec.endsWith('=') ? { name: spec.slice(0, -1), kind: 'value' } : { name: spec, kind: 'boolean' }
const p = (spec: string): CommandPosDef => spec.endsWith('?...') ? { name: spec.slice(0, -3), required: false, variadic: true } : spec.endsWith('?') ? { name: spec.slice(0, -1), required: false } : spec.endsWith('!') ? { name: spec.slice(0, -1), required: true } : { name: spec, required: true }
function def(id: string, words: readonly string[], usage: string, summary: string, flags: readonly string[] = [], positionals: readonly string[] = [], forwards = false): EvolutionCommandDef {
  return { id, words, usage, summary, flags: flags.map(f), positionals: positionals.map(p), ...(forwards ? { forwards: true } : {}) }
}

/** The 29 `/evolution` declarations in old help order (C1 §A; `migrate state` is retired → NOT_SUPPORTED). */
export const EVOLUTION_COMMANDS: readonly EvolutionCommandDef[] = [
  def('merge', ['merge'], 'merge <subcommand> [<args>]', '转发 merge 子命令', [], [], true),
  def('pending', ['pending'], 'pending [--detail]', '列出待批准的提案', ['detail']),
  def('approve', ['approve'], 'approve <id>', '批准并应用一条待批提案', [], ['id!']),
  def('reject', ['reject'], 'reject <id>', '拒绝一条待批提案', [], ['id!']),
  def('release', ['release'], 'release <id>', '释放待批占用（1.0 无 executing 认领：typed NOT_SUPPORTED）', [], ['id!']),
  def('doctor', ['doctor'], 'doctor [--json]', '运行态诊断报告（与诊断卡同源）', ['json']),
  def('curator', ['curator'], 'curator run|pause|resume|status|report|scope', '整理器运行/暂停/状态/报告/范围', [], ['args?...']),
  def('migrate.state', ['migrate', 'state'], 'migrate state [--dry-run] [--to v2] [--revert] [--skills-root <dir>] [--memory-root <dir>] [--discovery-root <dir>] [--feedback-path <file>]', '旧 state 迁移（已由 migrate home 取代）', ['dry-run', 'to=', 'revert', 'skills-root=', 'memory-root=', 'discovery-root=', 'feedback-path='], ['args?...']),
  def('mutations', ['mutations'], 'mutations', '最近的技能变更记录', [], ['args?...']),
  def('restore', ['restore'], 'restore', '整树快照恢复（1.0 以逐事务 undo/restore 取代）', [], ['args?...']),
  def('skill.restore', ['skill', 'restore'], 'skill restore <name>', '从归档恢复技能', [], ['name!']),
  def('skill.history', ['skill', 'history'], 'skill history <name>', '列出技能的内容/支持文件历史', [], ['name!']),
  def('skill.undo', ['skill', 'undo'], 'skill undo <name> [--to v<N>] [--unit <id>]', '把技能恢复到某个历史版本', ['to=', 'unit='], ['name!']),
  def('skill.pin', ['skill', 'pin'], 'skill pin <name>', '固定技能（保护其不被删除/整理）', [], ['name?']),
  def('skill.unpin', ['skill', 'unpin'], 'skill unpin <name>', '取消固定技能', [], ['name?']),
  def('propose', ['propose'], 'propose', 'keep 提案轮次（1.0 已移除，typed NOT_IMPLEMENTED）'),
  def('skills.health', ['skills', 'health'], 'skills health', '按规则聚合的技能健康视图'),
  def('skills.refresh', ['skills', 'refresh'], 'skills refresh', '显式同步外部技能/记忆根并失效缓存'),
  def('learn', ['learn'], 'learn [request]', '学习提示注入（1.0 需 review 提示端口）', [], ['request?...']),
  def('review', ['review'], 'review [memory|skill|combined]', '复核提示注入（1.0 需 review 提示端口）', [], ['target?']),
  def('maintain', ['maintain'], 'maintain [--timeout=<ms> | --facts]', '运行维护扫描/确定性 facts 预览', ['timeout=', 'facts'], ['args?...']),
  def('maintain.status', ['maintain', 'status'], 'maintain status [<id>]', '维护运行状态', [], ['id?']),
  def('maintain.report', ['maintain', 'report'], 'maintain report [<id>]', '读取维护报告', [], ['id?']),
  def('maintain.handoff', ['maintain', 'handoff'], 'maintain handoff [<id>]', '生成维护 handoff 提示（指向报告）', [], ['id?']),
  def('maintain.cancel', ['maintain', 'cancel'], 'maintain cancel [<id>]', '取消本进程拥有的维护运行', [], ['id?']),
  def('params', ['params'], 'params [--group <name>] [--json]', '只读参数诊断视图（99 条，含层级/来源/取值）', ['group=', 'json']),
  def('offload', ['offload'], 'offload <name> [--heading <heading>] [--dry-run]', '治理子代理：把正文小节下放到 references（1.0 需子代理端口）', ['heading=', 'dry-run'], ['name!']),
  def('condense', ['condense'], 'condense <name> [--dry-run]', '治理子代理：压缩技能正文（1.0 需子代理端口）', ['dry-run'], ['name!']),
  def('replay', ['replay'], 'replay', '回放对比报告（活动/事务重建）'),
]
/** The 29 declared ids in help order (parity/tests read this single list). */
export const EVOLUTION_COMMAND_IDS: readonly string[] = EVOLUTION_COMMANDS.map((item) => item.id)
const VALUE_FLAGS: ReadonlySet<string> = new Set(EVOLUTION_COMMANDS.flatMap((item) => item.flags.filter((flag) => flag.kind === 'value').map((flag) => flag.name)))

/* Parsing. */
export type ParseFailureKind = 'unknown-subcommand' | 'unknown-flag' | 'missing-value'
export interface ParseFailure { kind: ParseFailureKind; name: string; flag?: string }
export interface ParsedEvolutionLine { def?: EvolutionCommandDef; flags: ReadonlyMap<string, string | true>; positionals: readonly string[]; args: readonly string[]; failure?: ParseFailure }
/** Split a line into tokens; double quotes group one token (old `restructure` heading form). */
function tokenize(input: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quoted = false
  for (const char of input.trim()) {
    if (char === '"') { quoted = !quoted; continue }
    if (!quoted && /\s/.test(char)) { if (current !== '') { tokens.push(current); current = '' } continue }
    current += char
  }
  if (current !== '') tokens.push(current)
  return tokens
}
function resolveDef(name: string, positionals: readonly string[]): EvolutionCommandDef | undefined {
  let found: EvolutionCommandDef | undefined
  for (const item of EVOLUTION_COMMANDS) {
    if (item.words.every((word, index) => (index === 0 ? name : positionals[index - 1]) === word) && (found === undefined || item.words.length > found.words.length)) found = item
  }
  return found
}
/** Parse the text after `/evolution` into flags, positionals, the resolved declaration and its args. */
export function parseEvolutionLine(input: string): ParsedEvolutionLine {
  const tokens = tokenize(input)
  const first = tokens[0]
  if (first === undefined) return { flags: new Map(), positionals: [], args: [] }
  const name = first.toLowerCase()
  const rest = tokens.slice(1)
  const flags = new Map<string, string | true>()
  const positionals: string[] = []
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]!
    if (!token.startsWith('--')) { positionals.push(token); continue }
    const equals = token.indexOf('=')
    const flagName = (equals < 0 ? token : token.slice(0, equals)).slice(2)
    const inline = equals < 0 ? undefined : token.slice(equals + 1)
    if (VALUE_FLAGS.has(flagName)) {
      if (inline !== undefined) { flags.set(flagName, inline); continue }
      const next = rest[index + 1]
      if (next === undefined || next.startsWith('--')) return { flags, positionals, args: [], failure: { kind: 'missing-value', name, flag: flagName } }
      flags.set(flagName, next)
      index += 1
      continue
    }
    flags.set(flagName, inline !== undefined ? inline : true)
  }
  const resolved = resolveDef(name, positionals)
  if (resolved === undefined) return { flags, positionals, args: [], failure: { kind: 'unknown-subcommand', name } }
  if (resolved.forwards === true) return { def: resolved, flags, positionals, args: positionals.slice(resolved.words.length - 1) }
  const base = resolved.words.length - 1
  const requiredCount = base + resolved.positionals.filter((item) => item.required).length
  const maxCount = base + (resolved.positionals.some((item) => item.variadic === true) ? Number.POSITIVE_INFINITY : resolved.positionals.length)
  if (positionals.length < requiredCount || positionals.length > maxCount) return { flags, positionals, args: [], failure: { kind: 'unknown-subcommand', name } }
  const allowed = new Set(resolved.flags.map((flag) => flag.name))
  for (const [flag, value] of flags) {
    if (!allowed.has(flag)) return { flags, positionals, args: [], failure: { kind: 'unknown-flag', name, flag: typeof value === 'string' ? `${flag}=${value}` : flag } }
    if (typeof value === 'string' && resolved.flags.some((item) => item.name === flag && item.kind === 'boolean')) return { flags, positionals, args: [], failure: { kind: 'unknown-flag', name, flag: `${flag}=${value}` } }
  }
  return { def: resolved, flags, positionals, args: positionals.slice(base) }
}

/* Result + text helpers. */
export type CommandResultLike = { kind: 'success'; text: string } | { kind: 'error'; text: string }
const ok = (text: string): CommandResultLike => ({ kind: 'success', text })
const err = (text: string): CommandResultLike => ({ kind: 'error', text })
function fmtError(code: ContractErrorCode, params: Record<string, unknown>): string { return `[${code}] ${JSON.stringify(params)}` }
function fail(code: ContractErrorCode, params: Record<string, unknown> = {}): CommandResultLike { return err(fmtError(code, params)) }
function failFromError(error: unknown): CommandResultLike {
  if (error instanceof OpError) return fail(error.code, error.params)
  if (isEvolutionError(error)) return fail(error.code, error.params)
  return fail('INTERNAL_ERROR', { detail: error instanceof Error ? error.message : String(error) })
}
export function renderHint(): string { return EVOLUTION_COMMANDS.map((item) => item.usage).join(' | ') }
export function renderHelp(): string {
  return [`可用的 /evolution 子命令（共 ${EVOLUTION_COMMANDS.length} 项）：`, '', ...EVOLUTION_COMMANDS.map((item) => `  ${item.usage.padEnd(44)} ${item.summary}`)].join('\n')
}
const json = (value: unknown): string => JSON.stringify(value, null, 2)
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
/** Human text for a service result: its `message` when present, else pretty JSON. */
function formatResult(value: unknown): string {
  if (value === null || value === undefined) return '（无）'
  if (typeof value === 'string') return value
  if (isRecord(value) && typeof value.message === 'string' && value.message !== '') return value.message
  if (isRecord(value) && typeof value.report === 'string') return value.report
  return json(value)
}
function formatPending(data: ApprovalPendingData, detail: boolean): string {
  if (data.rows.length === 0) return '当前没有待批准的提案。'
  const lines = data.rows.map((row) => [row.id, row.kind, row.expired === true ? 'expired' : row.status, `ops=${row.operationCount}`, row.summary, ...(detail ? [`title=${row.title}`, `applicable=${String(row.applicable)}`, `actions=${row.actions.join('|')}`] : [])].join('\t'))
  return [`待批准的提案（共 ${data.rows.length} 条）：`, ...lines].join('\n')
}
function formatDoctor(report: DoctorReport): string {
  const lines = [`Doctor @ ${new Date(report.generatedAt).toISOString()}`]
  for (const fact of report.view.facts) lines.push(`  [${fact.status}] ${fact.key}: ${fact.detail ?? ''}`)
  for (const fact of report.view.runtime) lines.push(`  runtime [${fact.status}] ${fact.key}: ${fact.detail ?? ''}`)
  lines.push(`  home: rev=${report.home.revision} contentRev=${report.home.contentRevision} skills=${report.home.skills} pending=${report.home.pendingProposals} runs=${report.home.runningRuns} dirty=${report.home.dirty}`)
  lines.push(`  services: ${Object.entries(report.services).map(([name, state]) => `${name}=${state}`).join(', ')}`)
  lines.push(`  diagnostics: ${report.diagnostics.length} entry(ies)`)
  return lines.join('\n')
}
function formatParams(data: ParamsViewData, asJson: boolean): string {
  if (asJson) return json({ params: data.params })
  const lines = data.params.map((row) => `${row.id}\t${row.group}\t${row.tier}\t${row.applies}\t${row.source}${row.alias !== undefined && row.alias !== row.id ? `\t(legacy: ${row.alias})` : ''}${row.value === undefined ? '' : `\t${JSON.stringify(row.value)}`}`)
  return [...lines, `共 ${data.params.length} 项参数；分组：${data.groups.join(', ')}`].join('\n')
}
function formatVersions(data: HistoryVersionsData): string {
  if (data.content.length === 0 && data.support.length === 0) return `技能「${data.name}」没有历史记录。`
  const line = (row: HistoryVersionsData['content'][number], chain: string): string => `${chain}\tv${row.v}\t${row.actionKind}(${row.action})\t${row.chars} chars\t${new Date(row.at).toISOString()}${row.summary !== undefined ? `\t${row.summary}` : ''}`
  return [`技能「${data.name}」历史：内容 ${data.content.length} 条，支持文件 ${data.support.length} 条`, ...data.content.map((row) => line(row, 'content')), ...data.support.map((row) => line(row, 'support'))].join('\n')
}
function formatHealth(data: HealthRowsData, usageObserved: boolean): string {
  const rows = data.rows as Array<{ name?: unknown; verdict?: unknown }>
  const counts = new Map<string, number>()
  for (const row of rows) { const verdict = String(row.verdict ?? 'unknown'); counts.set(verdict, (counts.get(verdict) ?? 0) + 1) }
  const summary = ['healthy', 'warn', 'needs-restructure', 'error', 'unreadable'].map((key) => `${key}=${counts.get(key) ?? 0}`).join(' ')
  const attention = rows.filter((row) => row.verdict !== 'healthy').map((row) => `  ${String(row.name ?? '?')}\t${String(row.verdict ?? 'unknown')}`)
  const lines: string[] = []
  if (!usageObserved) lines.push('注意：尚无使用观察（view_count=0 不是健康证据）。')
  lines.push(`健康视图（scan=${data.scan.status}${data.truncated ? ', truncated' : ''}）：${summary}`)
  if (rows.length === 0) lines.push('没有可评估的技能。')
  else if (attention.length > 0) lines.push('需要关注：', ...attention)
  else lines.push('所有技能均为 healthy。')
  return lines.join('\n')
}

/* `/evolution` dispatch: parse → one of two grouped dispatchers (each stays well under 100 lines). */
interface CuratorLike {
  run(input: { ignoreGates?: boolean }): unknown
  pause(paused: boolean): unknown
  status(): unknown
  report(runId?: string): unknown
  scope(): unknown
  proposeKeeps?(): { ok: boolean; message: string; code?: string }
  restoreSnapshot?(): { ok: boolean; message: string; code?: string }
  mutations?(limit?: number): Array<{ at: number; skillId: string; action: string; summary?: string }>
}
interface MaintenanceLike { status(runId?: string): unknown; report(runId?: string): unknown; handoff?(runId?: string): { ok: boolean; message?: string; code?: string; prompt?: string } }
type InvocationLike = { rawInput?: string; agent?: unknown; signal?: AbortSignal }

function parseVersionFlag(raw: string | true | undefined): number | undefined {
  if (raw === undefined) return undefined
  const match = typeof raw === 'string' ? /^v?([1-9]\d*)$/.exec(raw.trim()) : null
  if (match === null) throw new OpError('BAD_REQUEST', { field: 'to', value: typeof raw === 'string' ? raw : null, reason: 'version-format' })
  const value = Number(match[1])
  if (!Number.isSafeInteger(value)) throw new OpError('BAD_REQUEST', { field: 'to', value: raw, reason: 'version-format' })
  return value
}
function parseTimeoutFlag(raw: string | true | undefined): number | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw.trim())) throw new OpError('BAD_REQUEST', { field: 'timeout', value: typeof raw === 'string' ? raw : null, reason: 'positive-integer-required' })
  return Number(raw.trim())
}
const opFail = (error: { code: ContractErrorCode; params?: Record<string, unknown> }): CommandResultLike => fail(error.code, error.params ?? {})

/** Run one `/evolution <line>`; the single dispatch net for every declared subcommand. */
export async function runEvolutionCommand(rawInput: string, deps: ApiDeps, invocation: InvocationLike = {}): Promise<CommandResultLike> {
  try {
    const input = rawInput.trim().replace(/\s+/g, ' ')
    if (input === '' || input === 'help') return ok(renderHelp())
    const parsed = parseEvolutionLine(input)
    if (parsed.def === undefined || parsed.failure !== undefined) {
      const failure = parsed.failure ?? { kind: 'unknown-subcommand' as const, name: input.split(' ')[0] ?? '' }
      const params = { command: '/evolution', reason: failure.kind, ...(failure.name !== '' ? { name: failure.name } : {}), ...(failure.flag !== undefined ? { flag: `--${failure.flag}` } : {}) }
      return err(`${fmtError('BAD_REQUEST', params)}\n${renderHint()}`)
    }
    const { def: cmd, flags, args } = parsed
    if (cmd.id === 'doctor' || cmd.id === 'curator' || cmd.id === 'mutations' || cmd.id === 'migrate.state' || cmd.id === 'params' || cmd.id === 'replay' || cmd.id.startsWith('maintain')) return await runOpsCommand(cmd, flags, args, deps)
    return await runWriteCommand(cmd, flags, args, input, deps, invocation)
  } catch (error) {
    return failFromError(error)
  }
}

/** Read/ops group: doctor, curator, mutations, migrate.state, maintain*, params, replay. */
async function runOpsCommand(cmd: EvolutionCommandDef, flags: ReadonlyMap<string, string | true>, args: readonly string[], deps: ApiDeps): Promise<CommandResultLike> {
  switch (cmd.id) {
    case 'doctor': {
      const outcome = await runQueryOp('doctor.view', {}, deps)
      return outcome.ok ? ok(flags.has('json') ? json(outcome.data) : formatDoctor(outcome.data as DoctorReport)) : opFail(outcome.error)
    }
    case 'curator': {
      const verb = args[0]
      const svc = serviceOf<CuratorLike>(deps, 'evolutionCurator')
      if (verb === 'run') return ok(formatResult(await svc.run({ ignoreGates: true })))
      if (verb === 'pause') return ok(formatResult(await svc.pause(true)))
      if (verb === 'resume') return ok(formatResult(await svc.pause(false)))
      if (verb === 'status') return ok(formatResult(await svc.status()))
      if (verb === 'report') return ok(formatResult(await svc.report(args[1])))
      if (verb === 'scope') return ok(formatResult(await svc.scope()))
      return fail('BAD_REQUEST', { command: 'curator', field: 'verb', value: verb ?? null, allowed: ['run', 'pause', 'resume', 'status', 'report', 'scope'] })
    }
    case 'mutations': {
      const svc = serviceOf<CuratorLike>(deps, 'evolutionCurator')
      if (typeof svc.mutations !== 'function') return fail('NOT_IMPLEMENTED', { command: 'mutations', reason: 'curator.mutations is not available' })
      const rows = await svc.mutations(5)
      return !Array.isArray(rows) || rows.length === 0 ? ok('没有变更记录。') : ok(rows.map((row) => `${new Date(row.at).toISOString()}\t${row.skillId}\t${row.action}\t${row.summary ?? ''}`).join('\n'))
    }
    case 'migrate.state': return fail('NOT_SUPPORTED', { command: 'migrate state', replacement: 'migrate home' })
    case 'maintain': {
      if (args.length > 0) return fail('BAD_REQUEST', { command: 'maintain', reason: 'unknown-args', args })
      const facts = flags.has('facts')
      const timeoutMs = parseTimeoutFlag(flags.get('timeout'))
      const outcome = await runCommandOp('maintenance.run', { mode: facts ? 'facts' : 'probe', ...(timeoutMs !== undefined && !facts ? { timeoutMs } : {}) }, deps)
      if (!outcome.ok) return opFail(outcome.error)
      return isRecord(outcome.data) && typeof outcome.data.report === 'string' && typeof outcome.data.message !== 'string' ? ok(outcome.data.report) : ok(formatResult(outcome.data))
    }
    case 'maintain.status': {
      const result = await serviceOf<MaintenanceLike>(deps, 'evolutionMaintenance').status(args[0])
      return ok(result === null || result === undefined ? '没有维护运行记录。' : formatResult(result))
    }
    case 'maintain.report': {
      const result = await serviceOf<MaintenanceLike>(deps, 'evolutionMaintenance').report(args[0])
      if (result === null || result === undefined) return ok('没有找到维护报告。')
      return isRecord(result) && typeof result.report === 'string' ? ok(result.report) : ok(formatResult(result))
    }
    case 'maintain.handoff': {
      const outcome = await runCommandOp('maintenance.handoff', args[0] !== undefined ? { runId: args[0] } : {}, deps)
      if (!outcome.ok) return opFail(outcome.error)
      return isRecord(outcome.data) && typeof outcome.data.prompt === 'string' && outcome.data.prompt !== '' ? ok(outcome.data.prompt) : ok(formatResult(outcome.data))
    }
    case 'maintain.cancel': {
      const outcome = await runCommandOp('maintenance.cancel', args[0] !== undefined ? { runId: args[0] } : {}, deps)
      return outcome.ok ? ok(formatResult(outcome.data)) : opFail(outcome.error)
    }
    case 'params': {
      const group = flags.get('group')
      if (group !== undefined && typeof group !== 'string') return fail('BAD_REQUEST', { command: 'params', field: 'group', reason: 'value-required' })
      const outcome = await runQueryOp('params.view', group !== undefined ? { group } : {}, deps)
      return outcome.ok ? ok(formatParams(outcome.data as ParamsViewData, flags.has('json'))) : opFail(outcome.error)
    }
    case 'replay': {
      if (deps.replay === null) return fail('SERVICE_UNAVAILABLE', { service: 'replay' })
      const result = deps.replay.replay()
      return result.available ? ok(result.report) : fail('SERVICE_UNAVAILABLE', { service: 'replay', reason: 'disabled' })
    }
    default: return fail('UNKNOWN_OP', { command: cmd.id })
  }
}

/** Write/approval group: merge, pending/approve/reject/release, skill.*, propose, restore, skills.*, learn, review, governance. */
async function runWriteCommand(cmd: EvolutionCommandDef, flags: ReadonlyMap<string, string | true>, args: readonly string[], input: string, deps: ApiDeps, invocation: InvocationLike): Promise<CommandResultLike> {
  switch (cmd.id) {
    case 'merge': {
      const svc = serviceOf<{ run(raw: string, opts?: { agent?: unknown; signal?: AbortSignal }): Promise<string | { ok?: boolean; text?: string }> }>(deps, 'evolutionMerge')
      const result = await svc.run(input, { ...(invocation.agent !== undefined ? { agent: invocation.agent } : {}), ...(invocation.signal !== undefined ? { signal: invocation.signal } : {}) })
      if (typeof result === 'string') return ok(result)
      return isRecord(result) && typeof result.text === 'string' ? (result.ok === false ? err(result.text) : ok(result.text)) : ok(formatResult(result))
    }
    case 'pending': {
      const outcome = await runQueryOp('approval.pending', {}, deps)
      return outcome.ok ? ok(formatPending(outcome.data as ApprovalPendingData, flags.has('detail'))) : opFail(outcome.error)
    }
    case 'approve': case 'reject': case 'release': {
      const outcome = await runCommandOp(`approval.${cmd.id}`, { id: args[0] ?? '' }, deps)
      return outcome.ok ? ok(formatResult(outcome.data)) : opFail(outcome.error)
    }
    case 'skill.restore': {
      const outcome = await runCommandOp('skills.restore', { name: args[0] ?? '' }, deps)
      return outcome.ok ? ok(formatResult(outcome.data)) : opFail(outcome.error)
    }
    case 'skill.history': {
      const outcome = await runQueryOp('history.versions', { name: args[0] ?? '' }, deps)
      return outcome.ok ? ok(formatVersions(outcome.data as HistoryVersionsData)) : opFail(outcome.error)
    }
    case 'skill.undo': {
      const to = flags.get('to')
      const unit = flags.get('unit')
      if (to !== undefined && unit !== undefined) return fail('BAD_REQUEST', { command: 'skill undo', field: 'to', reason: 'to-unit-mutex' })
      const version = parseVersionFlag(to)
      if (unit !== undefined && typeof unit !== 'string') return fail('BAD_REQUEST', { command: 'skill undo', field: 'unit', reason: 'value-required' })
      const outcome = await runCommandOp('history.undo', { name: args[0] ?? '', ...(version !== undefined ? { v: version } : {}), ...(typeof unit === 'string' ? { unitId: unit } : {}) }, deps)
      return outcome.ok ? ok(formatResult(outcome.data)) : opFail(outcome.error)
    }
    case 'skill.pin': case 'skill.unpin': {
      const name = args[0]
      if (name === undefined || name === '') return fail('BAD_REQUEST', { command: `skill ${cmd.words[1]}`, field: 'name', reason: 'required' })
      const outcome = await runCommandOp(cmd.id === 'skill.pin' ? 'skills.pin' : 'skills.unpin', { name }, deps)
      return outcome.ok ? ok(formatResult(outcome.data)) : opFail(outcome.error)
    }
    case 'propose': {
      const svc = serviceOf<CuratorLike>(deps, 'evolutionCurator')
      if (typeof svc.proposeKeeps !== 'function') return fail('NOT_IMPLEMENTED', { command: 'propose', reason: 'keep proposals were removed in 1.0' })
      const result = await svc.proposeKeeps()
      if (result.ok === false) return fail(result.code === 'NOT_IMPLEMENTED' ? 'NOT_IMPLEMENTED' : 'VALIDATION_FAILED', { command: 'propose', reason: result.message })
      return ok(result.message)
    }
    case 'restore': {
      const svc = serviceOf<CuratorLike>(deps, 'evolutionCurator')
      if (typeof svc.restoreSnapshot !== 'function') return fail('NOT_IMPLEMENTED', { command: 'restore', reason: 'whole-tree snapshot restore is not available in 1.0; use skill restore/skill undo or per-tx undo' })
      const result = await svc.restoreSnapshot()
      if (result.ok === false) return fail(result.code === 'NOT_IMPLEMENTED' ? 'NOT_IMPLEMENTED' : 'VALIDATION_FAILED', { command: 'restore', reason: result.message })
      return ok(result.message)
    }
    case 'skills.health': {
      const outcome = await runQueryOp('skillHealth.rows', {}, deps)
      return outcome.ok ? ok(formatHealth(outcome.data as HealthRowsData, deps.usage.usageObserved())) : opFail(outcome.error)
    }
    case 'skills.refresh': {
      const summary = await deps.refreshSkills()
      return ok(`已刷新：imported=${summary.imported} deleted=${summary.deleted} issues=${summary.issues} rev=${summary.rev}`)
    }
    case 'learn': return fail('NOT_IMPLEMENTED', { command: 'learn', reason: 'learn prompt injection is not available in 1.0: the review prompt port is not mounted' })
    case 'review': {
      const target = args[0]
      if (target !== undefined && !['memory', 'skill', 'combined'].includes(target)) return fail('BAD_REQUEST', { command: 'review', field: 'target', value: target, reason: 'usage-memory-skill-combined' })
      return fail('NOT_IMPLEMENTED', { command: 'review', reason: 'review prompt injection is not available in 1.0: the review prompt port is not mounted' })
    }
    case 'offload': case 'condense': return fail('NOT_IMPLEMENTED', { command: cmd.id, name: args[0] ?? null, reason: 'governance subagent runs are not available in 1.0: the subagent port is not mounted' })
    default: return fail('UNKNOWN_OP', { command: cmd.id })
  }
}

/* `/graph` and `/skill-domain`. */
function graphFailure(result: GraphNodeReadLike, nodeId: string): CommandResultLike {
  if (result.code === 'disabled') return fail('SERVICE_UNAVAILABLE', { service: 'graph', reason: 'disabled' })
  if (result.code === 'invalid-id') return fail('BAD_REQUEST', { command: 'graph', field: 'nodeId', nodeId, reason: 'invalid-id' })
  if (result.code === 'not-found') return fail('NOT_FOUND', { command: 'graph', nodeId })
  if (result.code === 'unreadable') return fail('SERVICE_UNAVAILABLE', { service: 'graph', reason: 'unreadable', nodeId })
  if (result.code === 'stale') return fail('STALE', { command: 'graph', nodeId, reason: 'graph-stale-memory-index' })
  return fail('VALIDATION_FAILED', { command: 'graph', nodeId, detail: result.message })
}
async function graphWrite(kind: 'edit' | 'delete', id: string, text: string | undefined, deps: ApiDeps): Promise<CommandResultLike> {
  const graph = deps.graph
  if (graph === null) return fail('SERVICE_UNAVAILABLE', { service: 'graph' })
  const parsed = graph.parseNodeId(id)
  if (parsed === null) return fail('BAD_REQUEST', { command: `graph ${kind}`, field: 'nodeId', nodeId: id, reason: 'invalid-id' })
  if (parsed.kind === 'skill') {
    const result = kind === 'edit'
      ? await deps.write.execute({ action: 'update', args: { name: parsed.name, content: text ?? '' }, actor: { type: 'user' }, origin: 'command' })
      : await deps.write.execute({ action: 'delete', args: { name: parsed.name, summary: `graph delete ${parsed.name}` }, actor: { type: 'user' }, origin: 'command' })
    return result.ok ? ok(result.message) : fail('VALIDATION_FAILED', { command: `graph ${kind}`, name: parsed.name, detail: result.message })
  }
  if (kind === 'edit' && (text === undefined || text.trim() === '')) return fail('BAD_REQUEST', { command: 'graph edit', field: 'text', reason: 'required' })
  const check = graph.memoryCheck(parsed, deps.memory.read(parsed.source).entries)
  if (!check.ok) return fail('STALE', { command: `graph ${kind}`, nodeId: id, reason: 'memory-index', detail: check.message ?? null })
  const operations = [kind === 'edit' ? { action: 'replace', old_text: check.entry ?? '', facts: text ?? '' } : { action: 'remove', old_text: check.entry ?? '' }]
  const result = await deps.memory.write({ target: parsed.source, operations, actor: { type: 'user' }, origin: 'command', requiresApproval: approvalGateOn(deps) })
  if (result.noop === true) return ok(result.message)
  if (result.proposal !== undefined) return ok(`已提交待审批（proposal_id: ${result.proposal.proposalId}）；批准后生效。`)
  return ok(result.receipt !== undefined ? `${result.message}（rev ${result.receipt.rev}）` : result.message)
}
/** Run `/graph [detail|edit|delete] <nodeId> [text]` (detail is read-only; edit/delete need an agent). */
export async function runGraphCommand(rawInput: string, deps: ApiDeps, invocation: InvocationLike = {}): Promise<CommandResultLike> {
  try {
    if (deps.config.get<unknown>('review.analyzers.learningGraph.enabled') === false) return fail('SERVICE_UNAVAILABLE', { service: 'graph', reason: 'disabled' })
    if (deps.graph === null) return fail('SERVICE_UNAVAILABLE', { service: 'graph' })
    const graph = deps.graph
    const input = rawInput.trim()
    const detail = /^detail\s+(\S+)$/.exec(input)
    if (detail !== null) {
      const nodeId = detail[1]!
      const result = graph.node(nodeId)
      return result.ok ? ok(result.content ?? result.message) : graphFailure(result, nodeId)
    }
    const edit = /^edit\s+(\S+)\s+([\s\S]+)$/.exec(input)
    if (edit !== null) return invocation.agent === undefined ? fail('SESSION_REQUIRED', { command: '/graph edit', nodeId: edit[1]! }) : await graphWrite('edit', edit[1]!, edit[2]!, deps)
    const remove = /^delete\s+(\S+)$/.exec(input)
    if (remove !== null) return invocation.agent === undefined ? fail('SESSION_REQUIRED', { command: '/graph delete', nodeId: remove[1]! }) : await graphWrite('delete', remove[1]!, undefined, deps)
    if (input !== '') return fail('BAD_REQUEST', { command: 'graph', input, usage: '[detail|edit|delete] <nodeId> [text]' })
    return ok(graph.renderDirectory(graph.readGraph().graph))
  } catch (error) {
    return failFromError(error)
  }
}
/** Run `/skill-domain status|generate`; registration itself is conditional on `skill-search.mode === 'on'`. */
export async function runSkillDomainCommand(rawInput: string, deps: ApiDeps, _invocation: InvocationLike = {}): Promise<CommandResultLike> {
  try {
    if (deps.config.get<unknown>('skill-search.mode') !== 'on') return fail('SERVICE_UNAVAILABLE', { service: 'skill-domain', reason: 'mode-off' })
    const action = rawInput.trim().split(/\s+/)[0] ?? ''
    if (action === 'status') {
      if (deps.domainMap === null) return fail('SERVICE_UNAVAILABLE', { service: 'skill-domain.map' })
      const map = deps.domainMap.read()
      if (map === null) return ok('discovery mode=on; map=absent domains=0 edges=0')
      return ok([`discovery mode=on; map=present mapVersion=${map.mapVersion} domains=${map.domains.length} edges=${map.edges.length}`, ...map.domains.slice(0, 12).map((domain) => `domain\t${domain.id}`)].join('\n'))
    }
    if (action !== 'generate') return fail('BAD_REQUEST', { command: 'skill-domain', usage: 'status | generate' })
    const cwd = deps.config.get<unknown>('skill-search.mapReferenceCwd')
    if (typeof cwd !== 'string' || cwd === '') return fail('SERVICE_UNAVAILABLE', { service: 'skill-domain.generate', reason: 'mapReferenceCwd-missing' })
    return fail('SERVICE_UNAVAILABLE', { service: 'skill-domain.generate', reason: 'no-generation-port' })
  } catch (error) {
    return failFromError(error)
  }
}

/* Platform registration (`ctx.commands.register`, bound via effect). */
export interface CommandContextLike { get(name: string): unknown; inject?(deps: string[], callback: (scope: CommandContextLike) => void): unknown; effect?(execute: () => (() => void) | void): unknown }
interface CommandRegistryLike { register(definition: { name: string; description: string; input?: { hint: string }; handler: (invocation: InvocationLike) => Promise<CommandResultLike> | CommandResultLike }): (() => void) | void }

/**
 * Register `/evolution`, and conditionally `/graph` (learning-graph analyzer on: default) and
 * `/skill-domain` (`skill-search.mode === 'on'`: default off) through the public `commands` registry.
 * Bound to the calling scope (row reload disposes); a missing `commands` service registers nothing.
 */
export function registerCommands(ctx: CommandContextLike, deps: ApiDeps): void {
  const graphEnabled = deps.config.get<unknown>('review.analyzers.learningGraph.enabled') !== false
  const domainEnabled = deps.config.get<unknown>('skill-search.mode') === 'on'
  const entries: Array<{ name: string; description: string; hint: string; run: (inv: InvocationLike) => Promise<CommandResultLike> }> = [
    { name: 'evolution', description: '能力进化：记忆、技能、审批、整理、合并、维护与诊断（/evolution 帮助查看 29 个子命令）', hint: renderHint(), run: (inv) => runEvolutionCommand(inv.rawInput ?? '', deps, inv) },
  ]
  if (graphEnabled && deps.graph !== null) entries.push({ name: 'graph', description: '显示学习图，或对某节点操作：/graph [detail|edit|delete] <nodeId> [text]', hint: '[detail|edit|delete] <nodeId> [text]', run: (inv) => runGraphCommand(inv.rawInput ?? '', deps, inv) })
  if (domainEnabled && deps.domainMap !== null) entries.push({ name: 'skill-domain', description: '查看或生成技能领域图：/skill-domain status|generate', hint: 'status | generate', run: (inv) => runSkillDomainCommand(inv.rawInput ?? '', deps, inv) })
  ctx.inject?.(['commands'], (scope) => {
    const registry = scope.get('commands') as CommandRegistryLike | undefined
    if (registry === undefined || typeof registry.register !== 'function') return
    scope.effect?.(() => {
      const disposers: Array<() => void> = []
      for (const entry of entries) {
        const dispose = registry.register({ name: entry.name, description: entry.description, input: { hint: entry.hint }, handler: (inv: InvocationLike) => entry.run(inv) })
        if (typeof dispose === 'function') disposers.push(dispose)
        if (!deps.commands.includes(entry.name)) deps.commands.push(entry.name)
      }
      return () => {
        for (const dispose of disposers) dispose()
        for (const entry of entries) { const at = deps.commands.indexOf(entry.name); if (at >= 0) deps.commands.splice(at, 1) }
      }
    })
  })
}
