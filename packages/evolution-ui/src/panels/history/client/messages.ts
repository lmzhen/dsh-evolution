/**
 * Panel copy for the evolution workbench, generated from the family catalog and
 * registered through the platform's locale seat.
 * @module @deepseek-ai/dsh-evolution-ui/panels/history/client/messages
 */
import { dictionaries as generatedDictionaries } from '@deepseek-ai/dsh-evolution-client-kit/generated/i18n/evolution-skill-history'
import type { SupportedLocale } from '@deepseek-ai/dsh-evolution-client-kit/generated/i18n'

/** Locale namespace this panel registers. */
export const dictionaries = generatedDictionaries

export const NS = 'evolution-skill-history'


/**
 * Resolve one message without the locale seat.
 * @param key - the message key.
 * @param language - supported locale; defaults to English.
 * @returns the bundle copy.
 */
export function message(key: string, language: SupportedLocale = 'en'): string {
  const dictionary = dictionaries[language] as Readonly<Record<string, string>>
  return dictionary[key] ?? key
}

/** Fill one template's `{slot}` placeholders through the shared client contract. */
export { fillTemplate as fill } from '@deepseek-ai/dsh-evolution-client-kit'
