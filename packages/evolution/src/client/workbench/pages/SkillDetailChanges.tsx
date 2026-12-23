import { useMemo, type ReactNode } from 'react'
import type { ChangeKind, HistoryChange, HistoryMetaChange } from '../../../shared/contract.ts'
import { useT } from '../runtime.tsx'
import { MarkdownDocument } from '../../ui/markdown/MarkdownDocument.tsx'
import { buildMarkdownLabels } from '../../ui/markdown/reading.ts'
import { FIELD_KEYS, KIND_KEYS, isLongChange, summarizeChanges, type ReadyChanges } from '../../ui/markdown/changes.ts'

type Labels = ReturnType<typeof buildMarkdownLabels>

export function ChangeSummary(props: { readonly data: ReadyChanges }): ReactNode {
  const t = useT()
  const summary = summarizeChanges(t, props.data)
  if (summary.texts.length === 0) return null
  return <div className="evo-change-summary" role="status">{summary.texts.map((line, i) => <p key={i} className="evo-change-summary-line">{line}</p>)}</div>
}

function FocusRow(props: { readonly change: HistoryChange }): ReactNode {
  const t = useT()
  const f = props.change.focus
  if (f === undefined) return null
  return (
    <div className="evo-change-focus">
      <span className="evo-change-focus-label">{t(f.clipped ? 'changes.focusPartial' : 'changes.focus')}</span>
      <div className="evo-change-focus-body">
        {f.old === '' ? null : <p className="evo-change-focus-line"><span className="evo-change-side">{t('changes.before')}</span><span className="evo-change-focus-text">{f.old}</span></p>}
        {f.new === '' ? null : <p className="evo-change-focus-line"><span className="evo-change-side is-after">{t('changes.after')}</span><span className="evo-change-focus-text">{f.new}</span></p>}
      </div>
    </div>
  )
}

function ExcerptRow(props: { readonly before?: string | undefined; readonly after?: string | undefined }): ReactNode {
  const t = useT()
  return (
    <div className="evo-change-focus">
      <div className="evo-change-focus-body">
        {props.before === undefined || props.before === '' ? null : <p className="evo-change-focus-line"><span className="evo-change-side">{t('changes.before')}</span><span className="evo-change-focus-text">{props.before}</span></p>}
        {props.after === undefined || props.after === '' ? null : <p className="evo-change-focus-line"><span className="evo-change-side is-after">{t('changes.after')}</span><span className="evo-change-focus-text">{props.after}</span></p>}
      </div>
    </div>
  )
}

function MetaCard(props: { readonly item: HistoryMetaChange }): ReactNode {
  const t = useT()
  const item = props.item
  const label = t(FIELD_KEYS[item.field])
  if (item.hidden === true) {
    return <article className="evo-change-card evo-change-meta"><header className="evo-change-head"><span className="evo-change-meta-label">{label}</span></header><p className="evo-change-meta-value">{item.new === '' ? t('changes.notSet') : item.new}</p><p className="evo-change-hint">{t('changes.metaFieldHidden')}</p></article>
  }
  return (
    <article className="evo-change-card evo-change-meta">
      <header className="evo-change-head"><span className="evo-change-meta-label">{label}</span></header>
      <p className="evo-change-meta-row"><span className="evo-change-side">{t('changes.before')}</span><span className="evo-change-meta-value">{item.old === '' ? t('changes.notSet') : item.old}</span></p>
      <p className="evo-change-meta-row"><span className="evo-change-side is-after">{t('changes.after')}</span><span className="evo-change-meta-value">{item.new === '' ? t('changes.notSet') : item.new}</span></p>
    </article>
  )
}

function MarkdownSide(props: { readonly which: 'before' | 'after'; readonly text: string; readonly labels: Labels; readonly fallback: string }): ReactNode {
  const t = useT()
  return (
    <div className={props.which === 'before' ? 'evo-change-old' : 'evo-change-new'}>
      <span className="evo-change-side">{t(props.which === 'before' ? 'changes.before' : 'changes.after')}</span>
      <MarkdownDocument text={props.text} labels={props.labels} fallbackNotice={props.fallback} />
    </div>
  )
}

