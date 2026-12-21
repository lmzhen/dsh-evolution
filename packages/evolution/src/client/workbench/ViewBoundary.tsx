import type { ReactNode } from 'react'
import { ErrorBoundary } from '../ui/primitives/ErrorBoundary.tsx'
import { Button } from '../ui/primitives/Button.tsx'
import type { WorkbenchViewId } from '../platform/context.ts'
import { useT } from './runtime.tsx'

export function ViewBoundary(props: { readonly view: WorkbenchViewId; readonly children: ReactNode }): ReactNode {
  const t = useT()
  return (
    <ErrorBoundary key={props.view} fallback={(retry) => (
      <div className="evo-view-pad">
        <div className="evo-notice danger" role="alert">
          <strong>{t('error.boundary.title')}</strong>
          <p className="evo-muted">{t('error.boundary.desc')}</p>
          <div className="evo-actions"><Button type="button" onClick={retry}>{t('common.retry')}</Button></div>
        </div>
      </div>
    )}>
      {props.children}
    </ErrorBoundary>
  )
}
