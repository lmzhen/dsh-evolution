import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { API_LIMITS, type HistoryDiffData, type HistoryVersionsData, type SkillDetailData, type VersionRow } from '../../../shared/contract.ts'
import { formatDateTime, timeAgoText } from '../../core/format.ts'
import { q } from '../../core/queries.ts'
import { historyUndo, skillsArchive, skillsPin, skillsRestore, skillsUnpin } from '../../models/commands.ts'
import { isCurrentVersion, sortVersions, versionActionLabel, versionSegments, versionSourceOf, versionSourceText, versionSummary, type SkillRow } from '../../models/skills.ts'
import type { Translate } from '../../i18n/index.ts'
import type { CommandsHandle } from '../../core/commands.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { Pill, TechDetails, cx } from '../../ui/primitives/index.tsx'
import { useCommands, useQuery, useUi } from '../hooks.tsx'
import { useLang, useT } from '../runtime.tsx'
import { FailureBlock, LoadingBlock } from '../StateBlocks.tsx'
import { BodyReader, PreviewDiff, PreviewSingle } from './SkillDetailReading.tsx'
import { ChangeSummary, PreviewChanges } from './SkillDetailChanges.tsx'
import { resolveDiffModes, type DiffMode } from '../../ui/markdown/changes.ts'
import { classifyDisplayBody } from '../../ui/markdown/reading.ts'
import { ReadingToggle } from '../../ui/markdown/ReadingToggle.tsx'

export interface SkillDetailProps { readonly name: string; readonly row: SkillRow | undefined; readonly narrow: boolean; readonly focusSeq: number; readonly refreshToken: number; readonly onBack: () => void }
type Notice = { readonly tone: 'ok' | 'error'; readonly text: string }
interface ActionCtx { readonly commands: CommandsHandle; readonly t: Translate; readonly name: string; readonly row: SkillRow | undefined; readonly setNotice: (notice: Notice | null) => void; readonly setArmedUndo: (v: number | null) => void; readonly armedUndo: number | null }

async function pinAction(ctx: ActionCtx): Promise<void> {
  if (ctx.row === undefined) return
  const pinned = ctx.row.pinned
  const result = await ctx.commands.run(pinned ? skillsUnpin : skillsPin, { name: ctx.name }, { onSuccess: (r) => { ctx.setNotice({ tone: 'ok', text: r.pending === true ? ctx.t('已提交，待确认后生效。') : pinned ? ctx.t('已取消固定。') : ctx.t('已固定。') }) } })
  if (result !== undefined) ctx.setNotice({ tone: 'ok', text: result.pending === true ? ctx.t('已提交，待确认后生效。') : pinned ? ctx.t('已取消固定。') : ctx.t('已固定。') })
}
async function archiveAction(ctx: ActionCtx): Promise<void> {
  if (ctx.row === undefined) return
  const archived = ctx.row.archived
  const done = (pending: boolean | undefined): void => { ctx.setNotice({ tone: 'ok', text: pending === true ? ctx.t('已提交，待确认后生效。') : archived ? ctx.t('已恢复。') : ctx.t('已归档。') }) }
  const result = archived ? await ctx.commands.run(skillsRestore, { name: ctx.name }, { onSuccess: (r) => done(r.pending) }) : await ctx.commands.run(skillsArchive, { name: ctx.name }, { onSuccess: (r) => done(r.pending) })
  if (result !== undefined) done(result.pending)
}
async function undoAction(ctx: ActionCtx, v: VersionRow): Promise<void> {
  if (ctx.armedUndo !== v.v) { ctx.setArmedUndo(v.v); ctx.setNotice({ tone: 'error', text: ctx.t('再点一次「确认回退」；回退会写入一个新版本，之后仍可再回退。') }); return }
  ctx.setArmedUndo(null)
  const done = (pending: boolean | undefined, target: number | undefined): void => { ctx.setNotice({ tone: 'ok', text: pending === true ? ctx.t('已提交回退，待确认后生效。') : ctx.t('已回退到 v{n}。', { n: target ?? v.v }) }) }
  const result = await ctx.commands.run(historyUndo, { name: ctx.name, v: v.v }, { onSuccess: (r) => done(r.pending, r.targetVersion) })
  if (result !== undefined) done(result.pending, result.targetVersion)
}

