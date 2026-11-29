/** Read-only import of legacy merge runs/reports into the new merge domain. */

import type { FsPort } from '../kernel/index.ts'
import type { MergeRunKind, MergeRunRecord, MergeRunState, MergeStage, MergeTotals, MergeService } from '../domains/merge/index.ts'

export interface LegacyMergeImportReport {
  readonly imported: readonly string[]
  readonly skipped: readonly string[]
  readonly failed: readonly { readonly id: string; readonly reason: string }[]
}

interface LegacyRun {
  readonly id?: unknown
  readonly kind?: unknown
  readonly state?: unknown
  readonly command?: unknown
  readonly stage?: unknown
  readonly startedAt?: unknown
  readonly endedAt?: unknown
  readonly progress?: unknown
  readonly stopReason?: unknown
}

const STAGES = new Set<MergeStage>(['screening', 'decide', 'author', 'staging', 'verify', 'commit'])

function iso(value: unknown, fallback: number): string {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString()
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString()
  return new Date(fallback).toISOString()
}

function stageOf(value: unknown): MergeStage {
  return typeof value === 'string' && STAGES.has(value as MergeStage) ? value as MergeStage : 'screening'
}

function kindOf(run: LegacyRun): MergeRunKind {
  if (run.command === 'pair') return 'pair'
  if (run.command === 'resume') return 'resume'
  return 'scan'
}

function stateOf(run: LegacyRun): { state: MergeRunState; stopReason?: string } {
  if (run.state === 'succeeded' || run.state === 'failed' || run.state === 'cancelled') return { state: run.state }
  return { state: 'failed', stopReason: typeof run.stopReason === 'string' ? run.stopReason : 'legacy run was not terminal' }
}

function totalsOf(report: unknown): MergeTotals | undefined {
  if (typeof report !== 'object' || report === null || Array.isArray(report)) return undefined
  const totals = (report as { totals?: unknown }).totals
  if (typeof totals !== 'object' || totals === null || Array.isArray(totals)) return undefined
  const value = totals as Record<string, unknown>
  const merged = value.merged
  const kept = value.kept
  const pending = value.pending
  const failed = value.failed
  if ([merged, kept, pending, failed].some(n => !Number.isSafeInteger(n) || (n as number) < 0)) return undefined
  return { merged: merged as number, kept: kept as number, pending: pending as number, failed: failed as number }
}

async function readJson(fs: FsPort, path: string): Promise<unknown> {
  const text = await fs.readText(path)
  if (text === undefined) return undefined
  return JSON.parse(text) as unknown
}

/**
 * Import `<legacyRoot>/evolution/runs.json` and matching merge reports.
 * Missing report files import the run without a body; malformed runs are reported.
 */
export async function importLegacyMerge(
  merge: MergeService,
  fs: FsPort,
  legacyRoot: string,
): Promise<LegacyMergeImportReport> {
  const root = legacyRoot.replace(/[\\/]+$/, '')
  const imported: string[] = []
  const skipped: string[] = []
  const failed: Array<{ id: string; reason: string }> = []

  let document: unknown
  try {
    document = await readJson(fs, `${root}/evolution/runs.json`)
  } catch (error) {
    return { imported, skipped, failed: [{ id: '<runs.json>', reason: error instanceof Error ? error.message : String(error) }] }
  }
  if (document === undefined) return { imported, skipped, failed }
  const runs = typeof document === 'object' && document !== null && Array.isArray((document as { runs?: unknown }).runs)
    ? (document as { runs: LegacyRun[] }).runs
    : undefined
  if (runs === undefined) return { imported, skipped, failed: [{ id: '<runs.json>', reason: 'runs array is missing' }] }

  const existing = new Set((await merge.list()).map(run => run.id))
  for (const run of runs) {
    if (typeof run.id !== 'string' || run.id.length === 0) {
      failed.push({ id: '<unknown>', reason: 'run id is missing' })
      continue
    }
    if (existing.has(run.id)) {
      skipped.push(run.id)
      continue
    }
    try {
      const startedAt = iso(run.startedAt, 0)
      const endedAt = run.endedAt === undefined ? undefined : iso(run.endedAt, Date.now())
      const terminal = stateOf(run)
      const reportPath = `${root}/evolution/reports/merge-${run.id}.json`
      let report: unknown
      try {
        report = await readJson(fs, reportPath)
      } catch {
        report = undefined
      }
      const progress = typeof run.progress === 'object' && run.progress !== null
        && Number.isSafeInteger((run.progress as { done?: unknown }).done)
        && Number.isSafeInteger((run.progress as { total?: unknown }).total)
        ? {
          done: (run.progress as { done: number }).done,
          total: (run.progress as { total: number }).total,
        }
        : { done: 0, total: 0 }
      const totals = report === undefined ? undefined : totalsOf(report) ?? { merged: 0, kept: 0, pending: 0, failed: 0 }
      const record = await merge.importRun({
        id: run.id,
        kind: kindOf(run),
        ...terminal,
        stage: stageOf(run.stage),
        progress,
        startedAt,
        ...(endedAt === undefined ? {} : { endedAt }),
        ...(totals === undefined ? {} : { totals }),
        ...(report === undefined ? {} : { body: report }),
      }, { opId: `legacy:merge-run:${run.id}` }) satisfies MergeRunRecord
      imported.push(record.id)
    } catch (error) {
      failed.push({ id: run.id, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { imported, skipped, failed }
}
