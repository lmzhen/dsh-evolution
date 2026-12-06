// @tier fast
import { describe, expect, it } from 'vitest'
import { checkMemoryOperation } from '../src/memory-validation.ts'

describe('memory operation business rules (single source)', () => {
  it('add requires a non-blank payload under either alias', () => {
    expect(checkMemoryOperation({ action: 'add', facts: 'a' }, 1)).toBeNull()
    expect(checkMemoryOperation({ action: 'add', facts: '', content: '正文' }, 2)).toBeNull()
    expect(checkMemoryOperation({ action: 'add', facts: '   ' }, 3)).toBe('第 3 个操作（add）：必须提供 facts。未应用任何操作。')
  })

  it('remove/replace require old_text; replace also requires a body', () => {
    expect(checkMemoryOperation({ action: 'remove', old_text: 'x' }, 1)).toBeNull()
    expect(checkMemoryOperation({ action: 'remove' }, 2)).toBe('第 2 个操作（remove）：必须提供 old_text。未应用任何操作。')
    expect(checkMemoryOperation({ action: 'replace', old_text: 'x' }, 3)).toBe('第 3 个操作（replace）：必须提供 facts。')
    expect(checkMemoryOperation({ action: 'replace', old_text: 'x', content: 'y' }, 1)).toBeNull()
  })

  it('rejects an out-of-enum action and treats a non-string old_text as absent (no throw)', () => {
    expect(checkMemoryOperation({ action: 'upsert', facts: 'a' }, 1)).toBe('第 1 个操作：未知动作「upsert」（应为 add/remove/replace）。未应用任何操作。')
    expect(checkMemoryOperation({ action: 'remove', old_text: 5 }, 2)).toBe('第 2 个操作（remove）：必须提供 old_text。未应用任何操作。')
  })
})
