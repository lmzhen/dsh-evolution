// @tier pre-tag
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import {
  committedPairs,
  mergeReportPath,
  readMergeReport,
  writeMergeReport,
  type MergeReport,
} from '../src/index.ts'

const AT = 1761000000000

function fixture(runId: string): MergeReport {
  return {
    schemaVersion: 2,
    runId,
    kind: 'merge',
    command: 'scan',
    startedAt: AT,
    endedAt: AT + 1000,
    stopReason: 'completed',
    approval: { platformWrite: true, mergeApproval: false },
    scope: { candidatePairs: 2, queueBefore: { verify: 0, pending: 0, fuse: 2, skipped: 0 } },
    pairs: [
      {
        id: 'mr_a', pairKey: 'a\u0000b', a: 'a', b: 'b', queue: 'fuse', outcome: 'merged',
        archived: ['b'], unitId: 'u-1', target: { requested: 'a', actual: 'a', created: false },
      },
      { id: 'mr_c', pairKey: 'c\u0000d', a: 'c', b: 'd', queue: 'verify', outcome: 'failed', archived: [] },
    ],
    totals: { merged: 1, kept: 0, pending: 0, failed: 1 },
    notes: ['one note'],
  }
}

it('SYS-G8-RECEIPTS: the report JSON is the ONE durable artifact — no derived .md view is written', async () => {
  // DCR-26 / P1-12: writeMergeReport wrote the JSON report AND a Markdown
  // digest of the same report; the .md had no production reader. The write
  // count is the observable: one report artifact per run.
  const home = await tempRoot('dsh-merge-report-one-artifact-')
  const io = nodeEvolutionIo()
  let writes = 0
  const counted = {
    ...io,
    async writeText(path: string, text: string) {
      writes += 1
      return await io.writeText(path, text)
    },
  }
  const path = await writeMergeReport(counted as never, home, fixture('run-1'))
  expect(path).toBe(mergeReportPath(home, 'run-1'))
  expect(writes).toBe(1)
  expect(await io.readText(join(home, 'reports', 'merge-run-1.md'))).toBeNull()
})

it('reads back the same report it wrote', async () => {
  const home = await tempRoot('dsh-merge-report-')
  const io = nodeEvolutionIo()
  const report = fixture('run-1')
  const path = await writeMergeReport(io, home, report)
  expect(path).toBe(mergeReportPath(home, 'run-1'))
  const loaded = await readMergeReport(io, home, 'run-1')
  expect(loaded).toMatchObject({ kind: 'present', value: report })
})

it('distinguishes absent, malformed and committed pairs', async () => {
  const home = await tempRoot('dsh-merge-report-probe-')
  const io = nodeEvolutionIo()
  expect(await readMergeReport(io, home, 'missing')).toEqual({ kind: 'absent' })
  await io.writeText(mergeReportPath(home, 'bad'), '{not json')
  expect((await readMergeReport(io, home, 'bad')).kind).toBe('unknown')
  await writeMergeReport(io, home, fixture('run-2'))
  expect((await committedPairs(io, home, 'run-2')).map(pair => pair.id)).toEqual(['mr_a'])
  expect(await committedPairs(io, home, 'missing')).toEqual([])
})
