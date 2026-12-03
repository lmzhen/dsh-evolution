/** G2 opaque UnitTransaction. Core owns prepare/commit/verify/rollback lifecycle. */
import { createHash } from "node:crypto";
import type { EvolutionIoLike, SkillLimits } from '@deepseek-ai/dsh-evolution-core';
import { sharedHomeAuthority, leaseAsTreeLock, type AuthorityLease, type TreeLock } from '@deepseek-ai/dsh-evolution-core';
import type { HomeFence, HomeFenceLease } from '@deepseek-ai/dsh-evolution-core';
import {
  readUnitEvidence,
  readUnitReceipt,
  readUnitIndex,
  readUnitSnapshot,
  unitStorageKey,
  writeUnitEvidence,
  writeUnitReceipt,
  writeUnitSnapshot,
  type UnitEvidenceRecord,
  type UnitSnapshot,
} from '@deepseek-ai/dsh-evolution-core/write';
import { readUnitJournal, writeUnitJournal, type UnitJournal, type UnitJournalCheckpoint, type UnitJournalPhase } from '@deepseek-ai/dsh-evolution-core/write';

export interface UnitSupportFile {
  readonly path: string;
  readonly content: string;
}
export interface UnitPlan {
  readonly runId: string;
  /** Filled by the transaction before the backend write; history records it. */
  readonly unitId?: string;
  readonly pairKey: string;
  readonly target: string;
  readonly targetExists: boolean;
  readonly sources: readonly string[];
  readonly body: string;
  readonly supportFiles: readonly UnitSupportFile[];
  readonly expectedTargetBody: string | null;
  readonly expectedSourceBodies: readonly { name: string; body: string }[];
  readonly origin: "foreground" | "subagent" | "background_review";
  readonly summary: string;
  readonly skillLimits?: SkillLimits;
  readonly limitsDigest?: string;
  readonly validationPlan?: { readonly planVersion: 1; readonly stageDigest: string; readonly revision: string };
  readonly targetRevision?: { readonly kind: 'absent' } | { readonly kind: 'present'; readonly sha256: string };
  readonly sourceRevisions?: Readonly<Record<string, { readonly kind: 'absent' } | { readonly kind: 'present'; readonly sha256: string }>>;
  readonly supportDigest?: string;
}
export interface UnitCommitResult {
  readonly ok: boolean;
  readonly message: string;
  /** Typed backend refusal (revision CAS); absent means a generic commit failure. */
  readonly code?: UnitErrorCode;
  readonly archived?: readonly string[];
  readonly mutations?: number;
}
export interface UnitBackend {
  readSkill(name: string): Promise<string | null>;
  readSupportFile(name: string, path: string): Promise<string | null>;
  commit(
    plan: UnitPlan,
    onPhase?: (
      phase:
        | "target-pending"
        | "target-applied"
        | "target-written"
        | "source-archiving"
        | "sources-archived"
        | "support-pending"
        | "unit-written",
      detail?: { source?: string },
    ) => void | Promise<void>,
    signal?: AbortSignal,
    assertFence?: () => Promise<boolean>,
    options?: { readonly serialized?: boolean },
  ): Promise<UnitCommitResult>;
  restoreTarget(name: string, body: string | null): Promise<void>;
  restoreSource(name: string, body: string): Promise<void>;
  restoreSupportFile?(name: string, path: string, content: string | null): Promise<void>;
}
import type { UnitClaim, UnitClaimPort } from '@deepseek-ai/dsh-evolution-core/write'
export interface UnitTransactionOptions {
  readonly io: EvolutionIoLike;
  readonly home: string;
  readonly backend: UnitBackend;
  readonly claim: UnitClaimPort;
  readonly now?: () => number;
  readonly waitMs?: number;
  /** Gate/fault-injection seam: called after each journal phase is durable. */
  readonly onPhase?: (phase: UnitJournalPhase) => void | Promise<void>;
  /** Gate instrumentation: tree fence then target claim. */
  readonly onLock?: (lock: "tree" | "claim") => void;
  /** One home fence owned by authority; when set, MergeUnitTransactions must not acquire tree-lock itself. */
  readonly fence?: HomeFence;
  /** Resolve the live authority fence at commit time; preferred over the construction-time snapshot. */
  readonly resolveFence?: () => HomeFence | undefined;
  /** Writer queue acquired BEFORE the fence, so merge and ordinary store writes share one lock order. */
  readonly serial?: <T>(task: () => Promise<T>) => Promise<T>;
  /** Optional run liveness gate: false means the run is terminal and must not commit. */
  readonly isActive?: (runId: string) => boolean | Promise<boolean>;
}
export type UnitErrorCode =
  | "unit-plan-missing"
  | "unit-conflict"
  | "unit-committed"
  | "unit-prepare-failed"
  | "unit-commit-failed"
  | "unit-claim-failed"
  | "unit-fence-failed"
  | "unit-run-inactive"
  | "unit-rollback-blocked"
  | "target-changed"
  | "source-changed"
  | "support-changed";
