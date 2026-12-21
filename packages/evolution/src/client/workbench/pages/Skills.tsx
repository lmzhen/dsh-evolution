import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { HistorySkillsData } from '../../../shared/contract.ts'
import { timeAgoText } from '../../core/format.ts'
import { q } from '../../core/queries.ts'
import { filterSkills, skillCounts, skillMeta, sortSkills, toSkillRow, type SkillFilter, type SkillRow } from '../../models/skills.ts'
import type { Translate } from '../../i18n/index.ts'
import { Button } from '../../ui/primitives/Button.tsx'
import { CopyButton, EmptyState, Glyph, cx } from '../../ui/primitives/index.tsx'
import { PageFrame, type PageFrameProps } from '../PageFrame.tsx'
import { useQuery, useSplitNarrow, useUi, useWorkbenchCompact } from '../hooks.tsx'
import { useRuntime, useT } from '../runtime.tsx'
import { FailureBlock, LoadingBlock } from '../StateBlocks.tsx'
import type { ViewProps } from '../view-props.ts'
import type { WorkbenchUiState } from '../ui-state.ts'
import { SkillDetail } from './SkillDetail.tsx'

const EXAMPLE_PROMPT = '帮我把刚才核对发布版本的过程整理成一个技能，以后每次发布都按这个步骤来。'
const PAGE_SIZE = 20
type SkillsUi = WorkbenchUiState['skills']
type SkillsHandle = ReturnType<typeof useQuery<undefined, HistorySkillsData>>

