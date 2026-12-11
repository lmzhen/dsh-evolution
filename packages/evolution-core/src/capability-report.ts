/**
 * C3 CapabilityReport: the single capability DTO every diagnostic surface renders.
 *
 * The service rows are generated from the probe table + C1 graph. The builder probes
 * every key at most once and classifies it into platform/family, required/optional,
 * present/missing/degraded. Doctor CLI, doctor GUI diagnostics and installer acceptance
 * consume this object; they do not keep a second service list.
 */
import { CAPABILITY_GRAPH_VERSION, CAPABILITY_SERVICES, type CapabilityServiceRow } from './capability-services.generated.ts'
import {
  CAPABILITY_DEAD_EVENTS,
  CAPABILITY_DEAD_PROVIDES,
  CAPABILITY_DEAD_SEATS,
  CAPABILITY_EVENT_EDGES,
  type CapabilityDeadProvide,
  type CapabilityDeadSeat,
  type CapabilityEventEdge,
} from './capability-report.generated.ts'
export { CAPABILITY_GRAPH_VERSION, CAPABILITY_SERVICES } from './capability-services.generated.ts'
export type { CapabilityDeadProvide, CapabilityDeadSeat, CapabilityEventEdge } from './capability-report.generated.ts'

export type CapabilityStatus = 'present' | 'missing' | 'degraded'

export interface CapabilityEdge extends CapabilityServiceRow {
  readonly status: CapabilityStatus
  readonly reason?: string
}

export interface CapabilityWarning {
  readonly code: 'security-fail-open' | 'missing-required' | 'degraded-optional'
  readonly service: string
  readonly detail: string
}

export interface CapabilityReport {
  readonly graphVersion: string
  readonly observed: {
    readonly available: readonly string[]
    readonly missing: readonly string[]
    readonly degraded: readonly string[]
  }
  readonly platform: readonly CapabilityEdge[]
  readonly family: readonly CapabilityEdge[]
  readonly missing: readonly CapabilityEdge[]
  readonly degraded: readonly CapabilityEdge[]
  readonly deadProvides: readonly CapabilityDeadProvide[]
  readonly deadSeats: readonly CapabilityDeadSeat[]
  readonly eventEdges: readonly CapabilityEventEdge[]
  readonly deadEvents: readonly CapabilityEventEdge[]
  readonly warnings: readonly CapabilityWarning[]
}

/** Security-relevant optional services: absence must be visible, never a silent fail-open. */
const SECURITY_SERVICES = new Set(['approval', 'evolutionApproval', 'evolutionMutationAuthority', 'evolutionPolicy'])

export function buildCapabilityReport(input: {
  readonly has: (name: string) => boolean
  readonly degraded?: (name: string) => string | undefined
}): CapabilityReport {
  const edges: CapabilityEdge[] = CAPABILITY_SERVICES.map(row => {
    const present = input.has(row.service)
    if (present) {
      const reason = input.degraded?.(row.service)
      return reason === undefined ? { ...row, status: 'present' as const } : { ...row, status: 'degraded' as const, reason }
    }
    return { ...row, status: row.required ? 'missing' as const : 'degraded' as const, reason: row.required ? 'required provider is not mounted' : 'optional provider is not mounted' }
  })
  const platform = edges.filter(edge => edge.kind === 'platform')
  const family = edges.filter(edge => edge.kind === 'family')
  const missing = edges.filter(edge => edge.status === 'missing')
  const degraded = edges.filter(edge => edge.status === 'degraded')
  const warnings: CapabilityWarning[] = []
  for (const edge of missing) warnings.push({ code: 'missing-required', service: edge.service, detail: edge.reason ?? 'missing' })
  for (const edge of degraded) {
    if (SECURITY_SERVICES.has(edge.service)) warnings.push({ code: 'security-fail-open', service: edge.service, detail: 'security capability is degraded; protection/serialization/staging may be unavailable' })
    else warnings.push({ code: 'degraded-optional', service: edge.service, detail: edge.reason ?? 'degraded' })
  }
  return {
    graphVersion: CAPABILITY_GRAPH_VERSION,
    observed: {
      available: edges.filter(edge => edge.status === 'present').map(edge => edge.service),
      missing: missing.map(edge => edge.service),
      degraded: degraded.map(edge => edge.service),
    },
    platform,
    family,
    missing,
    degraded,
    deadProvides: CAPABILITY_DEAD_PROVIDES,
    deadSeats: CAPABILITY_DEAD_SEATS,
    eventEdges: CAPABILITY_EVENT_EDGES,
    deadEvents: CAPABILITY_DEAD_EVENTS,
    warnings,
  }
}