export function SkillDetail(props: SkillDetailProps): ReactNode {
  const t = useT()
  const lang = useLang()
  const detail = useQuery(q.skillDetail, props.name)
  const versions = useQuery(q.skillVersions, props.name)
  const [skillsUi, patchSkills] = useUi('skills')
  const commands = useCommands(lang)
  const [descExpanded, setDescExpanded] = useState(false)
  const [descOverflow, setDescOverflow] = useState(false)
  const [armedUndo, setArmedUndo] = useState<number | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const backRef = useRef<HTMLButtonElement | null>(null)
  const descRef = useRef<HTMLParagraphElement | null>(null)
  const lastFocusRef = useRef(0)
  const prevRefresh = useRef(props.refreshToken)
  const data = detail.snapshot.data
  const rows = versions.snapshot.data
  const row = props.row
  const open = skillsUi.openVersion
  const headingId = 'evo-skill-title-' + props.name
  useEffect(() => { if (props.refreshToken !== prevRefresh.current) { prevRefresh.current = props.refreshToken; detail.refresh(); versions.refresh() } }, [props.refreshToken, detail, versions])
  useLayoutEffect(() => {
    if (descExpanded) return
    const el = descRef.current
    if (el === null) return
    const read = (): void => { setDescOverflow(el.scrollHeight > el.clientHeight + 1) }
    read()
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', read); return () => { window.removeEventListener('resize', read) } }
    const ro = new ResizeObserver(read); ro.observe(el); return () => { ro.disconnect() }
  }, [descExpanded, data?.description, props.name])
  useLayoutEffect(() => {
    if (props.focusSeq <= 0 || props.focusSeq === lastFocusRef.current) return
    lastFocusRef.current = props.focusSeq
    ;(headingRef.current ?? backRef.current)?.focus()
  }, [props.focusSeq, props.name])
  if (data === undefined && detail.snapshot.status === 'loading') return <div className="evo-skill-detail">{props.narrow ? <BackButton onBack={props.onBack} backRef={backRef} /> : null}<LoadingBlock /></div>
  if (data === undefined && detail.snapshot.status === 'failed' && detail.snapshot.failure !== undefined) return <div className="evo-skill-detail">{props.narrow ? <BackButton onBack={props.onBack} backRef={backRef} /> : null}<FailureBlock failure={detail.snapshot.failure} onRetry={() => { detail.refresh(); versions.refresh() }} /></div>
  if (data === undefined) return <div className="evo-skill-detail"><LoadingBlock /></div>
  const actionCtx: ActionCtx = { commands, t, name: props.name, row, setNotice, setArmedUndo, armedUndo }
  const activeNotice = notice ?? (commands.notice === null ? null : { tone: commands.notice.tone === 'error' ? 'error' as const : 'ok' as const, text: commands.notice.text })
  const pinned = row?.pinned ?? data.pinned
  const archived = row?.archived ?? (data.state === 'archived' || (data.archivedAt ?? null) !== null)
  const archivedAt = data.archivedAt ?? null
  const busyPin = commands.busy?.startsWith('skills.') === true
  return (
    <div className="evo-skill-detail" aria-labelledby={headingId}>
      {props.narrow ? <div className="evo-action-row"><BackButton onBack={props.onBack} backRef={backRef} /></div> : null}
      {activeNotice !== null ? <div className={cx('evo-notice', activeNotice.tone === 'error' ? 'warn' : 'ok')} role={activeNotice.tone === 'error' ? 'alert' : 'status'}>{activeNotice.text}</div> : null}
      {detail.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      <SkillTop t={t} data={data} row={row} headingId={headingId} headingRef={headingRef} descRef={descRef} descExpanded={descExpanded} descOverflow={descOverflow} onToggleDesc={() => setDescExpanded((v) => !v)} pinned={pinned} archived={archived} archivedAt={archivedAt} busyPin={busyPin} busy={commands.busy} onPin={() => { void pinAction(actionCtx) }} onArchive={() => { void archiveAction(actionCtx) }} />
      <BodyAndSupport t={t} data={data} />
      <SkillHistory t={t} name={props.name} rows={rows} versions={versions} list={rows === undefined ? [] : sortVersions(rows.content)} supportList={(rows?.support ?? []).slice().sort((a, b) => b.v - a.v)} open={open} patchSkills={patchSkills} busy={commands.busy} armedUndo={armedUndo} onUndo={(v) => { void undoAction(actionCtx, v) }} retryVersions={() => versions.retry()} />
    </div>
  )
}

function BackButton(props: { readonly onBack: () => void; readonly backRef: RefObject<HTMLButtonElement | null> }): ReactNode {
  const t = useT()
  return <button ref={props.backRef} type="button" className="evo-btn evo-btn-sm" onClick={props.onBack}>← {t('common.back')}</button>
}
function SkillTop(props: { readonly t: Translate; readonly data: SkillDetailData; readonly row: SkillRow | undefined; readonly headingId: string; readonly headingRef: RefObject<HTMLHeadingElement | null>; readonly descRef: RefObject<HTMLParagraphElement | null>; readonly descExpanded: boolean; readonly descOverflow: boolean; readonly onToggleDesc: () => void; readonly pinned: boolean; readonly archived: boolean; readonly archivedAt: number | null; readonly busyPin: boolean; readonly busy: string | null; readonly onPin: () => void; readonly onArchive: () => void }): ReactNode {
  const { t, data, row } = props
  return (
    <>
      <div className="evo-detail-title-row"><h2 id={props.headingId} ref={props.headingRef} tabIndex={-1} className="evo-detail-title">{data.name}</h2><span className="evo-detail-age">{row?.lastAt !== null && row?.lastAt !== undefined ? t('{time}更新', { time: timeAgoText(t, row.lastAt) }) : ''}</span></div>
      <div className="evo-desc-wrap"><p ref={props.descRef} className={cx('evo-desc-clamp', props.descExpanded && 'is-expanded')} title={data.description}>{data.description}</p>{props.descOverflow || props.descExpanded ? <Button type="button" size="sm" onClick={props.onToggleDesc}>{props.descExpanded ? t('收起') : t('展开全部')}</Button> : null}</div>
      {data.whenToUse !== undefined && data.whenToUse !== '' ? <p className="evo-when">{data.whenToUse}</p> : null}
      <div className="evo-chip-row">
        {!data.managed ? <Pill tone="neutral">{t('不受插件管理')}</Pill> : null}{data.protectedBy !== null ? <Pill tone="warn">{t('受保护 · {reason}', { reason: data.protectedBy })}</Pill> : null}{data.protectionUnknown ? <Pill tone="warn">{t('保护未知')}</Pill> : null}
        {props.pinned ? <Pill tone="info">{t('已固定')}</Pill> : null}{props.archived ? <Pill tone="neutral">{t('已归档')}</Pill> : null}{row?.unreadable === true ? <Pill tone="danger">{t('不可读')}</Pill> : null}
        {props.archivedAt !== null ? <span className="evo-tiny">{t('归档于 {date}', { date: formatDateTime(props.archivedAt) })}</span> : null}
      </div>
      <div className="evo-action-row">
        <Button type="button" size="sm" loading={props.busyPin && props.busy === 'skills.pin:'} disabled={props.busyPin} onClick={props.onPin}>{props.pinned ? t('取消固定') : t('固定')}</Button>
        <Button type="button" size="sm" loading={props.busyPin && (props.busy === 'skills.archive:' || props.busy === 'skills.restore:')} disabled={props.busyPin} onClick={props.onArchive}>{props.archived ? t('恢复') : t('归档')}</Button>
      </div>
    </>
  )
}
function BodyAndSupport(props: { readonly t: Translate; readonly data: SkillDetailData }): ReactNode {
  const { t, data } = props
  return (
    <>
      <div className="evo-detail-section"><h3>{t('正文')}</h3><p className="evo-hint">{t('这里只读预览；要修改正文或附带文件，请在对话里让模型帮你更新这个技能。')}</p><BodyReader body={data.body} variant="main" /><TechDetails title={t('技术详情')}>{t('写入工具：skill_manage（正文与附带文件由模型工具更新）')}</TechDetails></div>
      <div className="evo-detail-section"><h3>{t('附带文件')}</h3>{data.support.length === 0 ? <p className="evo-hint">{t('没有附带文件。')}</p> : <ul className="evo-entry-list">{data.support.map((s) => <li key={s.path} className="evo-entry"><span className="evo-mono">{s.path}</span>{s.chars !== undefined ? <span className="evo-tiny"> · {t('{n} 字符', { n: s.chars })}</span> : null}{s.readable === false ? <Pill tone="danger">{t('不可读')}</Pill> : null}</li>)}</ul>}</div>
    </>
  )
}
interface HistoryProps { readonly t: Translate; readonly name: string; readonly rows: HistoryVersionsData | undefined; readonly versions: ReturnType<typeof useQuery<string, HistoryVersionsData>>; readonly list: readonly VersionRow[]; readonly supportList: readonly VersionRow[]; readonly open: { readonly v: number; readonly mode: 'diff' | 'body' } | null; readonly patchSkills: (patch: Partial<{ readonly openVersion: { readonly v: number; readonly mode: 'diff' | 'body' } | null }>) => void; readonly busy: string | null; readonly armedUndo: number | null; readonly onUndo: (v: VersionRow) => void; readonly retryVersions: () => void }
function SkillHistory(props: HistoryProps): ReactNode {
  const { t, list, open } = props
  const limit = API_LIMITS.maxListLimit
  const previousOf = (v: VersionRow): number | undefined => { const lower = list.filter((x) => x.v < v.v); return lower.length === 0 ? undefined : lower[0]!.v }
  const lastTrigger = useRef<HTMLButtonElement | null>(null)
  const wasOpen = useRef(false)
  useEffect(() => {
    const isOpen = open !== null
    if (wasOpen.current && !isOpen) lastTrigger.current?.focus()
    wasOpen.current = isOpen
  }, [open])
  useEffect(() => {
    if (open === null || open.mode !== 'diff') return
    const row = list.find((x) => x.v === open.v)
    if (row !== undefined && previousOf(row) === undefined && list.length >= limit) props.patchSkills({ openVersion: null })
  }, [open, list, limit, props.patchSkills])
  const renderRow = (v: VersionRow): ReactNode => {
    const current = isCurrentVersion(v, list); const previous = previousOf(v); const source = versionSourceOf(t, v)
    return (
      <div key={v.v} className="evo-version-row">
        <div className="evo-version-head"><span className="evo-version-name">v{v.v}</span>{current ? <Pill tone="ok">{t('当前')}</Pill> : null}<span className="evo-version-meta">{versionActionLabel(t, v)} · {timeAgoText(t, v.at)}</span>{source === undefined ? null : <span className="evo-version-source">{source}</span>}</div>
        <p className="evo-version-summary">{versionSummary(t, v)}</p>
        <div className="evo-version-actions">
          {previous !== undefined ? <Button type="button" size="sm" aria-expanded={open?.v === v.v && open.mode === 'diff' ? 'true' : 'false'} onClick={(e) => { lastTrigger.current = e.currentTarget; props.patchSkills({ openVersion: open?.v === v.v && open.mode === 'diff' ? null : { v: v.v, mode: 'diff' } }) }}>{t('与上一版比较')}</Button> : list.length < limit ? <Button type="button" size="sm" aria-expanded={open?.v === v.v && open.mode === 'diff' ? 'true' : 'false'} onClick={(e) => { lastTrigger.current = e.currentTarget; props.patchSkills({ openVersion: open?.v === v.v && open.mode === 'diff' ? null : { v: v.v, mode: 'diff' } }) }}>{t('reader.viewFirstDiff')}</Button> : null}
          <Button type="button" size="sm" aria-expanded={open?.v === v.v && open.mode === 'body' ? 'true' : 'false'} onClick={(e) => { lastTrigger.current = e.currentTarget; props.patchSkills({ openVersion: open?.v === v.v && open.mode === 'body' ? null : { v: v.v, mode: 'body' } }) }}>{t('查看这一版正文')}</Button>
          {v.undoable && !current ? <Button type="button" size="sm" variant="ghost" loading={props.busy === 'history.undo:'} onClick={() => props.onUndo(v)}>{props.armedUndo === v.v ? t('确认回退') : t('回退')}</Button> : null}
        </div>
        {open?.v === v.v && open.mode === 'diff' && (previous !== undefined || list.length < limit) ? <VersionDiff name={props.name} v={v.v} against={previous} onClose={() => props.patchSkills({ openVersion: null })} /> : null}
        {open?.v === v.v && open.mode === 'body' ? <VersionBody name={props.name} v={v.v} onClose={() => props.patchSkills({ openVersion: null })} /> : null}
      </div>
    )
  }
  const segments = versionSegments(list)
  return (
    <div className="evo-detail-section">
      <h3>{t('历史版本')}</h3>
      <p className="evo-hint">{t('技能每写入一次就留下一个版本。回退只改正文，技能标记、使用次数、整理状态都不变。内容相同的版本都标为「当前」。')}</p>
      <p className="evo-hint">{t('按实际执行轮次标注来源；不合并跨轮继续、通知后或子代理的修改。较早版本没有来源记录。')}</p>
      {props.rows === undefined && props.versions.snapshot.status === 'loading' ? <LoadingBlock /> : null}
      {props.rows === undefined && props.versions.snapshot.status === 'failed' && props.versions.snapshot.failure !== undefined ? <FailureBlock failure={props.versions.snapshot.failure} onRetry={props.retryVersions} /> : null}
      {props.rows !== undefined ? (
        <div className="evo-version-list">
          {segments.map((seg) => seg.rows.length >= 2 && seg.provenance !== undefined ? (
            <div key={seg.key} className="evo-version-group" role="group" aria-labelledby={`evo-version-group-${props.name}-${seg.key}`}>
              <h4 id={`evo-version-group-${props.name}-${seg.key}`} className="evo-version-group-head">
                <span>{versionSourceText(t, seg.provenance.label)}</span>
                <span className="evo-version-group-count">{t('可见 {n} 个正文版本', { n: seg.rows.length })}</span>
              </h4>
              {seg.rows.map(renderRow)}
            </div>
          ) : <Fragment key={seg.key}>{seg.rows.map(renderRow)}</Fragment>)}
          {props.supportList.length > 0 ? <div className="evo-version-row"><div className="evo-version-head"><span className="evo-version-name">{t('附带文件版本')}</span></div>{props.supportList.map((v) => <div key={'s' + v.v} className="evo-version-head"><span className="evo-version-name">v{v.v}</span><span className="evo-version-meta">{v.path} · {versionActionLabel(t, v)} · {timeAgoText(t, v.at)}</span></div>)}</div> : null}
        </div>
      ) : null}
    </div>
  )
}
function DiffSource(props: { readonly hunk: { readonly oldText: string; readonly newText: string }; readonly index: number; readonly t: Translate }): ReactNode {
  const { hunk, index, t } = props
  return (
    <pre className="evo-diff" aria-label={t('第 {n} 处差异', { n: index + 1 })}>
      {hunk.oldText === '' ? null : hunk.oldText.split('\n').map((line, j) => <span key={'o' + j} className="evo-del">- {line}{'\n'}</span>)}
      {hunk.newText === '' ? null : hunk.newText.split('\n').map((line, j) => <span key={'n' + j} className="evo-add">+ {line}{'\n'}</span>)}
    </pre>
  )
}
function SourceBody(props: { readonly d: HistoryDiffData; readonly t: Translate }): ReactNode {
  if (props.d.hunks.length === 0) return null
  if (props.d.hunks.every((h) => h.oldText === '' && h.newText === '')) return <p className="evo-hint">{props.t('reader.blankOnlyDiff')}</p>
  return <>{props.d.hunks.map((h, i) => <DiffSource key={i} hunk={h} index={i} t={props.t} />)}</>
}
function diffModeLabel(t: Translate, m: DiffMode): string {
  return m === 'new' ? t('reader.newOnly') : m === 'changes' ? t('reader.changes') : m === 'compare' ? t('reader.compare') : t('reader.source')
}
function NormalVersionDiff(props: { readonly name: string; readonly v: number; readonly against: number; readonly onClose: () => void }): ReactNode {
  const t = useT()
  const [chosen, setChosen] = useState<DiffMode | null>(null)
  const diff = useQuery(q.skillDiff, { name: props.name, v: props.v, against: props.against })
  const rootRef = useRef<HTMLDivElement>(null)
  const ready = diff.snapshot.data !== undefined
  useEffect(() => { if (ready) rootRef.current?.scrollIntoView({ block: 'nearest' }) }, [ready])
  if (diff.snapshot.data === undefined && diff.snapshot.status === 'loading') return <div ref={rootRef}><LoadingBlock /></div>
  if (diff.snapshot.data === undefined && diff.snapshot.status === 'failed' && diff.snapshot.failure !== undefined) return <div ref={rootRef}><FailureBlock failure={diff.snapshot.failure} onRetry={() => diff.retry()} /></div>
  const d = diff.snapshot.data
  if (d === undefined) return <div ref={rootRef} />
  const hasDiff = d.hunks.length > 0
  const readyChanges = d.changes?.status === 'ready' ? d.changes : undefined
  const fallback = d.changes?.status === 'fallback' ? d.changes : undefined
  const missing = fallback?.reason === 'missing'
  const modes = resolveDiffModes({ against: d.against, hunks: d.hunks, changes: d.changes })
  const effective: DiffMode = chosen !== null && modes.available.includes(chosen) ? chosen : (modes.default ?? 'source')
  const options = modes.available.map((m) => ({ value: m, label: diffModeLabel(t, m) }))
  const stat = missing ? t('changes.missingStat', { added: d.linesAdded }) : t('v{v} 与 v{against} 比较：+{added} / −{removed} 行', { v: props.v, against: d.against ?? props.against, added: d.linesAdded, removed: d.linesRemoved })
  const notice = missing ? t('changes.fallbackMissing') : hasDiff && (fallback !== undefined || d.changes === undefined) ? (fallback?.reason === 'parse-failed' ? t('changes.fallbackParse') : t('changes.fallback')) : null
  const changesShown = effective === 'changes' && readyChanges !== undefined && !missing
  let content: ReactNode
  if (missing) content = hasDiff ? <SourceBody d={d} t={t} /> : null
  else if (!hasDiff) content = <p className="evo-hint">{t('这两个版本的正文没有差异。')}</p>
  else if (changesShown && readyChanges !== undefined) content = <><ChangeSummary data={readyChanges} /><PreviewChanges data={readyChanges} /></>
  else if (effective === 'compare') content = <PreviewDiff name={props.name} v={props.v} against={d.against ?? props.against} />
  else content = <SourceBody d={d} t={t} />
  return (
    <div ref={rootRef}>
      <div className="evo-reading-bar">
        {hasDiff && options.length > 1 ? <ReadingToggle label={t('reader.modeLabel')} value={effective} options={options} onChange={(m) => setChosen(m)} /> : null}
        <Button type="button" size="sm" variant="ghost" onClick={props.onClose}>{t('收起比较')}</Button>
      </div>
      {changesShown ? null : <p className="evo-tiny">{stat}</p>}
      {notice === null ? null : <p className="evo-notice warn" role="status">{notice}</p>}
      {content}
      {hasDiff && effective === 'source' && !missing && d.truncated ? <p className="evo-tiny">{t('差异较长，只显示前一部分。')}</p> : null}
    </div>
  )
}
function FirstVersionDiff(props: { readonly name: string; readonly v: number; readonly onClose: () => void }): ReactNode {
  const t = useT()
  const [chosen, setChosen] = useState<DiffMode | null>(null)
  const diff = useQuery(q.skillDiff, { name: props.name, v: props.v })
  const body = useQuery(q.skillBody, { name: props.name, v: props.v })
  const rootRef = useRef<HTMLDivElement>(null)
  const d = diff.snapshot.data; const b = body.snapshot.data
  const dataReady = d !== undefined && b !== undefined
  useEffect(() => { if (dataReady) rootRef.current?.scrollIntoView({ block: 'nearest' }) }, [dataReady])
  if ((d === undefined || b === undefined) && (diff.snapshot.status === 'failed' || body.snapshot.status === 'failed')) {
    const failure = diff.snapshot.failure ?? body.snapshot.failure
    if (failure !== undefined) return <div ref={rootRef}><FailureBlock failure={failure} onRetry={() => { diff.retry(); body.retry() }} /></div>
  }
  if (d === undefined || b === undefined) return <div ref={rootRef}><LoadingBlock /></div>
  const hasDiff = d.hunks.length > 0
  const kind = classifyDisplayBody(b.display)
  const modes = resolveDiffModes({ against: null, hunks: d.hunks, firstBodyKind: kind })
  const effective: DiffMode = chosen !== null && modes.available.includes(chosen) ? chosen : (modes.default ?? 'source')
  const options = modes.available.map((m) => ({ value: m, label: diffModeLabel(t, m) }))
  return (
    <div ref={rootRef}>
      <div className="evo-reading-bar">
        {hasDiff && options.length > 1 ? <ReadingToggle label={t('reader.modeLabel')} value={effective} options={options} onChange={(m) => setChosen(m)} /> : null}
        <Button type="button" size="sm" variant="ghost" onClick={props.onClose}>{t('收起比较')}</Button>
      </div>
      {hasDiff && effective === 'source' ? <p className="evo-tiny">{t('reader.firstVersionStat', { added: d.linesAdded, removed: d.linesRemoved })}</p> : null}
      {!hasDiff ? <p className="evo-hint">{t('reader.noBody')}</p> : effective === 'new' ? <PreviewSingle name={props.name} v={props.v} regionLabel={t('reader.newOnly')} /> : <><SourceBody d={d} t={t} />{d.truncated ? <p className="evo-tiny">{t('差异较长，只显示前一部分。')}</p> : null}</>}
    </div>
  )
}
function VersionDiff(props: { readonly name: string; readonly v: number; readonly against?: number | undefined; readonly onClose: () => void }): ReactNode {
  if (props.against === undefined) return <FirstVersionDiff name={props.name} v={props.v} onClose={props.onClose} />
  return <NormalVersionDiff name={props.name} v={props.v} against={props.against} onClose={props.onClose} />
}
function VersionBody(props: { readonly name: string; readonly v: number; readonly onClose: () => void }): ReactNode {
  const t = useT()
  const body = useQuery(q.skillBody, { name: props.name, v: props.v })
  if (body.snapshot.data === undefined && body.snapshot.status === 'loading') return <LoadingBlock />
  if (body.snapshot.data === undefined && body.snapshot.status === 'failed' && body.snapshot.failure !== undefined) return <FailureBlock failure={body.snapshot.failure} onRetry={() => body.retry()} />
  const d = body.snapshot.data
  if (d === undefined) return null
  return <BodyReader body={d} variant="version" onClose={props.onClose} closeLabel={t('收起正文')} />
}
