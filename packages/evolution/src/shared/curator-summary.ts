/** Shared curator summary/LLM report shapes (local structural input; never imports domain). */
export interface CuratorSummaryLike { readonly dryRun?: boolean; readonly staleCandidates: readonly unknown[]; readonly archived: readonly unknown[]; readonly pending: readonly unknown[]; readonly consolidated: readonly unknown[]; readonly failed: readonly unknown[] }
export interface CuratorLlmReport { readonly enabled: boolean; readonly status: 'off' | 'ran' | 'unavailable' | 'skipped'; readonly code?: string; readonly warnings?: string[]; readonly message?: string; readonly op?: 'nominate' | 'condense'; readonly reason?: string; readonly route?: string }
/** Legacy persisted `lastSummary` machine string; keep the exact `run:`/`dry-run:` format for old state. */
export function summaryOf(report: CuratorSummaryLike): string {
  return `${report.dryRun === true ? 'dry-run' : 'run'}: stale:${report.staleCandidates.length} archived:${report.archived.length} pending:${report.pending.length} consolidated:${report.consolidated.length} failed:${report.failed.length}`
}
export function countsOfSummary(summary: string | null | undefined): { stale: number; archived: number; pending: number; consolidated: number; failed: number } | null {
  if (typeof summary !== 'string' || !/^(?:run|dry-run):/.test(summary)) return null
  const num = (name: string): number => Number(new RegExp(name + ':([0-9]+)').exec(summary)?.[1] ?? 0)
  return { stale: num('stale'), archived: num('archived'), pending: num('pending'), consolidated: num('consolidated'), failed: num('failed') }
}
export function curatorSummaryText(report: CuratorSummaryLike): string {
  return `过期 ${report.staleCandidates.length} 个、归档 ${report.archived.length} 个、待批 ${report.pending.length} 个、合并 ${report.consolidated.length} 个、失败 ${report.failed.length} 个`
}
export const isLlmReport = (value: unknown): value is CuratorLlmReport => typeof value === 'object' && value !== null && !Array.isArray(value)
