import { describe, expect, it } from 'vitest'
import { MemoryFs, MemoryKernel } from '../src/kernel/index.ts'
import { SkillService } from '../src/domains/skills/index.ts'
import { importLegacySkills } from '../src/migrate/legacy-skills.ts'

describe('legacy skill import', () => {
  it('imports directories as trees, skips existing, reports missing SKILL.md', async () => {
    const fs = new MemoryFs()
    await fs.writeTextAtomic('/legacy/skills/alpha/SKILL.md', '---\ndescription: Alpha from legacy\nwhenToUse: use alpha\n---\n# Alpha\n')
    await fs.writeTextAtomic('/legacy/skills/alpha/docs/body.md', 'body')
    await fs.writeTextAtomic('/legacy/skills/broken/README.md', 'no skill file')
    await fs.writeTextAtomic('/legacy/skills/existing/SKILL.md', '# Existing\n')
    const kernel = new MemoryKernel()
    await kernel.bootstrap()
    const skills = new SkillService(kernel, () => 1_000)
    await skills.create({ name: 'existing', description: 'Already here', files: [{ path: 'SKILL.md', text: '# Existing\n' }] }, { opId: 'seed' })

    const report = await importLegacySkills(skills, fs, '/legacy')
    expect(report.imported).toEqual(['alpha'])
    expect(report.skipped).toEqual(['existing'])
    expect(report.failed).toEqual([{ name: 'broken', reason: 'SKILL.md is missing' }])
    const alpha = await skills.get('alpha')
    expect(alpha).toMatchObject({ description: 'Alpha from legacy', whenToUse: 'use alpha' })
    expect(alpha?.manifest.files.map(file => file.path)).toEqual(['docs/body.md', 'SKILL.md'])

    const second = await importLegacySkills(skills, fs, '/legacy')
    expect(second.imported).toEqual([])
    expect(second.skipped).toEqual(['alpha', 'existing'])
    expect(second.failed).toEqual([{ name: 'broken', reason: 'SKILL.md is missing' }])
  })
})
