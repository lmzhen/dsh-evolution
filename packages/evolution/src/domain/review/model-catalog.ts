/** Host llm catalog for the settings multi-select; failures degrade to empty (saved models still shown). */
import type { ModelRoute } from '../../shared/model-whitelist.ts'

export async function modelCatalogOf(llm: unknown): Promise<ModelRoute[]> {
  try {
    const service = llm as { listProviders?: () => Array<{ id?: unknown }>; listModels?: (provider: string) => Promise<Array<{ id?: unknown }>> } | undefined
    if (typeof service?.listProviders !== 'function' || typeof service.listModels !== 'function') return []
    const out: ModelRoute[] = []; const seen = new Set<string>()
    for (const provider of service.listProviders()) {
      if (typeof provider?.id !== 'string' || provider.id === '') continue
      try {
        for (const model of await service.listModels(provider.id)) {
          if (typeof model?.id !== 'string' || model.id === '') continue
          const key = JSON.stringify([provider.id, model.id])
          if (seen.has(key)) continue
          seen.add(key); out.push({ provider: provider.id, model: model.id })
        }
      } catch { /* one provider failure does not hide the others */ }
    }
    return out
  } catch { return [] }
}
