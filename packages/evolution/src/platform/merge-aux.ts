/**
 * Platform AuxModel second-pass reviewer for merge authoring drafts.
 * The deterministic merge plan builder remains the authority after this check.
 */
import { createCuratorModelPort, readGovernanceRoute } from './curator-model.ts'

export interface MergeAuxModelPortLike {
  review(input: { prompt: string; skillMd: string; supportFiles: Array<{ path: string; content: string }> }): Promise<{ ok: true } | { ok: false; reason: string }>
}

function stripFence(text: string): string {
  const trimmed = text.trim()
  if (!trimmed.startsWith('```')) return trimmed
  const first = trimmed.indexOf('\n')
  const last = trimmed.lastIndexOf('```')
  return first === -1 || last <= first ? trimmed : trimmed.slice(first + 1, last).trim()
}

export function createMergeAuxModelPort(config: { get<T>(key: string): T }, llm: unknown): MergeAuxModelPortLike | undefined {
  const model = createCuratorModelPort(config, llm)
  if (!model.available()) return undefined
  const timeoutRaw = config.get<unknown>('curator.curatorReviewTimeoutMs')
  const timeoutMs = typeof timeoutRaw === 'number' && timeoutRaw > 0 ? timeoutRaw : 300_000
  return {
    async review(input) {
      try {
        const route = readGovernanceRoute(config)
        const out = await model.complete({
          prompt: `You are the merge AuxModel second-pass reviewer. Review the draft below against its authoring task. Reject only if the draft is empty, invalid as a SKILL.md, misses the target's required content, or invents content contradicting the read-only sources. Return ONLY JSON: {"ok": boolean, "reason": string}.\n\n## Authoring task (excerpt)\n${input.prompt.slice(0, 12000)}\n\n## Draft SKILL.md\n${input.skillMd}\n\n## Support files\n${input.supportFiles.map((file) => file.path).join(', ')}`,
          maxTokens: 1_024,
          timeoutMs,
        }, route)
        let parsed: unknown
        try {
          parsed = JSON.parse(stripFence(out.text))
        } catch {
          return { ok: false as const, reason: 'merge aux model did not return valid JSON' }
        }
        if (typeof parsed !== 'object' || parsed === null || typeof (parsed as { ok?: unknown }).ok !== 'boolean') {
          return { ok: false as const, reason: 'merge aux model output must be {"ok": boolean, "reason": string}' }
        }
        const record = parsed as { ok: boolean; reason?: unknown }
        if (!record.ok) {
          return { ok: false as const, reason: typeof record.reason === 'string' && record.reason.trim() !== '' ? record.reason : 'merge aux model rejected the draft' }
        }
        return { ok: true as const }
      } catch (error) {
        return { ok: false as const, reason: error instanceof Error ? error.message : String(error) }
      }
    },
  }
}
