export interface EngineCfg {
  [key: string]: unknown
}
export interface RetrievalCredentials {
  embedding?: string
  ranker?: string
}
export interface ScreenInput {
  corpusDir: string
  outDir: string
  cfg?: EngineCfg
  credentials?: RetrievalCredentials
  signal?: AbortSignal
  onProgress?: (p: { stage: string; done?: number; total?: number }) => void
  runner?: (prompt: string, cfg?: Record<string, unknown>) => Promise<string>
  onUsage?: (u: unknown) => void
}
export interface EngineReport {
  reportDoc: Record<string, unknown>
  sections: Record<string, unknown>
  degradation: unknown
  strictFail: boolean
  envelope: Record<string, unknown>
}
export type ScreenResult =
  | { ok: true; report: EngineReport }
  | { ok: false; error: { code: string; stage?: string; retryable?: boolean; detail?: string; exitCode?: number; diagnostic?: unknown } }
export declare function runPipeline(input: Record<string, unknown>): Promise<unknown>
export declare function buildScanStages(): unknown[]
export declare function makeConfig(overrides?: Record<string, unknown>): Record<string, unknown>
export declare function runScan(input: Record<string, unknown>): Promise<unknown>
export declare function screen(input: ScreenInput): Promise<ScreenResult>
export declare function reportEnvelope(scan: Record<string, unknown>, corpusDir: string, outDir: string): EngineReport
export declare function toReportPair(p: Record<string, unknown>, runId?: string): Record<string, unknown>
export declare function toCandidateFact(p: Record<string, unknown>): Record<string, unknown>
export declare function pairKeyOf(a: string, b: string): string
export declare function toEngineCandidate(
  p: Record<string, unknown>,
  fallback?: string,
): {
  readonly a: string
  readonly b: string
  readonly score?: number
  readonly arms: readonly unknown[]
  readonly reason?: string
  readonly source: string
  readonly gate?: unknown
}
export declare function selectCandidates(report: Record<string, unknown>): unknown
export declare function selectWithErrors(report: Record<string, unknown>): unknown
