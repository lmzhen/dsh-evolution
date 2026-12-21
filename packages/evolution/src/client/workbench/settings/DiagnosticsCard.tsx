import { useState, type ReactNode } from 'react'
import { formatDateTime } from '../../core/format.ts'
import { q } from '../../core/queries.ts'
import { buildEnvFacts, buildRunChecks } from '../../models/diagnostics.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { Pill } from '../../ui/primitives/index.tsx'
import { useQuery } from '../hooks.tsx'
import { useRuntime, useT } from '../runtime.tsx'
import { FailureBlock } from '../StateBlocks.tsx'

export function DiagnosticsCard(props: { readonly onOpen: (tab: 'run' | 'params') => string | null }): ReactNode {
  const t = useT()
  const runtime = useRuntime()
  const diag = useQuery(q.diagnostics, undefined)
  const doctor = useQuery(q.doctor, undefined)
  const [openNotice, setOpenNotice] = useState<string | null>(null)
  const refreshing = diag.snapshot.refreshing || doctor.snapshot.refreshing
  const refresh = (): void => { setOpenNotice(null); runtime.invalidate(['diagnostics']) }
  const open = (tab: 'run' | 'params'): void => { const failure = props.onOpen(tab); setOpenNotice(failure) }
  const data = diag.snapshot.data
  const model = buildRunChecks(data, t)
  const env = buildEnvFacts(data, doctor.snapshot.data, t)
  return (
    <div className="evo-diag-live">
      <div className="evo-diag-live-head">
        <strong>{t('运行状态自查')}</strong><Pill tone="ok">{t('只读')}</Pill><span className="evo-spacer" />
        <Button type="button" size="sm" loading={refreshing} onClick={refresh}>{t('common.refresh')}</Button>
        <Button type="button" size="sm" onClick={() => open('run')}>{t('打开诊断')}</Button>
      </div>
      {openNotice !== null ? <p className="evo-notice-inline" role="alert">{openNotice}</p> : null}
      {data === undefined && diag.snapshot.status === 'loading' ? <p className="evo-tiny">{t('正在读取运行状态…')}</p> : null}
      {data === undefined && diag.snapshot.status === 'failed' && diag.snapshot.failure !== undefined ? <FailureBlock failure={diag.snapshot.failure} onRetry={() => { diag.retry(); doctor.retry() }} /> : null}
      {diag.snapshot.refreshFailure !== undefined || doctor.snapshot.refreshFailure !== undefined ? <p className="evo-tiny">{t('刷新失败，仍显示上次读取的内容。')}</p> : null}
      {data !== undefined ? (
        <>
          <div className="evo-diag-counts">
            <span>{t('通过')} <b>{model.summary.ok}</b></span><span>{t('警告')} <b>{model.summary.warn}</b></span><span>{t('失败')} <b>{model.summary.fail}</b></span><span>{t('未知')} <b>{model.summary.unknown}</b></span>
            <span>{t('生成于 {at}', { at: model.generatedAt === 0 ? '—' : formatDateTime(model.generatedAt) })}</span>
          </div>
          <p><b>{t('运行时：')}</b>{model.rows.map((row) => `${row.label} ${row.statusLabel}`).join(' · ')}。</p>
          <p><b>{t('环境：')}</b>{env.rows.map((row) => `${row.label} ${row.statusLabel}`).join(' · ')}。<button type="button" className="evo-link" onClick={() => open('params')}>{t('只读自查，不会改动任何东西；完整诊断与 99 个参数的只读总览在「诊断与参数」')}</button>。</p>
        </>
      ) : null}
    </div>
  )
}
