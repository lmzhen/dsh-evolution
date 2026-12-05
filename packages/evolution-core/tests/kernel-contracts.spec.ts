// @tier fast
import { describe, expect, it } from 'vitest'
import { contentHash } from '../src/mutations.ts'
import { err, familyError, ok } from '../src/result.ts'
import { expectOf, planDigest, wireOf } from '../src/kernel/contracts.ts'
import type { Canonical, Decision, Fact, Plan, Preview, Receipt, Transition } from '../src/kernel/types.ts'
import type { KernelRunHandle, Ledger, Run, RunSpec, Store } from '../src/kernel/types.ts'
import type { Probe } from '../src/probe.ts'

/** The G1 contract is proven against an in-memory transition; production adapters come in G3/G5/G7. */
class MemoryTransition implements Transition {
  private readonly files = new Map<string, string>()

  constructor(initial: Readonly<Record<string, string>> = {}) {
    for (const [target, content] of Object.entries(initial)) this.files.set(target, content)
  }

  async preview(plan: Plan): Promise<Decision<Preview>> {
    return ok({
      planId: plan.id,
      planDigest: planDigest(plan),
      changes: plan.effects.map(effect => ({
        target: effect.target,
        before: this.files.get(effect.target) ?? null,
        after: effect.content,
      })),
    })
  }

  async apply(plan: Plan): Promise<Decision<Receipt>> {
    for (const effect of plan.effects) {
      const current = this.files.get(effect.target)
      if (effect.expect.kind === 'absent' && current !== undefined) {
        return err(familyError('STALE_VERSION', new Error(`target exists: ${effect.target}`)))
      }
      if (effect.expect.kind === 'present' && (current === undefined || contentHash(current) !== effect.expect.digest)) {
        return err(familyError('STALE_VERSION', new Error(`target changed: ${effect.target}`)))
      }
    }
    for (const effect of plan.effects) {
      if (effect.content === null) this.files.delete(effect.target)
      else this.files.set(effect.target, effect.content)
    }
    return ok({ planId: plan.id, state: 'committed', applied: plan.effects, ledgerId: 'mem-' + plan.id })
  }

  async recover(receipt: Receipt): Promise<Decision<Receipt>> {
    return ok(receipt)
  }

  read(target: string): string | undefined {
    return this.files.get(target)
  }
}

function plan(overrides: Partial<Plan> = {}): Plan {
  return {
    id: 'p1',
    domain: 'skill',
    origin: 'foreground',
    intent: 'test',
    effects: [],
    inverse: [],
    ...overrides,
  }
}

class MemoryStore implements Store {
  private readonly values = new Map<string, unknown>()

  async read<T>(key: string): Promise<Probe<T>> {
    return this.values.has(key)
      ? { kind: 'present', value: this.values.get(key) as T }
      : { kind: 'absent' }
  }

  async transact<T>(key: string, change: (current: Probe<T>) => T | Promise<T>): Promise<Decision<T>> {
    const next = await change(await this.read<T>(key))
    this.values.set(key, next)
    return ok(next)
  }
}

class MemoryRun implements Run {
  async start<T>(spec: RunSpec<T>): Promise<KernelRunHandle<T>> {
    const controller = new AbortController()
    const result = (async (): Promise<Decision<T>> => {
      try {
        return ok(await spec.run(controller.signal))
      } catch (error) {
        return err(familyError(controller.signal.aborted ? 'RUN_ABORTED' : 'RUN_FAILED', error))
      }
    })()
    return {
      id: spec.kind + ':' + spec.key,
      result,
      cancel: () => controller.abort(),
    }
  }
}

class MemoryLedger implements Ledger {
  private readonly facts: Fact[] = []

  async append(fact: Fact): Promise<Decision<void>> {
    this.facts.push(fact)
    return ok(undefined)
  }

  async *read(type?: string): AsyncIterable<Fact> {
    for (const fact of this.facts) if (type === undefined || fact.type === type) yield fact
  }
}

const canonicalString: Canonical<string> = {
  parse: raw => typeof raw === 'string' ? ok(raw) : err(familyError('INVALID_INPUT', 'not a string')),
  serialize: value => value,
  digest: value => contentHash(value),
}


