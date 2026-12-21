import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { formatDateTime, previewFileBlock, timeAgoText, type PreviewFileBlock } from '../../core/format.ts'
import { q } from '../../core/queries.ts'
import { approvalApprove, approvalCancel, approvalReject, approvalRestage } from '../../models/commands.ts'
import { approvalCardModel, type ApprovalCardModel, type ApprovalControl } from '../../models/approval.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { Glyph, Pager, Pill, TechDetails, cx } from '../../ui/primitives/index.tsx'
import { PageFrame } from '../PageFrame.tsx'
import { useCommands, useConfigForm, useQuery, useUi } from '../hooks.tsx'
import { useLang, useT } from '../runtime.tsx'
import type { Translate } from '../../i18n/index.ts'
import { FailureBlock, LoadingBlock } from '../StateBlocks.tsx'
import type { ViewProps } from '../view-props.ts'
import type { CommandsHandle } from '../../core/commands.ts'
import type { WorkbenchUiState } from '../ui-state.ts'
import type { Dispatch, SetStateAction } from 'react'

const PAGE_SIZE = 15

interface ApprovalActionCtx {
  readonly commands: CommandsHandle
  readonly t: Translate
  readonly openPreviewId: string | null
  readonly patchUi: (patch: Partial<WorkbenchUiState['approval']>) => void
  readonly armedId: string | null
  readonly setArmedId: Dispatch<SetStateAction<string | null>>
  readonly setNotice: Dispatch<SetStateAction<{ readonly tone: 'ok' | 'error'; readonly text: string } | null>>
  readonly setOverrides: Dispatch<SetStateAction<{ readonly stale: readonly string[]; readonly expired: readonly string[] }>>
  readonly confirmBeforeApprove: boolean
}
async function runControl(ctx: ApprovalActionCtx, card: ApprovalCardModel, control: ApprovalControl): Promise<void> {
  const { commands, t, openPreviewId, patchUi, armedId, setArmedId, setNotice, setOverrides, confirmBeforeApprove } = ctx
  if (control === 'preview') { patchUi({ openPreviewId: openPreviewId === card.raw.id ? null : card.raw.id }); return }
  if (control === 'approve' && confirmBeforeApprove && armedId !== card.raw.id) { setArmedId(card.raw.id); setNotice({ tone: 'error', text: t('再点一次「批准」确认写入。') }); return }
  setArmedId(null); setNotice(null)
  const id = card.raw.id
  const done = (pending: boolean | undefined): void => { setNotice({ tone: 'ok', text: control === 'restage' ? (pending === true ? t('已提交重新暂存，待确认后生效。') : t('已按当前内容重新暂存。')) : control === 'approve' ? t('已批准并写入。') : control === 'reject' ? t('已拒绝。') : t('已取消这次写入。') }) }
  const handlers = {
    onSuccess: (result: unknown) => done((result as { pending?: boolean }).pending),
    onFailure: (failure: { readonly code?: string }) => {
      if (failure.code === 'PROPOSAL_STALE') setOverrides((prev) => ({ ...prev, stale: prev.stale.includes(id) ? prev.stale : [...prev.stale, id] }))
      if (failure.code === 'PROPOSAL_EXPIRED') setOverrides((prev) => ({ ...prev, expired: prev.expired.includes(id) ? prev.expired : [...prev.expired, id] }))
    },
  }
  const params = { id }
  if (control === 'approve') await commands.run(approvalApprove, params, handlers)
  else if (control === 'reject') await commands.run(approvalReject, params, handlers)
  else if (control === 'cancel') await commands.run(approvalCancel, params, handlers)
  else if (control === 'restage') await commands.run(approvalRestage, params, handlers)
}

