/** One whitelist snapshot authority: parse config once, derive state/enable/failure/view. */
import { normalizeRoute, routeKey, type ModelRoute } from '../../shared/model-whitelist.ts'
import type { WhitelistEnable, WhitelistView } from '../../shared/contract.ts'

export interface WhitelistReader { get(key: string): unknown; isReviewActive(): boolean }
export interface WhitelistSnapshot {
  readonly state: 'off' | 'on' | 'on-empty' | 'on-invalid'
  readonly models: readonly ModelRoute[]
  readonly count: number
  readonly invalidCount: number
  readonly readError: boolean
  readonly rawMode: unknown
  readonly modeOn: boolean | null
}
export type WhitelistFailure = 'read-error' | 'review-settings-error' | 'config-invalid'

const OFF: WhitelistSnapshot = { state: 'off', models: [], count: 0, invalidCount: 0, readError: false, rawMode: undefined, modeOn: false }

function parseList(raw: unknown): { models: ModelRoute[]; invalidCount: number } {
  if (raw === undefined) return { models: [], invalidCount: 0 }
  if (!Array.isArray(raw)) return { models: [], invalidCount: 1 }
  const models: ModelRoute[] = []
  const seen = new Set<string>()
  let invalidCount = 0
  for (const item of raw) {
    const route = normalizeRoute(item)
    if (route === undefined) { invalidCount += 1; continue }
    const key = routeKey(route)
    if (seen.has(key)) continue
    seen.add(key); models.push(route)
  }
  return { models, invalidCount }
}

export function readWhitelist(reader: WhitelistReader): WhitelistSnapshot {
  let active = false
  try { active = reader.isReviewActive() === true } catch { active = false }
  if (!active) return OFF
  let rawMode: unknown; let rawList: unknown
  try {
    rawMode = reader.get('review.modelWhitelistMode')
    rawList = reader.get('review.modelWhitelist')
  } catch {
    return { state: 'on-invalid', models: [], count: 0, invalidCount: 1, readError: true, rawMode: undefined, modeOn: null }
  }
  const parsed = parseList(rawList)
  if (rawMode === false || rawMode === undefined) return { state: 'off', models: parsed.models, count: parsed.models.length, invalidCount: parsed.invalidCount, readError: false, rawMode, modeOn: false }
  if (rawMode !== true) return { state: 'on-invalid', models: parsed.models, count: parsed.models.length, invalidCount: Math.max(1, parsed.invalidCount), readError: false, rawMode, modeOn: null }
  if (parsed.invalidCount > 0) return { state: 'on-invalid', models: parsed.models, count: parsed.models.length, invalidCount: parsed.invalidCount, readError: false, rawMode, modeOn: true }
  if (parsed.models.length === 0) return { state: 'on-empty', models: [], count: 0, invalidCount: 0, readError: false, rawMode, modeOn: true }
  return { state: 'on', models: parsed.models, count: parsed.models.length, invalidCount: 0, readError: false, rawMode, modeOn: true }
}

export function evaluateEnable(snapshot: WhitelistSnapshot): WhitelistEnable {
  if (snapshot.readError) return { ok: false, reason: 'read-error' }
  if (snapshot.state === 'on-invalid' || snapshot.invalidCount > 0) return { ok: false, reason: 'invalid' }
  if (snapshot.count === 0) return { ok: false, reason: 'empty' }
  return { ok: true }
}

export function whitelistFailureReason(snapshot: WhitelistSnapshot, settingsError?: boolean): WhitelistFailure {
  if (snapshot.readError) return 'read-error'
  if (settingsError === true) return 'review-settings-error'
  return 'config-invalid'
}

export function whitelistView(snapshot: WhitelistSnapshot, reviewMode: 'aux' | 'inject' | null, degraded?: boolean): WhitelistView {
  return {
    state: snapshot.state, count: snapshot.count, invalidCount: snapshot.invalidCount, models: snapshot.models,
    reviewMode: reviewMode ?? null, readError: snapshot.readError, enable: evaluateEnable(snapshot), modeOn: snapshot.modeOn,
    ...(degraded === true ? { degraded: true } : {}),
    ...(snapshot.state === 'on-invalid' ? { invalidCount: Math.max(1, snapshot.invalidCount) } : {}),
  }
}

/** Resolve a route string `provider/model` back to a ModelRoute when both parts are non-empty. */
export function routeFromString(value: string | undefined): ModelRoute | undefined {
  if (typeof value !== 'string') return undefined
  const index = value.indexOf('/')
  if (index <= 0 || index === value.length - 1) return undefined
  return normalizeRoute({ provider: value.slice(0, index), model: value.slice(index + 1) })
}
