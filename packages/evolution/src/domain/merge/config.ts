/**
 * Merge row config reader (14 §C2: `merge.mergeApproval`, `merge.mergeSkippedTtlDays`,
 * `merge.mergeRunTimeoutMinutes`, `merge.mergePairTimeoutMinutes`). Live values only; the row
 * Config schema keeps these as volatile/number fields and domain never caches them.
 */
import type { ConfigPort } from '../policy/ports.ts'

export interface MergeConfig {
  /** `merge.mergeApproval`: true → merge plans are staged as pending Proposals for operator approval. */
  approval: boolean
  /** `merge.mergeSkippedTtlDays`: skipped-pair retention (0 = forever; only used by legacy-compatible views). */
  skippedTtlDays: number
  /** `merge.mergeRunTimeoutMinutes`: scan/authoring run budget cap (0 = no cap). */
  runTimeoutMinutes: number
  /** `merge.mergePairTimeoutMinutes`: pair/authoring budget cap (default 15). */
  pairTimeoutMinutes: number
}

export const MERGE_CONFIG_DEFAULTS: MergeConfig = {
  approval: false,
  skippedTtlDays: 0,
  runTimeoutMinutes: 0,
  pairTimeoutMinutes: 15,
}

function raw(config: ConfigPort | undefined, key: string): unknown {
  if (config === undefined) return undefined
  try {
    return config.get<unknown>(key)
  } catch {
    return undefined
  }
}

function bool(config: ConfigPort | undefined, key: string, fallback: boolean): boolean {
  const value = raw(config, key)
  return typeof value === 'boolean' ? value : fallback
}

function nonNegativeNumber(config: ConfigPort | undefined, key: string, fallback: number): number {
  const value = raw(config, key)
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback
}

/** Read the live merge row config with typed defaults. */
export function readMergeConfig(config: ConfigPort | undefined): MergeConfig {
  return {
    approval: bool(config, 'merge.mergeApproval', MERGE_CONFIG_DEFAULTS.approval),
    skippedTtlDays: nonNegativeNumber(config, 'merge.mergeSkippedTtlDays', MERGE_CONFIG_DEFAULTS.skippedTtlDays),
    runTimeoutMinutes: nonNegativeNumber(config, 'merge.mergeRunTimeoutMinutes', MERGE_CONFIG_DEFAULTS.runTimeoutMinutes),
    pairTimeoutMinutes: nonNegativeNumber(config, 'merge.mergePairTimeoutMinutes', MERGE_CONFIG_DEFAULTS.pairTimeoutMinutes),
  }
}
