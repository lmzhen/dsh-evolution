import type { ReactNode } from 'react'
import type { Failure } from '../core/errors.ts'
import { Button } from '../ui/primitives/Button.tsx'
import { Spinner } from '../ui/primitives/index.tsx'
import { useT } from './runtime.tsx'

export function LoadingBlock(props: { readonly label?: string }): ReactNode {
  const t = useT()
  return <div className="evo-view-pad"><Spinner label={props.label ?? t('common.loading')} /></div>
}

export function FailureBlock(props: { readonly failure: Failure; readonly onRetry: () => void }): ReactNode {
  const t = useT()
  return (
    <div className="evo-notice danger" role="alert">
      <strong>{t('读取失败')}</strong>
      <p>{t('暂时读不到这部分内容，请稍后重试。')}</p>
      {props.failure.code !== undefined ? <details className="evo-tech"><summary>{t('技术详情')}</summary><div className="evo-tech-body">{props.failure.code}{props.failure.message !== undefined ? '\n' + props.failure.message : ''}</div></details> : null}
      <div className="evo-actions"><Button type="button" onClick={props.onRetry}>{t('common.retry')}</Button></div>
    </div>
  )
}
