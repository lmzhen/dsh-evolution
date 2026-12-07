// @tier fast
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import { SkillObservationStore } from '@deepseek-ai/dsh-evolution-core/skills'
import { SkillWriteService } from '@deepseek-ai/dsh-evolution-core/skills'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })))
})

const body = (text: string) => `---\nname: write-service\ndescription: A sufficiently long description for the write service test.\n---\n\n${text}`

async function setup(): Promise<{ service: SkillWriteService; lib: SkillLibrary }> {
  const root = await tempRoot('dsh-evo-write-service-')
  roots.push(root)
  const lib = new SkillLibrary(root)
  await lib.create('write-service', body('one\ntwo\n'), 'foreground')
  return { service: new SkillWriteService(lib, new SkillObservationStore()), lib }
}

describe('SkillWriteService plan lane', () => {
  it('plans an update from the owner observation and applies it', async () => {
    const { service, lib } = await setup()
    const owner = {}
    await service.readBody(owner, 'write-service')
    const plan = await service.planUpdate(owner, 'write-service', body('after-plan'))
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    const result = await service.apply(plan.plan, {})
    expect(result.ok).toBe(true)
    expect(await lib.read('write-service')).toContain('after-plan')
  }, 30_000)

  it('refuses a plan for an unobserved body', async () => {
    const { service } = await setup()
    const plan = await service.planUpdate({}, 'write-service', body('next'))
    expect(plan).toEqual(expect.objectContaining({ ok: false, code: 'SKILL_NOT_OBSERVED' }))
  }, 30_000)

  it('keeps a committed write successful when observation recording throws (K6)', async () => {
    const { service, lib } = await setup()
    const observations = (service as unknown as { observations: { record: (...args: never[]) => void } }).observations
    observations.record = () => { throw new Error('observation cache failed') }
    const plan = await service.planCreate({}, 'obs-fail', body('committed').replace('name: write-service', 'name: obs-fail'), 'foreground')
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    const result = await service.apply(plan.plan, {})
    expect(result.ok).toBe(true)
    expect(await readFile(join(lib.root, 'obs-fail', 'SKILL.md'), 'utf8')).toContain('committed')
  }, 30_000)
})
