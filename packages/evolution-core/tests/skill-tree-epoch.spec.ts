// @tier pre-tag
import { expect, it } from 'vitest'
import { rm } from 'node:fs/promises'
import { SkillLibrary } from '../src/skill-store.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

const BODY = `---
name: one
description: epoch fixture.
---

# One

Body.
`

it('treeEpoch does not leak between two different roots', async () => {
  const rootA = await tempRoot('dsh-tree-epoch-a-')
  const rootB = await tempRoot('dsh-tree-epoch-b-')
  try {
    const scannerA = new SkillLibrary(rootA)
    const writerB = new SkillLibrary(rootB)
    const before = scannerA.treeEpoch()
    const created = await writerB.create('one', BODY, 'foreground')
    expect(created.ok, created.message).toBe(true)
    expect(scannerA.treeEpoch()).toBe(before)
  } finally {
    await rm(rootA, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    await rm(rootB, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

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
