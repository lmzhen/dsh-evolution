/**
 * Promote-before-consume handshake (R-P1-1).
 *
 * A staged v2 migration is promoted by the state-store row AFTER its async IO
 * wait; the platform loader creates rows in parallel, so a consumer that binds a
 * medium inside its own apply can decide "legacy" before promotion has written
 * the activation marker. The legacy write guard then fails the first write after
 * promotion, and the process needs a second restart to see the new medium. The
 * store row provides this service only after promotion finished AND both state
 * providers are registered; every consumer that binds a medium at apply time
 * declares it in required `inject`, so Cordis keeps that consumer pending until
 * the medium question has one settled answer. Row order in the composition
 * stops being load-bearing.
 *
 * @module @deepseek-ai/dsh-evolution-core/state/ready
 */
import type { StoreActivationMode } from './activation.ts'

/** The settled activation answer a consumer may rely on for this process life. */
export interface EvolutionActivationReady {
  /** Medium the process uses until it exits; `store-v2` means the MVCC head is authoritative. */
  readonly mode: StoreActivationMode
  /** Activation generation from the marker (0 while the process stays on legacy). */
  readonly generation: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    evolutionActivationReady: EvolutionActivationReady
  }
}
