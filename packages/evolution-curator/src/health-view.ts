/**
 * Curator structure-health view (R2-07 split).
 *
 * Pure read/derivation over the skill library + usage sidecar + event log; it
 * never persists and keeps the deterministic assessment in one module.
 */
import { dirname } from 'node:path'
import { eventsFile, readEvolutionEvents, usageObserved, type SkillSidecars } from '@deepseek-ai/dsh-evolution-core'
import { DEFAULT_HEALTH_THRESHOLDS, lintSkill, softBodyTokenBudget, type SkillHealthAssessment, type SkillHealthThresholds, type SkillHealthVerdict, type SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'
import type { EvolutionIoLike } from '@deepseek-ai/dsh-evolution-core'
import type { CuratorSettings } from './settings.ts'

export type CuratorHealthRow = {
  name: string
  verdict: SkillHealthVerdict
  dims: Omit<Pick<SkillHealthAssessment['dims'], 'bodyChars' | 'bodyTokens' | 'stampDensityPerKb' | 'supportGroups' | 'supportFiles' | 'churnPatches' | 'churnReads'>, 'bodyChars' | 'bodyTokens'> & { readonly bodyChars: number | null; readonly bodyTokens: number | null; readonly readable?: boolean }
  findings: SkillHealthAssessment['findings']
  hardCapHits?: number | null
  protection?: string | null
}

/**
 * Derive the degraded/healthy/unreadable rows for the health panel.
 * @param skills - the read side of the skill library.
 * @param io - family io for the event log.
 * @param settings - resolved curator settings.
 * @param sidecars - the usage/suppressed domain port (file or v2 store).
 * @returns one row per skill, including unreadable rows.
 */
export async function buildCuratorHealthView(skills: SkillLibrary, io: EvolutionIoLike, sidecars: SkillSidecars, settings: CuratorSettings): Promise<CuratorHealthRow[]> {
  const thresholds: SkillHealthThresholds = {
    softBodyTokens: settings.healthSoftBodyTokens,
    stampDensityPerKb: settings.healthStampDensityPerKb,
    churnMinPatches: settings.healthChurnMinPatches,
    hardCapMinHits: DEFAULT_HEALTH_THRESHOLDS.hardCapMinHits,
  }
  const eventLog = await readEvolutionEvents(io, eventsFile(dirname(skills.root)))
  const hardCapHits = new Map<string, number>()
  for (const event of eventLog.events) {
    if (event.type !== 'hard-cap' || event.target === undefined) continue
    hardCapHits.set(event.target, (hardCapHits.get(event.target) ?? 0) + 1)
  }
  const usage = await sidecars.loadUsage()
  const observed = usageObserved(usage)
  const rows: CuratorHealthRow[] = []
  let summaries: ReadonlyArray<{ name: string; protectedBy: string | null }>
  try {
    summaries = await skills.model.list()
  } catch {
    summaries = (await skills.treeNames()).map((name: string) => ({ name, protectedBy: null }))
  }
  for (const summary of summaries) {
    const record = usage.get(summary.name)
    const assessment = await skills.assessHealth(summary.name, thresholds, observed && record ? {
      patchCount: record.patch_count,
      readCount: record.view_count,
      ...(eventLog.malformed ? { hardCapHits: null } : { hardCapHits: hardCapHits.get(summary.name) ?? 0 }),
    } : eventLog.malformed ? { hardCapHits: null } : { hardCapHits: hardCapHits.get(summary.name) ?? 0 })
    if (assessment !== null) {
      rows.push({
        name: summary.name,
        verdict: assessment.verdict,
        dims: assessment.dims,
        findings: assessment.findings,
        hardCapHits: eventLog.malformed ? null : (hardCapHits.get(summary.name) ?? 0),
        ...(summary.protectedBy === null ? {} : { protection: summary.protectedBy }),
      })
      continue
    }
    const findings = lintSkill({
      skillName: summary.name,
      dims: {
        bodyChars: null,
        bodyTokens: null,
        stampDensityPerKb: null,
        stampHits: null,
        supportGroups: 0,
        supportFiles: null,
        churnPatches: null,
        churnReads: null,
        hardCapHits: null,
      },
      softLineTokens: softBodyTokenBudget(thresholds),
      overSoftLine: false,
      overTwiceSoftLine: false,
      stampLimitPerKb: thresholds.stampDensityPerKb,
      churnMinPatches: thresholds.churnMinPatches,
      hardCapMinHits: thresholds.hardCapMinHits,
      readable: false,
    })
    rows.push({
      name: summary.name,
      verdict: 'unreadable',
      dims: {
        bodyChars: null,
        bodyTokens: null,
        stampDensityPerKb: null,
        supportGroups: 0,
        supportFiles: null,
        churnPatches: null,
        churnReads: null,
        readable: false,
      },
      findings,
      hardCapHits: eventLog.malformed ? null : (hardCapHits.get(summary.name) ?? 0),
      ...(summary.protectedBy === null ? {} : { protection: summary.protectedBy }),
    })
  }
  return rows
}