export function ApprovalPage(props: ViewProps): ReactNode {
  const t = useT()
  const lang = useLang()
  const approval = useQuery(q.approvalAll, undefined)
  const form = useConfigForm('evolution-approval')
  const [ui, patchUi] = useUi('approval')
  const commands = useCommands(lang)
  const [page, setPage] = useState(1)
  const [armedId, setArmedId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [overrides, setOverrides] = useState<{ stale: readonly string[]; expired: readonly string[] }>({ stale: [], expired: [] })
  const configValue = form?.value
  const enabled = typeof configValue?.enabled === 'boolean' ? configValue.enabled : undefined
  const confirmBeforeApprove = form === undefined || configValue?.approvalConfirm !== 'auto'
  const rows = approval.snapshot.data?.rows ?? []
  const cards = useMemo(() => rows.map((row) => approvalCardModel(row, t, {
    ...(overrides.stale.includes(row.id) ? { stale: true } : {}),
    ...(overrides.expired.includes(row.id) ? { expired: true } : {}),
  })), [rows, t, overrides])
  const expiredCount = cards.filter((c) => c.expired).length
  const visible = ui.filter === 'expired' ? cards.filter((c) => c.expired) : cards
  const pages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE))
  const safePage = Math.min(page, pages)
  const pageCards = visible.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
  const effectivePreviewId = ui.openPreviewId !== null && cards.some((c) => c.raw.id === ui.openPreviewId && c.controls.includes('preview')) ? ui.openPreviewId : null
  useEffect(() => { setPage(1) }, [ui.filter, rows.length])
  useEffect(() => {
    if (ui.openPreviewId !== null && effectivePreviewId === null) patchUi({ openPreviewId: null })
  }, [ui.openPreviewId, effectivePreviewId, patchUi])
  const refresh = (): void => { approval.refresh() }
  const focusHeading = props.focusRequest?.target === 'page' && props.focusRequest.view === 'approval'
  const lede = rows.length === 0 && enabled !== true
    ? t('开启「写入审批」后，需要你确认的写入会停在这里；重复技能的合并由「合并审批」单独控制。')
    : t('开启「写入审批」后，进入这里的变更会让你先确认；重复技能的合并是否先停下，另由「合并审批」控制。')
  const frame = {
    view: 'approval' as const, title: t('待我确认'), lede,
    focusHeading,
    ...(props.focusRequest === null ? {} : { focusSeq: props.focusRequest.seq }),
    onFocusSettled: () => { if (props.focusRequest !== null) props.clearFocus(props.focusRequest.seq) },
  }
  if (approval.snapshot.data === undefined && approval.snapshot.status === 'loading') return <PageFrame {...frame}><LoadingBlock /></PageFrame>
  if (approval.snapshot.data === undefined && approval.snapshot.status === 'failed' && approval.snapshot.failure !== undefined) return <PageFrame {...frame}><FailureBlock failure={approval.snapshot.failure} onRetry={refresh} /></PageFrame>
  if (approval.snapshot.data === undefined) return <PageFrame {...frame}><LoadingBlock /></PageFrame>
  const headNote = enabled === true ? t('写入审批已开启') : undefined
  const actions = <Button type="button" loading={approval.snapshot.refreshing} onClick={refresh}>{t('common.refresh')}</Button>
  const actionCtx: ApprovalActionCtx = { commands, t, openPreviewId: ui.openPreviewId, patchUi, armedId, setArmedId, setNotice, setOverrides, confirmBeforeApprove }
  const commandError = commands.notice !== null && commands.notice.tone === 'error' ? commands.notice.text : undefined
  return (
    <PageFrame {...frame} {...(headNote === undefined ? {} : { headNote })} actions={actions}>
      {approval.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      {notice !== null && notice.tone === 'ok' ? <div className="evo-notice ok" role="status">{notice.text}</div> : null}
      {notice !== null && notice.tone === 'error' && commandError === undefined ? <div className="evo-notice warn" role="status">{notice.text}</div> : null}
      {commandError !== undefined ? <div className="evo-notice danger" role="alert">{commandError}</div> : null}
      {rows.length === 0 ? (
        <div className="evo-empty-main">
          <div className="evo-empty">
            <div className="evo-empty-glyph" aria-hidden="true"><Glyph kind="check" /></div>
            <h3>{t('没有待处理的写入')}</h3>
            <p>{t('当前没有需要你确认的写入。开启「写入审批」后，新待确认写入会显示变更内容、类型和过期时间；合并另由「合并审批」控制。')}</p>
            <div className="evo-empty-actions"><Button type="button" variant="accent" onClick={() => props.openView('skills', { focusHeading: true })}>{t('查看技能库')}</Button></div>
            <p className="evo-empty-meta">{t('全部 0 条 · 待你决定 0 条 · 已过期 0 条')}</p>
          </div>
        </div>
      ) : (
        <>
          <div className="evo-queue-head">
            <div className="evo-queue-tabs" role="tablist" aria-label={t('待我确认筛选')}>
              <button type="button" role="tab" aria-selected={ui.filter === 'all'} className={cx('evo-queue-tab', ui.filter === 'all' && 'is-active')} onClick={() => { patchUi({ filter: 'all', openPreviewId: null }) }}>{t('全部')}<span className="evo-count">{cards.length}</span></button>
              <button type="button" role="tab" aria-selected={ui.filter === 'expired'} className={cx('evo-queue-tab', ui.filter === 'expired' && 'is-active')} onClick={() => { patchUi({ filter: 'expired', openPreviewId: null }) }}>{t('只看已过期')}<span className="evo-count">{expiredCount}</span></button>
            </div>
          </div>
          <div className="evo-decision-list">
            {pageCards.map((card) => (
              <ApprovalCardView key={card.raw.id} card={card} t={t} armed={armedId === card.raw.id} busy={commands.busy} previewOpen={effectivePreviewId === card.raw.id} onControl={(control) => { void runControl(actionCtx, card, control) }} onClosePreview={() => patchUi({ openPreviewId: null })} onOpenSkill={props.openSkill} />
            ))}
          </div>
          <Pager page={safePage} pages={pages} onPrev={() => setPage((p) => Math.max(1, p - 1))} onNext={() => setPage((p) => Math.min(pages, p + 1))} labelPrev={t('上一页')} labelNext={t('下一页')} summary={t('第 {page} / {pages} 页 · 共 {n} 条', { page: safePage, pages, n: visible.length })} />
          <p className="evo-footnote">{t('这里只处理进入「待我确认」的变更：点下「批准」后才会真正写入，过期或内容变化的不再提供批准；重复技能的合并另由「合并审批」控制，开启后待批合并会同时出现在「待我确认」与「合并建议」，两处是同一决定。')}</p>
        </>
      )}
    </PageFrame>
  )
}

