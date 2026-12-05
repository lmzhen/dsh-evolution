// @tier fast
import { expect, it } from 'vitest'
import { appendMarkdownBlock } from '../src/restructure-plan.ts'

it('C2a-11: append keeps the existing file line-ending style', () => {
  expect(appendMarkdownBlock('a\r\nb', 'c\nd')).toBe('a\r\nb\r\n\r\nc\r\nd')
  expect(appendMarkdownBlock('a\nb', 'c\r\nd')).toBe('a\nb\n\nc\nd')
  expect(appendMarkdownBlock('', 'c\nd')).toBe('c\nd')
})
