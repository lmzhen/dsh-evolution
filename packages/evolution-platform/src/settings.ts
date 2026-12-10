/**
 * The settings implementation half of the family's platform boundary.
 */
import type { Context, Fiber } from '@deepseek-ai/cordis'
import type { SettingsPort } from './contract/index.ts'

export type { SettingsPort } from './contract/index.ts'

interface SettingsServiceLike {
  configure(options: { auto: boolean }, owner: Fiber): () => void
  describe?(options?: { redactSecrets?: boolean }): Array<{ ns: string; value?: unknown; user?: Record<string, unknown> }>
}

/** Resolve the settings port; undefined means the host has no settings service. */
export function settingsPort(ctx: Context): SettingsPort | undefined {
  // platform-declaration anchor: settings is declared in core PLATFORM_SERVICE_PROBES.
  const service = ctx.get('settings') as SettingsServiceLike | undefined
  if (service === undefined) return undefined
  if (typeof service.configure !== 'function' && typeof service.describe !== 'function') return undefined
  return {
    ...(typeof service.configure === 'function' ? { configure: (options: { auto: boolean }, owner: unknown) => service.configure!(options, owner as Fiber) } : {}),
    ...(typeof service.describe === 'function' ? { describe: (options?: { redactSecrets?: boolean }) => service.describe!(options) } : {}),
  }
}

/**
 * T1-08: the one "this plugin owns a structured settings form, so the generic
 * auto form must not appear" registration. Three packages carried the same
 * `ctx.inject(['settings'])` block verbatim; the owner argument is what the
 * platform looks the presentation up by, so it has to be correct everywhere.
 * @param ctx - the plugin's context.
 * @param owner - stable owner label included in the effect label.
 */
export function suppressAutoSettings(ctx: Context, owner: string): void {
  ctx.inject(['settings'], (injected) => {
    const settings = settingsPort(injected)
    if (settings?.configure === undefined) return
    const disposer = settings.configure({ auto: false }, ctx.fiber)
    if (typeof disposer === 'function') injected.effect(() => disposer, owner + ': settings presentation')
  })
}