export function SkillsPage(props: ViewProps): ReactNode {
  const t = useT()
  const runtime = useRuntime()
  const list = useQuery(q.skillsList, undefined)
  const [skillsUi, patchSkills] = useUi('skills')
  const [examples, patchExamples] = useUi('examples')
  const compact = useWorkbenchCompact()
  const [splitRef, splitNarrow] = useSplitNarrow()
  const narrow = compact || splitNarrow
  const [detailFocusSeq, setDetailFocusSeq] = useState(0)
  const [refreshToken, setRefreshToken] = useState(0)
  const [showPrompt, setShowPrompt] = useState(false)
  const rowRefs = useRef(new Map<string, HTMLButtonElement>())
  const searchRef = useRef<HTMLInputElement | null>(null)
  const backFocusRef = useRef<string | null>(null)
  const handledShellSeqRef = useRef<number | null>(null)
  const listReady = list.snapshot.data !== undefined && list.snapshot.status === 'ready'
  const rows = useMemo(() => listReady ? sortSkills(list.snapshot.data!.skills.map(toSkillRow)) : [], [listReady, list.snapshot.data])
  const filtered = useMemo(() => filterSkills(rows, skillsUi.filter, skillsUi.query), [rows, skillsUi.filter, skillsUi.query])
  const shown = filtered.slice(0, skillsUi.limit)
  const counts = useMemo(() => skillCounts(rows), [rows])
  const selectedRow = skillsUi.selected === null ? undefined : rows.find((r) => r.name === skillsUi.selected)
  const showList = !narrow || !skillsUi.detailOpen
  const showDetail = !narrow || skillsUi.detailOpen
  const isEmpty = listReady && rows.length === 0
  useEffect(() => {
    if (!listReady) return
    if (rows.length === 0) { if (skillsUi.selected !== null) patchSkills({ selected: null, detailOpen: false, openVersion: null }); return }
    if (skillsUi.selected !== null) {
      const index = rows.findIndex((r) => r.name === skillsUi.selected)
      if (index >= 0) { if (index >= skillsUi.limit) patchSkills({ limit: index + 1 }); return }
    }
    patchSkills({ selected: rows[0]!.name, detailOpen: false, openVersion: null })
  }, [listReady, rows, skillsUi.selected, skillsUi.limit, patchSkills])
  useEffect(() => {
    const request = props.focusRequest
    if (request === null || request.target !== 'skillDetail' || request.view !== 'skills' || handledShellSeqRef.current === request.seq) return
    handledShellSeqRef.current = request.seq
    setDetailFocusSeq((s) => s + 1)
    props.clearFocus(request.seq)
  }, [props.focusRequest, props.clearFocus])
  useLayoutEffect(() => {
    if (!narrow || skillsUi.detailOpen) return
    const name = backFocusRef.current
    if (name === null) return
    backFocusRef.current = null
    ;(rowRefs.current.get(name) ?? searchRef.current)?.focus()
  }, [narrow, skillsUi.detailOpen, skillsUi.selected, filtered, skillsUi.limit])
  const onSelectRow = (name: string): void => { patchSkills({ selected: name, detailOpen: true, openVersion: null }); if (narrow) setDetailFocusSeq((s) => s + 1) }
  const onBack = (): void => { backFocusRef.current = skillsUi.selected; patchSkills({ detailOpen: false }) }
  const frame: PageFrameProps = {
    view: 'skills', title: t('技能库'), lede: t('收录的技能、正文、附带文件与历史版本；写入或调整技能后在这里查看。'),
    actions: <Button type="button" loading={list.snapshot.refreshing} onClick={() => { list.refresh(); setRefreshToken((n) => n + 1) }}>{t('common.refresh')}</Button>,
    focusHeading: props.focusRequest?.target === 'page' && props.focusRequest.view === 'skills',
    ...(props.focusRequest === null ? {} : { focusSeq: props.focusRequest.seq }),
    onFocusSettled: () => { if (props.focusRequest !== null) props.clearFocus(props.focusRequest.seq) },
  }
  if (list.snapshot.data === undefined && list.snapshot.status === 'loading') return <PageFrame {...frame}><LoadingBlock /></PageFrame>
  if (list.snapshot.data === undefined && list.snapshot.status === 'failed' && list.snapshot.failure !== undefined) return <PageFrame {...frame}><FailureBlock failure={list.snapshot.failure} onRetry={() => list.retry()} /></PageFrame>
  if (isEmpty) return <SkillsEmpty frame={frame} examplesOpen={examples.skills} showPrompt={showPrompt} onToggleExample={() => patchExamples({ skills: !examples.skills })} onCreate={() => { runtime.chat.startNewSession({ prompt: EXAMPLE_PROMPT }); setShowPrompt(true) }} t={t} />
  return (
    <PageFrame {...frame} layout="flush">
      <div className="evo-skills-split" ref={splitRef} data-narrow={narrow ? 'true' : 'false'}>
        {showList ? <SkillsListPane t={t} list={list} ui={skillsUi} counts={counts} filtered={filtered} shown={shown} rows={rows} rowRefs={rowRefs} searchRef={searchRef} onSelectRow={onSelectRow} patch={patchSkills} /> : null}
        {showDetail && selectedRow !== undefined ? <main className="evo-skills-detail"><SkillDetail key={selectedRow.name} name={selectedRow.name} row={selectedRow} narrow={narrow} focusSeq={detailFocusSeq} refreshToken={refreshToken} onBack={onBack} /></main> : null}
        {showDetail && selectedRow === undefined && !isEmpty ? <div className="evo-skills-detail"><div className="evo-empty-main"><EmptyState title={t('从左边选一个技能查看详情')} glyph={<Glyph kind="doc" />} /></div></div> : null}
      </div>
    </PageFrame>
  )
}

function SkillsEmpty(props: { readonly frame: PageFrameProps; readonly examplesOpen: boolean; readonly showPrompt: boolean; readonly onToggleExample: () => void; readonly onCreate: () => void; readonly t: Translate }): ReactNode {
  const { t } = props
  return (
    <PageFrame {...props.frame} layout="padded">
      <div className="evo-empty-main">
        <EmptyState glyph={<Glyph kind="folder-plus" />} title={t('技能库里还没有技能')} meta={t('当前 0 个技能 · 需留意 0 · 已固定 0 · 已归档 0')}
          actions={<><Button type="button" variant="accent" onClick={props.onCreate}>{t('去对话里创建技能')}</Button><Button type="button" variant="ghost" aria-expanded={props.examplesOpen ? 'true' : 'false'} onClick={props.onToggleExample}>{t('看一个例子')}</Button></>}
          guide={{ open: props.examplesOpen, toggle: <b>{t('例如，你可以这样告诉模型')}</b>, children: <p>{t('「帮我把刚才核对发布版本的过程整理成一个技能，以后每次发布都按这个步骤来。」写入或调整后，这里会出现技能名、正文预览和历史版本。')}</p> }}>
          <p>{t('技能会把你反复交代的做法保存下来，下次遇到同类任务直接照做。在对话里让模型把一套流程写成技能，写好后会出现在这里。')}</p>
          {props.showPrompt ? <div className="evo-chat-fallback"><p>{t('已把引导语交给平台尝试追加到新会话草稿；如果输入框里没有出现，请复制下面这句话，点左侧「新会话」后粘贴发送。')}</p><pre>{EXAMPLE_PROMPT}</pre><div className="evo-actions"><CopyButton label={t('common.copyPrompt')} copiedLabel={t('common.copied')} failedLabel={t('common.copyFailed')} text={EXAMPLE_PROMPT} /></div></div> : null}
        </EmptyState>
      </div>
    </PageFrame>
  )
}

