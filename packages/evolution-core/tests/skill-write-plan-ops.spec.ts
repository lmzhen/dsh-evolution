// @tier fast
import { describe, expect, it } from 'vitest'
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { SkillLibrary } from '../src/skill-store.ts'
import { archivePlanOf, expandSkillWritePlan, extractPlanOf } from '../src/skill-write-plan.ts'
import { contentHash } from '../src/mutations.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

/**
 * SYS-G9-PENDING / SYS-G6-PLAN: delete and extract are plan ops.
 *
 * These cases pin the core half of the convergence: an `archive` op carries the
 * body/tree CAS and refuses stale bytes without writing; an `extract` op lowers
 * to ordinary write/remove ops (one executable form) and commits atomically, so
 * the approval replay never needs a second path to apply an extraction.
 */
const body = (name: string, extra = ''): string => `---\nname: ${name}\ndescription: ${name} test skill.\n---\n\n# ${name}\n\nBody of ${name}.\n${extra}`


describe('SYS-G9-PENDING: archive op', () => {
  it('refuses a stale body anchor without writing', async () => {
    const root = await tempRoot('dsh-plan-archive-stale-')
    const library = new SkillLibrary(root)
    await library.create('arch-me', body('arch-me'), 'foreground')
    const plan = archivePlanOf({ origin: 'foreground', skill: 'arch-me', expect: { kind: 'present', version: contentHash('stale bytes') } })
    const result = await library.apply(plan)
    expect(result.ok).toBe(false)
    expect(result.stale).toBe(true)
    expect(await library.read('arch-me')).not.toBeNull()
  })

  it('archives on a matching anchor and a matching tree digest', async () => {
    const root = await tempRoot('dsh-plan-archive-ok-')
    const library = new SkillLibrary(root)
    await library.create('arch-me', body('arch-me'), 'foreground')
    const current = await library.read('arch-me')
    expect(current).not.toBeNull()
    const { skillTreeDigest } = await import('../src/skill-tree-digest.ts')
    const treeDigest = await skillTreeDigest(library, ['arch-me'])
    const plan = archivePlanOf({ origin: 'foreground', skill: 'arch-me', expect: { kind: 'present', version: contentHash(current!) }, ...(treeDigest === undefined ? {} : { treeDigest }) })
    const result = await library.apply(plan)
    expect(result.ok, result.message).toBe(true)
    expect(await library.read('arch-me')).toBeNull()
    expect(await library.readArchiveReason('arch-me')).not.toBeUndefined()
  })

  it('refuses a drifted support file through the tree digest', async () => {
    const root = await tempRoot('dsh-plan-archive-tree-')
    const library = new SkillLibrary(root)
    await library.create('arch-me', body('arch-me'), 'foreground')
    await library.writeSupportFile('arch-me', 'references/a.md', 'one\n', 'foreground')
    const current = await library.read('arch-me')
    const { skillTreeDigest } = await import('../src/skill-tree-digest.ts')
    const treeDigest = await skillTreeDigest(library, ['arch-me'])
    await library.writeSupportFile('arch-me', 'references/a.md', 'two\n', 'foreground')
    const plan = archivePlanOf({ origin: 'foreground', skill: 'arch-me', expect: { kind: 'present', version: contentHash(current!) }, ...(treeDigest === undefined ? {} : { treeDigest }) })
    const result = await library.apply(plan)
    expect(result.ok).toBe(false)
    expect(result.stale).toBe(true)
    expect(await library.read('arch-me')).not.toBeNull()
  })
})

