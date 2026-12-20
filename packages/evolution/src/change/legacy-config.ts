/** Bridge old live ConfigPort keys (0.70.1 settings) to the E2 PolicyConfig (G4a façade seam). */
import type { PolicyConfig } from '../shared/policy-config.ts'
import { DEFAULT_POLICY } from './policy.ts'
import { resolveMemoryLimits } from '../shared/memory.ts'

/** Structural old config reader: rows pass the Cordis ConfigPort; domain is not imported here. */
export interface LegacyConfigReader {
  get<T = unknown>(key: string): T | undefined
}

export function policyConfigFromLegacyConfig(config?: LegacyConfigReader): PolicyConfig {
  const raw = (key: string): unknown => {
    if (config === undefined) return undefined
    try { return config.get<unknown>(key) } catch { return undefined }
  }
  const num = (key: string, fallback: number): number => {
    const value = raw(key)
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback
  }
  const bool = (key: string, fallback: boolean): boolean => {
    const value = raw(key)
    return typeof value === 'boolean' ? value : fallback
  }
  const strings = (keys: readonly string[], fallback: readonly string[]): string[] => {
    for (const key of keys) {
      const value = raw(key)
      if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string')
    }
    return [...fallback]
  }
  const threatEnabledRaw = raw('review.analyzers.threat.enabled')
  const threatMaxRaw = raw('review.analyzers.threat.maxScanChars')
  const confirmRaw = raw('skill-authoring.skillWriteConfirm')
  const confirmMode = confirmRaw === 'ask' || confirmRaw === 'timeout' ? 'ask' as const : 'auto' as const
  const timeoutSeconds = Math.max(1, num('skill-authoring.skillWriteConfirmTimeoutSeconds', 120))
  const memoryLimits = resolveMemoryLimits({ get: <T>(key: string) => raw(key) as T | undefined })
  return {
    memory: {
      memoryChars: memoryLimits.memoryCharLimit ?? DEFAULT_POLICY.memory.memoryChars,
      userChars: memoryLimits.userCharLimit ?? DEFAULT_POLICY.memory.userChars,
      ...(memoryLimits.memoryTokenLimit === undefined ? {} : { memoryTokenLimit: memoryLimits.memoryTokenLimit }),
      ...(memoryLimits.userTokenLimit === undefined ? {} : { userTokenLimit: memoryLimits.userTokenLimit }),
      addDatePrefix: memoryLimits.addDatePrefix ?? DEFAULT_POLICY.memory.addDatePrefix,
    },
    write: {
      skillContentChars: num('skill-authoring.skillContentChars', DEFAULT_POLICY.write.skillContentChars),
      maxSkillFileBytes: Math.max(1, num('skill-authoring.maxSkillFileBytes', DEFAULT_POLICY.write.maxSkillFileBytes)),
      maxSkillNameLength: num('skill-authoring.maxSkillNameLength', DEFAULT_POLICY.write.maxSkillNameLength),
      maxSkillDescriptionChars: num('skill-authoring.maxDescriptionLength', DEFAULT_POLICY.write.maxSkillDescriptionChars),
    },
    threat: {
      enabled: typeof threatEnabledRaw === 'boolean' ? threatEnabledRaw : bool('review.threat.enabled', DEFAULT_POLICY.threat.enabled),
      maxScanChars: typeof threatMaxRaw === 'number' && Number.isFinite(threatMaxRaw)
        ? threatMaxRaw
        : num('review.threat.maxScanChars', DEFAULT_POLICY.threat.maxScanChars),
      exemptLabels: strings(['review.analyzers.threat.threatExemptLabels', 'review.threat.threatExemptLabels'], DEFAULT_POLICY.threat.exemptLabels),
    },
    staging: { modelWrites: DEFAULT_POLICY.staging.modelWrites },
    confirm: { mode: confirmMode, timeoutMs: confirmMode === 'ask' ? timeoutSeconds * 1000 : DEFAULT_POLICY.confirm.timeoutMs },
    protectedSkillNames: strings(['curator.protectedSkillNames', 'skills.protectedSkillNames'], DEFAULT_POLICY.protectedSkillNames),
    history: DEFAULT_POLICY.history,
    events: DEFAULT_POLICY.events,
    runs: DEFAULT_POLICY.runs,
    proposalTtlMs: num('approval.pendingTtlMs', num('evolution-approval.pendingTtlMs', DEFAULT_POLICY.proposalTtlMs)),
  }
}
