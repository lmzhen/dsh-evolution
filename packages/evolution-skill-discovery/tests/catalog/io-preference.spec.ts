// @tier ci-only
/**
 * G2 S1: the migrated reader must actually USE the preferred backend — and still work without it.
 *
 * Deployment A registers only the node backend: the reader falls back to the default (contract C2
 * degradation). Deployment B additionally mounts a provider named \`fs\` and the reads MUST go through
 * it: the count is the observable evidence, because "switched to the platform backend" is otherwise a
 * statement about source code, not about behaviour.
 *
 * G5 step 4: the counter comes from test-support/counting-io.ts (one wrapper for the four specs that
 * assert this same invariant); this file keeps only the catalog SUBJECT.
 */
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-evolution-core'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import * as Catalog from '../../src/catalog/index.ts'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { join } from 'node:path'
import { countingIo } from '@deepseek-ai/dsh-evolution-test-support/counting-io'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

describe('G2 S1: the reader prefers the platform backend when the deployment mounts one', () => {
  it('serves catalog reads through the registry default, with a second backend mounted', async () => {
    // G2a/2a.4: the callers no longer name a backend, so the seam resolves through registry.provider()
    // and the FIRST registered backend wins. This counter wraps the second one on purpose: the assertion
    // is that the code never reaches it. (Before 2a.4 every caller pinned [fs]; the old expectation was
    // 'the fs provider serves this', which is exactly the second resolution path the item removed.)
    const root = await tempRoot('dsh-skill-catalog-fs-')
    const base = nodeEvolutionIo()
    const content = '---\nname: demo\ndescription: Demo skill.\n---\n\n# Demo\n'
    await base.writeText(join(root, 'demo', 'SKILL.md'), content)

    // Deployment A: only the node backend.
    const onlyNode = activationReadyContext()
    await onlyNode.plugin(SkillRegistry)
    await onlyNode.plugin(EvolutionIoRegistry)
    await onlyNode.plugin(NodeIo)
    await onlyNode.plugin(Catalog, { root })
    expect((await onlyNode.skills.get('demo'))?.name).toBe('demo')

    // Deployment B: node stays the default AND a platform backend is mounted (the S0 state).
    const counted = countingIo(base)
    const withFs = activationReadyContext()
    await withFs.plugin(SkillRegistry)
    await withFs.plugin(EvolutionIoRegistry)
    await withFs.plugin(NodeIo)
    withFs.evolutionIo.registerProvider({ name: 'fs', ...counted.provider })
    await withFs.plugin(Catalog, { root })
    const skill = await withFs.skills.get('demo')
    expect(skill?.name).toBe('demo')
    // Observable evidence: the migrated reader resolved \`fs\`, not the default backend.
    expect(counted.calls()).toBe(0)
  })
})
