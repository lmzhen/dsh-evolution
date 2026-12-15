/**
 * Runtime entry row (all + host): resolves the deployment roots through the public platform services,
 * opens the single HomeKernel (`<DSH_HOME>/evolution/home.db`), registers the G1b write + history plan
 * handlers, and provides `evolution` for the capability rows. No business logic lives here.
 */
import { HistoryService } from '../domain/history.ts'
import { InMemoryDiagnostics } from '../domain/policy/ports.ts'
import { registerWriteHandlers } from '../domain/skills/write-policy.ts'
import { HomeKernel } from '../kernel/home.ts'
import { resolveHomeRoots, type ConfigEditorLike, type ProfileContextLike } from '../platform/home-paths.ts'
import { createPlatformLockPort } from '../platform/lock.ts'
import { liveConfigPort, unavailableConfirmPort, type RowContext, type RuntimeHost } from './row-kit.ts'

export const name = 'evolution-runtime'
/** configEditor guarantees profileContext (its own inject) before this row applies (V1). */
export const inject = ['configEditor']

export async function apply(ctx: RowContext): Promise<void> {
  const configEditor = ctx.get('configEditor') as ConfigEditorLike | undefined
  const profileContext = ctx.get('profileContext') as ProfileContextLike | undefined
  const roots = await resolveHomeRoots({
    ...(configEditor === undefined ? {} : { configEditor }),
    ...(profileContext === undefined ? {} : { profileContext }),
  })
  const home = new HomeKernel({ paths: roots.paths, lock: createPlatformLockPort() })
  await home.open()
  try {
    const config = liveConfigPort(configEditor)
    const diagnostics = new InMemoryDiagnostics()
    registerWriteHandlers(home, { config, diagnostics })
    const host: RuntimeHost = {
      home,
      paths: roots.paths,
      config,
      diagnostics,
      confirm: unavailableConfirmPort,
      now: () => Date.now(),
      history: new HistoryService(home),
    }
    ctx.provide('evolution', host)
    ctx.effect?.(() => () => { void home.close() })
  } catch (error) {
    await home.close()
    throw error
  }
}
