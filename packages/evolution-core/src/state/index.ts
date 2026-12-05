/**
 * Durable evolution state consumer.
 *
 * The service owns no medium and performs no IO. It resolves the mounted
 * provider from `ctx.evolutionStateStorage` (see evolution-state-json and
 * evolution-state-domain); `provider` config may pin one by name.
 * @module @deepseek-ai/dsh-evolution-core/state
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { withPlatformFileLock, withWrite } from '../concurrency/index.ts'
import { evolutionHome } from '../state-store.ts'
import { isStoreV2Active, readStoreActivation } from './activation.ts'
import type Schema from '@deepseek-ai/schemastery'
import type {
  CuratorStateRecord,
  EvolutionStateStorage,
  PendingRecord,
  PendingStatus,
  ReviewStateRecord,
} from './storage.ts'
import { PROVIDER_DOMAIN, PROVIDER_STORE, PROVIDER_STORE_V2, STATE_MIGRATION_MARKER } from './storage.ts'
import { parseStateStoreImage } from './store.ts'

export * from './storage.ts'

export type {
  CuratorStateRecord,
  EvolutionStateStorage,
  PendingRecord,
  PendingStatus,
  ReviewStateRecord,
} from './storage.ts'
// 0.3.17 (E-11): the runtime re-export of the domain's zod schemas and
// EVOLUTION_DOMAIN is gone — it dragged evolution-state-domain (zod stack +
// dsh-storage-domain) into every deployment, even a pure-json one. The
// schemas stay in evolution-state-domain (their owner); consumers with a
// need import that package explicitly.

declare module '@deepseek-ai/cordis' {
  interface Context {
    evolutionState: EvolutionState
  }
}

export interface Config {
  /** Pin a provider by name; `auto` picks store after the migration marker, else domain. */
  provider?: string
}

export class EvolutionState extends Service {
  // R-P1-1: required, not optional. The store row promotes a staged v2 migration
  // inside its async apply and only then provides `evolutionActivationReady`; the
  // loader creates rows in parallel, so without this dependency this constructor
  // can snapshot the marker before promotion and the first operation after it
  // throws "restart the host". The gate makes the constructor run on the settled
  // medium; `evolutionActivationReady` is family-owned, not an optional platform
  // capability, so listing it here does not weaken the lifecycle rule.
  static inject = ['evolutionStateStorage', 'evolutionActivationReady']
  static Config: Schema<Config> = z.object({
    provider: z.string().default(''),
    })

