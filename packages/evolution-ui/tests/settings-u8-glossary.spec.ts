// @tier fast
/**
 * U-8 (G5.9): one concept, one word — and no cross-face instructions in the GUI.
 *
 * The same state wore three names (chip "我改过", count "{n} 项已改", English "edited by you") while the
 * platform calls it "已覆盖 / Overridden"; and the refusal sentence told the reader to type a CLI command,
 * assuming they know which surface that lives on. The audit judges only what a READER sees: the
 * dictionary VALUES (keys themselves, and comments, are not copy).
 */
import { describe, expect, it } from 'vitest'
import { dictionaries } from '../src/panels/settings/messages.ts'
const en = dictionaries.en
const zh = dictionaries.zh

/** Everything a reader can be shown, as one list. */
const copy = [...Object.values(zh), ...Object.values(en)]

describe('U-8: the family glossary', () => {
  it('names an overridden field with one reader word, in both languages', () => {
    expect(zh.overridden).toBe('已修改')
    expect(en.overridden).toBe('Changed')
    // The count is the same concept — same word, not a synonym.
    expect(zh.changed).toContain('已修改')
    expect(en.changed.toLowerCase()).toContain('changed')
  })

  it('keeps cross-face instructions out of the copy', () => {
    const offenders = copy.filter(value => value.includes('dsh web') || value.includes('/evolution '))
    expect(offenders).toEqual([])
  })
})
