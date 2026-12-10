/**
 * Enrichment maps shared by the full maintain scan and the `--facts` preview
 * (v12) AND the maintenance_probe tool (0.3.9): one construction = the probe
 * and the facts block can never disagree about descriptions, support files,
 * or quality (the 0.3.8 review found the probe answering "description=missing"
 * while the facts block measured real lengths — probe snapshots carried no
 * enrichment at all).
 */

import { optionalPort } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { Context as CordisContext } from '@deepseek-ai/cordis'
type Context = CordisContext
import type { SnapshotOptions, SupportContentScan } from './drift-scan.ts'
import { idleDays, isFileShapedPath, isPresent, usageObserved, type SkillLiveness, type UsageMap } from '@deepseek-ai/dsh-evolution-core'
import { frontmatterCatalogInvalid, parseFrontmatter } from '@deepseek-ai/dsh-evolution-core/skills'
import { type SkillLibrary } from '@deepseek-ai/dsh-evolution-core/skills'

export interface Enrichment {
  descriptions: ReadonlyMap<string, string>
  supportFiles: ReadonlyMap<string, readonly string[]>
  /** Support-file bytes per skill (see {@link SupportContentScan}); the drift
   * pointer signal associates the citations a support file carries. */
  supportContents: ReadonlyMap<string, SupportContentScan>
  quality: ReadonlyMap<string, number>
  usageObservedValue: boolean | undefined
  /** Protection marker per skill (list().protectedBy — single source). */
  protected: ReadonlyMap<string, string>
  /** Skills whose frontmatter the strict-YAML platform catalog cannot load. */
  catalogInvalid: ReadonlyMap<string, boolean>
  /** Per-support-file read counts (design §5.5) — present only where the usage
   * sidecar recorded at least one read, so absence stays "no evidence". */
  demand: ReadonlyMap<string, Readonly<Record<string, number>>>
  /** Idle age per skill (design §5.6) — present only for skills with a usage
   * record, so a skill the sidecar never saw stays "no age evidence". */
  liveness: ReadonlyMap<string, SkillLiveness>
  /** Support-file char counts for files big enough to possibly exceed the cap
   * (design §16.6) — present only where at least one such file exists, so the
   * common measured-and-clean case adds no field. */
  supportChars: ReadonlyMap<string, Readonly<Record<string, number>>>
}

/**
 * The ONE enrichment → snapshot-options mapping (T3-02/A30).
 *
 * Three callers assemble drift snapshots from the same enrichment — the full scan, the
 * `--facts` preview, and the `maintenance_probe` tool. Kept as one function because a hand-written
 * literal per caller is a copy that drifts: the probe's literal omitted `liveness`, so the deep-dive
 * channel answered `retire: no-age` ("age unknown ⇒ not enough evidence") for every skill, for ever,
 * while the facts block listed retirement candidates for the same tree. Adding a measured field to
 * {@link Enrichment} now reaches every surface through this mapping.
 * @param enrichment - the built enrichment maps.
 * @returns the snapshot options carrying every field the enrichment measured.
 */
export function enrichmentSnapshotOptions(enrichment: Enrichment): SnapshotOptions {
  return {
    descriptions: enrichment.descriptions,
    supportFiles: enrichment.supportFiles,
    supportContents: enrichment.supportContents,
    quality: enrichment.quality,
    protected: enrichment.protected,
    catalogInvalid: enrichment.catalogInvalid,
    usageObserved: enrichment.usageObservedValue,
    demand: enrichment.demand,
    liveness: enrichment.liveness,
    supportChars: enrichment.supportChars,
  }
}

