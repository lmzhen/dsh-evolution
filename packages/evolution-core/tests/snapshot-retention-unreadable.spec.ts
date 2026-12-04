// @tier pre-tag
import { expect, it } from 'vitest'
import { join } from 'node:path'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { fakeIo } from '@deepseek-ai/dsh-evolution-test-support/fake-io'

const SKILL = (name: string) => `---\nname: ${name}\ndescription: D.\n---\n\n# ${name}\n\nBody.\n`

it('C2a-03: one unreadable old manifest does not delete the new snapshot', async () => {
  const io = fakeIo()
  const lib = new SkillLibrary('/skills', io)
  await lib.create('alpha', SKILL('alpha'), 'foreground')
  const oldSnapshot = await lib.snapshotAll('first')
  await lib.create('beta', SKILL('beta'), 'foreground')
  const originalRead = io.readText.bind(io)
  const oldManifest = join(oldSnapshot, 'manifest.json').replaceAll('\\', '/')
  io.readText = async (path) => {
    if (path.replaceAll('\\', '/') === oldManifest) throw new Error('EIO: injected old-manifest read failure')
    return await originalRead(path)
  }
  const newSnapshot = await lib.snapshotAll('second')
  expect(newSnapshot).not.toBe(oldSnapshot)
  expect(await io.exists(join(newSnapshot, 'manifest.json'))).toBe(true)
  io.readText = originalRead
})
