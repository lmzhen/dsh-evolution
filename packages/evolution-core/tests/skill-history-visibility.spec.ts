// @tier pre-tag
import { expect, it } from 'vitest'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { fakeIo } from '@deepseek-ai/dsh-evolution-test-support/fake-io'

const BODY = (text: string) => `---
name: alpha
description: History visibility fixture.
---

# alpha

## Notes

${text}
`

it('C1-05: a failed history write is reported in the mutation result', async () => {
  const io = fakeIo()
  const lib = new SkillLibrary('/skills', io)
  expect((await lib.create('alpha', BODY('before'), 'foreground')).ok).toBe(true)
  const originalWrite = io.writeText.bind(io)
  io.writeText = async (path, content) => {
    if (path.replaceAll('\\', '/').includes('/.history/')) throw new Error('EIO: injected history failure')
    await originalWrite(path, content)
  }
  const updated = await lib.update('alpha', BODY('after'), 'foreground')
  expect(updated.ok).toBe(true)
  expect(updated.warnings?.[0]).toContain('content history not recorded')
  const section = await lib.patchSection('alpha', { heading: 'Notes', content: 'patched' }, 'foreground')
  expect(section.ok).toBe(true)
  expect(section.warnings?.[0]).toContain('content history not recorded')
})