export interface UnitFailure {
  readonly ok: false;
  readonly code: UnitErrorCode;
  readonly message: string;
}
export interface UnitPrepared {
  readonly unitId: string;
  readonly planDigest: string;
}
export interface UnitTransaction {
  prepare(plan: UnitPlan): Promise<{ ok: true; prepared: UnitPrepared } | UnitFailure>;
  commit(prepared: UnitPrepared, options?: { signal?: AbortSignal }): Promise<{ ok: true; evidence: UnitEvidenceRecord; degraded?: boolean } | UnitFailure>;
  verify(ref: { unitId: string } | { runId: string }): Promise<UnitEvidenceRecord | UnitEvidenceRecord[] | null>;
  rollback(ref: { unitId: string; reason: string }): Promise<{ ok: true; evidence: UnitEvidenceRecord } | UnitFailure>;
  finalize(unitId: string): Promise<{ ok: true; evidence: UnitEvidenceRecord } | UnitFailure>;
  rollForward(unitId: string): Promise<{ ok: true; evidence: UnitEvidenceRecord } | UnitFailure>;
  cancel(unitId: string, reason: string): Promise<{ ok: boolean; phase: UnitJournalPhase | "none" }>;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  const object = value as Record<string, unknown>
  return '{' + Object.keys(object).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(object[key])).join(',') + '}'
}
function sameTarget(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? '').trimEnd() === (b ?? '').trimEnd()
}
function digest(plan: UnitPlan): string {
  return createHash("sha256").update(canonicalJson(plan)).digest("hex")
}
export function unitEvidenceDigest(evidence: UnitEvidenceRecord): string {
  return createHash("sha256").update(canonicalJson({ ...evidence, at: 0, mutations: 0 })).digest("hex")
}

export class MergeUnitTransactions implements UnitTransaction {
  private readonly prepared = new Map<string, { plan: UnitPlan; digest: string; at: number; snapshotSha256: string }>();
  private readonly commits = new Map<string, Promise<{ ok: true; evidence: UnitEvidenceRecord } | UnitFailure>>();
  private readonly now: () => number;
  constructor(private readonly options: UnitTransactionOptions) {
    this.now = options.now ?? (() => Date.now());
  }

  private unitId(plan: UnitPlan): string {
    // DEC-D5: the caller may provide the unitId and still get idempotent prepare/commit.
    // Deriving one remains the fallback for callers that do not.
    return plan.unitId ?? plan.runId + ":" + createHash("sha256").update(plan.pairKey).digest("hex").slice(0, 16);
  }

  private async snapshot(plan: UnitPlan, unitId: string, planDigest: string): Promise<UnitSnapshot> {
    const targetBefore = await this.options.backend.readSkill(plan.target);
    const supportBefore = await Promise.all(
      plan.supportFiles.map(async (file) => ({
        path: file.path,
        content: await this.options.backend.readSupportFile(plan.target, file.path),
      })),
    );
    const sourceBefore = await Promise.all(
      plan.sources
        .filter((source) => source !== plan.target)
        .map(async (name) => ({ name, body: (await this.options.backend.readSkill(name)) ?? "" })),
    );
    return {
      schemaVersion: 1,
      unitId,
      planDigest,
      runId: plan.runId,
      target: plan.target,
      targetExists: plan.targetExists,
      targetBefore,
      targetAfter: plan.body,
      supportBefore,
      supportAfter: plan.supportFiles,
      sourceBefore,
      origin: plan.origin,
      summary: plan.summary,
      ...(plan.validationPlan === undefined ? {} : { validationPlan: plan.validationPlan }),
      createdAt: this.now(),
    };
  }

