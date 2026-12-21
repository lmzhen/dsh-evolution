import type { ReactNode } from 'react'
import { useT } from '../runtime.tsx'

import { FAMILY_VERSION, PRODUCT_BUNDLE } from './install-scope.ts'
export { FAMILY_VERSION, PRODUCT_BUNDLE }

export function InstallScopeRow(props: { readonly subject?: { readonly kind?: string; readonly pkg?: { readonly name?: string } } }): ReactNode {
  const t = useT()
  if (props.subject?.pkg?.name !== PRODUCT_BUNDLE) return null
  return (
    <div className="evo-install-scope">
      <p className="evo-install-scope-title">{t('能力进化 · 安装范围')}</p>
      <p className="evo-install-scope-text">{t('版本 {version} · 能力进化设置与技能历史', { version: FAMILY_VERSION })}</p>
      <p className="evo-install-scope-text">{t('能力进化的参数与诊断在「设置 → 能力进化」中；这里只说明安装范围。')}</p>
    </div>
  )
}
