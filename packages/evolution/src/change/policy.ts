import type { PolicyConfig } from '../shared/policy-config.ts'

export const DEFAULT_POLICY: PolicyConfig = {
  memory: { memoryChars: 2200, userChars: 1375, memoryTokenLimit: 800, userTokenLimit: 500, addDatePrefix: false },
  write: {
    skillContentChars: 100_000,
    maxSkillFileBytes: 1_048_576,
    maxSkillNameLength: 64,
    maxSkillDescriptionChars: 1024,
  },
  threat: { enabled: true, maxScanChars: 65_536, exemptLabels: [] },
  staging: { modelWrites: false },
  confirm: { mode: 'auto', timeoutMs: 120_000 },
  protectedSkillNames: [],
  history: { keep: 500, maxAgeDays: null },
  events: { maxAgeDays: 90, maxCount: 100_000 },
  runs: { keep: 100, maxAgeDays: 90 },
  proposalTtlMs: 0,
}

export function policyWith(overrides: Partial<PolicyConfig>): PolicyConfig {
  return {
    memory: overrides.memory ?? DEFAULT_POLICY.memory,
    write: overrides.write ?? DEFAULT_POLICY.write,
    threat: overrides.threat ?? DEFAULT_POLICY.threat,
    staging: overrides.staging ?? DEFAULT_POLICY.staging,
    confirm: overrides.confirm ?? DEFAULT_POLICY.confirm,
    protectedSkillNames: overrides.protectedSkillNames ?? DEFAULT_POLICY.protectedSkillNames,
    history: overrides.history ?? DEFAULT_POLICY.history,
    events: overrides.events ?? DEFAULT_POLICY.events,
    runs: overrides.runs ?? DEFAULT_POLICY.runs,
    proposalTtlMs: overrides.proposalTtlMs ?? DEFAULT_POLICY.proposalTtlMs,
  }
}
