// @tier ci-only
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-evolution-core'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import { SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import * as Catalog from '../../src/catalog/index.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Decision C acceptance: the mutation event is emitted by SkillLibrary itself,
 * so EVERY write path — tool, curator archive/consolidate/restore, snapshot
 * restore — invalidates the native catalog immediately with no manual emit.
 * Each case drives the real SkillLibrary instance back-to-back with the real
 * skill provider; no fake events are emitted by the test itself.
 */

const skill = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nBody of ${name}.\n`

describe('catalog invalidation covers every write path (decision C)', () => {
  async function setup(): Promise<{
    root: string
    library: SkillLibrary
    catalogOf: (name: string) => Promise<{ name: string; description: string } | undefined>
    contentOf: (name: string) => Promise<string | undefined>
  }> {
    const root = await mkdtemp(join(tmpdir(), 'dsh-catalog-paths-'))
    const ctx = activationReadyContext()
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(Catalog, { root })
    const io = ctx.evolutionIo.provider('node')
    const library = new SkillLibrary(root, io, undefined, (event) => { ctx.emit('evolution/skill-mutated', event) })
    const catalogOf = async (name: string) => (await ctx.skills.snapshot()).skills.find(item => item.name === name)
    // S6-07: the published CONTENT is the body (catalog.spec.ts:41 V27 G5.3) - the only read that
    // can tell a refreshed catalog from a stale one, since the summary carries no body.
    const contentOf = async (name: string) => (await ctx.skills.get(name))?.content
    return { root, library, catalogOf, contentOf }
  }

  it('content write paths (create / update / patch / write_file / remove_file) refresh the catalog', async () => {
    const { root, library, catalogOf, contentOf } = await setup()
    expect(await catalogOf('alpha')).toBeUndefined()

    await library.create('alpha', skill('alpha', 'first description'), 'foreground')
    expect(await catalogOf('alpha')).toBeDefined()

    await library.update('alpha', skill('alpha', 'second description'), 'foreground')
    expect((await catalogOf('alpha'))?.description).toBe('second description')

    await library.patch('alpha', 'Body of alpha.', 'Patched body.', '', false, 'foreground')
    expect(await catalogOf('alpha')).toBeDefined()
    // S6-07: presence alone let a stale cache pass; the body must follow the write.
    expect(await contentOf('alpha')).toContain('Patched body.')

    await library.writeSupportFile('alpha', 'references/note.md', '# note', 'foreground')
    await library.removeSupportFile('alpha', 'references/note.md', 'foreground')
    expect(await catalogOf('alpha')).toBeDefined()

    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('lifecycle write paths (archive / restore / consolidate / snapshot restore) refresh the catalog', async () => {
    const { root, library, catalogOf, contentOf } = await setup()
    await library.create('bravo', skill('bravo', 'b'), 'foreground')
    await library.create('charlie', skill('charlie', 'c'), 'foreground')
    expect(await catalogOf('charlie')).toBeDefined()

    await library.archive('charlie')
    expect(await catalogOf('charlie')).toBeUndefined()

    await library.restoreFromArchive('charlie')
    expect(await catalogOf('charlie')).toBeDefined()
    expect(await contentOf('charlie')).toContain('# charlie')

    await library.consolidate('bravo', ['charlie'], 'foreground')
    expect(await catalogOf('bravo')).toBeDefined()
    expect(await catalogOf('charlie')).toBeUndefined()

    await library.snapshotAll('pre-sync (decision C)')
    await library.archive('bravo')
    expect(await catalogOf('bravo')).toBeUndefined()
    await library.restoreLatestSnapshot()
    expect(await catalogOf('bravo')).toBeDefined()
    expect(await contentOf('bravo')).toContain('# bravo')

    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
})
