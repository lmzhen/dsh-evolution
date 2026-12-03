// @tier fast
import { expect, it } from 'vitest'
import { foldSupportReadEntries } from '../src/tool-dispatch.ts'

it('C2b-06: one fold decides which support read rows count', () => {
  const reads = foldSupportReadEntries([
    { tool: 'read', file: '/skills/alpha/references/a.md' },
    { tool: 'read', file: '/skills/alpha/references/a.md' },
    { tool: 'read', file: '/skills/alpha/scripts/b.sh' },
    { tool: 'bash', file: '/skills/beta/references/c.md' },
    { file: '/skills/gamma/references/d.md' },
    { tool: 'read', file: '/skills/delta/references/e.md', failed: true },
    { tool: 'read', file: 42 },
  ], { toolNames: ['read'], root: '/skills' })
  expect([...reads.keys()].sort()).toEqual(['alpha', 'gamma'])
  expect([...reads.get('alpha') ?? []].sort()).toEqual(['references/a.md', 'scripts/b.sh'])
  expect([...reads.get('gamma') ?? []]).toEqual(['references/d.md'])
})