function ApprovalCardView(props: { readonly card: ApprovalCardModel; readonly t: ReturnType<typeof useT>; readonly armed: boolean; readonly busy: string | null; readonly previewOpen: boolean; readonly onControl: (control: ApprovalControl) => void; readonly onClosePreview: () => void; readonly onOpenSkill: (name: string) => void }): ReactNode {
  const { card, t } = props
  const row = card.raw
  const badge = card.expired ? <Pill tone="neutral">{t('已过期')}</Pill> : card.stale ? <Pill tone="warn">{t('需要重新暂存')}</Pill> : card.notApplicable ? <Pill tone="neutral">{t('不适用')}</Pill> : <Pill tone="info">{t('等待你的决定')}</Pill>
  const expiryText = card.expired ? t('已过期') : row.expiresAt === undefined ? '—' : formatDateTime(row.expiresAt)
  const actionLabel = (control: ApprovalControl): string => {
    switch (control) {
      case 'approve': return props.armed ? t('再点一次确认批准') : t('批准')
      case 'reject': return t('拒绝')
      case 'cancel': return t('取消这次写入')
      case 'restage': return t('按当前内容重新暂存')
      case 'preview': return props.previewOpen ? t('收起预览') : t('预览')
    }
  }
  const busy = (control: ApprovalControl): boolean => control === 'approve' ? props.busy === 'approval.approve:' : control === 'reject' ? props.busy === 'approval.reject:' : control === 'cancel' ? props.busy === 'approval.cancel:' : control === 'restage' ? props.busy === 'approval.restage:' : false
  return (
    <article className={cx('evo-decision', card.expired && 'is-expired')} aria-label={card.title}>
      <div className="evo-decision-head"><h2 className="evo-decision-title">{card.title}</h2>{badge}</div>
      {card.visibleSummary !== undefined ? <p className="evo-decision-summary">{card.visibleSummary}</p> : null}
      <dl className="evo-facts-grid">
        <dt>{t('类型')}</dt><dd>{t(card.kindLabelKey)}</dd>
        <dt>{t('时间')}</dt><dd>{timeAgoText(t, row.createdAt)}</dd>
        <dt>{t('操作')}</dt><dd>{t('{n} 项操作', { n: row.operationCount })}</dd>
        <dt>{t('过期时间')}</dt><dd>{expiryText}</dd>
      </dl>
      {card.stale ? <p className="evo-notice-inline">{t('目标在暂存后发生了变化；重新暂存会按当前内容重算计划，不会自动批准。')}</p> : null}
      {card.expired ? <p className="evo-decision-hint">{t('这条待批已经过期，不会执行；可以取消它，保持列表干净。')}</p> : null}
      {!card.expired && !card.stale && card.notApplicable ? <p className="evo-notice-inline">{t('这次变更已不再适用，不能批准；可以拒绝或取消它。')}</p> : null}
      <TechDetails title={t('变更说明')}>{card.techText}</TechDetails>
      <div className="evo-decision-actions">
        {card.controls.map((control) => (
          <Button key={control} type="button" variant={control === 'approve' || control === 'restage' ? 'ink' : control === 'preview' ? 'ghost' : 'default'} loading={busy(control)} disabled={props.busy !== null && !busy(control)} onClick={() => props.onControl(control)}>{actionLabel(control)}</Button>
        ))}
      </div>
      {props.previewOpen ? <ApprovalPreview id={row.id} t={t} /> : null}
      {!card.expired && !card.stale && !card.notApplicable && card.kind === 'skill' ? null : null}
    </article>
  )
}

