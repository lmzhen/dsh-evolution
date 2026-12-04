// @tier fast
import { expect, it } from 'vitest'
import { bindLocale } from '../src/locale.ts'

it('T1-11: an unmatched placeholder stays visible instead of becoming empty', () => {
  const { t } = bindLocale({} as never, 'test', { en: { 'greet': 'hi {name}' } } as never, 'en', false)
  expect(t('greet', { other: 1 })).toBe('hi {name}')
  expect(t('greet', { name: 'Ada' })).toBe('hi Ada')
})