  async prepare(plan: UnitPlan) {
    const unitId = this.unitId(plan);
    const planDigest = digest(plan);
    const existing = this.prepared.get(unitId);
    if (existing !== undefined)
      return existing.digest === planDigest
        ? { ok: true as const, prepared: { unitId, planDigest } }
        : { ok: false as const, code: "unit-conflict" as const, message: "unitId already prepared with a different plan" };
    const snapshot = await this.snapshot(plan, unitId, planDigest);
    const path = await writeUnitSnapshot(this.options.io, this.options.home, snapshot);
    const journal: UnitJournal = {
      schemaVersion: 1,
      unitId,
      runId: plan.runId,
      planDigest,
      target: plan.target,
      sources: plan.sources,
      phase: "prepared",
      storageKey: unitStorageKey(unitId),
      snapshotSha256: createHash("sha256")
        .update(JSON.stringify(snapshot, null, 2) + "\n")
        .digest("hex"),
      updatedAt: this.now(),
    };
    await writeUnitJournal(this.options.io, this.options.home, journal);
    await this.options.onPhase?.("prepared");
    this.prepared.set(unitId, {
      plan,
      digest: planDigest,
      at: this.now(),
      snapshotSha256: createHash("sha256")
        .update(JSON.stringify(snapshot, null, 2) + "\n")
        .digest("hex"),
    });
    void path;
    return { ok: true as const, prepared: { unitId, planDigest } };
  }

  async commit(
    prepared: UnitPrepared,
    options?: { signal?: AbortSignal },
  ): Promise<{ ok: true; evidence: UnitEvidenceRecord; degraded?: boolean } | UnitFailure> {
    const running = this.commits.get(prepared.unitId);
    if (running !== undefined) return await running;
    const run = (): Promise<{ ok: true; evidence: UnitEvidenceRecord; degraded?: boolean } | UnitFailure> => this.commitOnce(prepared, options);
    const task = this.options.serial === undefined ? run() : this.options.serial(run);
    this.commits.set(prepared.unitId, task);
    try {
      return await task;
    } finally {
      this.commits.delete(prepared.unitId);
    }
  }

