// @tier fast
import { describe, expect, it } from 'vitest'
import { isSafePathComponent, isSafeRelativePath, resolveUnder, assertUnder } from '../src/path-guard.ts'

describe('path guard', () => {
  it('rejects unsafe components', () => {
    for (const value of ['', '.', '..', 'a/b', 'a\\b', 'C:', 'a\0b', '   ']) {
      expect(isSafePathComponent(value), value).toBe(false)
    }
    expect(isSafePathComponent('references')).toBe(true)
    expect(isSafePathComponent('foo-bar.md')).toBe(true)
  })

  it('rejects traversal and absolute relative paths', () => {
    for (const value of ['', '/x', '\\x', '../x', 'a/../x', 'a//b', 'a\\..\\b', 'C:/x', 'a\0b', 'a:b']) {
      expect(isSafeRelativePath(value), value).toBe(false)
    }
    expect(isSafeRelativePath('references/x.md')).toBe(true)
    expect(isSafeRelativePath('references\\x.md')).toBe(true)
  })

  it('resolveUnder stays under the declared root', () => {
    const root = process.platform === 'win32' ? 'C:\\home\\skills' : '/home/skills'
    const ok = resolveUnder(root, 'references/x.md')
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.path.endsWith('references' + (process.platform === 'win32' ? '\\' : '/') + 'x.md')).toBe(true)
    for (const value of ['../x', '..\\x', '/x', 'a/../../x']) {
      expect(resolveUnder(root, value).ok, value).toBe(false)
    }
  })

  it('assertUnder rejects a joined path outside the root', () => {
    const root = process.platform === 'win32' ? 'C:\\home\\skills' : '/home/skills'
    const inside = process.platform === 'win32' ? 'C:\\home\\skills\\references\\x.md' : '/home/skills/references/x.md'
    const outside = process.platform === 'win32' ? 'C:\\home\\other\\x.md' : '/home/other/x.md'
    expect(assertUnder(root, inside).ok).toBe(true)
    expect(assertUnder(root, outside).ok).toBe(false)
  })
})
