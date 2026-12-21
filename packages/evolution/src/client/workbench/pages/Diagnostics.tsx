import { useState, type ReactNode } from 'react'
import { displayValue, formatDateTime } from '../../core/format.ts'
import { q } from '../../core/queries.ts'
import { buildDoctor, buildEnvFacts, buildParams, buildRunChecks, type DoctorModel, type EnvFactsModel, type ParamsModel, type RunChecksModel } from '../../models/diagnostics.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { HeadTabs, Pill, StatRow, TechDetails, type StatItem } from '../../ui/primitives/index.tsx'
import { PageFrame } from '../PageFrame.tsx'
import { useQuery, useUi } from '../hooks.tsx'
import { useRuntime, useT } from '../runtime.tsx'
import { FailureBlock } from '../StateBlocks.tsx'
import type { ViewProps } from '../view-props.ts'

export function DiagnosticsPage(props: ViewProps): ReactNode {
  const t = useT()
  const runtime = useRuntime()
  const [ui, patchUi] = useUi('diagnostics')
  const refreshAll = (): void => { runtime.invalidate(['diagnostics', 'params']); runtime.invalidate(['diagnostics']) }
  const focusHeading = props.focusRequest?.target === 'page' && props.focusRequest.view === 'diagnostics'
  const frame = {
    view: 'diagnostics' as const,
    title: t('诊断与参数'),
    lede: t('检查插件、平台服务与数据连接是否正常；这里不会改动任何东西。'),
    focusHeading,
    ...(props.focusRequest === null ? {} : { focusSeq: props.focusRequest.seq }),
    onFocusSettled: () => { if (props.focusRequest !== null) props.clearFocus(props.focusRequest.seq) },
    actions: (
      <>
        <HeadTabs label={t('诊断页签')} active={ui.tab} onSelect={(id) => patchUi({ tab: id === 'doctor' ? 'doctor' : id === 'params' ? 'params' : 'run' })} tabs={[{ id: 'run', label: t('运行检查') }, { id: 'doctor', label: t('本机自检') }, { id: 'params', label: t('参数总览') }]} />
        <Button type="button" onClick={refreshAll}>{t('刷新全部')}</Button>
      </>
    ),
  }
  return (
    <PageFrame {...frame} layout="padded">
      {ui.tab === 'run' ? <RunTab rawOpen={ui.rawOpen} onRawOpen={(open) => patchUi({ rawOpen: open })} t={t} /> : ui.tab === 'doctor' ? <DoctorTab t={t} /> : <ParamsTab group={ui.paramGroup} onGroup={(paramGroup) => patchUi({ paramGroup })} t={t} />}
    </PageFrame>
  )
}