  private readonly providerName: string
  private readonly home: string
  /** Activation mode is fixed for this process: a marker appearing later means
   * another host promoted it (this is checked on every operation); a marker that
   * appeared during THIS start is already settled by the required
   * `evolutionActivationReady` dependency. */
  private readonly v2ActiveAtMount: boolean
  /** C5-03: a validated v1 marker+store image is a mount-time fact; re-reading
   * the store on every operation walked straight into the rename window that the
   * v2 path deliberately avoids. */
  private markerStoreChecked = false

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'evolutionState')
    this.providerName = config.provider ?? ''
    this.home = evolutionHome()
    this.v2ActiveAtMount = isStoreV2Active(this.home)
    // S-07: a PINNED provider name is verified at mount when any
    // provider is already registered — a config typo used to explode only at
    // the first state access, far away from the mistake (the registry's
    // precise "not registered" error now surfaces at start). With an empty
    // registry (mount order not settled yet) the check stays lazy by design.
    if (this.providerName !== '' && this.providerName !== 'auto' && ctx.evolutionStateStorage.hasProviders()) {
      ctx.evolutionStateStorage.provider(this.providerName)
    }
    // G2b/2b.1: the UNPINNED case, refused at MOUNT. Two media with no pin means the effective one is
    // registration order — enabling the domain row in an overlay rebinds every state op to an empty medium
    // while all json state stays on disk, invisible (/evolution pending shows nothing, approve misses).
    // That used to be a warn-once at the first state access; the judgement is that it belongs here, because
    // after the first read the deployment has already operated on the wrong medium. The pin is THIS row
    // config, which is exactly why the registry cannot make this call itself — it never sees the pin.
    // `auto` used to mount before the store provider row finished its own async
    // IO wait, so its marker/provider check stayed lazy; with the required
    // `evolutionActivationReady` dependency the store row has already promoted
    // and registered both providers when this constructor runs.
    if (this.providerName !== 'auto') this.assertProviderChoice()
  }

  /** P2-5: the multi-provider refusal is not a mount-time-only check. A provider
   * registered after this row mounted used to make registration order the effective
   * medium with no pin — exactly the silent rebind the mount check exists to stop. */
  /** Validate the marker + a real store image before auto may select it. */
  private assertMarkerStore(): void {
    if (this.markerStoreChecked) return
    const marker = join(this.home, 'state', STATE_MIGRATION_MARKER)
    if (!existsSync(marker)) return
    const storePath = join(this.home, 'state', 'store.json')
    let markerBody: unknown
    try {
      markerBody = JSON.parse(readFileSync(marker, 'utf8'))
      const storeText = readFileSync(storePath, 'utf8')
      if (storeText.trim() === '') throw new Error('store image is empty')
      parseStateStoreImage(storeText)
    } catch (error) {
      throw new Error('evolution-state: the migration marker/store is missing or unreadable: ' + (error instanceof Error ? error.message : String(error)))
    }
    if (typeof markerBody !== 'object' || markerBody === null || (markerBody as { target?: unknown }).target !== 'store') {
      throw new Error('evolution-state: the migration marker is invalid (target != store): ' + marker)
    }
    this.markerStoreChecked = true
  }

  /** The v2 marker promises a readable MVCC head; a marker without one must not select an empty store. */
  private assertV2MarkerStore(): void {
    // One decision point: `readStoreActivation` owns the marker format (mode),
    // instead of this row re-parsing the same file and checking a second field
    // (`target`) that is the activation oracle's business (C5-07).
    const activation = readStoreActivation(this.home)
    if (activation === null || activation.mode !== 'store-v2') return
    // Do NOT pre-read head.json here: this runs on every state operation and a
    // lock-free reader may catch Windows' rename window. The v2 provider's own
    // query already fails closed (and retries) when the head is missing/corrupt.
  }

  /** Activation is a process-lifetime fact; a marker appearing later means another
   * host promoted it, and this process must restart instead of silently switching. */
  private assertActivationStable(): void {
    const now = isStoreV2Active(this.home)
    if (now !== this.v2ActiveAtMount) {
      throw new Error('evolution-state: the v2 activation marker changed while this host was running; restart the host before using the new medium')
    }
  }

  private assertProviderChoice(): void {
    this.assertActivationStable()
    if (this.providerName === 'auto') {
      const names = this.ctx.evolutionStateStorage.providerNames()
      if (isStoreV2Active(this.home)) {
        if (!names.includes(PROVIDER_STORE_V2)) throw new Error('evolution-state: the v2 migration marker exists but no "' + PROVIDER_STORE_V2 + '" provider is registered')
        this.assertV2MarkerStore()
        return
      }
      const marker = join(this.home, 'state', STATE_MIGRATION_MARKER)
      if (existsSync(marker)) {
        if (!names.includes(PROVIDER_STORE)) throw new Error('evolution-state: the migration marker exists but no "' + PROVIDER_STORE + '" provider is registered')
        this.assertMarkerStore()
      }
      return
    }
    if (this.providerName !== '') {
      if (this.providerName === PROVIDER_STORE_V2) {
        if (!isStoreV2Active(this.home)) throw new Error('evolution-state: provider "' + PROVIDER_STORE_V2 + '" is pinned but the v2 migration marker is missing; run /evolution migrate state --to v2 first')
        this.assertV2MarkerStore()
        return
      }
      if (this.providerName === PROVIDER_STORE) {
        if (isStoreV2Active(this.home)) throw new Error('evolution-state: provider \"' + PROVIDER_STORE + '\" is retired once the v2 marker exists; pin \"' + PROVIDER_STORE_V2 + '\"')
        const marker = join(this.home, 'state', STATE_MIGRATION_MARKER)
        if (!existsSync(marker)) throw new Error('evolution-state: provider "' + PROVIDER_STORE + '" is pinned but the migration marker is missing; refusing to read an empty store as authority')
        this.assertMarkerStore()
      }
      return
    }
    const names = this.ctx.evolutionStateStorage.providerNames()
    if (names.length <= 1) return
    throw new Error(
      'evolution-state: ' + String(names.length) + ' state providers are registered (' + names.join(', ')
      + ') and this row pins none, so the effective medium would be registration order — a silent'
      + ' rebind that leaves existing state on disk and unreadable. Pin one: provider: <name>.',
    )
  }

  /** `auto` is the migration switch: the marker is the explicit one-way signal. */
  private autoProviderName(): string {
    const names = this.ctx.evolutionStateStorage.providerNames()
    if (isStoreV2Active(this.home)) {
      this.assertV2MarkerStore()
      return PROVIDER_STORE_V2
    }
    const marker = join(this.home, 'state', STATE_MIGRATION_MARKER)
    if (existsSync(marker)) {
      // Full image validation: size alone lets a whitespace/truncated file pass.
      this.assertMarkerStore()
      return PROVIDER_STORE
    }
    const storePath = join(this.home, 'state', 'store.json')
    if (existsSync(storePath)) {
      throw new Error('evolution-state: store exists but the migration marker is missing; refusing to silently fall back to domain and lose store-era writes. Pin provider: domain explicitly to roll back.')
    }
    if (names.includes(PROVIDER_DOMAIN)) return PROVIDER_DOMAIN
    throw new Error('evolution-state: auto has no migration marker and no "' + PROVIDER_DOMAIN + '" provider; refusing to guess a state authority')
  }

  /** Validate synchronously (legacy callers rely on a throw, not a rejected promise). */
  private assertResolvable(): void {
    this.assertProviderChoice()
    if (this.providerName !== '' && this.providerName !== 'auto') {
      // Throws synchronously for an unknown/absent pinned provider; the mount-time
      // check stays lazy only while the registry is empty.
      this.ctx.evolutionStateStorage.provider(this.providerName)
    }
  }

  /** Validate the pin synchronously, then resolve the current provider
   * asynchronously so an auto marker failure is a rejected operation, matching
   * the legacy caller contract. `internal` providers own their writer lock;
   * legacy providers keep the caller-side state.lock. */
  private run<T>(task: (storage: EvolutionStateStorage) => Promise<T>): Promise<T> {
    this.assertResolvable()
    return (async () => {
      const storage = this.storage()
      if (storage.locking === 'internal') return await task(storage)
      return await this.withStateLock(() => task(storage))
    })()
  }

  /** B6: the domain medium is a migration source once v2 is active; refuse writes. */
  private assertDomainWritable(): void {
    if (this.providerName === PROVIDER_DOMAIN && isStoreV2Active(this.home)) {
      throw new Error('evolution-state: provider "domain" is read-only once store-v2 is active; pin "store-v2" or auto')
    }
  }

  /** Serialize state operations against the migration command across processes. */
  private async withStateLock<T>(task: () => Promise<T>): Promise<T> {
    await mkdir(this.home, { recursive: true })
    const lockPath = join(this.home, 'state.lock')
    return await withWrite({ fileLock: async inner => await withPlatformFileLock(lockPath, inner) }, task)
  }

  private storage(): EvolutionStateStorage {
    this.assertProviderChoice()
    const name = this.providerName === 'auto' ? this.autoProviderName() : this.providerName
    return this.ctx.evolutionStateStorage.provider(name || undefined)
  }

  /** Effective provider after `auto` resolves, for operator diagnostics. */
  providerSelection(): { configured: string; effective: string } {
    const configured = this.providerName === '' ? 'auto' : this.providerName
    this.assertResolvable()
    return { configured, effective: this.providerName === 'auto' ? this.autoProviderName() : this.providerName }
  }

  /** A2: refresh the mounted provider before a decision reads pending state. */
  reload(): Promise<void> {
    return this.run(async storage => storage.reload?.() ?? Promise.resolve())
  }

  loadReviewState(sessionId: string): Promise<ReviewStateRecord | null> {
    return this.run(async storage => storage.loadReviewState(sessionId))
  }

  saveReviewState(sessionId: string, record: ReviewStateRecord): Promise<void> {
    this.assertDomainWritable()
    return this.run(async storage => storage.saveReviewState(sessionId, record))
  }

  transactReviewState(sessionId: string, task: (current: ReviewStateRecord | null) => ReviewStateRecord | null): Promise<void> {
    this.assertDomainWritable()
    return this.run(async storage => {
      if (storage.transactReviewState !== undefined) {
        await storage.transactReviewState(sessionId, task)
        return
      }
      const current = await storage.loadReviewState(sessionId)
      const next = task(current)
      if (next !== null) await storage.saveReviewState(sessionId, next)
    })
  }

  loadCuratorState(): Promise<CuratorStateRecord | null> {
    return this.run(async storage => storage.loadCuratorState())
  }

  saveCuratorState(record: CuratorStateRecord): Promise<void> {
    this.assertDomainWritable()
    return this.run(async storage => storage.saveCuratorState(record))
  }

  /** Atomic read-modify-write the curator-state record (S5.5): `task` returns
   * the next record; returning null keeps the current record unchanged (the
   * seam has no delete semantic). */
  transactCuratorState(task: (current: CuratorStateRecord | null) => CuratorStateRecord | null): Promise<void> {
    this.assertDomainWritable()
    return this.run(async storage => storage.transactCuratorState(task))
  }

  listPending(status: PendingStatus = 'pending'): Promise<PendingRecord[]> {
    return this.run(async storage => storage.listPending(status))
  }

  savePending(record: PendingRecord): Promise<void> {
    this.assertDomainWritable()
    return this.run(async storage => storage.savePending(record))
  }

  tryResolvePending(id: string, status: 'approved' | 'rejected', expectedClaimId?: string) {
    this.assertDomainWritable()
    return this.run(async storage => storage.tryResolvePending(id, status, expectedClaimId))
  }

  claimPending(id: string, claimId: string) {
    this.assertDomainWritable()
    return this.run(async storage => storage.claimPending(id, claimId))
  }

  releasePendingClaim(id: string, claimId: string) {
    this.assertDomainWritable()
    return this.run(async storage => storage.releasePendingClaim(id, claimId))
  }
}

export default EvolutionState
