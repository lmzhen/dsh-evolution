// @tier fast
import { describe, expect, it } from 'vitest'
import { SkillLibrary, skillTreeDigest } from '@deepseek-ai/dsh-evolution-core/skills'
import { contentHash } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { migrateLegacyPlan, planFromOperation, stagedPlanOf } from '../src/preview.ts'

/**
 * SYS-G9-PLANLESS: the no-agent explicit fallback used to build its plan inline
 * in four branches (update / patch / write_file / remove_file). All four now go
 * through ONE constructor (`planFromOperation`).
 *
 * SYS-G9-PENDING: pre-plan staged records (`staged_from_sha256`,
 * `staged_tree_sha256`, `staged_extract_plan`) are migrated into that same plan
 * form by ONE sunset function; a stale record is refused as stale, never
 * re-planned against different bytes.
 */
const expectPresent = { kind: 'present' as const, version: 'sha-1' }
const skillBody = (name: string): string => `---\nname: ${name}\ndescription: test.\n---\n\n# ${name}\n\nBody.\n`

const mount = async (): Promise<{ library: SkillLibrary }> => {
  const root = await tempRoot('dsh-plan-construction-')
  const library = new SkillLibrary(root)
  await library.create('demo', skillBody('demo'), 'foreground')
  return { library }
}

describe('SYS-G9-PLANLESS: one explicit-plan constructor', () => {
  it('maps each content action to its op kind and target', () => {
    const patchSection = planFromOperation({ action: 'patch', name: 'demo', section: { heading: 'H', content: 'C' } }, 'foreground', expectPresent)
    expect(patchSection?.ops[0]).toMatchObject({ kind: 'patchSection', target: { skill: 'demo', relPath: '' } })

    const patchBody = planFromOperation({ action: 'patch', name: 'demo', old_string: 'a', new_string: 'b' }, 'foreground', expectPresent)
    expect(patchBody?.ops[0]).toMatchObject({ kind: 'patch', target: { skill: 'demo', relPath: '' } })

    const patchSupport = planFromOperation({ action: 'patch', name: 'demo', file_path: 'references/x.md', old_string: 'a', new_string: 'b' }, 'foreground', expectPresent)
    expect(patchSupport?.ops[0]).toMatchObject({ kind: 'patch', target: { skill: 'demo', relPath: 'references/x.md' } })

    const writeSupport = planFromOperation({ action: 'write_file', name: 'demo', file_path: 'references/x.md', file_content: 'x' }, 'foreground', { kind: 'absent' })
    expect(writeSupport?.ops[0]).toMatchObject({ kind: 'write', target: { skill: 'demo', relPath: 'references/x.md' }, expect: { kind: 'absent' } })

    const removeSupport = planFromOperation({ action: 'remove_file', name: 'demo', file_path: 'references/x.md' }, 'foreground', expectPresent)
    expect(removeSupport?.ops[0]).toMatchObject({ kind: 'remove', target: { skill: 'demo', relPath: 'references/x.md' } })
  })

  it('keeps a create plan target-absent regardless of the supplied expectation', () => {
    const plan = planFromOperation({ action: 'create', name: 'demo', content: 'body' }, 'background_review', expectPresent)
    expect(plan?.ops[0]).toMatchObject({ kind: 'createSkill', skill: 'demo', expect: { kind: 'absent' }, managed: true })
  })

  it('returns no plan when the action cannot name a target', () => {
    expect(planFromOperation({ action: 'update' }, 'foreground', expectPresent)).toBeUndefined()
    expect(planFromOperation({ action: 'patch', name: 'demo', section: { heading: 'H' } }, 'foreground', expectPresent)).toBeUndefined()
    expect(planFromOperation({ action: 'write_file', name: 'demo' }, 'foreground', expectPresent)).toBeUndefined()
    expect(planFromOperation({ action: 'restructure', name: 'demo' }, 'foreground', expectPresent)).toBeUndefined()
  })
})

describe('SYS-G9-PENDING: legacy staged-record migration', () => {
  it('migrates an anchored content record into the plan channel', async () => {
    const { library } = await mount()
    const current = (await library.read('demo'))!
    const migrated = await migrateLegacyPlan(library, {
      action: 'update',
      name: 'demo',
      content: current + '\nmore\n',
      staged_from_sha256: contentHash(current),
    }, 'foreground')
    expect(migrated.ok).toBe(true)
    if (!migrated.ok) return
    expect(migrated.plan.ops[0]).toMatchObject({ kind: 'write', target: { skill: 'demo', relPath: '' }, expect: { kind: 'present', version: contentHash(current) } })
  })

  it('refuses a drifted legacy content record as stale', async () => {
    const { library } = await mount()
    const migrated = await migrateLegacyPlan(library, {
      action: 'update',
      name: 'demo',
      content: skillBody('demo'),
      staged_from_sha256: 'not-the-current-bytes',
    }, 'foreground')
    expect(migrated).toMatchObject({ ok: false, stale: true })
  })

  it('migrates a legacy delete record (tree digest) into an archive op', async () => {
    const { library } = await mount()
    const current = (await library.read('demo'))!
    const digest = (await skillTreeDigest(library, ['demo']))!
    const migrated = await migrateLegacyPlan(library, { action: 'delete', name: 'demo', staged_tree_sha256: digest }, 'foreground')
    expect(migrated.ok).toBe(true)
    if (!migrated.ok) return
    expect(migrated.plan.ops[0]).toMatchObject({ kind: 'archive', skill: 'demo', expect: { kind: 'present', version: contentHash(current) }, treeDigest: digest })
    // A drifted tree refuses the legacy delete as stale (the record names another tree).
    const stale = await migrateLegacyPlan(library, { action: 'delete', name: 'demo', staged_tree_sha256: 'staged-other-tree' }, 'foreground')
    expect(stale).toMatchObject({ ok: false, stale: true })
  })

  it('resolves a bare legacy operation record (the direct run channel) through the same migration', async () => {
    const { library } = await mount()
    const resolved = await stagedPlanOf(library, { action: 'patch', summary: 'legacy', name: 'demo', old_string: 'Body.', new_string: 'Body!', staged_from_sha256: 'absent' })
    // The record's anchor says absent while the skill exists: stale, never replayed.
    expect(resolved).toMatchObject({ ok: false, stale: true })
    const missing = await stagedPlanOf(library, {})
    expect(missing).toMatchObject({ ok: false })
    if (missing.ok) return
    expect(missing.reason).toContain('没有保存可回放的计划')
  })
})