function PlainSide(props: { readonly which: 'before' | 'after'; readonly text: string }): ReactNode {
  const t = useT()
  return (
    <div className={props.which === 'before' ? 'evo-change-old' : 'evo-change-new'}>
      <span className="evo-change-side">{t(props.which === 'before' ? 'changes.before' : 'changes.after')}</span>
      <pre className="evo-codeblock evo-change-plain">{props.text}</pre>
    </div>
  )
}

type MarkdownChange = Extract<HistoryChange, { mode: 'markdown' }>
type PlainChange = Extract<HistoryChange, { mode: 'plain' }>
function MarkdownBody(props: { readonly c: MarkdownChange; readonly labels: Labels; readonly fallback: string }): ReactNode {
  const t = useT()
  const c = props.c
  const long = c.kind === 'modified' && isLongChange(c.oldText, c.newText)
  const hint = c.html === true ? <p className="evo-change-hint">{t('changes.htmlNote')}</p> : null
  const oldNode = c.oldText === undefined ? null : <MarkdownSide which="before" text={c.oldText} labels={props.labels} fallback={props.fallback} />
  const newNode = c.newText === undefined ? null : <MarkdownSide which="after" text={c.newText} labels={props.labels} fallback={props.fallback} />
  if (long && oldNode !== null) return <>{hint}{newNode}<details className="evo-change-before"><summary>{t('changes.showBeforeFull')}</summary>{oldNode}</details></>
  return <>{hint}{oldNode}{newNode}</>
}

function PlainBody(props: { readonly c: PlainChange }): ReactNode {
  const t = useT()
  const c = props.c
  const oldNode = c.oldText === undefined ? null : <PlainSide which="before" text={c.oldText} />
  const newNode = c.newText === undefined ? null : <PlainSide which="after" text={c.newText} />
  return (
    <>
      <p className="evo-change-hint">{t('changes.plainRefs')}</p>
      {c.kind === 'modified' && isLongChange(c.oldText, c.newText) && oldNode !== null ? <>{newNode}<details className="evo-change-before"><summary>{t('changes.showBeforeFull')}</summary>{oldNode}</details></> : <>{oldNode}{newNode}</>}
    </>
  )
}

function ChangeCard(props: { readonly c: HistoryChange; readonly labels: Labels; readonly fallback: string }): ReactNode {
  const t = useT()
  const c = props.c
  const sec = c.kind === 'removed' ? c.oldSection : c.newSection
  const start = c.kind === 'removed' ? c.oldStart : c.newStart
  return (
    <article className="evo-change-card">
      <header className="evo-change-head">
        <span className={'evo-change-tag is-' + c.kind}>{t(KIND_KEYS[c.kind as ChangeKind])}</span>
        {sec === undefined ? (start === true ? <span className="evo-change-where">{t('changes.place', { path: t('changes.start') })}</span> : null) : <span className="evo-change-where">{t('changes.place', { path: sec })}</span>}
      </header>
      {c.whitespaceOnly === true ? <p className="evo-change-hint">{t('changes.whitespaceOnly')}</p> : null}
      {c.focus !== undefined ? <FocusRow change={c} /> : null}
      {c.mode === 'omitted'
        ? <>{c.kind !== 'modified' ? <ExcerptRow before={c.kind === 'removed' ? c.excerpt : undefined} after={c.kind === 'added' ? c.excerpt : undefined} /> : null}<p className="evo-change-hint">{t('changes.large')}</p></>
        : c.mode === 'plain' ? <PlainBody c={c} /> : <MarkdownBody c={c} labels={props.labels} fallback={props.fallback} />}
    </article>
  )
}

export function PreviewChanges(props: { readonly data: ReadyChanges }): ReactNode {
  const t = useT()
  const labels = useMemo(() => buildMarkdownLabels(t), [t])
  const data = props.data
  if (data.metaChanges.length + data.changes.length === 0) return null
  return (
    <div className="evo-changes-scroll" role="region" aria-label={t('reader.changes')} tabIndex={0}>
      {data.metaChanges.map((m) => <MetaCard key={'meta-' + m.field} item={m} />)}
      {data.changes.map((c, i) => <ChangeCard key={i} c={c} labels={labels} fallback={t('reader.renderFallback')} />)}
    </div>
  )
}
