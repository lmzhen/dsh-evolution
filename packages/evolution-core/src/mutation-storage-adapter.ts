import { join } from 'node:path'
import { contentHash } from './mutations.ts'
import { readTreeChangeSnapshot, treeChangeFromRecord, unitSnapshotsDir, unitStorageKey, writeTreeChangeSnapshot, type TreeChangeUnitSnapshot } from './unit-storage.ts'
import { unitJournalPath, writeUnitJournal, type UnitJournal, type UnitJournalPhase } from './unit-journal.ts'
import type { EvolutionIoLike } from './io.ts'
import type { MutationJournalPort, MutationJournalRecord, MutationSnapshot, MutationSnapshotPort } from './unit-kernel.ts'

/**
 * Production adapter onto the existing unit snapshot store. A tree-change
 * snapshot is encoded as a UnitSnapshot with kind='tree-change'; merge
 * snapshots do not carry that kind and are ignored by the reader.
 */
export function unitSnapshotPort(io: EvolutionIoLike, home: string): MutationSnapshotPort {
  return {
    async write(snapshot: MutationSnapshot): Promise<void> {
      const body: TreeChangeUnitSnapshot = {
        schemaVersion: 2,
        unitId: snapshot.unitId,
        ...(snapshot.journalId === undefined ? {} : { journalId: snapshot.journalId }),
        kind: 'tree-change',
        ...(snapshot.state === undefined ? {} : { mutationState: snapshot.state }),
        ops: snapshot.ops.map(op => ({
          target: op.target,
          before: op.before,
          after: op.after,
          ...(op.skill === undefined ? {} : { skill: op.skill }),
        })),
        ...(snapshot.cleanup === undefined ? {} : { cleanup: snapshot.cleanup }),
        ...(snapshot.owner === undefined ? {} : { origin: snapshot.owner }),
        ...(snapshot.runId === undefined ? {} : { runId: snapshot.runId }),
        ...(snapshot.leaseId === undefined ? {} : { leaseId: snapshot.leaseId }),
        createdAt: snapshot.createdAt,
      }
      await writeTreeChangeSnapshot(io, home, body)
    },
    async read(unitId: string): Promise<MutationSnapshot | null> {
      const snapshot = await readTreeChangeSnapshot(io, home, unitId)
      if (snapshot === null || snapshot.ops === undefined) return null
      return {
        unitId,
        ...(snapshot.journalId === undefined ? {} : { journalId: snapshot.journalId }),
        state: snapshot.mutationState ?? 'committed',
        ops: snapshot.ops,
        ...(snapshot.cleanup === undefined ? {} : { cleanup: snapshot.cleanup }),
        createdAt: snapshot.createdAt,
        ...(snapshot.origin === 'foreground' || snapshot.origin === 'background_review' ? { owner: snapshot.origin } : {}),
        runId: snapshot.runId ?? unitId,
        ...(snapshot.leaseId === undefined ? {} : { leaseId: snapshot.leaseId }),
      }
    },
    async listUnsettled(): Promise<MutationSnapshot[]> {
      const out: MutationSnapshot[] = []
      const seen = new Set<string>()
      for (const [dir, prefix] of [[unitSnapshotsDir(home, 'skill'), '.unit-snapshot-'], [unitSnapshotsDir(home), '']] as const) {
        const names = await io.list(dir)
        for (const name of names) {
          if (!name.endsWith('.json')) continue
          if (prefix !== '' && !name.startsWith(prefix)) continue
          const raw = await io.readText(join(dir, name))
          if (raw === null) continue
          let snapshot: TreeChangeUnitSnapshot | null
          try {
            snapshot = treeChangeFromRecord(JSON.parse(raw))
          } catch {
            continue
          }
          if (snapshot === null || (snapshot.mutationState !== 'prepared' && snapshot.mutationState !== 'reverting') || snapshot.ops === undefined) continue
          if (seen.has(snapshot.unitId)) continue
          seen.add(snapshot.unitId)
          out.push({ unitId: snapshot.unitId, ...(snapshot.journalId === undefined ? {} : { journalId: snapshot.journalId }), state: snapshot.mutationState, ops: snapshot.ops, ...(snapshot.cleanup === undefined ? {} : { cleanup: snapshot.cleanup }), createdAt: snapshot.createdAt, ...(snapshot.origin === 'foreground' || snapshot.origin === 'background_review' ? { owner: snapshot.origin } : {}), runId: snapshot.runId, ...(snapshot.leaseId === undefined ? {} : { leaseId: snapshot.leaseId }) })
        }
      }
      return out
    },
    async listPrepared(): Promise<MutationSnapshot[]> {
      return ((await this.listUnsettled?.()) ?? []).filter(snapshot => snapshot.state === 'prepared')
    },
  }
}

