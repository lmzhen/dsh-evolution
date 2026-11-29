/** Read-only import of legacy merge runs/reports into the new merge domain. */

import { randomUUID } from 'node:crypto'

import type { FsPort } from '../kernel/index.ts'
import type { MergeQueueState, MergeRunKind, MergeRunRecord, MergeRunState, MergeStage, MergeTotals, MergeService } from '../domains/merge/index.ts'

export interface LegacyMergeImportReport {
  readonly imported: readonly string[]
  readonly skipped: readonly string[]
  readonly failed: readonly { readonly id: string; readonly reason: string }[]
}

export interface LegacyMergeQueueReport {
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

function safeLegacyId(id: string): boolean {
  return id !== '.' && id !== '..' && /^[A-Za-z0-9._-]+$/.test(id)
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
  const nonce = randomUUID()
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
    if (run === null || typeof run !== 'object') {
      failed.push({ id: '<unknown>', reason: 'run is not an object' })
      continue
    }
    if (typeof run.id !== 'string' || run.id.length === 0) {
      failed.push({ id: '<unknown>', reason: 'run id is missing' })
      continue
    }
    if (!safeLegacyId(run.id)) {
      failed.push({ id: run.id, reason: 'run id is not path-safe' })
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
      let reportProblem: string | undefined
      try {
        report = await readJson(fs, reportPath)
      } catch {
        report = undefined
        reportProblem = 'report is not valid JSON'
      }
      if (typeof report === 'object' && report !== null && !Array.isArray(report)) {
        const reportRunId = (report as { runId?: unknown }).runId
        if (typeof reportRunId === 'string' && reportRunId !== run.id) {
          report = undefined
          reportProblem = 'report runId does not match the run'
        }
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
      }, { opId: `legacy:merge-run:${run.id}:${nonce}` }) satisfies MergeRunRecord
      imported.push(record.id)
      if (reportProblem !== undefined) failed.push({ id: run.id, reason: reportProblem })
    } catch (error) {
      failed.push({ id: run.id, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { imported, skipped, failed }
}

function queueStateOf(row: { readonly state?: unknown; readonly decision?: unknown; readonly failure?: unknown }): MergeQueueState {
  if (row.failure !== undefined) return 'failed'
  if (row.state === 'skipped') return 'keep'
  if (row.state === 'fuse' || row.state === 'verify') {
    const decision = row.decision
    if (typeof decision === 'object' && decision !== null && (decision as { shouldMerge?: unknown }).shouldMerge === true) return 'merge'
    if (typeof decision === 'object' && decision !== null && (decision as { shouldMerge?: unknown }).shouldMerge === false) return 'keep'
  }
  return 'pending'
}

/** Import legacy merge-state rows as queue entries; existing ids are skipped. */
export async function importLegacyMergeQueue(
  merge: MergeService,
  fs: FsPort,
  legacyRoot: string,
): Promise<LegacyMergeQueueReport> {
  const root = legacyRoot.replace(/[\\/]+$/, '')
  const nonce = randomUUID()
  const imported: string[] = []
  const skipped: string[] = []
  const failed: Array<{ id: string; reason: string }> = []
  let document: unknown
  try {
    document = await readJson(fs, `${root}/evolution/merge/merge-state.json`)
  } catch (error) {
    return { imported, skipped, failed: [{ id: '<merge-state.json>', reason: error instanceof Error ? error.message : String(error) }] }
  }
  if (document === undefined) return { imported, skipped, failed }
  const rows = typeof document === 'object' && document !== null && Array.isArray((document as { rows?: unknown }).rows)
    ? (document as { rows: Array<Record<string, unknown>> }).rows
    : undefined
  if (rows === undefined) return { imported, skipped, failed: [{ id: '<merge-state.json>', reason: 'rows array is missing' }] }

  const existing = new Set((await merge.queue()).map(entry => entry.id))
  for (const row of rows) {
    if (row === null || typeof row !== 'object') {
      failed.push({ id: '<unknown>', reason: 'queue row is not an object' })
      continue
    }
    if (typeof row.id !== 'string' || row.id.length === 0) {
      failed.push({ id: '<unknown>', reason: 'queue row id is missing' })
      continue
    }
    if (existing.has(row.id)) {
      skipped.push(row.id)
      continue
    }
    if (typeof row.a !== 'string' || typeof row.b !== 'string' || typeof row.pairKey !== 'string') {
      failed.push({ id: row.id, reason: 'queue row names/pairKey are missing' })
      continue
    }
    try {
      const failure = typeof row.failure === 'object' && row.failure !== null
        ? (row.failure as { message?: unknown }).message
        : undefined
      const updatedAt = iso(row.updatedAt, Date.now())
      const record = await merge.importQueueEntry({
        id: row.id,
        pairKey: row.pairKey,
        names: [row.a, row.b],
        state: queueStateOf(row),
        attempts: Number.isSafeInteger(row.attempts) && (row.attempts as number) >= 0 ? row.attempts as number : 0,
        updatedAt,
        ...(typeof failure === 'string' ? { lastError: failure } : {}),
      }, { opId: `legacy:merge-queue:${row.id}:${nonce}` })
      imported.push(record.id)
    } catch (error) {
      failed.push({ id: row.id, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return { imported, skipped, failed }
}
