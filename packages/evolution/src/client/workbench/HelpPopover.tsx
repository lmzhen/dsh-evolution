import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useT } from './runtime.tsx'

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value))

export function HelpPopover(props: { readonly id: string; readonly onClose: () => void; readonly triggerRef: RefObject<HTMLButtonElement | null> }): ReactNode {
  const t = useT()
  const popRef = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 8, top: 8 })
  const place = (): void => {
    const pop = popRef.current; const trigger = props.triggerRef.current
    if (pop === null || trigger === null) return
    const tr = trigger.getBoundingClientRect(); const pr = pop.getBoundingClientRect()
    const vw = window.innerWidth; const vh = window.innerHeight
    const width = Math.min(pr.width || 286, vw - 16); const height = Math.min(pr.height || 160, vh - 16)
    const left = vw - width - 8 < 8 ? 8 : clamp(tr.left, 8, vw - width - 8)
    let top: number
    if (tr.top < 96 || (tr.bottom + 8 + height > vh - 8 && tr.top < vh / 2)) top = clamp(tr.bottom + 8, 8, Math.max(8, vh - height - 8))
    else if (tr.bottom + 8 + height <= vh - 8) top = tr.bottom + 8
    else top = clamp(tr.top - 8 - height, 8, Math.max(8, vh - height - 8))
    top = clamp(top, 8, Math.max(8, vh - height - 8))
    setPos((prev) => prev.left === left && prev.top === top ? prev : { left, top })
  }
  useLayoutEffect(() => {
    place()
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => { place() }) : undefined
    return () => { if (raf !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.id])
  useEffect(() => {
    const onResize = (): void => { place() }
    const onScroll = (): void => { place() }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') { event.preventDefault(); props.onClose(); props.triggerRef.current?.focus() }
    }
    const onPointer = (event: PointerEvent): void => {
      const target = event.target as Node | null
      if (target === null) return
      if (popRef.current?.contains(target) === true || props.triggerRef.current?.contains(target) === true) return
      props.onClose()
    }
    window.addEventListener('resize', onResize)
    window.addEventListener('scroll', onScroll, true)
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    popRef.current?.focus()
    return () => { window.removeEventListener('resize', onResize); window.removeEventListener('scroll', onScroll, true); document.removeEventListener('keydown', onKey); document.removeEventListener('pointerdown', onPointer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.onClose, props.triggerRef])
  const body = (
    <div id={props.id} ref={popRef} tabIndex={-1} className="evo-help-pop evo-popover" role="dialog" aria-modal="false" aria-labelledby={props.id + '-title'} aria-describedby={props.id + '-desc'} style={{ left: pos.left, top: pos.top }}>
      <button type="button" className="evo-help-close" aria-label={t('common.close')} onClick={() => { props.onClose(); props.triggerRef.current?.focus() }}>×</button>
      <strong id={props.id + '-title'}>{t('workbench.title')}</strong>
      <p id={props.id + '-desc'}>{t('workbench.subtitle')}</p>
      <p className="evo-pop-tip">{t('help.hint')}</p>
    </div>
  )
  return typeof document !== 'undefined' && document.body !== null ? createPortal(body, document.body) : body
}
