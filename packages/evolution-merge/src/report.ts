/**
 * Merge run report: the JSON report is the ONE durable machine artifact.
 *
 * SYS-G8-RECEIPTS (P1-12): the per-run Markdown digest was a SECOND derived view
 * of the same report with no production reader (only a test read it), so it was
 * stopped: one fact, one durable owner. Reports are written before
 * registry.settle, so a settled run's resultRef is readable. readMergeReport
 * uses the three-state probe: absent is not "no pairs", unknown is not empty.
 */
import { join } from 'node:path'
import {
  isPresent,
  probePresent,
  probeText,
  probeUnknown,
  type EvolutionIoLike,
  type Probe,
} from '@deepseek-ai/dsh-evolution-core'
import type { MergeReport, MergeReportPair } from './contracts.ts'

export function mergeReportPath(home: string, runId: string): string {
  return join(home, 'reports', 'merge-' + runId + '.json')
}

function isReport(value: unknown): value is MergeReport {
  if (typeof value !== 'object' || value === null) return false
  const report = value as Partial<MergeReport>
  return report.schemaVersion === 2
    && report.kind === 'merge'
    && typeof report.runId === 'string'
    && typeof report.command === 'string'
    && typeof report.startedAt === 'number'
    && typeof report.endedAt === 'number'
    && Array.isArray(report.pairs)
    && typeof report.totals === 'object'
    && Array.isArray(report.notes)
}

/** Write the ONE durable report artifact and return its path (the registry resultRef). */
export async function writeMergeReport(io: EvolutionIoLike, home: string, report: MergeReport): Promise<string> {
  const path = mergeReportPath(home, report.runId)
  await io.writeText(path, JSON.stringify(report, null, 2) + '\n')
  return path
}

export async function readMergeReport(io: EvolutionIoLike, home: string, runId: string): Promise<Probe<MergeReport>> {
  const probe = await probeText(io, mergeReportPath(home, runId))
  if (!isPresent(probe)) return probe
  try {
    const parsed: unknown = JSON.parse(probe.value)
    return isReport(parsed) ? probePresent(parsed) : probeUnknown('merge report has an unexpected shape')
  } catch (error) {
    return probeUnknown('merge report is not JSON: ' + (error instanceof Error ? error.message : String(error)))
  }
}

/** Pairs this run actually merged (for merge undo / reports). */
export async function committedPairs(io: EvolutionIoLike, home: string, runId: string): Promise<readonly MergeReportPair[]> {
  const probe = await readMergeReport(io, home, runId)
  return isPresent(probe) ? probe.value.pairs.filter(pair => pair.outcome === 'merged') : []
}
