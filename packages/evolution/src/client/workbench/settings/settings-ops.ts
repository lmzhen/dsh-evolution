import type { Runtime } from '../runtime.tsx'
import type { Translate } from '../../i18n/index.ts'
import { invalidateConfig, saveErrorText, saveOps, unsetOp, type ParamField } from '../../models/params.ts'

export interface SettingsOpsCtx {
  readonly runtime: Runtime
  readonly t: Translate
  readonly busyRef: { readonly current: ReadonlySet<string> }
  readonly setBusy: (key: string, on: boolean) => void
  readonly setFieldError: (key: string, message: string | undefined) => void
  readonly setDraft: (key: string, value: string | undefined) => void
  readonly setNotice: (rowId: string, message: string | undefined) => void
}
export async function saveFieldAction(ctx: SettingsOpsCtx, rowId: string, field: ParamField, value: string | boolean): Promise<boolean> {
  const key = field.key
  if (ctx.busyRef.current.has(key)) return false
  const form = ctx.runtime.configForms.get(rowId)
  if (form === undefined) { ctx.setFieldError(key, ctx.t('设置服务尚未就绪或不可读，暂时无法查看或修改这些设置。')); return false }
  const text = typeof value === 'boolean' ? (value ? 'true' : 'false') : value
  ctx.setBusy(key, true); ctx.setFieldError(key, undefined)
  try {
    const accepted = await form.mutate(saveOps(field, text))
    if (accepted !== true) { ctx.setFieldError(key, ctx.t('设置已被其他改动更新，请查看最新值后再保存。')); return false }
    ctx.setDraft(key, undefined); ctx.setNotice(rowId, ctx.t('已保存。')); ctx.runtime.invalidate(invalidateConfig(rowId)); return true
  } catch (error) { ctx.setFieldError(key, saveErrorText(ctx.t, error)); return false } finally { ctx.setBusy(key, false) }
}
export async function resetFieldAction(ctx: SettingsOpsCtx, rowId: string, field: ParamField): Promise<boolean> {
  const key = field.key
  if (ctx.busyRef.current.has(key)) return false
  const form = ctx.runtime.configForms.get(rowId)
  if (form === undefined) { ctx.setFieldError(key, ctx.t('设置服务尚未就绪或不可读，暂时无法查看或修改这些设置。')); return false }
  ctx.setBusy(key, true); ctx.setFieldError(key, undefined)
  try {
    const accepted = await form.mutate([unsetOp(field)])
    if (accepted !== true) { ctx.setFieldError(key, ctx.t('设置已被其他改动更新，请查看最新值后再保存。')); return false }
    ctx.setDraft(key, undefined); ctx.setNotice(rowId, ctx.t('已恢复默认值。')); ctx.runtime.invalidate(invalidateConfig(rowId)); return true
  } catch (error) { ctx.setFieldError(key, saveErrorText(ctx.t, error)); return false } finally { ctx.setBusy(key, false) }
}

