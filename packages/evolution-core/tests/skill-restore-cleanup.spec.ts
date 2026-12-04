// @tier pre-tag
import { expect, it } from 'vitest'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { fakeIo } from '@deepseek-ai/dsh-evolution-test-support/fake-io'

const BODY = `---
name: alpha
description: Restore cleanup fixture.
---

# alpha
`

it('C2a-05: a marker cleanup failure still audits and announces the restore', async () => {
  const io = fakeIo()
  const events: { action?: string; name?: string }[] = []
  const lib = new SkillLibrary('C:/skills', io, undefined, event => { events.push(event) })
  await lib.create('alpha', BODY, 'foreground')
  await lib.archive('alpha', { reason: 'test' })
  const originalRemove = io.remove.bind(io)
  io.remove = async (path) => {
    if (path.replaceAll('\\', '/').endsWith('.archive-name')) throw new Error('EPERM: injected marker cleanup failure')
    await originalRemove(path)
  }
  const result = await lib.restoreFromArchive('alpha')
  expect(result.ok).toBe(true)
  expect(events.some(event => event.action === 'restore' && event.name === 'alpha')).toBe(true)
  expect(await lib.read('alpha')).toBe(BODY)
})
