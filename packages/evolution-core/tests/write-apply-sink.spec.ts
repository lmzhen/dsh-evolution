// @tier fast
import { describe, expect, it } from 'vitest'
import { writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import * as core from '../src/index.ts'
import { SkillLibrary } from '../src/skill-store.ts'
import type { SkillWritePlan } from '../src/skill-write-plan.ts'
import { skillBodyTarget, skillSupportTarget } from '../src/skill-observation.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

/**
 * SYS-G6-APPLYMULTI: the mutators and plan application used to pass the audit
 * summary through AsyncLocalStorage (`PLAN_SINK` / `PLAN_SUMMARY`). Two effects
 * shared one store, so `withPlanSummary`-style callers could observe another
 * call's summary when they overlapped. The channel is now an EXPLICIT
 * `PreparedWriteSink`/`ChangeSummary` argument:
 *
 *  - no ALS export survives on the package surface;
 *  - concurrent writes keep their own summaries (no cross-talk);
 *  - a single multi-op plan audits under its own summary.
 */
describe('SYS-G6-APPLYMULTI: explicit summary channel', () => {
  it('no longer exports the AsyncLocalStorage sink names', () => {
    const exported = core as unknown as Record<string, unknown>
    expect(exported.PLAN_SINK).toBeUndefined()
    expect(exported.PLAN_SUMMARY).toBeUndefined()
    expect(exported.PlanSink).toBeUndefined()
    expect(exported.PlanSinkWrite).toBeUndefined()
  })

  it('keeps concurrent writers’ summaries separate', async () => {
    const root = await tempRoot('dsh-applymulti-sink-')
    const library = new SkillLibrary(root)
    const creation = (name: string): string => `---\nname: ${name}\ndescription: ${name}.\n---\n\n# ${name}\n\nBody.\n`
    await library.create('one', creation('one'), 'foreground')
    await library.create('two', creation('two'), 'foreground')
    await mkdir(join(root, 'one', 'references'), { recursive: true })
    await writeFile(join(root, 'one', 'references', 'a.md'), 'a\n')
    // Two overlapping updates that each carry their own summary.
    await Promise.all([
      library.update('one', creation('one') + '\nfirst update\n', 'foreground', undefined, { text: 'summary-one', source: 'model' }),
      library.update('two', creation('two') + '\nsecond update\n', 'foreground', undefined, { text: 'summary-two', source: 'model' }),
    ])
    const mutations = await library.listMutations()
    const one = mutations.filter(record => record.skillName === 'one')
    const two = mutations.filter(record => record.skillName === 'two')
    expect(one.some(record => record.summary.includes('summary-one'))).toBe(true)
    expect(two.some(record => record.summary.includes('summary-two'))).toBe(true)
    expect(one.some(record => record.summary.includes('summary-two'))).toBe(false)
  })

  it('audits one multi-op plan under one summary', async () => {
    const root = await tempRoot('dsh-applymulti-plan-')
    const library = new SkillLibrary(root)
    const creation = (name: string): string => `---\nname: ${name}\ndescription: ${name}.\n---\n\n# ${name}\n\nBody.\n`
    await library.create('bulk', creation('bulk'), 'foreground')
    const current = (await library.read('bulk'))!
    const { contentHash } = core
    const plan: SkillWritePlan = {
      origin: 'foreground',
      summary: 'bulk-plan-summary',
      auditAction: 'update' as const,
      ops: [
        { kind: 'write', target: skillBodyTarget('bulk'), content: current + '\nmore\n', expect: { kind: 'present', version: contentHash(current) } },
        { kind: 'write', target: skillSupportTarget('bulk', 'references/x.md'), content: 'support\n', expect: { kind: 'absent' } },
      ],
    }
    const result = await library.apply(plan)
    expect(result.ok, result.message).toBe(true)
    const mutations = await library.listMutations()
    expect(mutations.some(record => record.summary.includes('bulk-plan-summary'))).toBe(true)
  })
})