function ApprovalPreview(props: { readonly id: string; readonly t: ReturnType<typeof useT> }): ReactNode {
  const { t } = props
  const preview = useQuery(q.approvalPreview, props.id)
  if (preview.snapshot.data === undefined && preview.snapshot.status === 'loading') return <LoadingBlock />
  if (preview.snapshot.data === undefined && preview.snapshot.status === 'failed' && preview.snapshot.failure !== undefined) return <FailureBlock failure={preview.snapshot.failure} onRetry={() => preview.retry()} />
  const data = preview.snapshot.data
  if (data === undefined) return null
  return (
    <div className="evo-pair-side" aria-label={t('变更预览')}>
      <div className="evo-decision-head"><h4>{t('变更预览')}</h4></div>
      {!data.available ? (() => {
        const reason = data.code === 'PROPOSAL_STALE' || data.reason === 'status:stale' ? t('待批内容已经变化，不能再预览原来的计划；请重新暂存。')
          : data.code === 'PROPOSAL_EXPIRED' || data.reason === 'expired' ? t('这条待批已经过期，不再提供预览。')
            : data.code === 'PLAN_NOT_APPLICABLE' || data.reason === 'not-applicable' ? t('当前内容已经变化，这条不能再直接批准；可以拒绝或取消它。')
              : t('这条待批已经不在等待处理，预览不再可用。')
        return <p className="evo-notice-inline">{reason}<details className="evo-tech"><summary>{t('技术详情')}</summary><div className="evo-tech-body">{JSON.stringify(data, null, 2)}</div></details></p>
      })() : (
        <>
          {data.truncated ? <p className="evo-tiny">{t('预览较长，只显示部分文件。')}</p> : null}
          <p className="evo-tiny">{t('共 {n} 个文件', { n: data.totalFiles })}</p>
          {data.files.map((file) => {
            const block: PreviewFileBlock = previewFileBlock(file, 40)
            return (
              <div key={file.path} className="evo-detail-section">
                <h4>{file.path} <span className="evo-tiny">{file.kind}</span></h4>
                {block.binary ? <p className="evo-tiny">{block.summary ?? t('二进制文件')}</p> : (
                  <pre className="evo-diff">{block.block.rows.map((r, i) => <span key={i} className={r.side === 'add' ? 'evo-add' : r.side === 'del' ? 'evo-del' : 'evo-ctx'}>{r.side === 'add' ? '+ ' : r.side === 'del' ? '- ' : '  '}{r.text}{'\n'}</span>)}{block.block.omitted > 0 ? t('… 另有 {n} 行未显示', { n: block.block.omitted }) : ''}</pre>
                )}
                <p className="evo-tiny">{t('+{added} / −{removed} 行', { added: block.block.added, removed: block.block.removed })}</p>
              </div>
            )
          })}
        </>
      )}
    </div>
  )
}
