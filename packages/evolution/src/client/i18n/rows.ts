/**
 * The eight interface languages and the one row shape every copy table uses.
 * A row carries all eight languages side by side so a missing translation is a type error and a
 * reviewer reads one line per message. The language list matches the old family's eight (zh/en/ja/
 * es/fr/de/ru/pt), which the platform locale seat also ships; `en` is the fallback.
 */
export const LOCALES = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const

export type Lang = (typeof LOCALES)[number]

/** One message in every supported language. */
export type Localized = Readonly<Record<Lang, string>>

/** Placeholder values passed to `t`; `{n}` also selects the `.one` variant when it exists. */
export type MessageParams = Readonly<Record<string, string | number>>

export function isLang(value: unknown): value is Lang {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

/** Narrow an unknown active-locale value to one of the eight; anything else reads English. */
export function normalizeLang(value: unknown): Lang {
  if (typeof value !== 'string') return 'en'
  const base = value.trim().toLowerCase().split(/[-_]/)[0]
  return isLang(base) ? base : 'en'
}
