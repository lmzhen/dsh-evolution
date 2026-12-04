// @tier pre-tag
import { expect, it } from 'vitest'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { fakeIo } from '@deepseek-ai/dsh-evolution-test-support/fake-io'

const BODY = `---
name: alpha
description: Support remove fixture.
---

# alpha
`

it('C2a-07: removing a support file rides one unit and records a recoverable mutation', async () => {
  const io = fakeIo()
  const lib = new SkillLibrary('/skills', io)
  await lib.create('alpha', BODY, 'foreground')
  expect((await lib.writeSupportFile('alpha', 'references/gone.md', '# gone\n', 'foreground')).ok).toBe(true)
  const removed = await lib.removeSupportFile('alpha', 'references/gone.md', 'foreground')
  expect(removed.ok, removed.message).toBe(true)
  expect(await lib.readSupportFile('alpha', 'references/gone.md')).toBeNull()
  const versions = await lib.listVersions('alpha')
  const entry = versions.find(version => version.action === 'remove_file')
  expect(entry?.unitId).toBeTruthy()
})
