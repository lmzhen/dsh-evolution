/**
 * Client i18n: one merged catalog (new 1.0 copy + reviewed old copy), one pure lookup.
 * `t(lang, key, params)` is self-contained and never depends on the platform locale seat: a
 * failed dictionary registration can only fall back to English, never to a bare key (UI-07).
 * Placeholders are `{name}`; when `n === 1` and a `<key>.one` row exists, that form wins.
 */
import { commonRows } from './catalog.common.ts'
import { skillsRows } from './catalog.skills.ts'
import { memoryRows, reviewRows } from './catalog.memory.ts'
import { opsRows } from './catalog.ops.ts'
import { healthRows } from './catalog.health.ts'
import { settingsRows } from './catalog.settings.ts'
import { diagnosticsRows } from './catalog.diagnostics.ts'
import { runsRows } from './catalog.runs.ts'
import { legacyRows } from './catalog.legacy.ts'
import { LOCALES, isLang, normalizeLang, type Lang, type Localized, type MessageParams } from './rows.ts'

export { LOCALES, isLang, normalizeLang }
export type { Lang, Localized, MessageParams }

/** The single message table. Order matters only for duplicate detection: new copy wins. */
export const CATALOG = {
  ...legacyRows,
  ...commonRows,
  ...skillsRows,
  ...memoryRows,
  ...reviewRows,
  ...opsRows,
  ...healthRows,
  ...settingsRows,
  ...diagnosticsRows,
  ...runsRows,
} as const

export type MessageKey = keyof typeof CATALOG
export type Translate = (key: MessageKey, params?: MessageParams) => string

const TABLE: Readonly<Record<string, Localized>> = CATALOG
/** Fill `{name}` placeholders; an unmatched placeholder stays visible (a missing value is a bug to see). */
export function fillTemplate(text: string, params?: MessageParams): string {
  if (params === undefined) return text
  return text.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

/** Look one raw key up in one language; falls back to English and then to the key itself. */
export function lookup(lang: Lang, key: string): string {
  const row = TABLE[key]
  if (row === undefined) return key
  return row[lang] ?? row.en ?? key
}

/** Whether the catalog carries a row for `key`. */
export function hasMessage(key: string): boolean {
  return Object.hasOwn(TABLE, key)
}

/** Translate one key in one language. Pure; safe to call from tests and non-React code. */
export function translate(lang: Lang, key: string, params?: MessageParams): string {
  if (params?.n === 1 && hasMessage(key + '.one')) return fillTemplate(lookup(lang, key + '.one'), params)
  return fillTemplate(lookup(lang, key), params)
}

/** Bind a translator to one language for a render (or a test). */
export function makeT(lang: Lang): Translate {
  return (key, params) => translate(lang, key, params)
}

/** Humanize a raw protocol key (unknown diagnostic/rule/group ids) so an unknown value is still readable. */
export function humanizeKey(key: string): string {
  const words = key.replace(/[-_.]+/g, ' ').trim()
  if (words === '') return key
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Localize one dynamic key if the catalog has it, else return the fallback text. */
export function tryKey(lang: Lang, key: string, fallback: string): string {
  return hasMessage(key) ? translate(lang, key) : fallback
}

/** Split the catalog into the platform locale seat's dictionary shape (`lang -> key -> text`). */
export function dictionariesByLocale(): Record<Lang, Record<string, string>> {
  const out = {} as Record<Lang, Record<string, string>>
  for (const lang of LOCALES) out[lang] = {}
  for (const [key, row] of Object.entries(TABLE)) {
    for (const lang of LOCALES) out[lang][key] = row[lang]
  }
  return out
}
