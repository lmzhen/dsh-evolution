// @tier pre-tag
/**
 * G2 S3 evidence for the skill-usage seam: `record()` writes through `this.io`, so a counting platform
 * backend must observe the write. This is the decisive experiment for the feedback evidence: feedback
 * persists via THIS service, and this spec proves the service really uses the preferred backend.
 */
import { describe, expect, it } from 'vitest'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import SkillUsageRegistry from '../../src/usage/index.ts'
import { countingIo } from '@deepseek-ai/dsh-evolution-test-support/counting-io'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

describe('G2 S3: skill-usage writes through the platform backend when mounted', () => {
  it('serves record() through the registry default, and works with a second backend mounted', async () => {
    // G2a/2a.4: the callers no longer name a backend, so the seam resolves through registry.provider()
    // and the FIRST registered backend wins. This counter wraps the second one on purpose: the assertion
    // is that the code never reaches it. (Before 2a.4 every caller pinned [fs]; the old expectation was
    // 'the fs provider serves this', which is exactly the second resolution path the item removed.)
    const root = await tempRoot('dsh-usage-fs-')

    const onlyNode = activationReadyContext()
    await onlyNode.plugin(EvolutionIoRegistry)
    await onlyNode.plugin(NodeIo)
    await onlyNode.plugin(SkillUsageRegistry, { root })
    await onlyNode.skillUsage.record('demo', 'use')
    expect((await onlyNode.skillUsage.report()).get('demo')?.use_count).toBe(1)

    // G5 step 4: the counter is the SHARED wrapper (test-support/counting-io.ts). It wraps EVERY
    // method, which matters most for the RMW entry point: `mutateUsage` writes through `transact`,
    // so a wrapper that only counted readText/writeText would see ZERO calls while the seam is in use.
    const base = nodeEvolutionIo()
    const counted = countingIo(base)
    const withFs = activationReadyContext()
    await withFs.plugin(EvolutionIoRegistry)
    await withFs.plugin(NodeIo)
    withFs.evolutionIo.registerProvider({ name: 'fs', ...counted.provider })
    await withFs.plugin(SkillUsageRegistry, { root })
    await withFs.skillUsage.record('demo', 'use')
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(counted.calls()).toBe(0)
  })
})
