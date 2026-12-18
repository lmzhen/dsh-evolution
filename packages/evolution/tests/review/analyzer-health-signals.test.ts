import assert from 'node:assert/strict'
import test from 'node:test'
import { findingsOf, type AnalyzerReport } from '../../src/domain/review/analyzers.ts'

function reportWith(overrides: Partial<AnalyzerReport['health']>): AnalyzerReport {
  return {
    generatedAt: 1,
    rev: 1,
    switches: { threat: false, feedback: false, quality: false, citations: false, health: true, learningGraph: false, replay: false, activity: false } as AnalyzerReport['switches'],
    threat: { enabled: false, findings: [], scanned: 0, unreadable: [] },
    feedback: { enabled: false, rows: [], warned: [] },
    quality: { enabled: false, scores: [], warned: [], unreadable: [], usageObserved: false },
    citations: { enabled: false, findings: [], incomplete: [] },
    health: { enabled: true, scan: null, verdicts: {}, unreadable: [], warned: [], warnUnknown: [], library: [], signals: [], ...overrides },
    learningGraph: { enabled: false, nodes: null, edges: null, unreadable: [] },
    replay: { enabled: false, activityEnabled: false },
    activity: { enabled: false },
  }
}

test('review findings expose over skill-level health signals except citation_resolution (S3-01)', () => {
  const report = reportWith({
    signals: [
      { skillId: 'alpha', id: 'narrow_name', verdict: 'over', value: 'x' },
      { skillId: 'alpha', id: 'usage_observed', verdict: 'pass', value: 'ok' },
      { skillId: 'alpha', id: 'citation_resolution', verdict: 'over', value: 'dangling=1' },
      { skillId: 'beta', id: 'quality_low', verdict: 'over', value: '0.20' },
    ],
  })
  const findings = findingsOf(report)
  assert.deepEqual(findings.map((finding) => [finding.code, finding.skillId]), [
    ['health.signal.narrow_name', 'alpha'],
    ['health.signal.quality_low', 'beta'],
  ])
})
