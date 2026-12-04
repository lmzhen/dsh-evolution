// @tier fast
import { expect, it } from 'vitest'
import { guardLegacyActivation } from '../src/store/activation-guard.ts'
import type { EvolutionIoLike } from '../src/io.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

it('C6-09: a transact-less backend keeps the read→task→write fallback through the guard', async () => {
  const files = new Map<string, string>()
  const base = {
    processScope: 'process',
    readText: async (path: string) => files.get(path) ?? null,
    writeText: async (path: string, content: string) => { files.set(path, content) },
    remove: async (path: string) => { files.delete(path) },
    list: async () => [],
    exists: async (path: string) => files.has(path),
    rename: async (from: string, to: string) => { const value = files.get(from); if (value !== undefined) { files.delete(from); files.set(to, value) } },
    copy: async (from: string, to: string) => { const value = files.get(from); if (value !== undefined) files.set(to, value) },
  } as unknown as EvolutionIoLike
  const home = await tempRoot('dsh-activation-guard-')
  const guarded = guardLegacyActivation(base, home)
  await guarded.transact!('/state.json', current => (current ?? '') + 'next')
  expect(files.get('/state.json')).toBe('next')
})
