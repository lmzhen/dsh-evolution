import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { readClientSeat, type LocaleDictionaries } from './seam.ts'
import type { SupportedLocale } from './generated/i18n.generated.ts'

export const FALLBACK_LOCALE = 'en' as const

/** Dictionary lookup used by the panel body and row label. */
export type Translate = (key: string, values?: Readonly<Record<string, string | number>>) => string

/**
 * Fill `{slot}` placeholders, keeping an unmatched placeholder visible.
 * This is the panel-copy contract (a missing value is a bug to see, not an empty string).
 */
export function fillTemplate(text: string, values?: Readonly<Record<string, string | number>>): string {
  if (values === undefined) return text
  return text.replace(/\{(\w+)\}/g, (match, key: string) => {
    const value = values[key]
    return value === undefined ? match : String(value)
  })
}

/** Register one namespace's dictionaries and bind a fallback-first lookup. */
export function bindLocale(
  ctx: ClientContext,
  namespace: string,
  dictionaries: LocaleDictionaries,
  fallback: SupportedLocale = FALLBACK_LOCALE,
  register = true,
): { readonly t: Translate; readonly label: () => string } {
  const seam = readClientSeat<{ register(namespace: string, dictionaries: LocaleDictionaries): () => void; bind(namespace: string): (key: string) => string }>(ctx, 'locale')
  let registered = !register
  if (register && seam !== undefined) {
    ctx.effect(() => {
      try {
        const dispose = seam.register(namespace, dictionaries)
        registered = true
        return dispose
      } catch (error) {
        ctx.logger.warn(namespace + ': the locale seat refused the dictionary (' + String(error) + '); falls back to the bundle copy')
        return () => {}
      }
    }, namespace + ': locale')
  }
  const own = dictionaries[fallback] ?? dictionaries.en
  const lookup = (key: string): string => {
    const fallbackText = own[key] ?? key
    if (!registered || seam === undefined) return fallbackText
    try { return seam.bind(namespace)(key) } catch { return fallbackText }
  }
  return {
    t: (key, values) => {
      if (values?.n === 1) {
        const singular = lookup(key + '.one')
        if (singular !== key + '.one') return fillTemplate(singular, values)
      }
      return fillTemplate(lookup(key), values)
    },
    label: () => lookup('entry.label'),
  }
}
