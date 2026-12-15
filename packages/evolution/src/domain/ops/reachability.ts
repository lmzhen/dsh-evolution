/**
 * Reachability readings for the maintenance report (CM-06: the old three domains were structurally
 * "unmeasured"; here each is computed from real DB content/trajectory, and anything the domain
 * cannot observe stays explicitly `unmeasured` — a failed/absent read is never reported as zero).
 *
 * 1. `history.content` — content blobs referenced by live/deleted paths, tx ops and artifacts vs
 *    their presence in the `content` table. The reader has no content enumeration, so
 *    "stored-but-unreferenced" content is explicitly `unknown` (GC owns it), never invented.
 * 2. `reports.artifacts` — report artifacts (`review.report`/`curator.report`/`maintain.report`/
 *    `report`) vs references from run results (`reportId`/`resultRef`/`reportArtifactId`),
 *    proposal rows (`reportArtifactId`) and event payloads. Real orphan count.
 * 3. `archive.packages` — archived skill packages, i.e. the recoverable store 1.0 has instead of
 *    whole-tree snapshots: a group is reachable when it has a readable `SKILL.md` and a consistent
 *    original skill identity (`path.skill_id` / `.archive-name`), otherwise it is an unreachable
 *    (non-restorable) package. Measured from the archive rows themselves.
 */
import type { HomeReader, PathRecord } from '../../kernel/read.ts'
import { archiveSkillIdFromNameFile, isSkillName } from '../skills/skill-identity.ts'

export interface ReachabilityReading {
  domain: 'history.content' | 'reports.artifacts' | 'archive.packages'
  unit: 'blobs' | 'files' | 'packages'
  total: number
  reachable: number
  unreachable: number
  /** Set when a read failure or a missing port made this domain unmeasurable. */
  unmeasured?: string
  detail: Record<string, unknown>
}

export interface ReachabilityReport {
  generatedAt: number
  rev: number
  readings: ReachabilityReading[]
  allMeasured: boolean
}

export const REPORT_ARTIFACT_KINDS = ['review.report', 'curator.report', 'maintain.report', 'report'] as const

function artifactIdOfRef(ref: unknown): string | null {
  if (typeof ref !== 'string' || ref.length === 0) return null
  if (ref.startsWith('artifact:')) return ref.slice('artifact:'.length)
  return ref
}

/** Collect every artifact id that some run/proposal/event points at. */
function referencedArtifacts(reader: HomeReader): { refs: Set<string>; runIds: string[] } {
  const refs = new Set<string>()
  const runIds: string[] = []
  for (const run of reader.listRuns({ limit: 500 })) {
    runIds.push(run.runId)
    const result = run.result
    if (result === null) continue
    for (const key of ['reportId', 'reportArtifactId', 'resultRef', 'artifactId']) {
      const id = artifactIdOfRef(result[key])
      if (id !== null) refs.add(id)
    }
  }
  for (const proposal of reader.listProposals({ limit: 500 })) {
    if (proposal.reportArtifactId !== null) refs.add(proposal.reportArtifactId)
  }
  for (const event of reader.listEvents({ limit: 1000 })) {
    for (const key of ['reportId', 'reportArtifactId', 'resultRef', 'artifactId']) {
      const id = artifactIdOfRef(event.payload[key])
      if (id !== null) refs.add(id)
    }
  }
  return { refs, runIds }
}

function historyReading(reader: HomeReader): ReachabilityReading {
  const base = { domain: 'history.content' as const, unit: 'blobs' as const }
  try {
    const hashes = new Set<string>()
    for (const row of reader.listPaths({ includeDeleted: true })) {
      if (row.contentHash !== null) hashes.add(row.contentHash)
    }
    const txs = reader.listTx({ limit: 2000 })
    for (const tx of txs) {
      for (const op of reader.listTxOps(tx.txId)) {
        if (op.beforeHash !== null) hashes.add(op.beforeHash)
        if (op.afterHash !== null) hashes.add(op.afterHash)
      }
    }
    for (const artifact of reader.listArtifacts({ limit: 500 })) hashes.add(artifact.contentHash)
    const missing: string[] = []
    let reachable = 0
    for (const hash of hashes) {
      if (reader.getContent(hash) !== null) reachable += 1
      else if (missing.length < 20) missing.push(hash)
    }
    return {
      ...base,
      total: hashes.size,
      reachable,
      unreachable: hashes.size - reachable,
      detail: {
        referenced: hashes.size,
        missing,
        missingTruncated: hashes.size - reachable > missing.length,
        orphanContent: 'unknown',
        note: 'stored-but-unreferenced content rows are owned by GC and are not enumerable through HomeReader; only referenced blobs are measured',
      },
    }
  } catch (error) {
    return {
      ...base,
      total: 0,
      reachable: 0,
      unreachable: 0,
      unmeasured: `history content could not be read: ${error instanceof Error ? error.message : String(error)}`,
      detail: { orphanContent: 'unknown' },
    }
  }
}

