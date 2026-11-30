/** One read-only entry point for the legacy home import. */

import type { ActivityService } from '../domains/activity/index.ts'
import { sha256Hex, type FsPort } from '../kernel/index.ts'
import type { CurationService } from '../domains/curation/index.ts'
import type { MergeService } from '../domains/merge/index.ts'
import type { SkillService } from '../domains/skills/index.ts'
import { importLegacySkills, type LegacySkillImportReport } from './legacy-skills.ts'
import { importLegacyMerge, importLegacyMergeQueue, type LegacyMergeImportReport, type LegacyMergeQueueReport } from './legacy-merge.ts'
import { importLegacyCuration, type LegacyCurationImportReport } from './legacy-curation.ts'

export interface LegacyHomeMarker {
  readonly checksum: string
  readonly recorded: boolean
}

export interface LegacyHomeReport {
  readonly skills: LegacySkillImportReport
  readonly mergeRuns: LegacyMergeImportReport
  readonly mergeQueue: LegacyMergeQueueReport
  readonly curation: LegacyCurationImportReport
  readonly marker: LegacyHomeMarker
}

/**
 * Import skills, merge runs/reports, merge queue and curation from `<legacyRoot>`
 * into already-initialized services. Every importer skips existing ids, so the
 * whole entry point is idempotent; no legacy file is modified.
 */
export async function importLegacyHome(
  services: { readonly skills: SkillService; readonly merge: MergeService; readonly curation: CurationService; readonly activity: ActivityService },
  fs: FsPort,
  legacyRoot: string,
): Promise<LegacyHomeReport> {
  const report = {
    skills: await importLegacySkills(services.skills, fs, legacyRoot),
    mergeRuns: await importLegacyMerge(services.merge, fs, legacyRoot),
    mergeQueue: await importLegacyMergeQueue(services.merge, fs, legacyRoot),
    curation: await importLegacyCuration(services.curation, fs, legacyRoot),
  }
  const counts = legacyImportCounts({ ...report, marker: { checksum: '', recorded: false } })
  const checksum = sha256Hex(new TextEncoder().encode(JSON.stringify({
    imported: [
      ...report.skills.imported,
      ...report.mergeRuns.imported,
      ...report.mergeQueue.imported,
      ...report.curation.imported,
    ].sort(),
    failed: counts.failed,
  })))
  let recorded = false
  if (counts.imported > 0 && counts.failed === 0) {
    const latest = (await services.activity.list({ kind: 'legacy.import', limit: 1 }))[0]
    const previous = latest?.data as { checksum?: unknown } | undefined
    if (previous?.checksum !== checksum) {
      await services.activity.append({
        kind: 'legacy.import',
        message: `imported ${counts.imported} legacy records`,
        data: { checksum, imported: counts.imported },
      }, { opId: `legacy:home:marker:${checksum.slice(0, 16)}` })
      recorded = true
    }
  }
  return { ...report, marker: { checksum, recorded } }
}

export function legacyImportCounts(report: LegacyHomeReport): {
  readonly imported: number
  readonly skipped: number
  readonly failed: number
} {
  const imported = report.skills.imported.length + report.mergeRuns.imported.length
    + report.mergeQueue.imported.length + report.curation.imported.length
  const skipped = report.skills.skipped.length + report.mergeRuns.skipped.length
    + report.mergeQueue.skipped.length + report.curation.skipped.length
  const failed = report.skills.failed.length + report.mergeRuns.failed.length
    + report.mergeQueue.failed.length + report.curation.failed.length
  return { imported, skipped, failed }
}