  private async commitOnce(
    prepared: UnitPrepared,
    options?: { signal?: AbortSignal },
  ): Promise<{ ok: true; evidence: UnitEvidenceRecord; degraded?: boolean } | UnitFailure> {
    const existing = await readUnitEvidence(this.options.io, this.options.home, prepared.unitId);
    if (existing !== null)
      return existing.planDigest === prepared.planDigest
        ? { ok: true as const, evidence: existing }
        : { ok: false as const, code: "unit-conflict" as const, message: "unit already committed with a different digest" };
    const stored = this.prepared.get(prepared.unitId);
    if (stored === undefined || stored.digest !== prepared.planDigest)
      return {
        ok: false as const,
        code: "unit-plan-missing" as const,
        message: "prepared plan is not in this process; manual recovery required",
      };
    if (options?.signal?.aborted === true)
      return { ok: false as const, code: "unit-commit-failed" as const, message: "cancelled before commit" };
    if (this.options.isActive !== undefined && !(await this.options.isActive(stored.plan.runId))) {
      return { ok: false as const, code: "unit-run-inactive" as const, message: "run is no longer active; refusing to commit" };
    }
    const journalBase = {
      schemaVersion: 1 as const,
      unitId: prepared.unitId,
      runId: stored.plan.runId,
      planDigest: stored.digest,
      target: stored.plan.target,
      sources: stored.plan.sources,
      storageKey: unitStorageKey(prepared.unitId),
      snapshotSha256: stored.snapshotSha256,
      updatedAt: this.now(),
    };
    let lock: TreeLock | undefined;
    let fenceLease: HomeFenceLease | undefined;
    let claim: UnitClaim | undefined;
    let stage: 'fence' | 'claim' | 'commit' = 'fence'
    const checkpoints: UnitJournalCheckpoint[] = [];
    const writePhase = async (phase: UnitJournalPhase, checkpointsNext: UnitJournal["checkpoints"] = checkpoints) => {
      // Fence checks belong to the backend's irreversible writes (its assertFence
      // callback), not to the unit's own journal/receipt writes. A fence lost
      // after target-written used to turn a committed unit into a reported
      // failure (M3-04); the journal is unit-scoped and remains useful.
      await writeUnitJournal(this.options.io, this.options.home, {
        ...journalBase,
        phase,
        checkpoints: checkpointsNext,
      });
      await this.options.onPhase?.(phase);
    };
    try {
      const acquired = await this.acquireTreeFence();
      fenceLease = acquired.fenceLease;
      lock = acquired.lock;
      this.options.onLock?.("tree");
      stage = 'claim'
      claim = await this.options.claim.acquire(stored.plan.target, stored.plan.runId);
      this.options.onLock?.("claim");
      // Re-read under the fence: another instance may have committed while we queued.
      const committedWhileWaiting = await readUnitEvidence(this.options.io, this.options.home, prepared.unitId);
      if (committedWhileWaiting !== null) {
        return committedWhileWaiting.planDigest === prepared.planDigest
          ? { ok: true as const, evidence: committedWhileWaiting }
          : { ok: false as const, code: "unit-conflict" as const, message: "unit already committed with a different digest" };
      }
      stage = 'commit'
      // One fence check immediately before the irreversible commit. After the
      // backend returns ok the tree is authoritative; later fence loss must not
      // rewrite that outcome (M3-04).
      if (lock !== undefined && !(await lock.assertHeld())) {
        return { ok: false as const, code: "unit-fence-failed" as const, message: "tree fence lost before commit" };
      }
      await writeUnitJournal(this.options.io, this.options.home, { ...journalBase, phase: "target-pending" });
      const result = await this.options.backend.commit(
        { ...stored.plan, unitId: prepared.unitId },
        async (phase, detail) => {
          if (phase === "support-pending") {
            await writePhase("support-pending");
            await this.options.onPhase?.("support-pending" as never);
            return;
          }
          if (phase === "target-applied") {
            await this.options.onPhase?.("target-applied" as never);
            return;
          }
          if (phase === "unit-written") {
            // No fence check: the receipt is the roll-forward evidence, and a
            // fence lost at this point must not stop it from being written.
            await writeUnitReceipt(this.options.io, this.options.home, {
              schemaVersion: 1,
              unitId: prepared.unitId,
              runId: stored.plan.runId,
              pairKey: stored.plan.pairKey,
              planDigest: stored.digest,
              target: stored.plan.target,
              archived: stored.plan.sources.filter((source) => source !== stored.plan.target),
              at: this.now(),
            });
            await writePhase("unit-written");
            return;
          }
          if (phase === "source-archiving" && detail?.source !== undefined) {
            checkpoints.push({
              source: detail.source,
              phase: "archived",
              hash: createHash("sha256")
                .update(stored.plan.expectedSourceBodies.find((item) => item.name === detail.source)?.body ?? "")
                .digest("hex"),
              at: this.now(),
            });
          }
          await writePhase(phase, checkpoints);
        },
        options?.signal,
        async () => lock !== undefined && (await lock.assertHeld()),
        this.options.serial === undefined ? undefined : { serialized: true },
      );
      if (!result.ok) {
        await writePhase("failed");
        return { ok: false as const, code: result.code ?? "unit-commit-failed", message: result.message };
      }
      const targetAfter = (await this.options.backend.readSkill(stored.plan.target)) ?? "";
      const evidence: UnitEvidenceRecord = {
        schemaVersion: 1,
        unitId: prepared.unitId,
        runId: stored.plan.runId,
        planDigest: stored.digest,
        state: "complete",
        target: {
          before: stored.plan.expectedTargetBody,
          after: targetAfter,
          supportDigest: createHash("sha256").update(JSON.stringify(stored.plan.supportFiles)).digest("hex"),
          created: !stored.plan.targetExists,
        },
        sources: stored.plan.sources
          .filter((source) => source !== stored.plan.target)
          .map((name) => ({
            name,
            before: stored.plan.expectedSourceBodies.find((item) => item.name === name)?.body ?? "",
            after: null,
            archived: (result.archived ?? []).includes(name),
            absorbedInto: stored.plan.target,
          })),
        mutations: result.mutations ?? 0,
        ...(stored.plan.validationPlan === undefined ? {} : { validationPlan: stored.plan.validationPlan }),
        at: this.now(),
      };
      // The backend already committed. A fence lost after commit is a degraded
      // completion, not a failed unit: write the evidence/receipt (roll-forward
      // inputs) and report success with degraded=true. Recovery/finalize can
      // still re-derive the same evidence from the journal and receipt.
      const fenceHeldAfterCommit = lock === undefined || await lock.assertHeld();
      const evidenceSha256 = unitEvidenceDigest(evidence);
      await writeUnitEvidence(this.options.io, this.options.home, evidence);
      await writeUnitReceipt(this.options.io, this.options.home, {
        schemaVersion: 1, unitId: prepared.unitId, runId: stored.plan.runId, pairKey: stored.plan.pairKey, planDigest: stored.digest,
        target: stored.plan.target, archived: stored.plan.sources.filter((source) => source !== stored.plan.target), at: this.now(), evidenceSha256,
      });
      await writePhase("committed", checkpoints);
      this.prepared.delete(prepared.unitId);
      return { ok: true as const, evidence, ...(fenceHeldAfterCommit ? {} : { degraded: true }) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        ok: false as const,
        code: message === "unit-fence-lost"
          ? ("unit-fence-failed" as const)
          : stage === "claim"
            ? ("unit-claim-failed" as const)
            : stage === "fence"
              ? ("unit-fence-failed" as const)
              : ("unit-commit-failed" as const),
        message,
      };
    } finally {
      try { await claim?.release() } finally {
        if (fenceLease !== undefined) await fenceLease.release();
        else await lock?.release();
      }
    }
  }

