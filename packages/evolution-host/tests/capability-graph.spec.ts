// @tier ci-only
/**
 * G1b: the capability graph is only useful if the row-level declaration matches
 * the Cordis fiber it describes. This pins the red SYS-G18 shape (a sibling
 * provider is invisible without inject) and the first adopted generated inject.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'

const graph = JSON.parse(readFileSync(fileURLToPath(new URL('../../scripts/capability-graph.json', import.meta.url)), 'utf8')) as {
  packages: Array<{ dir: string; entries: Record<string, { requires: string[]; optional: Record<string, unknown>; provides: string[] }> }>
}

describe('G1b capability graph oracle', () => {
  it('a sibling provider is invisible without inject — the SYS-G18 shape is red', async () => {
    const root = new Context()
    const fakeFs = { tag: 'fake-fs' }
    await root.plugin({ apply(ctx) { ctx.provide('fs', fakeFs) } })
    let error: unknown
    await root.plugin({
      inject: [],
      apply(ctx) {
        try { void (ctx as unknown as { fs?: unknown }).fs } catch (caught) { error = caught }
      },
    })
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('without inject')
  })

  it('tool-skill-manage declares fs optional but keeps it out of the required inject', () => {
    const entry = graph.packages.find(pkg => pkg.dir === 'evolution-tool-skill-manage')?.entries['tool-skill-manage']
    expect(entry).toBeDefined()
    expect(entry?.optional.fs).toBeDefined()
    expect(entry?.requires).not.toContain('fs')
  })

  it('the adopted generated inject equals the capability entry that produced it', () => {
    const entry = graph.packages.find(pkg => pkg.dir === 'evolution-review')?.entries['evolution-review']
    expect(entry).toBeDefined()
    const generated = readFileSync(fileURLToPath(new URL('../../evolution-review/src/index.inject.generated.ts', import.meta.url)), 'utf8')
    const array = /export const inject = \[([^\]]*)\]/.exec(generated)?.[1] ?? ''
    const names = [...array.matchAll(/'([^']+)'/g)].map(match => match[1])
    expect(names).toEqual(entry?.requires)
  })
})
