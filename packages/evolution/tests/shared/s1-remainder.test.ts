import assert from 'node:assert/strict'
import test from 'node:test'
import { planReferenceRewrite } from '../../src/diagnosis/reference-citations.ts'
import { applyReferenceRewrite, rewriteCitationsToFile } from '../../src/domain/skills/reference-rewrite.ts'
import { reachabilityReport } from '../../src/domain/ops/reachability.ts'

test('S1 reference rewrite replaces only citation spans and preserves equal-raw URLs', () => {
  const content = 'See [guide](references/guide.md) and mirror https://example.test/references/guide.md for more.\n'
  const plan = planReferenceRewrite({
    content, files: ['references/guide.md'], moves: [{ from: 'references/guide.md', to: 'references/new.md' }], targetFiles: ['references/new.md'],
  })
  const rewritten = applyReferenceRewrite(content, plan.edits)
  assert.equal(rewritten, 'See [guide](references/new.md) and mirror https://example.test/references/guide.md for more.\n')
  assert.equal(rewriteCitationsToFile(content, 'references/details.md'), 'See [guide](guide.md) and mirror https://example.test/references/guide.md for more.\n')
  assert.equal(rewriteCitationsToFile('See references/proxy.md and references/proxy.md.\r\n', 'references/details.md'), 'See proxy.md and proxy.md.\r\n')
})

test('WP8 P2-12 reachability scans all 600 report artifacts beyond the old 500-row cap', () => {
  const runs = Array.from({ length: 500 }, (_, i) => ({ runId: `run-${i}`, result: { reportId: `art-${i}` } }))
  const artifacts = Array.from({ length: 600 }, (_, i) => ({ id: `art-${i}`, kind: 'review.report', contentHash: 'h' }))
  const reader = {
    revision: () => 3,
    listRuns: ({ limit }: { limit?: number } = {}) => runs.slice(0, limit ?? runs.length),
    listProposals: () => [],
    listEvents: () => [],
    listPaths: () => [],
    listTx: () => [],
    listTxOps: () => [],
    listArtifacts: ({ kind, limit }: { kind?: string; limit?: number } = {}) => artifacts.filter((artifact) => kind === undefined || artifact.kind === kind).slice(0, limit ?? artifacts.length),
    getContent: () => ({ text: '' }),
  }
  const report = reachabilityReport(reader as never, { now: 1 })
  const reports = report.readings.find((reading) => reading.domain === 'reports.artifacts')
  assert.ok(reports !== undefined)
  assert.equal(reports.unmeasured, undefined)
  assert.equal(reports.total, 600)
  assert.equal(reports.reachable, 500)
  assert.equal(reports.unreachable, 100)
  assert.equal(report.allMeasured, true)
})