  async verify(ref: { unitId: string } | { runId: string }) {
    if ("unitId" in ref) return await readUnitEvidence(this.options.io, this.options.home, ref.unitId);
    const entries = (await readUnitIndex(this.options.io, this.options.home)).filter(entry => entry.runId === ref.runId);
    const all = await Promise.all(entries.map(async (entry) => readUnitEvidence(this.options.io, this.options.home, entry.unitId)));
    const found = all.filter((item): item is UnitEvidenceRecord => item !== null && item.runId === ref.runId);
    const only = found[0];
    return found.length === 0 ? null : found.length === 1 ? (only ?? null) : found;
  }

  private async withRecoveryFence<T>(task: () => Promise<T>): Promise<T> {
    const fence = this.options.resolveFence?.() ?? this.options.fence
    if (fence === undefined) return await task()
    return await fence.run(async () => await task())
  }

  /** Acquire the one tree fence (or a HomeAuthority fallback) and prove it is held. */
  private async acquireTreeFence(): Promise<{ fenceLease: HomeFenceLease; lock: TreeLock }> {
    let fenceLease: HomeFenceLease;
    const liveFence = this.options.resolveFence?.() ?? this.options.fence
    if (liveFence !== undefined) {
      fenceLease = await liveFence.acquire();
    } else {
      const fallback = sharedHomeAuthority({ home: this.options.home, waitMs: this.options.waitMs ?? 5000 });
      const fallbackLease: AuthorityLease | undefined = await fallback.lease("tree").catch(() => undefined);
      if (fallbackLease === undefined) throw new Error("tree lock unavailable");
      fenceLease = { lock: leaseAsTreeLock(fallbackLease), release: async () => { await fallbackLease.release() } };
    }
    if (!(await fenceLease.lock.assertHeld())) throw new Error("tree fence lost");
    return { fenceLease, lock: fenceLease.lock };
  }

