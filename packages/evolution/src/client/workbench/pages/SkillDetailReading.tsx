import { useMemo, useState, type ReactNode } from 'react'
import type { BodyView } from '../../../shared/contract.ts'
import type { Failure } from '../../core/errors.ts'
import { q } from '../../core/queries.ts'
import { useT } from '../runtime.tsx'
import { useQuery } from '../hooks.tsx'
import { FailureBlock } from '../StateBlocks.tsx'
import { Button } from '../../ui/primitives/Button.tsx'
import { MarkdownDocument } from '../../ui/markdown/MarkdownDocument.tsx'
import { ReadingToggle } from '../../ui/markdown/ReadingToggle.tsx'
import { buildMarkdownLabels, classifyDisplayBody, classifyPreviewPair, DEFAULT_BODY_MODE, type BodyMode, type DisplayBodyKind } from '../../ui/markdown/reading.ts'

function TruncatedWarn(props: { readonly body: BodyView }): ReactNode {
  const t = useT()
  return <p className="evo-tiny evo-reading-warn" role="status">{t('reader.truncatedWarn', { shown: props.body.shown, total: props.body.total })}</p>
}

function PreviewBodyContent(props: { readonly body: BodyView; readonly kind: DisplayBodyKind; readonly labels: ReturnType<typeof buildMarkdownLabels>; readonly fallbackNotice: string }): ReactNode {
  const t = useT()
  if (props.kind === 'render') return <MarkdownDocument text={props.body.display} labels={props.labels} fallbackNotice={props.fallbackNotice} />
  if (props.kind === 'empty') return <p className="evo-hint">{t('reader.noBody')}</p>
  return <p className="evo-notice warn" role="status">{t('reader.noRenderBody')}</p>
}

/** Full-text reader for the current body and each historical version: rendered preview by default, source one click away. */
export function BodyReader(props: { readonly body: BodyView; readonly variant?: 'main' | 'version'; readonly onClose?: () => void; readonly closeLabel?: string }): ReactNode {
  const t = useT()
  const [mode, setMode] = useState<BodyMode>(DEFAULT_BODY_MODE)
  const labels = useMemo(() => buildMarkdownLabels(t), [t])
  const kind = classifyDisplayBody(props.body.display)
  if (kind === 'empty') {
    return (
      <div className="evo-body-reader">
        {props.onClose === undefined ? null : <div className="evo-reading-bar"><Button type="button" size="sm" variant="ghost" onClick={props.onClose}>{props.closeLabel ?? ''}</Button></div>}
        <p className="evo-hint">{t('reader.noBody')}</p>
      </div>
    )
  }
  const options = [{ value: 'source' as const, label: t('reader.source') }, { value: 'preview' as const, label: t('reader.preview') }]
  return (
    <div className="evo-body-reader">
      <div className="evo-reading-bar">
        <ReadingToggle label={t('reader.modeLabel')} value={mode} options={options} onChange={setMode} />
        {props.onClose === undefined ? null : <Button type="button" size="sm" variant="ghost" onClick={props.onClose}>{props.closeLabel ?? ''}</Button>}
      </div>
      {mode === 'source'
        ? <><pre className="evo-codeblock">{props.body.display}</pre>{props.body.truncated ? <p className="evo-tiny">{props.variant === 'main' ? t('正文较长，只显示前 {shown} / 共 {total} 字。', { shown: props.body.shown, total: props.body.total }) : t('只显示前 {shown} / 共 {total} 字。', { shown: props.body.shown, total: props.body.total })}</p> : null}</>
        : <>{props.body.truncated && kind === 'render' ? <TruncatedWarn body={props.body} /> : null}<PreviewBodyContent body={props.body} kind={kind} labels={labels} fallbackNotice={t('reader.renderFallback')} /></>}
    </div>
  )
}

function ScrollRegion(props: { readonly children: ReactNode; readonly label: string }): ReactNode {
  return <div className="evo-compare-scroll" role="region" aria-label={props.label} tabIndex={0}>{props.children}</div>
}

function PreviewSide(props: { readonly title: string; readonly body: BodyView; readonly labels: ReturnType<typeof buildMarkdownLabels>; readonly fallbackNotice: string }): ReactNode {
  const kind = classifyDisplayBody(props.body.display)
  return (
    <section className="evo-compare-side">
      <h4 className="evo-compare-title">{props.title}</h4>
      {props.body.truncated && kind === 'render' ? <TruncatedWarn body={props.body} /> : null}
      <PreviewBodyContent body={props.body} kind={kind} labels={props.labels} fallbackNotice={props.fallbackNotice} />
    </section>
  )
}

