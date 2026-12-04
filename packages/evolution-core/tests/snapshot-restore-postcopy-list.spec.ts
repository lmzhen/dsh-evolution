// @tier pre-tag
import { expect, it } from 'vitest'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import { fakeIo } from '@deepseek-ai/dsh-evolution-test-support/fake-io'

const SKILL = (name: string) => `---\nname: ${name}\ndescription: D.\n---\n\n# ${name}\n\nBody.\n`

it('C2a-02: a root listing failure after the committed copy does not fail the restore', async () => {
  const base = fakeIo()
  const lib = new SkillLibrary('/skills', base)
  await lib.create('alpha', SKILL('alpha'), 'foreground')
  await lib.snapshotAll('pre-test')
  await lib.create('gamma', SKILL('gamma'), 'foreground')
  const originalList = base.list.bind(base)
  const originalCopy = base.copy.bind(base)
  let copied = false
  const io = {
    ...base,
    async copy(path: string, destination: string) {
      const dest = destination.replaceAll('\\', '/')
      if (dest.startsWith('/skills/') && !dest.includes('/.backups')) copied = true
      return await originalCopy(path, destination)
    },
    async list(path: string) {
      if (copied && path.replaceAll('\\', '/') === '/skills') throw new Error('EIO: injected post-copy listing failure')
      return await originalList(path)
    },
  } as unknown as EvolutionIoLike
  const restore = await new SkillLibrary('/skills', io).restoreLatestSnapshot()
  expect(restore.ok, restore.message).toBe(true)
  expect(await base.exists('/skills/gamma/SKILL.md')).toBe(false)
  expect(await base.exists('/skills/alpha/SKILL.md')).toBe(true)
})