  /** Finish the idempotent support writes from the prepared snapshot, or name the drift. */
  private async completeSupport(
    snapshot: NonNullable<Awaited<ReturnType<typeof readUnitSnapshot>>>,
    journal: NonNullable<Awaited<ReturnType<typeof readUnitJournal>>>,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
    let liveSupport = await Promise.all(snapshot.supportAfter.map(async file => ({ path: file.path, content: await this.options.backend.readSupportFile(snapshot.target, file.path) })))
    const supportMatches = (): boolean => liveSupport.every(file => file.content === (snapshot.supportAfter.find(item => item.path === file.path)?.content ?? null))
    if (supportMatches()) return { ok: true }
    if (!["support-pending", "sources-archived", "unit-written"].includes(journal.phase) || this.options.backend.restoreSupportFile === undefined)
      return { ok: false, message: "support file live hash does not match the prepared support; manual recovery required" }
    for (const file of snapshot.supportAfter) await this.options.backend.restoreSupportFile(snapshot.target, file.path, file.content)
    liveSupport = await Promise.all(snapshot.supportAfter.map(async file => ({ path: file.path, content: await this.options.backend.readSupportFile(snapshot.target, file.path) })))
    return supportMatches() ? { ok: true } : { ok: false, message: "support file could not be completed from the prepared snapshot" }
  }

  /** The complete evidence record both settlement paths write. */
  private async evidenceFor(
    unitId: string,
    snapshot: NonNullable<Awaited<ReturnType<typeof readUnitSnapshot>>>,
    journal: NonNullable<Awaited<ReturnType<typeof readUnitJournal>>>,
    targetAfter: string,
  ): Promise<UnitEvidenceRecord> {
    const checkpoints = journal.checkpoints ?? []
    return {
      schemaVersion: 1,
      unitId,
      runId: snapshot.runId,
      planDigest: snapshot.planDigest,
      state: "complete",
      target: {
        before: snapshot.targetBefore,
        after: targetAfter,
        supportDigest: createHash("sha256").update(JSON.stringify(snapshot.supportAfter)).digest("hex"),
        created: !snapshot.targetExists,
      },
      sources: snapshot.sourceBefore.map((source) => ({
        name: source.name,
        before: source.body,
        after: null,
        archived: checkpoints.some((item) => item.source === source.name),
        absorbedInto: snapshot.target,
      })),
      mutations: 0,
      ...(snapshot.validationPlan === undefined ? {} : { validationPlan: snapshot.validationPlan }),
      at: this.now(),
    }
  }

  async finalize(unitId: string) {
    return await this.withRecoveryFence(async () => this.finalizeUnlocked(unitId))
  }

  private async finalizeUnlocked(unitId: string) {
    const existing = await readUnitEvidence(this.options.io, this.options.home, unitId);
    if (existing !== null) return { ok: true as const, evidence: existing };
    const snapshot = await readUnitSnapshot(this.options.io, this.options.home, unitId);
    const journal = await readUnitJournal(this.options.io, this.options.home, unitId);
    const receipt = await readUnitReceipt(this.options.io, this.options.home, unitId);
    if (snapshot === null || journal === null || (journal.phase !== "committed" && receipt === null))
      return { ok: false as const, code: "unit-rollback-blocked" as const, message: "unit is not committed; manual recovery required" };
    if (
      receipt !== null &&
      (receipt.unitId !== unitId ||
        receipt.runId !== snapshot.runId ||
        receipt.planDigest !== snapshot.planDigest ||
        receipt.target !== snapshot.target)
    )
      return {
        ok: false as const,
        code: "unit-rollback-blocked" as const,
        message: "unit receipt does not match snapshot; manual recovery required",
      };
    const checkpoints = journal.checkpoints ?? [];
    const missing = snapshot.sourceBefore.filter((source) => !checkpoints.some((item) => item.source === source.name));
    if (missing.length > 0)
      return {
        ok: false as const,
        code: "unit-rollback-blocked" as const,
        message: "source checkpoint missing: " + missing.map((item) => item.name).join(","),
      };
    const liveTarget = await this.options.backend.readSkill(snapshot.target);
    if (liveTarget === null || !sameTarget(liveTarget, snapshot.targetAfter))
      return { ok: false as const, code: "unit-rollback-blocked" as const, message: "target live hash does not match the prepared target; manual recovery required" };
    const liveSources = await Promise.all(snapshot.sourceBefore.map(async source => ({ name: source.name, body: await this.options.backend.readSkill(source.name) })));
    const liveSource = liveSources.find(source => source.body !== null);
    if (liveSource !== undefined)
      return { ok: false as const, code: "unit-rollback-blocked" as const, message: "source is still live: " + liveSource.name };
    const support = await this.completeSupport(snapshot, journal)
    if (!support.ok) return { ok: false as const, code: "unit-rollback-blocked" as const, message: support.message }
    const evidence = await this.evidenceFor(unitId, snapshot, journal, (await this.options.backend.readSkill(snapshot.target)) ?? "")
    if (receipt?.evidenceSha256 !== undefined && unitEvidenceDigest(evidence) !== receipt.evidenceSha256)
      return { ok: false as const, code: "unit-rollback-blocked" as const, message: "receipt evidence hash does not match rebuilt evidence" };
    await writeUnitEvidence(this.options.io, this.options.home, evidence);
    if (journal.phase !== "committed")
      await writeUnitJournal(this.options.io, this.options.home, { ...journal, phase: "committed", checkpoints, updatedAt: this.now() });
    return { ok: true as const, evidence };
  }

