// @tier pre-tag
import { expect, it } from 'vitest'
import { rm } from 'node:fs/promises'
import { SkillLibrary } from '../src/skill-store.ts'
import { tempRoot } from '../../test-support/temp-home.ts'

const BODY = `---
name: one
description: epoch fixture.
---

# One

Body.
`

it('treeEpoch is shared by every library over the same root (R2-02)', async () => {
  const root = await tempRoot('dsh-tree-epoch-')
  try {
    const writer = new SkillLibrary(root)
    const scanner = new SkillLibrary(root)
    const before = scanner.treeEpoch()
    const created = await writer.create('one', BODY, 'foreground')
    expect(created.ok, created.message).toBe(true)
    expect(scanner.treeEpoch()).toBeGreaterThan(before)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
