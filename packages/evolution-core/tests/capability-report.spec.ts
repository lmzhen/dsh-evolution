// @tier ci-only
import { describe, expect, it } from 'vitest'
import { CAPABILITY_SERVICES, buildCapabilityReport } from '../src/capability-report.ts'

describe('C3 capability report', () => {
  it('probes every generated service exactly once', () => {
    const seen: string[] = []
    buildCapabilityReport({ has: name => { seen.push(name); return false } })
    expect(seen).toEqual(CAPABILITY_SERVICES.map(row => row.service))
    expect(new Set(seen).size).toBe(seen.length)
  })

  it('classifies required absence as missing and optional absence as degraded', () => {
    const report = buildCapabilityReport({ has: () => false })
    const required = new Set(CAPABILITY_SERVICES.filter(row => row.required).map(row => row.service))
    for (const edge of report.missing) expect(required.has(edge.service)).toBe(true)
    for (const edge of report.degraded) expect(required.has(edge.service)).toBe(false)
    expect(report.missing.map(edge => edge.service)).not.toContain('pluginInventory')
    expect(report.degraded.map(edge => edge.service)).toContain('pluginInventory')
  })

  it('reports a security warning when the approval capability is absent', () => {
    const report = buildCapabilityReport({ has: () => false })
    expect(report.warnings.some(warning => warning.code === 'security-fail-open' && warning.service === 'approval')).toBe(true)
  })

  it('carries event edges and graph-derived dead facts', () => {
    const report = buildCapabilityReport({ has: () => true })
    expect(report.eventEdges.length).toBeGreaterThan(0)
    expect(report.eventEdges.some(edge => edge.direction === 'consume' && edge.mode === 'waterfall')).toBe(true)
    expect(report.eventEdges.some(edge => edge.direction === 'emit' && edge.event === 'evolution/review-completed')).toBe(true)
    expect(report.deadEvents).toEqual([])
    expect(report.deadProvides.map(row => row.service)).toContain('evolutionProjections')
    expect(report.deadSeats).toEqual([])
  })

  it('keeps present providers with a degraded reason', () => {
    const report = buildCapabilityReport({ has: () => true, degraded: name => name === 'evolutionProjections' ? 'registry unreadable' : undefined })
    const edge = report.degraded.find(entry => entry.service === 'evolutionProjections')
    expect(edge?.status).toBe('degraded')
    expect(edge?.reason).toBe('registry unreadable')
    expect(report.observed.available).not.toContain('evolutionProjections')
  })
})
