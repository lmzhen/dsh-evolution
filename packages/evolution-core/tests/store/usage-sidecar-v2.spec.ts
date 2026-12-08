// @tier fast
import { describe, expect, it, vi } from 'vitest'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { HomeFence } from '../../src/home-fence.ts'
import { nodeEvolutionIo } from '../../src/io.ts'
import { StoreKernel } from '../../src/store/store-kernel.ts'
import { createStoreService, type StoreService } from '../../src/store/service.ts'
import { emptyRecord, fileSkillSidecars, storeSkillSidecars, suppressedFile, USAGE_SIDECAR_NAME, usageFile } from '../../src/usage.ts'
import { STATE_V2_MIGRATION_MARKER } from '../../src/state/constants.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

/**
 * SYS-G4-R7: the usage/suppressed sidecars' v2 medium is the DOMAIN PORT
 * (`storeSkillSidecars`), not a path-mapping IO wrapper. These cases pin that
 * the port writes the store domains, leaves no sidecar file behind, keeps the
 * migrated `{text}` document shape, and snapshots/restores by file name.
 */
describe('skill sidecars under the v2 store', () => {
  const stack = async (name: string): Promise<{ skillsRoot: string; io: ReturnType<typeof nodeEvolutionIo>; kernel: StoreKernel; service: StoreService }> => {
    const home = await tempRoot(name)
    const skillsRoot = join(home, 'skills')
    await mkdir(join(home, 'state'), { recursive: true })
    await mkdir(skillsRoot, { recursive: true })
    await writeFile(join(home, 'state', STATE_V2_MIGRATION_MARKER), '{}\n')
    const io = nodeEvolutionIo()
    const kernel = new StoreKernel({ io, home, fence: new HomeFence({ home }) })
    await kernel.bootstrap({ usage: { text: '{"version":1,"skills":{}}' }, suppressed: { text: '{"version":1,"names":[]}' } })
    return { skillsRoot, io, kernel, service: createStoreService(kernel) }
  }

  it('writes usage through the v2 domain and keeps no sidecar file', async () => {
    const { skillsRoot, io, kernel, service } = await stack('dsh-usage-port-')
    const sidecars = storeSkillSidecars(skillsRoot, service, io)
    await sidecars.mutateUsage(map => { map.set('demo', { ...emptyRecord(), use_count: 1 }) })
    const usage = await kernel.query(['usage'])
    expect(usage.domains.usage).toMatchObject({ text: expect.stringContaining('"demo"') })
    expect((await sidecars.loadUsage()).get('demo')?.use_count).toBe(1)
    expect(await io.exists(usageFile(skillsRoot))).toBe(false)
  })

  it('reads and writes the suppression domain, and removes a body by file name', async () => {
    const { skillsRoot, io, kernel, service } = await stack('dsh-suppressed-port-')
    const sidecars = storeSkillSidecars(skillsRoot, service, io)
    await sidecars.updateSuppressed(names => { names.add('suppressed-a') })
    expect([...(await sidecars.loadSuppressed())]).toEqual(['suppressed-a'])
    expect(await sidecars.read(USAGE_SIDECAR_NAME)).toBe('{"version":1,"skills":{}}')
    expect(sidecars.owns('.usage.json')).toBe(true)
    expect(sidecars.owns('SKILL.md')).toBe(false)
    await sidecars.remove(USAGE_SIDECAR_NAME)
    expect((await kernel.query(['usage'])).domains.usage).toBeNull()
    expect(await io.exists(suppressedFile(skillsRoot))).toBe(false)
  })

  it('resolves the service at use time so a late provide heals the port', async () => {
    const { skillsRoot, io, kernel, service } = await stack('dsh-usage-port-late-')
    let current: StoreService | undefined
    const sidecars = storeSkillSidecars(skillsRoot, () => current, io)
    await expect(sidecars.loadUsage()).rejects.toThrow(/required while the v2 store is active/)
    current = service
    const command = vi.spyOn(service, 'command')
    await sidecars.write(USAGE_SIDECAR_NAME, '{"version":1,"skills":{"late":1}}')
    expect(command).toHaveBeenCalledTimes(1)
    expect((await kernel.query(['usage'])).domains.usage).toEqual({ text: '{"version":1,"skills":{"late":1}}' })
  })

  it('keeps the file medium working for the same port (legacy home)', async () => {
    const root = await tempRoot('dsh-usage-port-file-')
    const io = nodeEvolutionIo()
    const sidecars = fileSkillSidecars(root, io)
    await sidecars.write(USAGE_SIDECAR_NAME, '{"version":1,"skills":{"file":1}}')
    expect(await sidecars.read(USAGE_SIDECAR_NAME)).toContain('"file"')
    await sidecars.updateSuppressed(names => { names.add('file-suppressed') })
    expect([...(await sidecars.loadSuppressed())]).toEqual(['file-suppressed'])
    expect(await io.exists(suppressedFile(root))).toBe(true)
    expect(await io.exists(usageFile(root))).toBe(true)
    await sidecars.remove(USAGE_SIDECAR_NAME)
    expect(await io.exists(usageFile(root))).toBe(false)
  })
})
