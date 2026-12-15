/** Shared deploy-family scenario for the merge policy/approval/undo/command tests (temp home only). */
import { sha256Hex } from '../../src/shared/content.ts'
import { parseLogicalPath, type PathKind } from '../../src/shared/paths.ts'
import { validatePlanShape } from '../../src/kernel/plan.ts'
import { makeMergeFixture, mergedSkillMd, seedManagedSkill } from './fixture.ts'
import type { MergeFixture } from './fixture.ts'

export const TARGET_BODY = `## Overview

Umbrella for deploying and rolling back services.

## Target-only: rollout freeze

Never deploy on Fridays without an approved change ticket.

## Rollback

See references/rollback.md.
`
export const ALPHA_BODY = `Part of the deploy-service umbrella.

## Steps

Build alpha and read references/deploy-common.md and references/alpha-runbook.md.
`
export const BETA_BODY = `Part of the deploy-service umbrella.

## Steps

Build beta and read references/deploy-common.md and references/beta-runbook.md.
`
export const COMMON_REF = '# Deploy common\n\nshared release steps\n'
export const ROLLBACK_REF = '# Rollback\n\nrun docker compose down\n'
export const ALPHA_RUNBOOK = '# Alpha runbook\n\nbuild alpha\n'
export const BETA_RUNBOOK = '# Beta runbook\n\nbuild beta\n'

export const PAIR = { a: 'deploy-alpha', b: 'deploy-beta' }

/** Body that preserves the target-only section; `dropTargetOnly` removes it for the loss tests. */
export function mergedDeployBody(opts: { dropTargetOnly?: boolean } = {}): string {
  const targetOnly = opts.dropTargetOnly ? '' : '## Target-only: rollout freeze\n\nNever deploy on Fridays without an approved change ticket.\n\n'
  return `## Overview\n\nUmbrella for deploying and rolling back services.\n\n${targetOnly}## Merged steps\n\n- deploy-alpha: build alpha and read references/alpha-runbook.md.\n- deploy-beta: build beta and read references/beta-runbook.md.\n\n## Rollback\n\nSee references/rollback.md.\n\nAlso read references/deploy-common.md.\n`
}

export function mergedDeployMd(opts: { dropTargetOnly?: boolean } = {}): string {
  return mergedSkillMd('deploy-service', mergedDeployBody(opts), 'Merged deploy umbrella')
}

/** Standard authored support copies for the deploy merge (new target support files). */
export const MERGED_RUNBOOKS = [
  { path: 'references/alpha-runbook.md', content: ALPHA_RUNBOOK },
  { path: 'references/beta-runbook.md', content: BETA_RUNBOOK },
] as const

export async function seedDeployScenario(config: Record<string, unknown> = {}): Promise<MergeFixture> {
  const f = await makeMergeFixture({ config })
  await seedManagedSkill(f, 'deploy-service', TARGET_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/rollback.md': ROLLBACK_REF })
  await seedManagedSkill(f, 'deploy-alpha', ALPHA_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/alpha-runbook.md': ALPHA_RUNBOOK })
  await seedManagedSkill(f, 'deploy-beta', BETA_BODY, { 'references/deploy-common.md': COMMON_REF, 'references/beta-runbook.md': BETA_RUNBOOK })
  return f
}

export function textOf(f: MergeFixture, path: string): string | null {
  return f.home.read((reader) => {
    const row = reader.getPath(path)
    if (row === null || row.deleted || row.contentHash === null) return null
    return reader.getContent(row.contentHash)?.text ?? null
  })
}

export function archiveDirsOf(f: MergeFixture, source: string): string[] {
  return [...new Set(f.home.read((reader) => reader.listPaths({ kind: 'archive', skillId: source }).map((row) => row.path.split('/')[1] as string)))]
}

/** Seed raw logical paths through the fixture's throwaway `test` plan kind (out-of-band state). */
export async function rawApply(f: MergeFixture, entries: Array<{ path: string; text: string; skillId?: string }>): Promise<void> {
  const ops = entries.map((entry) => {
    const parsed = parseLogicalPath(entry.path)
    const kind: PathKind = parsed.kind
    const skillId = entry.skillId ?? parsed.skillId
    const expectedBefore = f.home.read((reader) => {
      const row = reader.getPath(entry.path)
      return row !== null && !row.deleted ? row.contentHash : null
    })
    return {
      op: 'write' as const,
      path: entry.path,
      pathKind: kind,
      ...(skillId === undefined ? {} : { skillId }),
      content: { kind: kind === 'marker' ? 'marker' : kind === 'archive' ? 'archive' : 'other', hash: sha256Hex(entry.text), text: entry.text },
      expectedBefore,
    }
  })
  const plan = validatePlanShape({
    kind: 'test',
    actor: { type: 'system' },
    title: 'seed raw',
    rationale: 'seed raw',
    baseRevision: f.home.revision(),
    inputs: [],
    ops,
    events: [],
    preview: { files: [] },
    policy: { requiresApproval: false },
  })
  await f.home.apply(plan)
}