function SideOrState(props: { readonly title: string; readonly body: BodyView | undefined; readonly retry: () => void; readonly labels: ReturnType<typeof buildMarkdownLabels>; readonly fallbackNotice: string; readonly failure: Failure | undefined }): ReactNode {
  const t = useT()
  if (props.body !== undefined) return <PreviewSide title={props.title} body={props.body} labels={props.labels} fallbackNotice={props.fallbackNotice} />
  return (
    <section className="evo-compare-side">
      <h4 className="evo-compare-title">{props.title}</h4>
      {props.failure === undefined ? <p className="evo-loading" role="status">{t('common.loading')}</p> : <FailureBlock failure={props.failure} onRetry={props.retry} />}
    </section>
  )
}

export function PreviewSingle(props: { readonly name: string; readonly v: number; readonly regionLabel?: string }): ReactNode {
  const t = useT()
  const labels = useMemo(() => buildMarkdownLabels(t), [t])
  const body = useQuery(q.skillBody, { name: props.name, v: props.v })
  const d = body.snapshot.data
  if (d === undefined && body.snapshot.failure !== undefined) return <FailureBlock failure={body.snapshot.failure} onRetry={body.retry} />
  if (d === undefined) return <p className="evo-loading" role="status">{t('common.loading')}</p>
  const kind = classifyDisplayBody(d.display)
  return (
    <ScrollRegion label={props.regionLabel ?? t('reader.newOnly')}>
      {kind === 'render' ? <><p className="evo-hint">{t('reader.firstVersionNote')}</p><p className="evo-tiny">{t('reader.firstVersionInfoHint')}</p></> : null}
      <PreviewSide title={t('reader.thisVersion', { v: d.v })} body={d} labels={labels} fallbackNotice={t('reader.renderFallback')} />
    </ScrollRegion>
  )
}

function PreviewPair(props: { readonly name: string; readonly v: number; readonly against: number }): ReactNode {
  const t = useT()
  const labels = useMemo(() => buildMarkdownLabels(t), [t])
  const oldQ = useQuery(q.skillBody, { name: props.name, v: props.against })
  const newQ = useQuery(q.skillBody, { name: props.name, v: props.v })
  const oldBody = oldQ.snapshot.data
  const newBody = newQ.snapshot.data
  const oldTitle = t('reader.previousVersion', { against: props.against })
  const newTitle = t('reader.thisVersion', { v: props.v })
  if (oldBody === undefined || newBody === undefined) {
    return <ScrollRegion label={t('reader.compare')}><SideOrState title={oldTitle} body={oldBody} retry={oldQ.retry} labels={labels} fallbackNotice={t('reader.renderFallback')} failure={oldQ.snapshot.failure} /><SideOrState title={newTitle} body={newBody} retry={newQ.retry} labels={labels} fallbackNotice={t('reader.renderFallback')} failure={newQ.snapshot.failure} /></ScrollRegion>
  }
  const kind = classifyPreviewPair(oldBody, newBody)
  if (kind === 'same-static') return <ScrollRegion label={t('reader.compare')}><p className="evo-hint" role="status">{t('reader.previewSame')}</p></ScrollRegion>
  if (kind === 'same-partial') {
    return <ScrollRegion label={t('reader.compare')}><p className="evo-hint" role="status">{t('reader.samePartial')}</p><PreviewSide title={newTitle} body={newBody} labels={labels} fallbackNotice={t('reader.renderFallback')} /></ScrollRegion>
  }
  return (
    <ScrollRegion label={t('reader.compare')}>
      <p className="evo-hint">{t('reader.wholeCompareNote')}</p>
      <PreviewSide title={oldTitle} body={oldBody} labels={labels} fallbackNotice={t('reader.renderFallback')} />
      <PreviewSide title={newTitle} body={newBody} labels={labels} fallbackNotice={t('reader.renderFallback')} />
    </ScrollRegion>
  )
}

/** Rendered version comparison: whole bodies stacked (no line mapping); source diff remains the exact view. */
export function PreviewDiff(props: { readonly name: string; readonly v: number; readonly against: number }): ReactNode {
  return <PreviewPair name={props.name} v={props.v} against={props.against} />
}
