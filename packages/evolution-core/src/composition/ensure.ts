// The restricted-preset lifecycle: one registration PER (parent, allow), all
// owned by an activation lease. The old single readyKey was the C4-01 race:
// replacing it before the previously returned preset id was used made a starter
// run under the next caller's allow. Registrations now coexist; each start keeps
// its exact preset id.
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { presetsPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import { normalizeAllow } from './preset-ids.ts'
import { restrictedPresetId } from './preset-ids.ts'
import {
  composeRestrictedPresetDefinition,
  type RestrictedPresetRequest,
  type RestrictedPresetState,
} from './restricted-preset.ts'

export type RestrictedPresetLease = RestrictedPresetState & {
  /** Release this acquisition. Idempotent; the registration is owned by the
   * slot and released by dispose or by the fiber effect. */
  release(): Promise<void>
}

interface Registration {
  readonly key: string
  readonly state: Extract<RestrictedPresetState, { kind: 'ready' }>
  readonly release: () => Promise<void>
}

interface RestrictedSlot {
  readonly namespace: string
  readonly registrations: Map<string, Registration>
  readonly inflight: Map<string, Promise<Registration | RestrictedPresetState>>
  lastState?: RestrictedPresetState | undefined
  effectInstalled?: boolean | undefined
}

const SLOTS = new WeakMap<Context, Map<string, RestrictedSlot>>()

function slotFor(ctx: Context, kind: RestrictedPresetRequest['kind']): RestrictedSlot {
  let byKind = SLOTS.get(ctx)
  if (byKind === undefined) { byKind = new Map(); SLOTS.set(ctx, byKind) }
  let slot = byKind.get(kind)
  if (slot === undefined) {
    slot = { namespace: randomUUID(), registrations: new Map(), inflight: new Map() }
    byKind.set(kind, slot)
  }
  return slot
}

function installReleaseEffect(ctx: Context, slot: RestrictedSlot): void {
  if (slot.effectInstalled === true) return
  slot.effectInstalled = true
  ctx.effect(() => () => { void disposeSlot(slot) }, 'evolution-restricted-preset')
}

function leaseOf(reg: Registration): RestrictedPresetLease {
  let released = false
  return {
    ...reg.state,
    async release() {
      if (released) return
      released = true
    },
  }
}

function failedLease(state: RestrictedPresetState): RestrictedPresetLease {
  return {
    kind: 'failed',
    code: 'E-324',
    reason: state.kind === 'failed' ? state.reason : 'restricted preset activation failed',
    async release() {},
  }
}

function isRegistration(value: Registration | RestrictedPresetState): value is Registration {
  return 'key' in value
}

async function disposeSlot(slot: RestrictedSlot): Promise<void> {
  const releases = [...slot.registrations.values()].map(reg => reg.release())
  slot.registrations.clear()
  slot.inflight.clear()
  slot.lastState = undefined
  await Promise.allSettled(releases)
}

export interface EnsureRestrictedPresetArgs extends RestrictedPresetRequest {}

export async function ensureRestrictedPreset(ctx: Context, req: EnsureRestrictedPresetArgs): Promise<RestrictedPresetLease> {
  const allow = normalizeAllow(req.allow)
  const key = req.parentPresetId + '\n' + allow.join('\n')
  const slot = slotFor(ctx, req.kind)
  const existing = slot.registrations.get(key)
  if (existing !== undefined) return leaseOf(existing)

  let pending = slot.inflight.get(key)
  if (pending === undefined) {
    pending = (async (): Promise<Registration | RestrictedPresetState> => {
      if (allow.length === 0) return { kind: 'failed', code: 'E-324', reason: 'allow set is empty' }
      const registry = presetsPort(ctx)
      if (registry === undefined) return { kind: 'failed', code: 'E-324', reason: 'agentPresets service unavailable or incomplete' }
      try {
        const document = await registry.readDocument(req.parentPresetId)
        const presetId = restrictedPresetId(req.kind, req.parentPresetId, allow, slot.namespace)
        const definition = composeRestrictedPresetDefinition(document, {
          kind: req.kind,
          parentPresetId: req.parentPresetId,
          allow,
          presetId,
        })
        const release = await registry.register(definition)
        const state: Extract<RestrictedPresetState, { kind: 'ready' }> = {
          kind: 'ready',
          presetId,
          parentPresetId: req.parentPresetId,
          allow,
        }
        return { key, state, release }
      } catch (error) {
        return { kind: 'failed', code: 'E-324', reason: error instanceof Error ? error.message : String(error) }
      }
    })()
    slot.inflight.set(key, pending)
    try {
      const result = await pending
      if (isRegistration(result)) {
        slot.registrations.set(key, result)
        slot.lastState = result.state
        installReleaseEffect(ctx, slot)
      } else {
        slot.lastState = result
      }
      return isRegistration(result) ? leaseOf(result) : failedLease(result)
    } finally {
      if (slot.inflight.get(key) === pending) slot.inflight.delete(key)
    }
  }
  const result = await pending
  if (isRegistration(result)) {
    const existingAfter = slot.registrations.get(key)
    if (existingAfter !== undefined) return leaseOf(existingAfter)
    slot.registrations.set(key, result)
    slot.lastState = result.state
    installReleaseEffect(ctx, slot)
    return leaseOf(result)
  }
  return failedLease(result)
}

/** Read-only view of the latest registration for a kind (doctor/readiness). */
export function restrictedPresetState(ctx: Context, kind: RestrictedPresetRequest['kind']): RestrictedPresetState | undefined {
  return SLOTS.get(ctx)?.get(kind)?.lastState
}

/** Release every registration for one kind (HMR/tests); the fiber effect also calls this. */
export async function disposeRestrictedPreset(ctx: Context, kind: RestrictedPresetRequest['kind']): Promise<void> {
  const slot = SLOTS.get(ctx)?.get(kind)
  if (slot !== undefined) await disposeSlot(slot)
}
