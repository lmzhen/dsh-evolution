// @tier ci-only
import { describe, expect, it } from 'vitest'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'
import MemoryRegistry from '@deepseek-ai/dsh-evolution-memory'
import EvolutionIoRegistry, { type EvolutionIoProvider } from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import * as MemoryFiles from '../../src/files/index.ts'
import { memoryRoot, nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tempHome, tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

describe('memory-files', () => {
  it('registers a provider on ctx.memory', async () => {
    const ctx = activationReadyContext()
    await ctx.plugin(MemoryRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(MemoryFiles, { root: await tempRoot('dsh-evolution-tmp-') })
    expect((await ctx.memory.read('memory')).length).toBeGreaterThanOrEqual(0)
    const result = await ctx.memory.applyBatch('memory', [{ action: 'add', facts: 'user prefers terse' }])
    expect(result.ok).toBe(true)
    expect(await ctx.memory.read('memory')).toContain('user prefers terse')
  })

  it('runs memory writes under the authority home fence when mounted', async () => {
    const ctx = activationReadyContext()
    await ctx.plugin(MemoryRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    let entered = 0
    let released = 0
    ctx.provide('evolutionMutationAuthority', {
      homeFence: {
        async run(body: () => Promise<unknown>) { entered += 1; try { return await body() } finally { released += 1 } },
      },
    })
    await ctx.plugin(MemoryFiles, { root: await tempRoot('dsh-evolution-fence-') })
    const result = await ctx.memory.applyBatch('memory', [{ action: 'add', facts: 'fenced fact' }])
    expect(result.ok).toBe(true)
    expect(entered).toBeGreaterThan(0)
    expect(released).toBe(entered)
  })

  it('T3-06/A34: the provider normalization takes the first NON-BLANK payload field', async () => {
    // The provider's own normalization is the site a caller mounting ctx.memory
    // directly (no family tool, no review) goes through.
    const ctx = activationReadyContext()
    await ctx.plugin(MemoryRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(MemoryFiles, { root: await tempRoot('dsh-evolution-tmp-') })
    const added = await ctx.memory.applyBatch('memory', [{ action: 'add', facts: '', content: '正文' }])
    expect(added.ok).toBe(true)
    expect(await ctx.memory.read('memory')).toContain('正文')
    // Both blank is still the empty payload the store refuses.
    const empty = await ctx.memory.applyBatch('memory', [{ action: 'add', facts: '   ', content: '' }])
    expect(empty.ok).toBe(false)
  })

  it('snapshot reads memory and user in one serialized step — no mixed generation (V4-12)', async () => {
    const root = await tempRoot('dsh-evolution-tmp-')
    // Seed a single user fact directly so the snapshot's first USER.md read is
    // the one we gate below.
    await writeFile(join(root, 'USER.md'), 'original fact\n', 'utf8')
    const ctx = activationReadyContext()
    await ctx.plugin(MemoryRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    const base = nodeEvolutionIo()
    let userReads = 0
    let signalStarted!: () => void
    const started = new Promise<void>((res) => { signalStarted = res })
    let releaseGate!: () => void
    const gate = new Promise<void>((res) => { releaseGate = res })
    const provider: EvolutionIoProvider = {
      ...base,
      name: 'v4-12-gated',
      readText: async (path: string) => {
        if (path.replaceAll('\\', '/').endsWith('USER.md')) {
          const first = userReads === 0
          userReads += 1
          if (first) { signalStarted(); await gate }
        }
        return base.readText(path)
      },
    }
    ctx.evolutionIo.registerProvider(provider)
    await ctx.plugin(MemoryFiles, { root })
    // Start a snapshot; its USER.md read is gated after the memory read. The
    // fix wraps BOTH reads in one serializedWrite, so a concurrent write is
    // serialized BEHIND the snapshot instead of landing between the two reads.
    const snapping = ctx.memory.snapshot()
    await started
    const applying = ctx.memory.applyBatch('user', [{ action: 'add', facts: 'new fact' }])
    await new Promise(res => setTimeout(res, 20))
    releaseGate()
    const snap = await snapping
    await applying
    // The snapshot saw BOTH stores from the same generation (before the write):
    // it must not contain the fact the concurrent write added mid-snapshot.
    expect(snap.user).toContain('original fact')
    expect(snap.user).not.toContain('new fact')
    // And the write itself did land, after the snapshot completed.
    expect(await ctx.memory.read('user')).toContain('new fact')
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('renderContext reads memory and user in one serialized step — no mixed generation (P2-3, v14)', async () => {
    const root = await tempRoot('dsh-evolution-tmp-')
    await writeFile(join(root, 'USER.md'), 'original fact\n', 'utf8')
    const ctx = activationReadyContext()
    await ctx.plugin(MemoryRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    const base = nodeEvolutionIo()
    let userReads = 0
    let signalStarted!: () => void
    const started = new Promise<void>((res) => { signalStarted = res })
    let releaseGate!: () => void
    const gate = new Promise<void>((res) => { releaseGate = res })
    const provider: EvolutionIoProvider = {
      ...base,
      name: 'p2-3-gated',
      readText: async (path: string) => {
        if (path.replaceAll('\\', '/').endsWith('USER.md')) {
          const first = userReads === 0
          userReads += 1
          if (first) { signalStarted(); await gate }
        }
        return base.readText(path)
      },
    }
    ctx.evolutionIo.registerProvider(provider)
    await ctx.plugin(MemoryFiles, { root })
    // renderContext is the path tool-memory injects; it used to await MEMORY.md
    // and USER.md as two independent reads, so the write below landed between
    // them and the model saw a mixed generation.
    const rendering = ctx.memory.renderContext()
    await started
    const applying = ctx.memory.applyBatch('user', [{ action: 'add', facts: 'new fact' }])
    await new Promise(res => setTimeout(res, 20))
    releaseGate()
    const rendered = await rendering
    await applying
    expect(rendered).toContain('original fact')
    expect(rendered).not.toContain('new fact')
    expect(await ctx.memory.read('user')).toContain('new fact')
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('F-14 (v18): providerName renames the registered provider and addDatePrefix writes the date header', async () => {
    const root = await tempRoot('dsh-evolution-tmp-')
    const ctx = activationReadyContext()
    await ctx.plugin(MemoryRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    await ctx.plugin(NodeIo)
    await ctx.plugin(MemoryFiles, { root, providerName: 'custom-files', addDatePrefix: true })
    // The provider registers under the CONFIGURED name; the memory/user TARGETS
    // are a separate axis and stay unchanged.
    expect(ctx.memory.provider('custom-files').name).toBe('custom-files')
    await ctx.memory.applyBatch('memory', [{ action: 'add', facts: 'prefixed fact' }])
    const entries = await ctx.memory.read('memory')
    expect(entries.some(entry => /^## \d{4}-\d{2}-\d{2}\nprefixed fact$/.test(entry))).toBe(true)
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  it('P2-31: an explicit relative root is resolved to an absolute path at mount', async () => {
    // Pre-fix the store kept the RELATIVE root, so every io call received a
    // CWD-dependent relative path and the landing spot moved with the process
    // CWD at call time; now the root is resolve()d once at mount (the same
    // standard as core's evolutionRoot).
    const ctx = activationReadyContext()
    await ctx.plugin(MemoryRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    const base = nodeEvolutionIo()
    const seen: string[] = []
    // The probe is the ONLY registered provider, so the nameless provider()
    // resolution (the V4-12 mounting shape) serves it to the store.
    ctx.evolutionIo.registerProvider({
      name: 'p2-31-probe',
      ...base,
      readText: async (path: string) => {
        seen.push(path)
        return base.readText(path)
      },
    })
    await ctx.plugin(MemoryFiles, { root: 'evolution-memories' })
    await ctx.memory.read('memory')
    expect(seen).toContain(join(process.cwd(), 'evolution-memories', 'MEMORY.md'))
    expect(seen.some(path => path === join('evolution-memories', 'MEMORY.md'))).toBe(false)
  })

  it('P2-31: the default (empty) root stays memoryRoot() unchanged', async () => {
    const home = await tempHome('dsh-memory-files-default-root-')
    const ctx = activationReadyContext()
    await ctx.plugin(MemoryRegistry)
    await ctx.plugin(EvolutionIoRegistry)
    const base = nodeEvolutionIo()
    const seen: string[] = []
    ctx.evolutionIo.registerProvider({
      name: 'p2-31-default-probe',
      ...base,
      readText: async (path: string) => {
        seen.push(path)
        return base.readText(path)
      },
    })
    await ctx.plugin(MemoryFiles)
    await ctx.memory.read('memory')
    expect(seen).toContain(join(memoryRoot(), 'MEMORY.md'))
    expect(home).toBeDefined()
  })
})

