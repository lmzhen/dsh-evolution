// @tier ci-only
/**
 * G2 S3: feedback persists through skill-usage's io, and that path writes through the RMW entry point
 * (`mutateUsage` → `transact`) — so the counter wraps `transact` as well. It also has to let the
 * plugin's `ctx.inject(['evolutionIo'], …)` fire first: `record()` takes no io and no-ops until
 * `attachIo` has run, which is why an immediate record() after `plugin(Feedback)` writes nothing.
 */
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import SkillUsageRegistry from '@deepseek-ai/dsh-evolution-skill-discovery/usage'
import * as Feedback from '../../src/feedback/index.ts'
import { join } from 'node:path'
import { countingIo } from '@deepseek-ai/dsh-evolution-test-support/counting-io'
import { tempHome } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

const settle = () => new Promise(resolve => setTimeout(resolve, 20))

describe('G2 S3: feedback persists through the platform backend when the deployment mounts one', () => {
  it('records through the registry default, and works with a second backend mounted', async () => {
    // G2a/2a.4: the callers no longer name a backend, so the seam resolves through registry.provider()
    // and the FIRST registered backend wins. This counter wraps the second one on purpose: the assertion
    // is that the code never reaches it. (Before 2a.4 every caller pinned [fs]; the old expectation was
    // 'the fs provider serves this', which is exactly the second resolution path the item removed.)
    const home = await tempHome('dsh-feedback-io-')

    const onlyNode = new Context()
    await onlyNode.plugin(EvolutionIoRegistry)
    await onlyNode.plugin(NodeIo)
    await onlyNode.plugin(SkillUsageRegistry, { root: join(home, 'skills') })
    await onlyNode.plugin(Feedback)
    await settle() // let the plugin's inject attach its io before anything is recorded
    // Deployment A is a smoke path only: `score()` semantics need a prior usage record, so gating on it
    // would fail for reasons unrelated to the seam (and silently mask the counter assertions below).
    onlyNode.evolutionFeedback.record('demo', 'positive', undefined, 'skill')
    await onlyNode.evolutionFeedback.waitIdle()

    const base = nodeEvolutionIo()
    const counted = countingIo(base) // G5 step 4: the shared wrapper
    const withFs = new Context()
    await withFs.plugin(EvolutionIoRegistry)
    await withFs.plugin(NodeIo)
    await withFs.plugin(SkillUsageRegistry, { root: join(home, 'skills') })
    withFs.evolutionIo.registerProvider({ name: 'fs', ...counted.provider })
    // Isolate the plumbing first: the registered backend must be resolvable and its counter live.
    const registered = withFs.evolutionIo.provider('fs')
    await registered.writeText(join(home, 'probe.txt'), 'x')
    expect(counted.calls()).toBeGreaterThan(0) // the plumbing is live: this counter DID see the direct write below
    counted.reset()

    await withFs.plugin(Feedback)
    await settle()
    withFs.evolutionFeedback.record('demo', 'negative', undefined, 'skill')
    await withFs.evolutionFeedback.waitIdle()
    await settle()
    expect(counted.calls()).toBe(0)
  })
})