  async rollForward(unitId: string) {
    return await this.withRecoveryFence(async () => this.rollForwardUnlocked(unitId))
  }

  private async rollForwardUnlocked(unitId: string) {
    const existing = await readUnitEvidence(this.options.io, this.options.home, unitId);
    if (existing !== null) return { ok: true as const, evidence: existing };
    const snapshot = await readUnitSnapshot(this.options.io, this.options.home, unitId);
    const journal = await readUnitJournal(this.options.io, this.options.home, unitId);
    if (snapshot === null || journal === null || !["target-written", "support-pending", "source-archiving", "sources-archived", "unit-written"].includes(journal.phase))
      return {
        ok: false as const,
        code: "unit-rollback-blocked" as const,
        message: "unit is not roll-forwardable; manual recovery required",
      };
    const checkpoints = journal.checkpoints ?? [];
    const missing = snapshot.sourceBefore.filter((source) => !checkpoints.some((item) => item.source === source.name));
    if (missing.length > 0)
      return {
        ok: false as const,
        code: "unit-rollback-blocked" as const,
        message: "source checkpoint missing: " + missing.map((item) => item.name).join(","),
      };
    const targetAfter = await this.options.backend.readSkill(snapshot.target);
    if (targetAfter === null || !sameTarget(targetAfter, snapshot.targetAfter))
      return { ok: false as const, code: "unit-rollback-blocked" as const, message: "target missing or drifted; manual recovery required" };
    const liveSources = await Promise.all(snapshot.sourceBefore.map(async source => ({ name: source.name, body: await this.options.backend.readSkill(source.name) })));
    const liveSource = liveSources.find(source => source.body !== null);
    if (liveSource !== undefined)
      return { ok: false as const, code: "unit-rollback-blocked" as const, message: "source is still live: " + liveSource.name };
    const support = await this.completeSupport(snapshot, journal)
    if (!support.ok) return { ok: false as const, code: "unit-rollback-blocked" as const, message: support.message }
    const evidence = await this.evidenceFor(unitId, snapshot, journal, targetAfter)
    await writeUnitEvidence(this.options.io, this.options.home, evidence);
    await writeUnitJournal(this.options.io, this.options.home, { ...journal, phase: "committed", checkpoints, updatedAt: this.now() });
    return { ok: true as const, evidence };
  }

  async rollback(ref: { unitId: string; reason: string }) {
    const evidence = await readUnitEvidence(this.options.io, this.options.home, ref.unitId);
    const receipt = await readUnitReceipt(this.options.io, this.options.home, ref.unitId);
    if (evidence !== null || receipt !== null)
      return { ok: false as const, code: "unit-committed" as const, message: "committed unit cannot roll back" };
    const snapshot = await readUnitSnapshot(this.options.io, this.options.home, ref.unitId);
    if (snapshot === null) return { ok: false as const, code: "unit-rollback-blocked" as const, message: "snapshot missing" };
    const journal = await readUnitJournal(this.options.io, this.options.home, ref.unitId);
    const fence = this.options.resolveFence?.() ?? this.options.fence
    if (fence !== undefined) {
      return await fence.run(async (lock) => await this.rollbackLocked(ref, snapshot, journal, lock))
    }
    const acquired = await this.acquireTreeFence()
    try {
      return await this.rollbackLocked(ref, snapshot, journal, acquired.lock)
    } finally {
      await acquired.fenceLease.release()
    }
  }

