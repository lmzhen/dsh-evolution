/** Pure policy config shape shared by Shared/Change/Diagnosis (no I/O). */
export interface PolicyConfig {
  readonly memory: {
    readonly memoryChars: number
    readonly userChars: number
    readonly memoryTokenLimit?: number
    readonly userTokenLimit?: number
    readonly addDatePrefix: boolean
  }
  readonly write: {
    readonly skillContentChars: number
    readonly maxSkillFileBytes: number
    readonly maxSkillNameLength: number
    readonly maxSkillDescriptionChars: number
  }
  readonly threat: {
    readonly enabled: boolean
    readonly maxScanChars: number
    readonly exemptLabels: readonly string[]
  }
  readonly staging: {
    readonly modelWrites: boolean
  }
  readonly confirm: {
    readonly mode: 'auto' | 'ask'
    readonly timeoutMs: number | null
  }
  readonly protectedSkillNames: readonly string[]
  readonly history: {
    readonly keep: number
    readonly maxAgeDays: number | null
  }
  readonly events: {
    readonly maxAgeDays: number
    readonly maxCount: number
  }
  readonly runs: {
    readonly keep: number
    readonly maxAgeDays: number
  }
  readonly proposalTtlMs: number
}
