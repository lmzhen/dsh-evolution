/**
 * Curator/author audit trail: `.mutations.json` records every skill mutation
 * with before/after content hashes so any automated edit is reviewable and
 * replayable. Best-effort persistence, mirroring the usage sidecar posture.
 * @module @deepseek-ai/dsh-evolution-core
 */

import { withWrite } from './concurrency/index.ts'
import { createHash } from 'node:crypto'
import { isRecord } from './guards.ts'
import { join } from 'node:path'
import { nodeEvolutionIo, transactIo, type EvolutionIoLike } from './io.ts'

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

export async function loadMutations(root: string, io: EvolutionIoLike = nodeEvolutionIo()): Promise<MutationRecord[]> {
  return parseMutationRecords(await io.readText(mutationsFile(root)))
}

/** Append one record, trim to `cap`, and write atomically (versioned shape). */
export async function recordMutation(
  root: string,
  io: EvolutionIoLike,
  record: MutationRecord,
  cap = DEFAULT_MUTATION_CAP,
  fence?: { run<T>(body: () => Promise<T>): Promise<T> },
): Promise<void> {
  // The read-append-write runs inside the backend transact (rc.50 P2-2). The
  // node backend serializes in this process only; cross-process exclusion is
  // HomeAuthority's/family fence's job, not this transaction's.
  const write = async (): Promise<void> => {
    await transactIo(io, mutationsFile(root), (current) => {
    // P3 (v3 audit): never overwrite a malformed audit file with a re-serialized empty.
    // P3 (v15): parse exactly ONCE — the malformed guard and the record
    // extraction used to JSON.parse the same bytes twice inside one transact
    // (the guard distinguishes malformed-JSON-preserve from
    // valid-but-shapeless-migrate, which is why the two checks are separate
    // even though the parse is shared).
    let parsed: unknown = []
    if (current !== null) {
      try {
        parsed = JSON.parse(current)
      } catch {
        // C-08: the drop is not silent — every append against the malformed
        // file warns (the wording used to claim "warn once"; the guard has no
        // once-guard and each dropped append is independently worth seeing).
        // Still best-effort — no retry, and the mutation itself never fails
        // on auditing.
        console.warn(`mutation audit record dropped: ${mutationsFile(root)} is malformed and was not overwritten`)
        return current
      }
    }
    // A2-11 (v18): a newer on-disk version is never downgraded by this writer.
    if (isRecord(parsed)) {
      const version = (parsed as { version?: unknown }).version
      if (typeof version === 'number' && version > MUTATIONS_FILE_VERSION) {
        console.warn(`mutation audit record dropped: ${mutationsFile(root)} declares version ${version} (newer than ${MUTATIONS_FILE_VERSION}); not overwritten`)
        return current
      }
    }
    const existing = recordsFromParsed(parsed)
    existing.push(record)
    const trimmed = existing.length > cap ? existing.slice(existing.length - cap) : existing
      return JSON.stringify({ version: MUTATIONS_FILE_VERSION, records: trimmed }, null, 2)
    })
  }
  if (fence !== undefined) await withWrite({ fence }, write)
  else await write()
}