  private async rollbackLocked(
    ref: { unitId: string; reason: string },
    snapshot: NonNullable<Awaited<ReturnType<typeof readUnitSnapshot>>>,
    journal: Awaited<ReturnType<typeof readUnitJournal>>,
    lock: TreeLock,
  ) {
    let claim: UnitClaim | undefined
    try {
    claim = await this.options.claim.acquire(snapshot.target, snapshot.runId);
    this.options.onLock?.("claim");
    const currentTarget = await this.options.backend.readSkill(snapshot.target);
    if (currentTarget !== snapshot.targetBefore && !sameTarget(currentTarget, snapshot.targetAfter))
      return {
        ok: false as const,
        code: "unit-rollback-blocked" as const,
        message: "target drifted since snapshot; manual recovery required",
      };
    for (const source of snapshot.sourceBefore) {
      const current = await this.options.backend.readSkill(source.name);
      if (current !== null && current !== source.body)
        return { ok: false as const, code: "unit-rollback-blocked" as const, message: "source drifted since snapshot: " + source.name };
    }
    if (!(await lock.assertHeld()))
      return { ok: false as const, code: "unit-fence-failed" as const, message: "tree fence lost before target restore" };
    await this.options.backend.restoreTarget(snapshot.target, snapshot.targetBefore);
    for (const file of snapshot.supportBefore) {
      if (!(await lock.assertHeld()))
        return { ok: false as const, code: "unit-fence-failed" as const, message: "tree fence lost before support restore" };
      await this.options.backend.restoreSupportFile?.(snapshot.target, file.path, file.content);
    }
    for (const source of snapshot.sourceBefore) {
      if (!(await lock.assertHeld()))
        return { ok: false as const, code: "unit-fence-failed" as const, message: "tree fence lost before source restore" };
      await this.options.backend.restoreSource(source.name, source.body);
    }
    if (journal !== null)
      await writeUnitJournal(this.options.io, this.options.home, { ...journal, phase: "rolled-back", updatedAt: this.now() });
    const evidenceRecord: UnitEvidenceRecord = {
      schemaVersion: 1,
      unitId: ref.unitId,
      runId: snapshot.runId,
      planDigest: snapshot.planDigest,
      state: "target-only",
      target: { before: snapshot.targetBefore, after: snapshot.targetBefore ?? "", supportDigest: "", created: false },
      sources: snapshot.sourceBefore.map((source) => ({
        name: source.name,
        before: source.body,
        after: null,
        archived: false,
        absorbedInto: snapshot.target,
      })),
      mutations: 0,
      at: this.now(),
    };
    return { ok: true as const, evidence: evidenceRecord };
    } finally {
      await claim?.release()
    }
  }

  async cancel(unitId: string, reason: string) {
    const journal = await readUnitJournal(this.options.io, this.options.home, unitId);
    if (journal === null) return { ok: false, phase: "none" as const };
    if (journal.phase === "prepared" && this.prepared.has(unitId)) {
      this.prepared.delete(unitId);
      return { ok: true, phase: "prepared" as const };
    }
    if (
      journal.phase === "target-pending" ||
      journal.phase === "target-written" ||
      journal.phase === "source-archiving" ||
      journal.phase === "support-pending" ||
      journal.phase === "sources-archived" ||
      // M3-07: `unit-written` is a rollback-capable phase everywhere else
      // (rollback()/recovery accept it); cancel used to fall through to false.
      journal.phase === "unit-written"
    ) {
      const rolled = await this.rollback({ unitId, reason });
      return { ok: rolled.ok, phase: journal.phase };
    }
    return { ok: false, phase: journal.phase };
  }
}