export async function buildEnrichment(ctx: Context, library: SkillLibrary): Promise<Enrichment> {
  // Enrichment hooks (011 §7, v11 P1-1 + 0.3.11 meta): all use existing APIs
  // (parseFrontmatter / listSupportFiles / usage report / list().protectedBy);
  // a missing service degrades to unknown (never a fabricated pass).
  const skillUsage = optionalPort(ctx, 'skillUsage') as { report?(): Promise<UsageMap> } | undefined
  const usageMap = skillUsage?.report ? await skillUsage.report() : undefined
  const usageObservedValue = usageMap ? usageObserved(usageMap) : undefined
  const descriptions = new Map<string, string>()
  const supportFiles = new Map<string, readonly string[]>()
  const supportContents = new Map<string, SupportContentScan>()
  const quality = new Map<string, number>()
  const protectedMap = new Map<string, string>()
  const catalogInvalid = new Map<string, boolean>()
  const demand = new Map<string, Readonly<Record<string, number>>>()
  const liveness = new Map<string, SkillLiveness>()
  const supportChars = new Map<string, Readonly<Record<string, number>>>()
  // One clock per run: every skill's idle age is measured against one instant,
  // so two skills cannot be aged by runs a second apart.
  const now = new Date()
  for (const entry of await library.list()) {
    // A1-17 (v18): an unknown marker probe is treated as protected, not as
    // unprotected (see SkillSummary.protectionUnknown).
    if (entry.protectionUnknown) protectedMap.set(entry.name, 'unknown')
    else if (entry.protectedBy) protectedMap.set(entry.name, entry.protectedBy)
    // E-9 parity with drift-scan.ts: one unreadable ENTRY (transient EACCES/EIO)
    // degrades that entry alone; a throw here would fail the whole scan before
    // the sibling guard below ever runs.
    // `unknown`, not `string | null`: the reader contract is JSON-shaped in
    // practice, and F-01 records a backend that resolves undefined — the guard
    // below must stay reachable, so the value is narrowed rather than trusted.
    let body: unknown
    try {
      body = await library.read(entry.name)
    } catch (error) {
      // Swallowed on purpose: the entry's enrichment stays unknown (never a
      // fabricated value) and the fact that it was skipped stays visible.
      ctx.logger.warn(`evolution-maintenance: enrichment skipped unreadable skill "${entry.name}": ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    // F-01: the empty-read guard matches drift-scan.ts (null AND
    // undefined) — an injected reader that resolves undefined (instead of the
    // concrete SkillLibrary's null) must skip the entry, not TypeError inside
    // parseFrontmatter below. The `as` widens the typed read exactly because
    // the reader contract is JSON-shaped in practice.
    if (typeof body !== 'string') continue
    const parsed = parseFrontmatter(body)
    // V27 G2.1: one read carries both the values and the catalog verdict. The
    // platform catalog parses strict YAML, so an unquoted `: ` or a block the
    // strict parser rejects makes the skill invisible to it while the family
    // still routes from the lenient fallback — reported here, never silent.
    if (frontmatterCatalogInvalid(body)) catalogInvalid.set(entry.name, true)
    const description = parsed?.frontmatter.description
    if (typeof description === 'string' && description.trim().length > 0) {
      descriptions.set(entry.name, description)
    }
    // N14: only the PRESENT branch may claim "these are the support files" —
    // an unreadable directory stays out of the map instead of reading as none.
    const files = await library.listSupportFiles(entry.name)
    if (isPresent(files) && files.value.length > 0) {
      supportFiles.set(entry.name, files.value)
      // One read per file-shaped support entry: the drift pointer signal has to
      // associate the links a moved child keeps. A listed file that no longer
      // reads (race/vanished) makes the scan PARTIAL — a partial association
      // never lets the signal call an unpointed file proven missing.
      const contents = new Map<string, string>()
      let complete = true
      for (const path of files.value) {
        if (!isFileShapedPath(path)) continue
        const probe = await library.readSupportFileProbe(entry.name, path)
        if (!isPresent(probe)) {
          complete = false
          continue
        }
        contents.set(path, probe.value)
      }
      supportContents.set(entry.name, { files: contents, complete })
    }
    const record = usageMap?.get(entry.name)
    if (typeof record?.quality_score === 'number') quality.set(entry.name, record.quality_score)
    const reads = record?.support_reads
    if (reads !== undefined && Object.keys(reads).length > 0) demand.set(entry.name, reads)
    if (record !== undefined) liveness.set(entry.name, { idleDays: idleDays(record, now) })
    const big = await library.supportFileChars(entry.name)
    if (big !== null && Object.keys(big).length > 0) supportChars.set(entry.name, big)
  }
  return {
    descriptions, supportFiles, supportContents, quality, usageObservedValue,
    protected: protectedMap, catalogInvalid, demand, liveness, supportChars,
  }
}
