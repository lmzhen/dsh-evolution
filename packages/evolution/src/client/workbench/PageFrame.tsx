import { useLayoutEffect, useRef, type ReactNode } from 'react'
import type { WorkbenchViewId } from '../platform/context.ts'
import { useRuntime } from './runtime.tsx'

export interface PageFrameProps {
  readonly view: WorkbenchViewId
  readonly title: ReactNode
  readonly lede?: ReactNode
  readonly headNote?: ReactNode
  readonly actions?: ReactNode
  readonly layout?: 'padded' | 'flush'
  readonly focusHeading?: boolean
  readonly focusSeq?: number
  readonly onFocusSettled?: () => void
  readonly children?: ReactNode
}

export function PageFrame(props: PageFrameProps): ReactNode {
  const runtime = useRuntime()
  const headingRef = useRef<HTMLHeadingElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const layout = props.layout ?? 'padded'
  useLayoutEffect(() => {
    const el = bodyRef.current
    if (el === null) return
    const saved = runtime.scrollMemory.get(props.view)
    if (saved !== undefined) el.scrollTop = saved
  }, [runtime, props.view, layout])
  useLayoutEffect(() => {
    if (props.focusHeading !== true) return
    headingRef.current?.focus()
    props.onFocusSettled?.()
  }, [props.view, props.focusHeading, props.focusSeq, layout, runtime, props.onFocusSettled])
  const onScroll = (): void => { const el = bodyRef.current; if (el !== null) runtime.scrollMemory.set(props.view, el.scrollTop) }
  return (
    <section className="evo-view is-active" aria-labelledby={'evo-view-title-' + props.view}>
      <header className="evo-page-head">
        <div className="evo-page-head-copy">
          <h1 id={'evo-view-title-' + props.view} ref={headingRef} tabIndex={-1} className="evo-page-title">{props.title}</h1>
          {props.lede !== undefined ? <p className="evo-page-lede">{props.lede}</p> : null}
        </div>
        {props.headNote !== undefined || props.actions !== undefined ? (
          <div className="evo-head-actions">
            {props.headNote !== undefined ? <span className="evo-head-note">{props.headNote}</span> : null}
            {props.actions}
          </div>
        ) : null}
      </header>
      <div ref={bodyRef} className={layout === 'flush' ? 'evo-view-body' : 'evo-view-pad'} onScroll={onScroll}>
        {props.children}
      </div>
    </section>
  )
}
