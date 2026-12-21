import type { ClientContext } from './context.ts'
import { normalizeTransport, TRANSPORT_SEATS, type Transport } from '../core/transport.ts'
import { createBrowserTransport } from '../transport-browser.ts'

export interface TransportPort {
  get(): Transport | undefined
  dispose(): void
}

/** Resolve the family transport seat lazily (provided browser adapter as default, platform/adapter seat wins). */
export function createTransportPort(ctx: ClientContext): TransportPort {
  let injected: Transport | undefined
  let browser: Transport | undefined
  const offs: Array<() => void> = []
  const browserTransport = createBrowserTransport()
  if (browserTransport !== undefined && typeof ctx.provide === 'function') {
    try {
      ctx.provide('evolutionClientTransport', browserTransport)
      browser = browserTransport
      injected = browserTransport
    } catch { /* another provider owns the canonical seat; ctx.get resolves it */ }
  }
  const read = (): Transport | undefined => {
    for (const seatName of TRANSPORT_SEATS) {
      try {
        const transport = normalizeTransport(ctx.get?.(seatName))
        if (transport !== undefined) return transport
      } catch { /* refusing seat counts as absent */ }
    }
    return injected ?? browser
  }
  for (const seatName of TRANSPORT_SEATS) {
    if (browser !== undefined && seatName === 'evolutionClientTransport') continue
    ctx.inject?.([seatName], (scoped) => {
      const value = (scoped as Record<string, unknown>)[seatName] ?? (ctx.get?.(seatName) as unknown)
      const transport = normalizeTransport(value)
      if (transport !== undefined) injected = transport
      return () => { injected = undefined }
    })
  }
  return {
    get: read,
    dispose() { for (const off of offs) { try { off() } catch { /* ignore */ } } offs.length = 0; injected = undefined; browser = undefined },
  }
}

export { normalizeTransport, TRANSPORT_SEATS }
export type { Transport }