/** Keep a bounded number of terminal tree-change snapshots; prepared units are never pruned. */
export async function pruneTreeChangeUnits(io: EvolutionIoLike, home: string, keep = 500): Promise<number> {
  if (!Number.isInteger(keep) || keep < 1) return 0
  const dir = unitSnapshotsDir(home, 'skill')
  const names = (await io.list(dir)).filter(name => name.endsWith('.json') && name.startsWith('.unit-snapshot-'))
  // The common case is far below the cap; do not read/parse every snapshot then.
  if (names.length <= keep) return 0
  const terminal: Array<{ name: string; unitId: string; journalId?: string; createdAt: number }> = []
  for (const name of names) {
    try {
      const snapshot = treeChangeFromRecord(JSON.parse(await io.readText(join(dir, name)) ?? ''))
      if (snapshot === null || snapshot.mutationState === 'prepared' || snapshot.mutationState === 'reverting') continue
      terminal.push({ name, unitId: snapshot.unitId, ...(snapshot.journalId === undefined ? {} : { journalId: snapshot.journalId }), createdAt: snapshot.createdAt })
    } catch {
      // unreadable files are left for the explicit recovery/audit path
    }
  }
  terminal.sort((a, b) => b.createdAt - a.createdAt)
  let removed = 0
  for (const entry of terminal.slice(keep)) {
    await io.remove(join(dir, entry.name))
    await io.remove(unitJournalPath(home, entry.journalId ?? entry.unitId, 'skill')).catch(() => {})
    removed += 1
  }
  return removed
}

const PHASE: Record<MutationJournalRecord['phase'], UnitJournalPhase> = {
  prepared: 'prepared',
  'unit-written': 'unit-written',
  committed: 'committed',
  failed: 'failed',
  undone: 'rolled-back',
}

/**
 * Production adapter onto the skill-owned journal directory. Merge recovery
 * reads merge/unit-journals only; legacy tree-change journals carry kind and
 * are skipped by the recovery coordinator.
 */
export function unitJournalPort(io: EvolutionIoLike, home: string): MutationJournalPort {
  return {
    async write(record: MutationJournalRecord): Promise<void> {
      const journal: UnitJournal = {
        schemaVersion: 1,
        unitId: record.unitId,
        ...(record.journalId === undefined ? {} : { journalId: record.journalId }),
        runId: record.runId ?? record.unitId,
        planDigest: contentHash(JSON.stringify({ unitId: record.unitId, target: record.target ?? record.changed[0] ?? '', roots: record.roots ?? [], changed: record.changed })),
        target: record.target ?? record.changed[0] ?? '',
        sources: record.roots ?? [],
        phase: PHASE[record.phase],
        storageKey: unitStorageKey(record.unitId),
        snapshotSha256: contentHash(JSON.stringify({ unitId: record.unitId, target: record.target ?? record.changed[0] ?? '', roots: record.roots ?? [] })),
        kind: 'tree-change',
        updatedAt: Date.now(),
      }
      await writeUnitJournal(io, home, journal, 'skill')
    },
  }
}
