/** One read-only entry point for the legacy home import. */

import type { FsPort } from '../kernel/index.ts'
import type { CurationService } from '../domains/curation/index.ts'
import type { MergeService } from '../domains/merge/index.ts'
import type { SkillService } from '../domains/skills/index.ts'
import { importLegacySkills, type LegacySkillImportReport } from './legacy-skills.ts'
import { importLegacyMerge, importLegacyMergeQueue, type LegacyMergeImportReport, type LegacyMergeQueueReport } from './legacy-merge.ts'
import { importLegacyCuration, type LegacyCurationImportReport } from './legacy-curation.ts'

export interface LegacyHomeReport {
  readonly skills: LegacySkillImportReport
  readonly mergeRuns: LegacyMergeImportReport
  readonly mergeQueue: LegacyMergeQueueReport
  readonly curation: LegacyCurationImportReport
}

/**
 * Import skills, merge runs/reports, merge queue and curation from `<legacyRoot>`
 * into already-initialized services. Every importer skips existing ids, so the
 * whole entry point is idempotent; no legacy file is modified.
 */
export async function importLegacyHome(
  services: { readonly skills: SkillService; readonly merge: MergeService; readonly curation: CurationService },
  fs: FsPort,
  legacyRoot: string,
): Promise<LegacyHomeReport> {
  return {
    skills: await importLegacySkills(services.skills, fs, legacyRoot),
    mergeRuns: await importLegacyMerge(services.merge, fs, legacyRoot),
    mergeQueue: await importLegacyMergeQueue(services.merge, fs, legacyRoot),
    curation: await importLegacyCuration(services.curation, fs, legacyRoot),
  }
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