describe('G1 kernel contracts', () => {
  it('derives the canonical Expect from bytes', () => {
    expect(expectOf(null)).toEqual({ kind: 'absent' })
    expect(expectOf('a\r\nb')).toEqual({ kind: 'present', digest: contentHash('a\nb') })
  })

  it('keeps the Plan digest stable and order-sensitive', () => {
    const first = plan({ effects: [{ target: 'a', expect: expectOf(null), content: 'A' }] })
    const same = plan({ effects: [{ target: 'a', expect: expectOf(null), content: 'A' }] })
    const reordered = plan({
      effects: [
        { target: 'b', expect: expectOf(null), content: 'B' },
        { target: 'a', expect: expectOf(null), content: 'A' },
      ],
    })
    expect(planDigest(first)).toBe(planDigest(same))
    expect(planDigest(first)).not.toBe(planDigest(reordered))
  })

  it('previews and applies the same bytes', async () => {
    const transition = new MemoryTransition()
    const current = plan({ effects: [{ target: 'a', expect: expectOf(null), content: 'A' }] })
    const preview = await transition.preview(current)
    expect(preview.ok).toBe(true)
    if (!preview.ok) return
    const applied = await transition.apply(current)
    expect(applied.ok).toBe(true)
    expect(transition.read('a')).toBe(preview.value.changes[0]?.after)
  })

  it('refuses a stale per-target expectation without writing anything', async () => {
    const transition = new MemoryTransition({ a: 'before' })
    const stale = plan({
      effects: [{ target: 'a', expect: { kind: 'present', digest: contentHash('different') }, content: 'after' }],
    })
    const applied = await transition.apply(stale)
    expect(applied.ok).toBe(false)
    if (!applied.ok) expect(applied.error.code).toBe('STALE_VERSION')
    expect(transition.read('a')).toBe('before')
  })

  it('restores the before bytes through an ordinary inverse plan', async () => {
    const transition = new MemoryTransition({ a: 'before' })
    const forward = plan({
      effects: [{ target: 'a', expect: { kind: 'present', digest: contentHash('before') }, content: 'after' }],
      inverse: [{ target: 'a', expect: { kind: 'present', digest: contentHash('after') }, content: 'before' }],
    })
    expect((await transition.apply(forward)).ok).toBe(true)
    expect(transition.read('a')).toBe('after')
    expect((await transition.apply(plan({ id: 'undo', effects: forward.inverse }))).ok).toBe(true)
    expect(transition.read('a')).toBe('before')
  })

  it('keeps code/message/detail across the one wire conversion', () => {
    const failure = {
      ...familyError('SKILL_STALE_VERSION', new Error('stale')),
      retriable: false,
      detail: 'input changed',
    }
    expect(wireOf(err(failure))).toEqual({
      ok: false,
      code: 'SKILL_STALE_VERSION',
      message: 'stale',
      detail: 'input changed',
    })
    expect(wireOf(ok(7))).toEqual({ ok: true, value: 7 })
  })

  it('composes Decision with the existing three-state Probe', () => {
    const read: Decision<Probe<string>> = ok({ kind: 'present', value: 'x' })
    expect(read.ok).toBe(true)
  })

  it('drives Store through absent/present and a transaction', async () => {
    const store = new MemoryStore()
    expect(await store.read('k')).toEqual({ kind: 'absent' })
    expect((await store.transact('k', () => 'v1')).ok).toBe(true)
    expect(await store.read<string>('k')).toEqual({ kind: 'present', value: 'v1' })
    expect((await store.transact('k', current => (current.kind === 'present' ? current.value + '+2' : 'new'))).ok).toBe(true)
    expect(await store.read<string>('k')).toEqual({ kind: 'present', value: 'v1+2' })
  })

  it('runs a job through the Run seam and cancels through the handle', async () => {
    const run = new MemoryRun()
    const handle = await run.start({
      kind: 'review',
      key: 's1',
      run: signal => new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
      }),
    })
    expect(handle.id).toBe('review:s1')
    handle.cancel()
    const result = await handle.result
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error.code).toBe('RUN_ABORTED')
  })

  it('appends and reads facts through the Ledger seam', async () => {
    const ledger = new MemoryLedger()
    expect((await ledger.append({ type: 'review', at: 1, data: { id: 'r1' } })).ok).toBe(true)
    const seen: Fact[] = []
    for await (const fact of ledger.read('review')) seen.push(fact)
    expect(seen).toEqual([{ type: 'review', at: 1, data: { id: 'r1' } }])
  })

  it('parses a canonical value once and rejects the wrong input shape', () => {
    expect(canonicalString.parse('x')).toEqual(ok('x'))
    const bad = canonicalString.parse(7)
    expect(bad.ok).toBe(false)
    if (!bad.ok) expect(bad.error.code).toBe('INVALID_INPUT')
    expect(canonicalString.serialize('x')).toBe('x')
    expect(canonicalString.digest('x')).toBe(contentHash('x'))
  })
})
