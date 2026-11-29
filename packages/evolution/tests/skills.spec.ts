import { describe, expect, it } from 'vitest'
import { MemoryFs, MemoryKernel, StoreConflictError } from '../src/kernel/index.ts'
import { SkillService } from '../src/domains/skills/index.ts'

const files = [
  { path: 'SKILL.md', text: '# Alpha\n' },
  { path: 'docs/guide.md', text: 'guide body' },
]

function service(now = () => 1_000): { kernel: MemoryKernel; skills: SkillService } {
  const kernel = new MemoryKernel()
  return { kernel, skills: new SkillService(kernel, now) }
}

describe('SkillService', () => {
  it('creates, lists and reads a skill from one transaction', async () => {
    const { kernel, skills } = service()
    const created = await skills.create({ name: 'alpha', description: 'Alpha skill', files }, { opId: 'create-alpha' })
    expect(created.revision).toBe(1)
    expect(created.manifest.files).toHaveLength(2)
    const list = await skills.list()
    expect(list).toEqual([{ name: 'alpha', description: 'Alpha skill', revision: 1, updatedAt: new Date(1_000).toISOString() }])
    const snapshot = await kernel.snapshot()
    const manifest = (await skills.get('alpha'))!.manifest
    const body = manifest.files.find(file => file.path === 'SKILL.md')!
    expect(new TextDecoder().decode(await snapshot.blob(body.blob))).toContain('# Alpha')
  })

  it('updates, records history and undoes to an earlier revision', async () => {
    const { kernel, skills } = service()
    await skills.create({ name: 'alpha', description: 'v1', files }, { opId: 'create' })
    const head = (await kernel.snapshot()).head
    const updated = await skills.update('alpha', {
      description: 'v2',
      files: [{ path: 'SKILL.md', text: '# Alpha v2\n' }],
    }, { opId: 'update', expectedHead: head })
    expect(updated.revision).toBe(2)
    expect((await skills.history('alpha')).map(entry => entry.revision)).toEqual([1, 2])
    const undone = await skills.undo('alpha', 1, { opId: 'undo' })
    expect(undone.revision).toBe(3)
    expect(undone.description).toBe('v1')
    const body = undone.manifest.files.find(file => file.path === 'SKILL.md')!
    expect(new TextDecoder().decode(await (await kernel.snapshot()).blob(body.blob))).toContain('# Alpha')
  })

  it('clears stale history when a deleted skill is re-created', async () => {
    const { skills } = service()
    await skills.create({ name: 'alpha', description: 'old v1', files: [{ path: 'SKILL.md', text: '# Old v1\n' }] }, { opId: 'create-old' })
    await skills.update('alpha', { description: 'old v2', files: [{ path: 'SKILL.md', text: '# Old v2\n' }] }, { opId: 'update-old' })
    await skills.delete('alpha', { opId: 'delete-old' })
    await skills.create({ name: 'alpha', description: 'new v1', files: [{ path: 'SKILL.md', text: '# New\n' }] }, { opId: 'create-new' })
    expect((await skills.history('alpha')).map(entry => entry.revision)).toEqual([1])
    const undone = await skills.undo('alpha', 1, { opId: 'undo-new' })
    expect(undone.revision).toBe(2)
    expect(undone.description).toBe('new v1')
  })

  it('writes YAML-safe frontmatter without duplicate keys', async () => {
    const { kernel, skills } = service()
    const created = await skills.create({
      name: 'gamma',
      description: 'Use when: review',
      files: [{ path: 'SKILL.md', text: '# Gamma\n' }],
    }, { opId: 'create-gamma' })
    const blob = created.manifest.files.find(file => file.path === 'SKILL.md')!.blob
    const text = new TextDecoder().decode(await (await kernel.snapshot()).blob(blob))
    expect(text).toContain('description: "Use when: review"')
    const second = await skills.create({
      name: 'delta',
      description: 'Delta',
      files: [{ path: 'SKILL.md', text: '---\nname: delta\ndescription:\n---\n# Delta\n' }],
    }, { opId: 'create-delta' })
    const deltaBlob = second.manifest.files.find(file => file.path === 'SKILL.md')!.blob
    const deltaText = new TextDecoder().decode(await (await kernel.snapshot()).blob(deltaBlob))
    expect(deltaText.match(/^description:/gm)?.length).toBe(1)
    expect(deltaText).toContain('description: "Delta"')
    const sourced = await skills.create({
      name: 'epsilon',
      description: 'Record wins',
      files: [{ path: 'SKILL.md', text: '---\nname: epsilon\ndescription: File wins\n---\n# E\n' }],
    }, { opId: 'create-epsilon' })
    expect(sourced.description).toBe('File wins')
    const block = await skills.create({
      name: 'theta',
      description: 'ignored',
      files: [{ path: 'SKILL.md', text: '---\nname: theta\ndescription: >-\n  line one\n  line two\n---\n# T\n' }],
    }, { opId: 'create-theta' })
    expect(block.description).toBe('line one line two')
    const commented = await skills.create({
      name: 'iota',
      description: 'ignored',
      files: [{ path: 'SKILL.md', text: '---\nname: iota\ndescription: plain # note\n---\n# I\n' }],
    }, { opId: 'create-iota' })
    expect(commented.description).toBe('plain')
  })

  it('preserves whenToUse across update and reads it from SKILL.md', async () => {
    const { skills } = service()
    const created = await skills.create({
      name: 'zeta',
      description: 'Zeta',
      whenToUse: 'use zeta',
      files: [{ path: 'SKILL.md', text: '# Zeta\n' }],
    }, { opId: 'create-zeta' })
    expect(created.whenToUse).toBe('use zeta')
    const updated = await skills.update('zeta', { description: 'Zeta 2', files: [{ path: 'SKILL.md', text: '# Zeta 2\n' }] }, { opId: 'update-zeta' })
    expect(updated.whenToUse).toBe('use zeta')
    const fromFile = await skills.create({
      name: 'eta',
      description: 'Eta',
      files: [{ path: 'SKILL.md', text: '---\nname: eta\ndescription: Eta\nwhenToUse: from file\n---\n# Eta\n' }],
    }, { opId: 'create-eta' })
    expect(fromFile.whenToUse).toBe('from file')
  })

  it('rejects duplicate names and unsafe paths', async () => {
    const { skills } = service()
    await skills.create({ name: 'alpha', description: 'A', files }, { opId: 'create' })
    await expect(skills.create({ name: 'alpha', description: 'B', files }, { opId: 'create-again' }))
      .rejects.toBeInstanceOf(StoreConflictError)
    await expect(skills.create({ name: 'bad', description: 'B', files: [{ path: '../escape', text: 'x' }] }, { opId: 'bad' }))
      .rejects.toThrow(/forbidden segment|relative/)
    await expect(skills.create({ name: 'bad/name', description: 'B', files }, { opId: 'bad-name' }))
      .rejects.toThrow(/kebab-case/)
  })

  it('materializes the current manifest into the projection root', async () => {
    const { kernel, skills } = service()
    const fs = new MemoryFs()
    await skills.create({ name: 'alpha', description: 'A', files }, { opId: 'create' })
    const marker = await skills.materialize('alpha', fs, '/skills/alpha')
    expect(marker.commitId).toBe((await kernel.snapshot()).head)
    expect(new TextDecoder().decode(await fs.readBytes('/skills/alpha/SKILL.md'))).toContain('# Alpha')
    expect(new TextDecoder().decode(await fs.readBytes('/skills/alpha/docs/guide.md'))).toBe('guide body')
  })
})