describe('SYS-G6-PLAN: extract op', () => {
  it('lowers to ordered write/remove ops carrying the staged CAS baselines', () => {
    const plan = extractPlanOf({
      origin: 'foreground',
      source: 'source-skill',
      target: 'owner-skill',
      expect: { source: 'sha-source', target: 'sha-target' },
      sourceAfter: '# source after\n',
      targetAfter: '# target after\n',
      support: [
        { from: 'references/shared.md', to: 'references/shared.md', content: 'shared\n', sourceBefore: 'shared\n', targetBefore: null },
        { from: null, to: 'references/external.md', content: 'external\n', sourceBefore: null, targetBefore: 'old\n' },
      ],
    })
    const expanded = expandSkillWritePlan(plan)
    expect(expanded.auditAction).toBe('extract')
    expect(expanded.ops).toHaveLength(5)
    expect(expanded.ops[0]).toMatchObject({ kind: 'write', target: { skill: 'source-skill', relPath: '' }, expect: { kind: 'present', version: 'sha-source' } })
    expect(expanded.ops[1]).toMatchObject({ kind: 'write', target: { skill: 'owner-skill', relPath: '' }, expect: { kind: 'present', version: 'sha-target' } })
    expect(expanded.ops[2]).toMatchObject({ kind: 'write', target: { skill: 'owner-skill', relPath: 'references/shared.md' }, expect: { kind: 'absent' } })
    expect(expanded.ops[3]).toMatchObject({ kind: 'write', target: { skill: 'owner-skill', relPath: 'references/external.md' }, expect: { kind: 'present', version: contentHash('old\n') } })
    expect(expanded.ops[4]).toMatchObject({ kind: 'remove', target: { skill: 'source-skill', relPath: 'references/shared.md' } })
  })

  it('applies an extract atomically: bodies move, shared support moves, exclusive support disappears', async () => {
    const root = await tempRoot('dsh-plan-extract-')
    const library = new SkillLibrary(root)
    await library.create('source-skill', body('source-skill', '\n## Move me\n\nReusable content.\n'), 'foreground')
    await library.create('owner-skill', body('owner-skill'), 'foreground')
    await mkdir(join(root, 'source-skill', 'references'), { recursive: true })
    await writeFile(join(root, 'source-skill', 'references', 'shared.md'), 'shared bytes\n')
    await writeFile(join(root, 'source-skill', 'references', 'exclusive.md'), 'exclusive bytes\n')
    const sourceBefore = (await library.read('source-skill'))!
    const targetBefore = (await library.read('owner-skill'))!
    const moved = '\n## Move me\n\nReusable content.\n'
    const sourceAfter = sourceBefore.replace(moved, '')
    const targetAfter = targetBefore.trimEnd() + '\n\n## Move me\n\nReusable content.\n'
    const plan = extractPlanOf({
      origin: 'foreground',
      source: 'source-skill',
      target: 'owner-skill',
      expect: { source: contentHash(sourceBefore), target: contentHash(targetBefore) },
      sourceAfter,
      targetAfter,
      support: [
        { from: 'references/shared.md', to: 'references/shared.md', content: 'shared bytes\n', sourceBefore: 'shared bytes\n', targetBefore: null },
        { from: 'references/exclusive.md', to: 'references/exclusive.md', content: 'exclusive bytes\n', sourceBefore: 'exclusive bytes\n', targetBefore: null },
      ],
    })
    const result = await library.apply(plan)
    expect(result.ok, result.message).toBe(true)
    expect(await library.read('source-skill')).toBe(sourceAfter)
    expect(await library.read('owner-skill')).toBe(targetAfter)
    expect(await library.readSupportFile('owner-skill', 'references/shared.md')).toBe('shared bytes\n')
    expect(await library.readSupportFile('source-skill', 'references/shared.md')).toBeNull()
    // The extract is ONE audit verb even though it wrote several files.
    expect((await library.listMutations()).some(record => record.action === 'extract')).toBe(true)
  })

  it('refuses an extract whose staged body drifted, writing nothing', async () => {
    const root = await tempRoot('dsh-plan-extract-stale-')
    const library = new SkillLibrary(root)
    await library.create('source-skill', body('source-skill'), 'foreground')
    await library.create('owner-skill', body('owner-skill'), 'foreground')
    const sourceBefore = (await library.read('source-skill'))!
    const targetBefore = (await library.read('owner-skill'))!
    await library.update('owner-skill', body('owner-skill', '\nchanged\n'), 'foreground')
    const plan = extractPlanOf({
      origin: 'foreground',
      source: 'source-skill',
      target: 'owner-skill',
      expect: { source: contentHash(sourceBefore), target: contentHash(targetBefore) },
      sourceAfter: sourceBefore + '\n## Added\n\nbytes\n',
      targetAfter: targetBefore + '\n## Added\n\nbytes\n',
    })
    const result = await library.apply(plan)
    expect(result.ok).toBe(false)
    expect(result.stale).toBe(true)
    expect(await library.read('source-skill')).toBe(sourceBefore)
  })
})
