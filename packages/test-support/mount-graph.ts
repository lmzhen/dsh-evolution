/**
 * C4 sibling-fiber mount oracle.
 *
 * Production visibility is decided by Cordis fiber relations: a provider on a
 * SIBLING row is visible to the consumer, while `new Context()` + root provide
 * proves nothing. This helper mounts providers and the consumer as sibling
 * plugins under one root, so an optional/event/lifecycle test can reproduce the
 * production topology instead of a root shortcut.
 */
import { Context } from '@deepseek-ai/cordis'

export interface MountGraphProvider {
  readonly capability: string
  readonly value: unknown
}

export interface MountGraphOptions {
  /** Sibling providers mounted before the consumer (unless activation says otherwise). */
  readonly providers: readonly MountGraphProvider[]
  /** The consumer row: `inject` uses the real Cordis dependency list. */
  readonly consumer: {
    readonly inject?: readonly string[]
    readonly apply: (ctx: Context) => void
  }
  /** Optional capabilities: absent never mounts; late mounts after the consumer. */
  readonly optional?: Readonly<Record<string, 'present' | 'absent' | 'late'>>
  /** Mount order for optional late providers. */
  readonly activation?: 'immediate' | 'after-consumer'
}

export interface MountedGraph {
  readonly root: Context
  readonly values: Readonly<Record<string, unknown>>
  readonly consumerError: unknown
  replace(capability: string, value: unknown): Promise<void>
  dispose(): Promise<void>
}

/**
 * Mount a provider/consumer graph with sibling fibers.
 * @param options - providers, consumer and optional/late policies.
 * @returns the root, visible values, consumer error and a dispose function.
 */
export async function mountGraph(options: MountGraphOptions): Promise<MountedGraph> {
  const root = new Context()
  const fibers: Array<{ dispose?: () => Promise<void> }> = []
  const values: Record<string, unknown> = {}
  const providerFibers = new Map<string, { dispose?: () => Promise<void> }>()
  const mountProvider = async (provider: MountGraphProvider): Promise<void> => {
    const fiber = root.plugin({
      name: 'mount-graph-provider:' + provider.capability,
      apply: (ctx: Context) => { ctx.provide(provider.capability, provider.value) },
    })
    const record = fiber as unknown as { dispose?: () => Promise<void> }
    fibers.push(record)
    providerFibers.set(provider.capability, record)
    await fiber
    values[provider.capability] = provider.value
  }
  const optional = options.optional ?? {}
  const late = options.providers.filter(provider => optional[provider.capability] === 'late')
  const immediate = options.providers.filter(provider => optional[provider.capability] !== 'late' && optional[provider.capability] !== 'absent')
  let consumerError: unknown
  const mountConsumer = async (): Promise<void> => {
    const fiber = root.plugin({
      name: 'mount-graph-consumer',
      ...(options.consumer.inject === undefined ? {} : { inject: [...options.consumer.inject] }),
      apply: (ctx: Context) => {
        try {
          options.consumer.apply(ctx)
        } catch (error) {
          consumerError = error
          throw error
        }
      },
    })
    fibers.push(fiber as unknown as { dispose?: () => Promise<void> })
    try {
      await fiber
    } catch (error) {
      consumerError = error
    }
  }
  if (options.activation === 'after-consumer') {
    await mountConsumer()
    for (const provider of immediate) await mountProvider(provider)
    for (const provider of late) await mountProvider(provider)
  } else {
    for (const provider of immediate) await mountProvider(provider)
    await mountConsumer()
    for (const provider of late) await mountProvider(provider)
  }
  return {
    root,
    values,
    consumerError,
    replace: async (capability: string, value: unknown) => {
      const previous = providerFibers.get(capability)
      if (previous !== undefined) await previous.dispose?.()
      await mountProvider({ capability, value })
    },
    dispose: async () => {
      for (const fiber of fibers.reverse()) {
        try { await fiber.dispose?.() } catch { /* test teardown is best-effort */ }
      }
    },
  }
}