function reportsReading(reader: HomeReader): ReachabilityReading {
  const base = { domain: 'reports.artifacts' as const, unit: 'files' as const }
  try {
    const referenced = referencedArtifacts(reader).refs
    const artifacts: Array<{ id: string; kind: string }> = []
    for (const kind of REPORT_ARTIFACT_KINDS) {
      for (const artifact of reader.listArtifacts({ kind, limit: 500 })) artifacts.push({ id: artifact.id, kind: artifact.kind })
    }
    const reachable = artifacts.filter((artifact) => referenced.has(artifact.id)).length
    const orphans = artifacts.filter((artifact) => !referenced.has(artifact.id)).map((artifact) => artifact.id).slice(0, 20)
    return {
      ...base,
      total: artifacts.length,
      reachable,
      unreachable: artifacts.length - reachable,
      detail: { kinds: [...REPORT_ARTIFACT_KINDS], orphanSample: orphans, references: referenced.size },
    }
  } catch (error) {
    return {
      ...base,
      total: 0,
      reachable: 0,
      unreachable: 0,
      unmeasured: `report artifacts could not be read: ${error instanceof Error ? error.message : String(error)}`,
      detail: {},
    }
  }
}

interface ArchiveGroupCheck {
  dir: string
  skillId: string | null
  files: number
  restorable: boolean
  reason?: string
}

function checkArchiveGroup(reader: HomeReader, rows: readonly PathRecord[], dir: string): ArchiveGroupCheck {
  const prefix = `archive/${dir}/`
  const skillRow = rows.find((row) => row.path === `${prefix}SKILL.md`)
  const nameRow = rows.find((row) => row.path === `${prefix}.archive-name`)
  const nameText = nameRow !== undefined && nameRow.contentHash !== null ? reader.getContent(nameRow.contentHash)?.text ?? null : null
  const dbIds = new Set(rows.map((row) => row.skillId).filter((id): id is string => id !== null))
  const identity = archiveSkillIdFromNameFile(nameText)
  if (skillRow === undefined || skillRow.contentHash === null) {
    return { dir, skillId: identity ?? [...dbIds][0] ?? null, files: rows.length, restorable: false, reason: 'missing-skill-md' }
  }
  if (dbIds.size > 1) return { dir, skillId: identity, files: rows.length, restorable: false, reason: 'mixed-identities' }
  const id = identity ?? [...dbIds][0] ?? null
  if (identity !== null && dbIds.size === 1 && !dbIds.has(identity)) return { dir, skillId: identity, files: rows.length, restorable: false, reason: 'identity-mismatch' }
  if (id === null || !isSkillName(id)) return { dir, skillId: id, files: rows.length, restorable: false, reason: 'identity-unknown' }
  if (skillRow.skillId !== null && skillRow.skillId !== id) return { dir, skillId: id, files: rows.length, restorable: false, reason: 'identity-mismatch' }
  return { dir, skillId: id, files: rows.length, restorable: true }
}

function archiveReading(reader: HomeReader): ReachabilityReading {
  const base = { domain: 'archive.packages' as const, unit: 'packages' as const }
  try {
    const rows = reader.listPaths({ kind: 'archive' })
    const byDir = new Map<string, PathRecord[]>()
    for (const row of rows) {
      const dir = row.path.split('/')[1] ?? ''
      if (dir === '') continue
      const bucket = byDir.get(dir)
      if (bucket === undefined) byDir.set(dir, [row])
      else bucket.push(row)
    }
    const checks: ArchiveGroupCheck[] = []
    for (const [dir, groupRows] of [...byDir.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      checks.push(checkArchiveGroup(reader, groupRows, dir))
    }
    const reachable = checks.filter((check) => check.restorable).length
    const broken = checks.filter((check) => !check.restorable)
    return {
      ...base,
      total: checks.length,
      reachable,
      unreachable: broken.length,
      detail: {
        broken: broken.slice(0, 20),
        brokenTruncated: broken.length > 20,
        note: 'an archive package is reachable when it has an archived SKILL.md and a consistent original skill identity',
      },
    }
  } catch (error) {
    return {
      ...base,
      total: 0,
      reachable: 0,
      unreachable: 0,
      unmeasured: `archive packages could not be read: ${error instanceof Error ? error.message : String(error)}`,
      detail: {},
    }
  }
}

/** Compute the three reachability readings from one DB snapshot (read-only). */
export function reachabilityReport(reader: HomeReader, opts: { now: number }): ReachabilityReport {
  const readings = [historyReading(reader), reportsReading(reader), archiveReading(reader)]
  return {
    generatedAt: opts.now,
    rev: reader.revision(),
    readings,
    allMeasured: readings.every((reading) => reading.unmeasured === undefined),
  }
}
