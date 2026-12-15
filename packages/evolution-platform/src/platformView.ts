/**
 * The remaining read-only platform surfaces the doctor's platform view uses.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {
  ConfigEditorPort,
  PluginInventoryPort,
  PluginManagerPort,
} from './contract/index.ts'

export type {
  ConfigEditorPort,
  PluginInventoryPort,
  PluginManagerPort,
} from './contract/index.ts'

export function pluginManagerPort(ctx: Context): PluginManagerPort | undefined {
  // platform-declaration anchor: pluginManager is declared in core PLATFORM_SERVICE_PROBES.
  const service = ctx.get('pluginManager') as PluginManagerPort | undefined
  if (service === undefined) return undefined
  const listBundles = service.listBundles?.bind(service)
  const listPlugins = service.listPlugins?.bind(service)
  return {
    ...(listBundles === undefined ? {} : { listBundles: () => listBundles() }),
    ...(listPlugins === undefined ? {} : { listPlugins: () => listPlugins() }),
  }
}

export function pluginInventoryPort(ctx: Context): PluginInventoryPort | undefined {
  // platform-declaration anchor: pluginInventory is declared in core PLATFORM_SERVICE_PROBES.
  const service = ctx.get('pluginInventory') as PluginInventoryPort | undefined
  if (service === undefined) return undefined
  const list = service.list?.bind(service)
  return {
    ...(list === undefined ? {} : { list: () => list() }),
  }
}

export function configEditorPort(ctx: Context): ConfigEditorPort | undefined {
  // platform-declaration anchor: configEditor is declared in core PLATFORM_SERVICE_PROBES.
  const service = ctx.get('configEditor') as ConfigEditorPort | undefined
  if (service === undefined) return undefined
  const configuration = service.configuration?.bind(service)
  return {
    ...(configuration === undefined ? {} : { configuration: () => configuration() }),
  }
}
