import type { DiagnosticFact, DiagnosticsView, DoctorReport, ParamRow, ParamsViewData } from '../../shared/contract.ts'
import { formatDateTime } from '../core/format.ts'
import type { Translate } from '../i18n/index.ts'
import { groupLabel } from '../i18n/param-copy.ts'

export type CheckStatus = 'ok' | 'warn' | 'error' | 'unknown' | 'disabled'
export interface CheckRow { readonly key: string; readonly label: string; readonly status: CheckStatus; readonly statusLabel: string; readonly detail: string; readonly raw?: string; readonly rawStatus?: string }
export interface CheckSummary { readonly ok: number; readonly warn: number; readonly fail: number; readonly unknown: number }
export interface RunChecksModel { readonly generatedAt: number; readonly rows: readonly CheckRow[]; readonly summary: CheckSummary }
export interface EnvFactRow { readonly key: string; readonly label: string; readonly status: CheckStatus; readonly statusLabel: string; readonly detail: string; readonly raw?: string }
export interface EnvFactsModel { readonly rows: readonly EnvFactRow[]; readonly raw: readonly string[]; readonly lockRaw: string; readonly hostRaw: string }
export interface DoctorHomeRow { readonly key: string; readonly label: string; readonly rawValue: string; readonly plain: string }
export interface DoctorServiceRow { readonly name: string; readonly plain: string; readonly state: string; readonly stateLabel: string }
export interface DoctorRecordRow { readonly area: string; readonly plainArea: string; readonly code: string; readonly detail?: string; readonly at: number; readonly atText: string; readonly count: number }
export interface DoctorModel { readonly generatedAt: number; readonly generatedText: string; readonly checks: RunChecksModel; readonly homeRows: readonly DoctorHomeRow[]; readonly services: readonly DoctorServiceRow[]; readonly records: readonly DoctorRecordRow[]; readonly raw: string }
export interface ParamsModel { readonly all: readonly ParamRow[]; readonly rows: readonly ParamRow[]; readonly groups: readonly string[]; readonly group: string; readonly groupOptions: readonly { readonly value: string; readonly label: string; readonly count: number }[]; readonly unknownGroup?: string; readonly total: number }
export const EXPECTED_CAPABILITIES = 12
export const CAPABILITY_IDS = ['runtime', 'memory', 'skills', 'skill-authoring', 'skill-search', 'skill-health', 'review', 'evolution-approval', 'curator', 'merge', 'maintenance', 'ui'] as const
const SERVICE_PLAIN: Record<string, string> = { evolution: '核心', evolutionMemory: '记忆', evolutionSkills: '技能', evolutionSkillAuthoring: '技能写入', evolutionSearch: '搜索', evolutionSkillHealth: '技能健康', evolutionReview: '复核', evolutionCurator: '自动整理', evolutionMerge: '合并', evolutionMaintenance: '维护' }
export function servicePlainName(name: string, t: Translate): string { return SERVICE_PLAIN[name] === undefined ? name : t(SERVICE_PLAIN[name]!) }
export function statusLabel(t: Translate, status: CheckStatus): string { return status === 'ok' ? t('正常') : status === 'warn' ? t('警告') : status === 'error' ? t('失败') : status === 'disabled' ? t('未启用') : t('未知') }
export function statusTone(status: string): 'ok' | 'warn' | 'danger' | 'info' | 'neutral' { return status === 'ok' ? 'ok' : status === 'warn' ? 'warn' : status === 'error' ? 'danger' : status === 'disabled' ? 'neutral' : 'info' }
const fact = (facts: readonly DiagnosticFact[], key: string): DiagnosticFact | undefined => facts.find((f) => f.key === key)
const parsePairs = (detail: string | undefined): Array<readonly [string, string]> => {
  if (detail === undefined || detail.trim() === '' || /^none\b/i.test(detail.trim())) return []
  return detail.split(/\s*,\s*/).map((part) => { const i = part.indexOf('='); return i < 0 ? [part.trim(), ''] as const : [part.slice(0, i).trim(), part.slice(i + 1).trim()] as const }).filter(([k]) => k !== '')
}
export function plainServiceSummary(detail: string | undefined, t: Translate): { readonly status: CheckStatus; readonly text: string } {
  const pairs = parsePairs(detail)
  if (pairs.length === 0) return { status: 'unknown', text: t('暂时读不到服务状态。') }
  const off = pairs.filter(([, v]) => v !== 'available').map(([k]) => servicePlainName(k, t))
  const available = pairs.length - off.length
  if (available === 0) return { status: 'warn', text: t('{off} 项服务未启用（{names}），相关功能暂不可用。', { off: off.length, names: off.join(t('、')) }) }
  if (off.length === 0) return { status: 'ok', text: t('{n} 项服务可用。', { n: available }) }
  return { status: 'ok', text: t('{avail} 项服务可用，{off} 项未启用（{names}），不影响当前使用。', { avail: available, off: off.length, names: off.join(t('、')) }) }
}
export function buildRunChecks(diag: DiagnosticsView | undefined, t: Translate): RunChecksModel {
  const facts = diag?.facts ?? []
  const runtime = diag?.runtime ?? []
  const generatedAt = typeof diag?.generatedAt === 'number' && Number.isFinite(diag.generatedAt) ? diag.generatedAt : 0
  const rows: CheckRow[] = []
  const add = (key: string, label: string, status: CheckStatus, detail: string, raw?: DiagnosticFact): void => {
    rows.push({ key, label, status, statusLabel: statusLabel(t, status), detail, ...(raw?.detail === undefined ? {} : { raw: raw.detail }), ...(raw?.status === undefined ? {} : { rawStatus: raw.status }) })
  }
  // 1 capabilities
  {
    const rf = fact(runtime, 'rows'); const cf = fact(facts, 'capabilities')
    let names: string[] = []; let raw: DiagnosticFact | undefined
    if (rf !== undefined && rf.status !== 'error') {
      raw = rf
      names = parsePairs(rf.detail).map(([k]) => k)
    } else if (cf !== undefined) {
      raw = cf
      const m = /^(\d+) rows declared:\s*(.*)$/.exec(cf.detail ?? ''); if (m !== null) names = m[2]!.split(/\s*,\s*/).filter((x) => x !== '')
    }
    if (raw === undefined) add('capabilities', t('功能模块'), 'unknown', t('没有得到功能模块的读数。'))
    else if (raw.status === 'error') add('capabilities', t('功能模块'), 'error', t('功能模块列表读取失败。'), raw)
    else {
      const missing = CAPABILITY_IDS.filter((id) => !names.includes(id))
      if (names.length === 0) add('capabilities', t('功能模块'), 'warn', t('没有读到已启用的功能模块。'), raw)
      else if (names.length < EXPECTED_CAPABILITIES || missing.includes('ui')) add('capabilities', t('功能模块'), 'warn', t('只读到 {n} 项功能，少于预期的 {expected} 项；可能有功能没有加载。', { n: names.length, expected: EXPECTED_CAPABILITIES }), raw)
      else add('capabilities', t('功能模块'), 'ok', t('{n} 项功能已就绪，工作台界面可用。', { n: names.length }), raw)
    }
  }
  // 2 commands
  {
    const f = fact(runtime, 'commands')
    if (f === undefined) add('commands', t('快捷命令'), 'unknown', t('没有得到快捷命令的读数。'))
    else {
      const list = parsePairs(f.detail).map(([k]) => '/' + k.replace(/^\//, ''))
      if (f.status === 'error') add('commands', t('快捷命令'), 'error', t('快捷命令列表读取失败。'), f)
      else if (list.length === 0) add('commands', t('快捷命令'), 'warn', t('没有已注册的快捷命令。'), f)
      else if (f.status === 'warn') add('commands', t('快捷命令'), 'warn', t('{n} 个命令可用，但状态异常：{list}。', { n: list.length, list: list.join(t('、')) }), f)
      else add('commands', t('快捷命令'), 'ok', t('{n} 个命令可用：{list}。', { n: list.length, list: list.join(t('、')) }), f)
    }
  }
  // 3 routes
  {
    const rf = fact(runtime, 'routes'); const hf = fact(facts, 'home')
    if (rf === undefined) {
      if (hf !== undefined && hf.status === 'ok') add('routes', t('数据读取'), 'ok', t('查询与命令都能正常访问。'), hf)
      else if (hf !== undefined && hf.status === 'error') add('routes', t('数据读取'), 'error', t('本地数据读取失败。'), hf)
      else add('routes', t('数据读取'), 'unknown', t('没有得到数据读取的读数。'))
    } else {
      const list = parsePairs(rf.detail).map(([k]) => k)
      if (rf.status === 'error') add('routes', t('数据读取'), 'error', t('数据读取路由读取失败。'), rf)
      else if (list.length === 0) add('routes', t('数据读取'), 'warn', t('没有已注册的数据读取路由。'), rf)
      else add('routes', t('数据读取'), 'ok', t('查询与命令都能正常访问。'), rf)
    }
  }
  // 4 services
  {
    const sf = fact(runtime, 'services') ?? fact(facts, 'services')
    const sum = plainServiceSummary(sf?.detail, t)
    if (sf === undefined) add('services', t('后台服务'), 'unknown', t('暂时读不到服务状态。'))
    else if (sf.status === 'error') add('services', t('后台服务'), 'error', t('后台服务状态读取失败。'), sf)
    else add('services', t('后台服务'), sum.status, sum.text, sf)
  }
  // 5 diagnostics entries
  {
    const df = fact(runtime, 'diagnostics')
    if (df === undefined) add('diagnostics', t('问题记录'), 'unknown', t('暂时读不到问题记录。'))
    else {
      const m = /^(\d+)\s+diagnostic entry\(ies\)/.exec(df.detail ?? '')
      if (m === null) add('diagnostics', t('问题记录'), 'unknown', t('平台版本未知，仅作提示。'), df)
      else {
        const n = Number(m[1])
        if (n > 0) add('diagnostics', t('问题记录'), 'warn', t('{n} 条待处理的问题记录，可在本机自检查看详情。', { n }), df)
        else add('diagnostics', t('问题记录'), 'ok', t('没有待处理的问题记录。'), df)
      }
    }
  }
  // 6 host version
  {
    const hf = fact(runtime, 'host')
    if (hf === undefined) add('host', t('平台版本'), 'unknown', t('当前平台没有提供版本信息，仅作提示，不算故障。'))
    else {
      const d = (hf.detail ?? '').trim()
      const m = /(?:version[=: ]+|v)(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)/i.exec(d) ?? /^(\d+\.\d+\.\d+(?:[-+][\w.-]+)?)$/.exec(d)
      if (hf.status === 'unknown' || m === null || d === '' || /not exposed|unknown/i.test(d)) add('host', t('平台版本'), 'unknown', t('当前平台没有提供版本信息，仅作提示，不算故障。'), hf)
      else add('host', t('平台版本'), 'ok', t('当前平台版本为 {version}。', { version: m[1]! }), hf)
    }
  }
  const summary: CheckSummary = { ok: rows.filter((r) => r.status === 'ok').length, warn: rows.filter((r) => r.status === 'warn').length, fail: rows.filter((r) => r.status === 'error').length, unknown: rows.filter((r) => r.status === 'unknown').length }
  return { generatedAt, rows, summary }
}
export function buildEnvFacts(diag: DiagnosticsView | undefined, doctor: DoctorReport | undefined, t: Translate): EnvFactsModel {
  const facts = diag?.facts ?? []
  const runtime = diag?.runtime ?? []
  const rows: EnvFactRow[] = []
  const raw: string[] = []
  const extra = (key: string, label: string, status: CheckStatus, detail: string, rawLine?: string): void => { rows.push({ key, label, status, statusLabel: statusLabel(t, status), detail, ...(rawLine === undefined ? {} : { raw: rawLine }) }); if (rawLine !== undefined) raw.push(rawLine) }
  // local data
  {
    const hf = fact(facts, 'home')
    const m = /rev=(\d+)\s+skills=(\d+)\s+events=(\d+)/.exec(hf?.detail ?? '')
    let skills: number | undefined; let events: number | undefined; let rev: number | undefined
    if (m !== null) { rev = Number(m[1]); skills = Number(m[2]); events = Number(m[3]) }
    else if (doctor !== undefined) { skills = doctor.home.skills; events = doctor.home.events; rev = doctor.home.revision }
    const status: CheckStatus = hf?.status === 'error' ? 'error' : (skills === undefined && events === undefined) ? 'unknown' : 'ok'
    const text = hf?.status === 'error' ? t('本地数据读取失败。') : skills === undefined && events === undefined ? t('没有读到本地数据。') : skills !== undefined && events !== undefined ? t('技能 {skills} 个 · 事件记录 {events} 条。', { skills, events }) : skills !== undefined ? t('技能 {skills} 个。', { skills }) : t('事件记录 {events} 条。', { events: events ?? 0 })
    extra('home', t('本地数据'), status, text, m !== null ? `home: rev=${rev}, skills=${skills}, events=${events}` : `home: ${hf?.detail ?? '—'}`)
  }
  // lock always unknown
  {
    const lf = fact(facts, 'lock'); const rawDetail = lf?.detail ?? 'home.lock is held by this process; lock diagnosis is not exposed by the public kernel API'
    extra('lock', t('数据锁'), 'unknown', t('数据由当前进程持有，当前版本无法检查锁状态；仅作提示，不算故障。'), `lock: status=unknown · ${rawDetail}`)
    raw.push(`host: ${fact(runtime, 'host')?.detail ?? 'platform runtime version is not exposed through public APIs'}`)
  }
  // dirty
  {
    const df = fact(facts, 'dirty'); const m = /(\d+) dirty path\(s\)/.exec(df?.detail ?? '')
    const n = m !== null ? Number(m[1]) : doctor?.home.dirty
    if (df?.status === 'error') extra('dirty', t('待修复内容'), 'error', t('待修复内容读取失败。'), `dirty: ${df.detail ?? '—'}`)
    else if (n === undefined) extra('dirty', t('待修复内容'), 'unknown', t('没有读到待修复路径。'), `dirty: ${df?.detail ?? '—'}`)
    else extra('dirty', t('待修复内容'), n > 0 ? 'warn' : 'ok', n > 0 ? t('{n} 个待修复路径。', { n }) : t('0 个待修复路径。'), `dirty: ${df?.detail ?? String(n)}`)
  }
  // migration
  {
    const mf = fact(facts, 'migration'); const state = /migration\.state=([^\s]+)/.exec(mf?.detail ?? '')?.[1]
    if (state === 'active') extra('migration', t('迁移状态'), 'ok', t('迁移正在后台进行中；无需操作，完成后状态会自动更新。'), `migration: state=${state}`)
    else if (state === undefined || state === 'none' || state === 'null') extra('migration', t('迁移状态'), 'ok', t('没有待执行的迁移。'), `migration: state=${state ?? 'none'}`)
    else extra('migration', t('迁移状态'), 'warn', t('迁移状态为 {state}；当前版本不认识这个状态，暂不判断是否正常，原值见技术详情。', { state }), `migration: state=${state}`)
  }
  const cf = fact(facts, 'capabilities'); const sf = fact(facts, 'services')
  raw.push(`capabilities: ${cf?.detail ?? '—'}`); raw.push(`services: ${sf?.detail ?? '—'}`)
  return { rows, raw, lockRaw: fact(facts, 'lock')?.detail ?? '', hostRaw: fact(runtime, 'host')?.detail ?? '' }
}
const HOME_LABELS: ReadonlyArray<readonly [keyof DoctorReport['home'], string, string]> = [
  ['homeDir', '数据目录', '插件数据保存在本机的位置'], ['skillsRoot', '技能目录', '技能文件的根目录'], ['memoryRoot', '记忆目录', '长期记忆与用户画像的根目录'],
  ['revision', '数据修订号', '本机数据的全局修订号'], ['contentRevision', '内容修订号', '内容层面的修订号'], ['skills', '技能数量', '当前收录的技能数'],
  ['pendingProposals', '待批提案', '等待决定的写入提案数'], ['runningRuns', '运行中的任务', '后台仍在运行的任务数'], ['dirty', '待修复路径', '还没处理完的待修复路径数'], ['events', '事件记录', '累计记录的操作事件数'],
]
const AREA_PLAIN: Record<string, string> = { runtime: '运行时', watcher: '文件监视', provider: '技能提供', sync: '同步', search: '搜索', memory: '记忆', history: '历史', threat: '威胁检查', confirm: '写入确认', policy: '策略', curator: '自动整理', graph: '学习图谱', replay: '回放', tools: '工具', maintenance: '维护' }
export function buildDoctor(report: DoctorReport, t: Translate): DoctorModel {
  const checks = buildRunChecks(report.view, t)
  const homeRows: DoctorHomeRow[] = HOME_LABELS.map(([key, label, plain]) => ({ key, label: t(label), rawValue: String(report.home[key]), plain: t(plain) }))
  const services: DoctorServiceRow[] = Object.entries(report.services).map(([name, state]) => ({ name, plain: servicePlainName(name, t), state, stateLabel: state === 'available' ? t('可用') : state === 'unavailable' ? t('不可用') : t('未启用') }))
  const records: DoctorRecordRow[] = (report.diagnostics ?? []).map((r) => ({ area: r.area, plainArea: t(AREA_PLAIN[r.area] ?? r.area), code: r.code, ...(r.detail === undefined ? {} : { detail: r.detail }), at: r.at, atText: formatDateTime(r.at), count: r.count }))
  return { generatedAt: report.generatedAt, generatedText: t('生成于 {at}', { at: formatDateTime(report.generatedAt) }), checks, homeRows, services, records, raw: JSON.stringify(report, null, 2) }
}
export function buildParams(data: ParamsViewData, group: string, t: Translate): ParamsModel {
  const all = data.params ?? []
  const groups = [...new Set([...(data.groups ?? []), ...all.map((p) => p.group)])]
  const groupOptions = [{ value: '', label: t('全部分组'), count: all.length }, ...groups.map((g) => ({ value: g, label: groupLabel('zh', g) === g ? t(g) : t(groupLabel('zh', g)), count: all.filter((p) => p.group === g).length }))]
  const known = group === '' || groups.includes(group)
  const effective = known ? group : ''
  const rows = effective === '' ? all : all.filter((p) => p.group === effective)
  return { all, rows, groups, group: effective, groupOptions, ...(known ? {} : { unknownGroup: group }), total: all.length }
}
export function diagnosticSourceJson(diag: DiagnosticsView | undefined): string { return diag === undefined ? '—' : JSON.stringify({ facts: diag.facts, runtime: diag.runtime }, null, 2) }
