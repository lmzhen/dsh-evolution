// @tier ci-only
import { describe, expect, it } from 'vitest'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'
import MemoryRegistry from '@deepseek-ai/dsh-evolution-memory'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import * as MemoryFiles from '../../src/files/index.ts'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'

// memoryChars/userChars 0 is never an "unbounded" meaning (a 0 limit
// would truncate every entry to nothing; MemoryStore keeps its own internal
// defense), so all three clamp to at least 1.
const FIELDS = ['memoryChars', 'userChars', 'memoryTokens', 'userTokens', 'maxConsolidationFailures'] as const

async function mount(config: Record<string, unknown> = {}) {
  const ctx = activationReadyContext()
  await ctx.plugin(MemoryRegistry)
  await ctx.plugin(EvolutionIoRegistry)
  await ctx.plugin(NodeIo)
  await ctx.plugin(MemoryFiles, { root: await tempRoot('dsh-evolution-tmp-'), ...config })
  return ctx
}


describe('memory-files G3.1 numeric clamping', () => {
  const parse = (input: unknown): unknown => (MemoryFiles.Config as unknown as (i: unknown) => unknown)(input)
  /** G1: a volatile field parses into a live reference; the test reads its value. */
  const plainField = (input: unknown, key: string): unknown => {
    const field = (parse(input) as Record<string, unknown>)[key]
    return typeof field === 'object' && field !== null && 'get' in field ? (field as { get(): unknown }).get() : field
  }

  it('schema rejects 0/negative but lets NaN/Infinity through (.min(1))', () => {
    for (const field of FIELDS) {
      expect(() => parse({ [field]: 0 }), `${field} 0`).toThrow()
      expect(() => parse({ [field]: -1 }), `${field} -1`).toThrow()
    }
    expect(Number.isNaN(plainField({ memoryChars: NaN }, 'memoryChars'))).toBe(true)
    expect(Number.isNaN(plainField({ memoryTokens: NaN }, 'memoryTokens'))).toBe(true)
    expect(plainField({ maxConsolidationFailures: Infinity }, 'maxConsolidationFailures')).toBe(Infinity)
  })

  // G1: the four E3 registry keys are the row's live fields — the loader hands the
  // committed settings edit apply without a restart.
  it('G1: the E3 keys parse into live references', () => {
    const canonical = plainField({ memoryChars: 5000, userChars: 900, addDatePrefix: true, maxConsolidationFailures: 4 }, 'memoryChars')
    expect(canonical).toBe(5000)
    expect(plainField({ userChars: 900 }, 'userChars')).toBe(900)
    expect(plainField({ addDatePrefix: true }, 'addDatePrefix')).toBe(true)
    expect(plainField({ maxConsolidationFailures: 4 }, 'maxConsolidationFailures')).toBe(4)
    const parsed = parse({ memoryChars: 5000 }) as Record<string, unknown>
    expect(typeof (parsed.memoryChars as { get?: unknown }).get, 'the canonical key is a reference').toBe('function')
  })

  it('assembly applies a NaN numeric config without crashing and keeps the provider working', async () => {
    // NaN passes the schema, so the assembly clamp corrects it; the provider
    // must still register and write.
    const ctx = await mount({ memoryChars: NaN, userChars: NaN, maxConsolidationFailures: NaN, memoryTokens: NaN, userTokens: NaN })
    const result = await ctx.memory.applyBatch('memory', [{ action: 'add', facts: 'user prefers terse' }])
    expect(result.ok).toBe(true)
    expect(await ctx.memory.read('memory')).toContain('user prefers terse')
  })

  // P2-23 (v37): a fractional char limit reached the store unchanged, and the
  // `memory` tool declares `limit` as an integer — the platform then rejected the
  // tool's output AFTER the write had landed, so the model saw a failed write.
  it('P2-23: a fractional memoryChars is floored before it reaches the store', async () => {
    const ctx = await mount({ memoryChars: 21_000.5, userChars: 1_375.75 })
    const added = await ctx.memory.applyBatch('memory', [{ action: 'add', facts: 'user prefers terse' }])
    expect(added.ok).toBe(true)
    // floor, never round: the configured limit is an upper bound, so the store
    // must not enforce MORE than the operator asked for.
    expect(added.limit).toBe(21_000)
    expect(Number.isInteger(added.limit)).toBe(true)
    expect(Number.isInteger(added.chars)).toBe(true)
    const user = await ctx.memory.applyBatch('user', [{ action: 'add', facts: 'limengzhen' }])
    expect(user.limit).toBe(1_375)
  })
})
