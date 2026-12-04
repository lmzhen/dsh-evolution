/**
 * Test-side copy resolver: the settings tests need the seat-free lookup plus slot
 * filling, while production (U1-09) keeps only `message()` and the locale seat's
 * owned template filler. Re-export the production copy so a test file has ONE import.
 */
import { fillTemplate as fill } from '@deepseek-ai/dsh-evolution-client-kit'
import { message, type MessageKey } from '../src/panels/settings/messages.ts'

export { dictionaries, NAMESPACE_TITLES } from '../src/panels/settings/messages.ts'
export { message }
export type { MessageKey }

/** Fill one template's `{slot}` placeholders. */
export { fill }

/**
 * Resolve one message and fill its slots, with the `n===1` singular override.
 * @param key - the message key.
 * @param values - substitutions keyed by slot name.
 * @param language - supported locale; defaults to English.
 * @returns the copy a reader sees.
 */
export function formatText(key: MessageKey, values?: Readonly<Record<string, string | number>>, language: 'en' | 'zh' = 'en'): string {
  const oneKey = (key + '.one') as MessageKey
  const singular = values?.n === 1 ? message(oneKey, language) : undefined
  const text = singular !== undefined && singular !== oneKey ? singular : message(key, language)
  return values === undefined ? text : fill(text, values)
}
