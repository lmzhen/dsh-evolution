// @tier pre-tag
import { expect, it } from 'vitest'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { fakeIo } from '@deepseek-ai/dsh-evolution-test-support/fake-io'

const BODY = (name: string) => `---
name: ${name}
description: A merge fixture skill.
---

# ${name}

Body of ${name}.
`

it('C2a-04: a source read failure after the target write rolls the merge back', async () => {
  const io = fakeIo()
  const lib = new SkillLibrary('C:/skills', io)
  await lib.create('target-skill', BODY('target-skill'), 'subagent')
  await lib.create('src-a', BODY('src-a'), 'foreground')
  const targetBefore = (await lib.read('target-skill')) ?? ''
  const sourceBefore = (await lib.read('src-a')) ?? ''
  const originalRead = io.readText.bind(io)
  const originalWrite = io.writeText.bind(io)
  let targetWritten = false
  io.writeText = async (path, content) => {
    if (path.replaceAll('\\', '/').endsWith('/target-skill/SKILL.md')) targetWritten = true
    await originalWrite(path, content)
  }
  io.readText = async (path) => {
    if (targetWritten && path.replaceAll('\\', '/').includes('/src-a/SKILL.md')) throw new Error('EIO: injected source read failure')
    return await originalRead(path)
  }
  const result = await lib.commitMerge({
    target: 'target-skill',
    targetExists: true,
    sources: ['src-a'],
    body: BODY('target-skill') + '\n## Merged\n',
    supportFiles: [],
    expectedTargetBody: targetBefore,
    expectedSourceBodies: [{ name: 'src-a', body: sourceBefore }],
    origin: 'subagent',
    summary: 'merge one source',
    unitId: 'u-test-read-failure',
  })
  expect(result.ok).toBe(false)
  expect(result.message).toContain('已回滚')
  io.readText = originalRead
  io.writeText = originalWrite
  expect(await lib.read('target-skill')).toBe(targetBefore)
  expect(await lib.read('src-a')).toBe(sourceBefore)
})