function RunTab(props: { readonly rawOpen: boolean; readonly onRawOpen: (open: boolean) => void; readonly t: ReturnType<typeof useT> }): ReactNode {
  const { t } = props
  const diag = useQuery(q.diagnostics, undefined)
  const doctor = useQuery(q.doctor, undefined)
  if (diag.snapshot.data === undefined && diag.snapshot.status === 'loading') return <div className="evo-loading" role="status"><span className="evo-spinner" aria-hidden="true" />{t('common.loading')}</div>
  if (diag.snapshot.data === undefined && diag.snapshot.status === 'failed' && diag.snapshot.failure !== undefined) return <FailureBlock failure={diag.snapshot.failure} onRetry={() => { diag.retry(); doctor.retry() }} />
  if (diag.snapshot.data === undefined) return null
  const data = diag.snapshot.data
  const model: RunChecksModel = buildRunChecks(data, t)
  const env: EnvFactsModel = buildEnvFacts(data, doctor.snapshot.data, t)
  const stats: StatItem[] = [
    { key: 'ok', label: t('通过'), value: String(model.summary.ok), tone: model.summary.ok > 0 ? 'ok' : 'muted' },
    { key: 'warn', label: t('警告'), value: String(model.summary.warn), tone: model.summary.warn > 0 ? 'warn' : 'muted' },
    { key: 'fail', label: t('失败'), value: String(model.summary.fail), tone: model.summary.fail > 0 ? 'warn' : 'muted' },
    { key: 'unknown', label: t('未知'), value: String(model.summary.unknown), tone: model.summary.unknown > 0 ? 'default' : 'muted' },
    { key: 'at', label: t('生成于'), value: model.generatedAt === 0 ? '—' : formatDateTime(model.generatedAt), wide: true, tone: 'default', text: true },
  ]
  const raw1 = model.rows.map((row) => `${row.key}: ${row.raw ?? row.detail}${row.rawStatus === undefined ? '' : '  [status=' + row.rawStatus + ']'}`).join('\n')
  return (
    <>
      {diag.snapshot.refreshFailure !== undefined || doctor.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      <StatRow items={stats} label={t('运行检查摘要')} />
      <div className="evo-table-card">
        <div className="evo-table-head"><strong>{t('运行检查')}</strong><span>{t('功能、命令、数据、服务与问题记录')}</span></div>
        <div className="evo-table-wrap"><table><thead><tr><th>{t('检查')}</th><th>{t('结果')}</th><th>{t('说明')}</th></tr></thead>
          <tbody>{model.rows.map((row) => <tr key={row.key}><td className="evo-strong evo-nowrap">{row.label}</td><td><Pill tone={row.status === 'ok' ? 'ok' : row.status === 'warn' ? 'warn' : row.status === 'error' ? 'danger' : row.status === 'disabled' ? 'neutral' : 'info'}>{row.statusLabel}</Pill></td><td>{row.detail}</td></tr>)}</tbody>
        </table></div>
      </div>
      <div className="evo-facts-map">
        <details className="evo-tech" open={props.rawOpen} onToggle={(event) => { const openNow = event.currentTarget.open; if (openNow !== props.rawOpen) props.onRawOpen(openNow) }}>
          <summary>{t('技术详情：原始键与读数')}</summary>
          <div className="evo-tech-body">{raw1}{'\n'}doctor: local state + services + diagnostic records{'\n'}host: {env.hostRaw === '' ? 'platform runtime version is not exposed through public APIs' : env.hostRaw}</div>
        </details>
      </div>
      <div className="evo-table-card">
        <div className="evo-table-head"><strong>{t('环境事实')}</strong><span>{t('只读事实，用于排查问题')}</span></div>
        <div className="evo-table-wrap"><table><thead><tr><th>{t('事实')}</th><th>{t('结果')}</th><th>{t('说明')}</th></tr></thead>
          <tbody>{env.rows.map((row) => <tr key={row.key}><td className="evo-strong evo-nowrap">{row.label}</td><td><Pill tone={row.status === 'ok' ? 'ok' : row.status === 'warn' ? 'warn' : row.status === 'error' ? 'danger' : 'info'}>{row.statusLabel}</Pill></td><td>{row.detail}</td></tr>)}</tbody>
        </table></div>
        <p className="evo-facts-map">{t('功能清单和服务绑定已在上方「运行检查」中列出；锁状态无法由当前版本检查，这里不作推断。')}</p>
        <div className="evo-facts-map"><TechDetails title={t('技术详情：环境原始字段')}>{env.raw.join('\n')}</TechDetails></div>
      </div>
      <p className="evo-footnote">{t('这里是只读检查，不会修改技能或数据；需要改参数请到设置页「能力进化」的对应卡片，需要处理问题时回到对应页面。')}</p>
    </>
  )
}

function DoctorTab(props: { readonly t: ReturnType<typeof useT> }): ReactNode {
  const { t } = props
  const doctor = useQuery(q.doctor, undefined)
  if (doctor.snapshot.data === undefined && doctor.snapshot.status === 'loading') return <div className="evo-loading" role="status"><span className="evo-spinner" aria-hidden="true" />{t('common.loading')}</div>
  if (doctor.snapshot.data === undefined && doctor.snapshot.status === 'failed' && doctor.snapshot.failure !== undefined) return <FailureBlock failure={doctor.snapshot.failure} onRetry={() => doctor.retry()} />
  if (doctor.snapshot.data === undefined) return null
  const model: DoctorModel = buildDoctor(doctor.snapshot.data, t)
  const s = model.checks.summary
  const stats: StatItem[] = [
    { key: 'ok', label: t('通过'), value: String(s.ok), tone: 'ok' }, { key: 'warn', label: t('警告'), value: String(s.warn), tone: s.warn > 0 ? 'warn' : 'muted' },
    { key: 'fail', label: t('失败'), value: String(s.fail), tone: s.fail > 0 ? 'warn' : 'muted' }, { key: 'unknown', label: t('未知'), value: String(s.unknown), tone: 'default' },
    { key: 'at', label: t('生成于'), value: formatDateTime(model.generatedAt), wide: true, tone: 'default', text: true },
  ]
  return (
    <>
      {doctor.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      <div className="evo-section-line"><h2 className="evo-section-title">{t('本机自检')}</h2><span className="evo-section-hint">{model.generatedText}</span></div>
      <StatRow items={stats} label={t('本机自检摘要')} />
      <div className="evo-table-card">
        <div className="evo-table-head"><strong>{t('环境')}</strong><span>{t('本机数据与运行状态')}</span></div>
        <div className="evo-table-wrap"><table className="evo-doctor-table"><thead><tr><th>{t('项目')}</th><th>{t('当前值')}</th><th>{t('说明')}</th></tr></thead>
          <tbody>{model.homeRows.map((row) => <tr key={row.key}><td className="evo-strong evo-nowrap">{row.label} <code className="evo-mono evo-tiny">{row.key}</code></td><td className="evo-mono">{row.rawValue}</td><td>{row.plain}</td></tr>)}</tbody>
        </table></div>
      </div>
      <div className="evo-table-card">
        <div className="evo-table-head"><strong>{t('服务')}</strong><span>{t('平台与插件服务绑定')}</span></div>
        <div className="evo-table-wrap"><table><thead><tr><th>{t('服务')}</th><th>{t('用途')}</th><th>{t('状态')}</th></tr></thead>
          <tbody>{model.services.map((row) => <tr key={row.name}><td className="evo-mono">{row.name}</td><td>{row.plain}</td><td><Pill tone={row.state === 'available' ? 'ok' : row.state === 'absent' ? 'neutral' : 'warn'}>{row.stateLabel}</Pill></td></tr>)}</tbody>
        </table></div>
      </div>
      <div className="evo-table-card">
        <div className="evo-table-head"><strong>{t('诊断记录')}</strong><span>{t('共 {n} 条', { n: model.records.length })}</span></div>
        {model.records.length === 0 ? <div className="evo-empty"><p>{t('没有诊断记录。')}</p></div> : (
          <div className="evo-table-wrap"><table><thead><tr><th>{t('区域')}</th><th>{t('代码')}</th><th className="evo-num">{t('次数')}</th><th>{t('最近出现')}</th><th>{t('详情')}</th></tr></thead>
            <tbody>{model.records.map((r, i) => <tr key={i}><td className="evo-strong evo-nowrap">{r.plainArea}</td><td className="evo-mono">{r.code}</td><td className="evo-num">{r.count}</td><td className="evo-nowrap">{r.atText}</td><td>{r.detail ?? '—'}</td></tr>)}</tbody>
          </table></div>
        )}
      </div>
      <TechDetails title={t('技术详情：本机自检原始 JSON')}>{model.raw}</TechDetails>
      <p className="evo-footnote">{t('这里是只读检查，不会修改技能或数据；需要改参数请到设置页「能力进化」的对应卡片，需要处理问题时回到对应页面。')}</p>
    </>
  )
}

const GROUP_NAMES: Record<string, string> = { review: '复核', 'write-caps': '写入上限', memory: '长期记忆', curator: '自动整理', library: '技能库', deployment: '部署', merge: '合并', runtime: '运行时', other: '其他' }
const GROUP_DISPLAY: Record<string, string> = { review: '会话回顾', 'write-caps': '技能写入规则', memory: '长期记忆', curator: '整理规则', library: '技能库', deployment: '部署', merge: '技能自动合并', runtime: '运行时', other: '其他' }
const TIER_LABEL: Record<string, string> = { E1: '环境', E2: '行配置', E3: '设置页', E4: '内部' }
const APPLIES_LABEL: Record<string, string> = { live: '立即生效', restart: '重启后生效', none: '未接入（无效果）' }
const SOURCE_LABEL: Record<string, string> = { user: '你改过', deployment: '部署默认', row: '行默认', default: '默认', unregistered: '未注册' }
function ParamsTab(props: { readonly group: string; readonly onGroup: (group: string) => void; readonly t: ReturnType<typeof useT> }): ReactNode {
  const { t } = props
  const params = useQuery(q.params, undefined)
  const [unknownNotice, setUnknownNotice] = useState<string | null>(null)
  if (params.snapshot.data === undefined && params.snapshot.status === 'loading') return <div className="evo-loading" role="status"><span className="evo-spinner" aria-hidden="true" />{t('common.loading')}</div>
  if (params.snapshot.data === undefined && params.snapshot.status === 'failed' && params.snapshot.failure !== undefined) return <FailureBlock failure={params.snapshot.failure} onRetry={() => params.retry()} />
  if (params.snapshot.data === undefined) return null
  const model: ParamsModel = buildParams(params.snapshot.data, props.group, t)
  return (
    <>
      {params.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      {model.unknownGroup !== undefined && unknownNotice === null ? <div className="evo-notice warn" role="status">{t('没有找到分组「{group}」，已显示全部分组。', { group: model.unknownGroup })}</div> : null}
      <div className="evo-table-card">
        <div className="evo-table-head">
          <strong>{t('全部参数')}</strong>
          <div className="evo-actions">
            <select className="evo-select" aria-label={t('按分组筛选')} value={model.group} onChange={(event) => { setUnknownNotice(null); props.onGroup(event.target.value) }}>
              {model.groupOptions.map((opt) => <option key={opt.value} value={opt.value}>{opt.label} · {opt.count}</option>)}
            </select>
            <span className="evo-section-hint">{t('共 {n} 项', { n: model.rows.length })}</span>
          </div>
        </div>
        <div className="evo-table-wrap">
          <table className="evo-params-table">
            <thead><tr><th>{t('参数')}</th><th>{t('分组')}</th><th>{t('档位')}</th><th>{t('生效')}</th><th>{t('归属')}</th><th>{t('来源')}</th><th>{t('当前值')}</th></tr></thead>
            <tbody>{model.rows.map((row) => (
              <tr key={row.id}>
                <td className="evo-params-id">
                  <code className="evo-mono">{row.id.split('.').map((part, i, parts) => <span key={i}>{part}{i < parts.length - 1 ? '.' : ''}{i < parts.length - 1 ? <wbr /> : null}</span>)}</code>
                  {row.alias !== undefined && row.alias !== row.id ? <span className="evo-tiny evo-params-alias">({row.alias})</span> : null}
                </td>
                <td className="evo-nowrap">{GROUP_DISPLAY[row.group] ?? GROUP_NAMES[row.group] ?? row.group}</td>
                <td className="evo-nowrap">{t(TIER_LABEL[row.tier] ?? row.tier)}</td>
                <td className="evo-nowrap">{t(APPLIES_LABEL[row.applies] ?? row.applies)}</td>
                <td className="evo-nowrap">{row.owner === '' ? '—' : <code className="evo-mono evo-tiny">{row.owner}</code>}</td>
                <td className="evo-nowrap">{t(SOURCE_LABEL[row.source] ?? row.source)}</td>
                <td className="evo-mono">{displayValue(row.value)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        {model.rows.length === 0 ? <div className="evo-facts-map"><span className="evo-tiny">{t('没有参数可显示。')}</span></div> : null}
      </div>
      <p className="evo-footnote">{t('这里只读显示每个参数的当前值；要修改请到设置页「能力进化」的对应卡片。')}</p>
    </>
  )
}
