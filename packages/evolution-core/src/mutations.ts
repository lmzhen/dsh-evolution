/**
 * Curator/author audit trail: `.mutations.json` records every skill mutation
 * with before/after content hashes so any automated edit is reviewable and
 * replayable. Best-effort persistence, mirroring the usage sidecar posture.
 * @module @deepseek-ai/dsh-evolution-core
 */

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { nodeEvolutionIo, type EvolutionIo } from './io.ts'
import { newerThanSupported, transactSidecar, type SidecarDecode } from './json-sidecar.ts'

export interface MutationRecord {
  skillName: string
  action: string
  beforeHash?: string
  afterHash?: string
  /** The skill-history version the content on each side of this mutation belongs to
   * (skill-history.ts). Optional: records written before content history existed carry none, and
   * the hashes above stay the authority for "what changed". */
  beforeVersion?: number
  afterVersion?: number
  summary: string
  at: string
  /** G5: who caused this mutation — a write face ('foreground', 'background_review', …) or a
   * migration step. Optional: records written before the ledger carried it stay readable. */
  origin?: string
}

export const DEFAULT_MUTATION_CAP = 500
/** Version of the `.mutations.json` file shape; writers always emit the current one. */
export const MUTATIONS_FILE_VERSION = 1

export function mutationsFile(root: string): string {
  return join(root, '.mutations.json')
}

export function contentHash(content: string): string {
  // Content identity, not byte identity: Windows reads a file back with CRLF while the caller
  // staged the in-memory LF, so hashing raw bytes reports `drift` for an unchanged skill.
  return createHash('sha256').update(content.replaceAll('\r\n', '\n')).digest('hex')
}

/**
 * Parse a raw mutations sidecar; malformed content reads as empty (auditing is
 * best-effort). Versioned shape ({ version, records }) with legacy
 * plain-array compat, plus a field-level guard for records without the
 * required identity/timestamp fields (rc.42 audit P2-3).
 */
function parseMutationRecords(raw: string | null): MutationRecord[] {
  if (raw === null) return []
  try {
    return recordsFromParsed(JSON.parse(raw) as unknown)
  } catch {
    return []
  }
}

/** Field-level shape guard shared by the parse and the recordMutation write
 * path (P3/v15: the guard's JSON.parse and this parse used to run twice over
 * the same bytes inside one transact). */
function recordsFromParsed(parsed: unknown): MutationRecord[] {
  const records = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { records?: unknown }).records)
      ? (parsed as { records: unknown[] }).records
      : []
  return records.filter((entry): entry is MutationRecord =>
    typeof entry === 'object' && entry !== null && typeof (entry as MutationRecord).skillName === 'string'
    && typeof (entry as MutationRecord).action === 'string'
    && typeof (entry as MutationRecord).at === 'string')
}

export async function loadMutations(root: string, io: EvolutionIo = nodeEvolutionIo()): Promise<MutationRecord[]> {
  return parseMutationRecords(await io.readText(mutationsFile(root)))
}

/** Decode an audit body for the append writer: parse damage is the corrupt case
 * the `drop-append` posture drops (P3/C-08), a newer declared version is
 * preserved (A2-11), and the field-level guard is the one the reader uses. */
function decodeMutationRecordList(current: string): SidecarDecode<MutationRecord[], undefined> {
  let parsed: unknown
  try {
    parsed = JSON.parse(current) as unknown
  } catch {
    return { kind: 'corrupt', cause: undefined }
  }
  const version = newerThanSupported(parsed, MUTATIONS_FILE_VERSION)
  if (version !== undefined) return { kind: 'future', version }
  return { kind: 'ok', state: recordsFromParsed(parsed) }
}

/**
 * Append one record, trim to `cap`, and write atomically (versioned shape).
 *
 * Corrupt-body posture: `drop-append` (P3 / P1-3). A malformed audit file is
 * never overwritten — this append is dropped and EVERY drop warns (C-08: the
 * old wording claimed "warn once" but the guard has no once-guard, and each
 * dropped append is independently worth seeing). A newer on-disk version is
 * preserved the same way (A2-11). Auditing stays best-effort: no retry, and the
 * mutation itself never fails on auditing.
 */
export async function recordMutation(
  root: string,
  io: EvolutionIo,
  record: MutationRecord,
  cap = DEFAULT_MUTATION_CAP,
  fence?: { run<T>(body: () => Promise<T>): Promise<T> },
): Promise<void> {
  const file = mutationsFile(root)
  // The read-append-write runs inside the backend transact (rc.50 P2-2). The
  // node backend serializes in this process only; cross-process exclusion is
  // HomeAuthority's/family fence's job, not this transaction's.
  await transactSidecar<MutationRecord[], undefined>(
    {
      io,
      path: file,
      ...(fence === undefined ? {} : { fence }),
      posture: 'drop-append',
      fresh: () => [],
      decode: decodeMutationRecordList,
      encode: records => JSON.stringify({ version: MUTATIONS_FILE_VERSION, records }, null, 2),
      report: (_stage, message) => {
        console.warn(message)
      },
      messages: {
        // C-08: the drop is not silent — every append against the malformed
        // file warns.
        refused: () => `mutation audit record dropped: ${file} is malformed and was not overwritten`,
        futureVersion: version => `mutation audit record dropped: ${file} declares version ${version} (newer than ${MUTATIONS_FILE_VERSION}); not overwritten`,
      },
    },
    (existing) => {
      existing.push(record)
      return existing.length > cap ? existing.slice(existing.length - cap) : existing
    },
  )
}