interface ListPaneProps {
  readonly t: Translate
  readonly list: SkillsHandle
  readonly ui: SkillsUi
  readonly counts: { readonly all: number; readonly attention: number; readonly pinned: number; readonly archived: number }
  readonly filtered: readonly SkillRow[]
  readonly shown: readonly SkillRow[]
  readonly rows: readonly SkillRow[]
  readonly rowRefs: { readonly current: Map<string, HTMLButtonElement> }
  readonly searchRef: { readonly current: HTMLInputElement | null }
  readonly onSelectRow: (name: string) => void
  readonly patch: (patch: Partial<SkillsUi>) => void
}
function SkillsListPane(props: ListPaneProps): ReactNode {
  const { t, ui } = props
  return (
    <aside className="evo-skills-aside" aria-label={t('技能库列表')}>
      {props.list.snapshot.refreshFailure !== undefined ? <div className="evo-notice warn" role="status">{t('刷新失败，仍显示上次读取的内容。')}</div> : null}
      <div className="evo-skills-controls">
        <input ref={props.searchRef} type="search" className="evo-skills-search" placeholder={t('按名字或描述筛选')} aria-label={t('按名字或描述筛选')} value={ui.query} onChange={(event) => { props.patch({ query: event.target.value, limit: PAGE_SIZE }) }} />
        <div className="evo-skills-filters" role="tablist" aria-label={t('筛选技能')}>
          {([['all', '全部'], ['attention', '需留意'], ['pinned', '已固定'], ['archived', '已归档']] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={ui.filter === id} className={cx('evo-skills-filter', ui.filter === id && 'is-active')} onClick={() => { props.patch({ filter: id as SkillFilter, limit: PAGE_SIZE }) }}>{t(label)} <b>{props.counts[id]}</b></button>
          ))}
        </div>
      </div>
      <div className="evo-skills-list-scroll">
        {props.shown.map((row) => (
          <button key={row.name} type="button" ref={(el) => { if (el === null) props.rowRefs.current.delete(row.name); else props.rowRefs.current.set(row.name, el) }} className={cx('evo-skill-row', ui.selected === row.name && 'is-active')} aria-current={ui.selected === row.name ? 'true' : undefined} onClick={() => props.onSelectRow(row.name)}>
            <span className="evo-skill-name">{row.name}</span><p className="evo-skill-desc">{row.description}</p>
            <span className="evo-skill-meta">{skillMeta(t, row, row.lastAt === null ? '—' : timeAgoText(t, row.lastAt))}</span>
            {(row.pinned || row.archived || row.unreadable || row.protectionUnknown) ? <span className="evo-skill-badges">{row.pinned ? <span className="evo-pill info">{t('已固定')}</span> : null}{row.archived ? <span className="evo-pill neutral">{t('已归档')}</span> : null}{row.unreadable ? <span className="evo-pill danger">{t('不可读')}</span> : null}{row.protectionUnknown ? <span className="evo-pill warn">{t('保护未知')}</span> : null}</span> : null}
          </button>
        ))}
        {props.filtered.length === 0 ? <div className="evo-empty"><p>{t('没有符合条件的技能。')}</p><div className="evo-empty-actions"><Button type="button" size="sm" onClick={() => props.patch({ query: '', filter: 'all', limit: PAGE_SIZE })}>{t('清空筛选')}</Button></div></div> : null}
      </div>
      <div className="evo-skills-aside-foot">
        {props.shown.length < props.filtered.length
          ? <><span>{t('共 {n} 个技能 · 已显示前 {shown} 个', { n: props.rows.length, shown: props.shown.length })}</span> <Button type="button" size="sm" onClick={() => props.patch({ limit: ui.limit + PAGE_SIZE })}>{t('加载更多')}</Button></>
          : t('共 {n} 个技能 · 没有更多了', { n: props.rows.length })}
      </div>
    </aside>
  )
}
