// @tier pre-tag
import { expect, it } from 'vitest'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { fakeIo } from '@deepseek-ai/dsh-evolution-test-support/fake-io'

const BODY = (name: string, extra: string) => `---
name: ${name}
description: A pin-race fixture skill.
---

# ${name}

${extra}
`

it('C1-03: a pin landing after the pre-check refuses the background update at commit', async () => {
  const io = fakeIo()
  const lib = new SkillLibrary('/skills', io)
  expect((await lib.create('alpha', BODY('alpha', 'before'), 'foreground')).ok).toBe(true)
  const originalExists = io.exists.bind(io)
  let pinnedProbes = 0
  io.exists = async (path) => {
    const result = await originalExists(path)
    if (path.replaceAll('\\', '/').endsWith('/alpha/.pinned')) {
      pinnedProbes += 1
      // The first probe is the caller's pre-check; the pin lands immediately after.
      if (pinnedProbes === 1) await io.writeText(path, '')
    }
    return result
  }
  const result = await lib.update('alpha', BODY('alpha', 'after'), 'background_review')
  expect(result.ok).toBe(false)
  expect(result.message).toContain('受保护')
  expect(await lib.read('alpha')).toContain('before')
})
