/** Snapshot/archive-retention methods merged onto SkillLibrary.prototype. */
import { join } from 'node:path'
import type { EvolutionIo } from './io.ts'
import type { SkillLimits } from './limits.ts'
import { DEFAULT_ARCHIVE_RETENTION_POLICY, DEFAULT_SUPPORT_FILE_CHAR_POLICY } from './limits.ts'
import type { Probe } from './probe.ts'
import { isAbsent, isPresent, isUnknown, probeList, probeMtime, probePresent } from './probe.ts'
import { archiveRetentionDays, SNAPSHOT_EXTRA_NAME_RE, isPreClearRefusal, listNames, type SkillActionResult, type SnapshotExtra, type SnapshotManifest } from './skill-store-contract.ts'
import type { SkillRootGate } from './skill-root-gate.ts'
import type { MutationLockPort } from './unit-kernel.ts'
import type { SkillSidecars } from './usage.ts'
import type { EvolutionSkillMutatedEvent } from './events.ts'
import { HISTORY_DIR } from './skill-history.ts'

export interface SkillSnapshotHost {
  readonly root: string
  readonly io: EvolutionIo
  readonly limits: SkillLimits
  readonly rootGate: SkillRootGate
  readonly sidecars: SkillSidecars
  dirOf(name: string): string
  lockPort(): MutationLockPort
  supportDirsUnlistable(dir: string): Promise<boolean>
  notifyMutation(event: EvolutionSkillMutatedEvent): void
  safeSnapshotEntryName(name: unknown): boolean
  archiveRetentionPolicy(): 'report' | 'prune'
  expiredArchives(): Promise<string[] | null>
  pruneExpiredArchives(): Promise<void>
  snapshotAllCore(reason?: string, extras?: SnapshotExtra[]): Promise<string>
  listSnapshots(): Promise<Probe<Array<{ path: string; createdAt: string; reason: string; manifest?: SnapshotManifest | null }>>>
  readSnapshotManifest(path: string): Promise<SnapshotManifest | null>
  readSnapshotExtras(path: string, known?: SnapshotManifest | null): Promise<SnapshotExtra[]>
  sanitizeSkippedNames(raw: unknown): string[]
  sanitizeExtraNames(raw: unknown): string[]
  restoreLatestSnapshotCore(extras?: SnapshotExtra[]): Promise<SkillActionResult & { extras?: SnapshotExtra[] }>
  restoreSnapshotIntoRoot(snapshotPath: string, known?: SnapshotManifest | null): Promise<void>
  retainSnapshots(keep: number): Promise<void>
}

/** Public snapshot/archive methods merged onto SkillLibrary.prototype. */
export interface SkillSnapshotPublic {
  archivedNames(): Promise<string[] | null>
  expiredArchives(): Promise<string[] | null>
  snapshotRecoveryAvailability(): Promise<string>
  safeSnapshotEntryName(name: unknown): boolean
  supportFileCharPolicy(): 'report' | 'enforce'
  archiveRetentionPolicy(): 'report' | 'prune'
  snapshotAll(reason?: string, extras?: SnapshotExtra[]): Promise<string>
  readSnapshotManifest(path: string): Promise<SnapshotManifest | null>
  listSnapshots(): Promise<Probe<Array<{ path: string; createdAt: string; reason: string; manifest?: SnapshotManifest | null }>>>
  readSnapshotExtras(path: string, known?: SnapshotManifest | null): Promise<SnapshotExtra[]>
  restoreLatestSnapshot(extras?: SnapshotExtra[]): Promise<SkillActionResult & { extras?: SnapshotExtra[] }>
}

export const skillSnapshotMethods = {
  async archivedNames(this: SkillSnapshotHost): Promise<string[] | null> {
    const listed = await probeList(this.io, join(this.root, '.archive'))
    if (isUnknown(listed)) return null
    return isPresent(listed) ? listed.value.slice() : []
  }

  ,async expiredArchives(this: SkillSnapshotHost): Promise<string[] | null> {
    const archiveRoot = join(this.root, '.archive')
    // Three-state read (N14), the same helper every other listing uses: a
    // version-control-free listing failure is UNKNOWN, and the report must say so
    // rather than claim nothing expired.
    const listed = await probeList(this.io, archiveRoot)
    if (isUnknown(listed)) return null
    if (!isPresent(listed)) return []
    if (!this.io.mtime) return null
    const cutoff = Date.now() - archiveRetentionDays() * 86_400_000
    const expired: string[] = []
    let undated = 0
    for (const entry of listed.value) {
      // N36: a failed mtime probe is not "not expired" — the entry is RETAINED (the safe direction)
      // and the count is reported, so a broken archive cannot look like a fully swept one.
      const probe = await probeMtime(this.io, join(archiveRoot, entry))
      if (isUnknown(probe)) {
        undated += 1
        continue
      }
      if (isAbsent(probe) || probe.value > cutoff) continue
      expired.push(entry)
    }
    if (undated > 0) console.warn(`skill-store: ${undated} archived entr(ies) could not be dated (mtime probe failed); they are retained — a failed probe never expires an entry`)
    return expired
  }

  /** V4 (design §16.6): support-file char policy, resolved at the call site. */
  ,supportFileCharPolicy(this: SkillSnapshotHost): 'report' | 'enforce' {
    return this.limits.supportFileCharPolicy ?? DEFAULT_SUPPORT_FILE_CHAR_POLICY
  }

  /** Retention policy resolved at the call site (absent limits object = report).
   * Public so a run report can say WHICH policy produced its numbers. */
  ,archiveRetentionPolicy(this: SkillSnapshotHost): 'report' | 'prune' {
    return this.limits.archiveRetention ?? DEFAULT_ARCHIVE_RETENTION_POLICY
  }

  ,async pruneExpiredArchives(this: SkillSnapshotHost): Promise<void> {
    // ONE listing site for both halves of retention (expiredArchives decides what
    // is expired; this only deletes what it named).
    const expired = await this.expiredArchives()
    if (expired === null) return
    for (const entry of expired) {
      const entryPath = join(this.root, '.archive', entry)
      await this.io.remove(entryPath).catch(() => {})
      console.warn(`skill-store: pruned archived skill "${entry}" (older than ${archiveRetentionDays()} days; recoverable from snapshots until they rotate)`)
    }
  }

  /**
   * Snapshot the recoverable skills state: active tree, usage/suppression
   * sidecars, `.archive/` and caller-supplied extras. `extras` are opaque
   * side files the Snapshot owner cares about (curator state); they are
   * listed in the manifest and only those names are ever read back.
   */
  ,async snapshotAll(this: SkillSnapshotHost, reason = 'pre-mutation', extras: SnapshotExtra[] = []): Promise<string> {
    // C2a-01: a snapshot copies the whole tree, so it must exclude ordinary
    // single-file writers just like archive/restore. The core body is separate
    // because restoreLatestSnapshot takes the same gate and calls it inside.
    return await this.rootGate.write(() => this.snapshotAllCore(reason, extras))
  }

  ,async snapshotAllCore(this: SkillSnapshotHost, reason = 'pre-mutation', extras: SnapshotExtra[] = []): Promise<string> {
    // v23 (ML-1): retention runs BEFORE the copy, so the snapshot does not
    // enshrine entries that are about to be pruned.
    // 0.5.0 V1: only the `prune` policy deletes; the default `report` names the
    // expired entries and leaves them alone (upstream's never-delete invariant,
    // and §14's "no automatic deletion"). The report reaches the operator through
    // the curator run report, not only through a warn line here.
    if (this.archiveRetentionPolicy() === 'prune') {
      await this.pruneExpiredArchives()
    } else {
      const expired = await this.expiredArchives()
      if (expired === null) {
        console.warn('skill-store: archive retention state UNKNOWN — the .archive listing could not be read (archiveRetention=report, nothing deleted)')
      } else if (expired.length > 0) {
        console.warn(`skill-store: ${expired.length} archived skill(s) past the ${archiveRetentionDays()}-day window kept (archiveRetention=report): ${expired.slice(0, 5).join(', ')}`)
      }
    }
    const backupRoot = join(this.root, '.backups')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    let dest = join(backupRoot, `skills-${stamp}`)
    // Same-millisecond collision guard: two snapshots in one ms (e.g.
    // restoreLatestSnapshot's pre-rollback snapshot racing the snapshot it is
    // about to restore from) used to share one directory, and the later copy
    // overwrote the earlier manifest — a restore then read the WRONG tree
    // (rc.42-audit-adjacent, flaked the boundary snapshot/restore test).
    while (await this.io.exists(dest)) {
      dest = join(backupRoot, `skills-${stamp}-${Math.random().toString(36).slice(2, 8)}`)
    }
    try {
      const names = await listNames(this.root, this.io)
      // Parallel copies: snapshot backups touch disjoint directories, and the
      // per-path write locks never contend (P2-6). A1-18 (v18): allSettled
      // (not all) so the cleanup below cannot race a still-running copy and
      // leave a manifest-less orphan directory behind.
      // V24-20b (v24): the copy joins the destructive-movers' probe discipline
      // (archive / restore / whole-tree restore all probe `hasWriteLock`
      // before touching a skill directory). A byte-writer mid-flight used to
      // surface either as an ENOENT copy failure (rename between the list and
      // the copy) or — worse — as a TEARSORED snapshot: the copy passed
      // SKILL.md before the rename and picked up support files after it, and
      // that mixed generation was exactly what restoreLatestSnapshot would
      // roll back to. A locked skill is now SKIPPED (recorded in the
      // manifest as `skipped`, not silently absent) — a partial-but-honest
      // snapshot beats a torn one.
      const skipped: string[] = []
      const copyable: string[] = []
      for (const name of names) {
        if (await this.supportDirsUnlistable(this.dirOf(name))) {
          console.warn(`skill-store: snapshot skipped "${name}" — its support directory could not be listed; the skill is recorded as skipped in the manifest`)
          skipped.push(name)
        } else {
          copyable.push(name)
        }
      }
      const copyResults = await Promise.allSettled(copyable.map(async (name) => {
        await this.io.copy(this.dirOf(name), join(dest, name))
      }))
      const copyFailure = copyResults.find((result): result is PromiseRejectedResult => result.status === 'rejected')
      if (copyFailure) throw copyFailure.reason
      // OPT-07 (2026-09): post-copy lock RE-PROBE. The probe above runs
      // before the copies; a byte-writer that started AFTER its skill was
      // probed but BEFORE its copy landed used to produce a torn snapshot
      // whose manifest still said `skipped: []` — restoreLatestSnapshot
      // would then roll the live tree back over that writer's landed bytes.
      // Re-probing keeps the manifest honest: any skill whose lock appeared
      // mid-copy is demoted to `skipped` (its copied bytes are suspect and
      // never referenced by a restore — restoreLatestSnapshot refuses an
      // incomplete snapshot outright, V27 G0.1). The stale directory copy
      // stays on disk but is unreachable through the manifest.
      const suspect: string[] = []
      for (const name of copyable) {
        if (await this.supportDirsUnlistable(this.dirOf(name))) suspect.push(name)
      }
      if (suspect.length > 0) {
        for (const name of suspect) {
          console.warn(`skill-store: snapshot demoted "${name}" to skipped — a write lock appeared while its copy ran; the copied bytes are suspect`)
        }
        for (const name of suspect) {
          copyable.splice(copyable.indexOf(name), 1)
        }
        skipped.push(...suspect)
      }
      // Sidecar co-snapshot: a rollback that restores the tree but leaves the
      // post-archival usage/suppression state behind would immediately let the
      // curator re-decide on stale records (rollback integrity).
      // SYS-G4-R7: the bodies come from the sidecar PORT (a v2 home keeps them
      // in the store domains); the snapshot itself stays a real directory, so
      // the backup remains readable by an operator and restorable by this code.
      const sidecars: string[] = []
      for (const name of ['.usage.json', '.curator-suppressed.json']) {
        const text = await this.sidecars.read(name)
        if (text !== null) {
          await this.io.writeText(join(dest, name), text)
          sidecars.push(name)
        }
      }
      // Archive co-snapshot: rollback must restore what was archived at snapshot
      // time too — archived skills are the recoverable history, and a restore
      // that leaves a post-run `.archive/` behind breaks the archive invariant
      // (Hermes curator_backup backs up `.archive/` as well).
      const archiveRoot = join(this.root, '.archive')
      let hasArchive = false
      if (await this.io.exists(archiveRoot)) {
        await this.io.copy(archiveRoot, join(dest, '.archive'))
        hasArchive = true
      }
      // v29 SK-08: invalid extras fail LOUD instead of two silent wrongs — an
      // out-of-grammar name used to be dropped with no result surface (the
      // data silently skipped every rollback), and a non-string name coerced
      // through RegExp.test then threw a bare TypeError inside path.join.
      // The manifest READER already sanitizes this shape (V27 G0.4); the
      // writer now refuses it at the same boundary.
      // The scan runs through the `unknown` element boundary on purpose: the
      // runtime payload may violate the declared SnapshotExtra shape (the
      // exact defect this guard refuses).
      const extrasAsUnknown = extras as unknown as Array<{ name?: unknown } | undefined>
      const rejectedExtras = extrasAsUnknown
        .filter(extra => typeof extra?.name !== 'string' || !SNAPSHOT_EXTRA_NAME_RE.test(extra.name))
        .map(extra => JSON.stringify(extra?.name ?? extra))
      if (rejectedExtras.length > 0) {
        throw new Error(`snapshotAll: refusing invalid snapshot extras (name must match ${SNAPSHOT_EXTRA_NAME_RE.source}): ${rejectedExtras.join(', ')}`)
      }
      const validExtras = extras
      const extraNames = validExtras.map(extra => extra.name)
      const extraResults = await Promise.allSettled(validExtras.map(async (extra) => {
        await this.io.writeText(join(dest, 'extras', extra.name), extra.content)
      }))
      const extraFailure = extraResults.find((result): result is PromiseRejectedResult => result.status === 'rejected')
      if (extraFailure) throw extraFailure.reason
      await this.io.writeText(join(dest, 'manifest.json'), JSON.stringify({
        reason,
        createdAt: new Date().toISOString(),
        skills: copyable,
        skipped,
        sidecars,
        hasArchive,
        extras: extraNames,
      }, null, 2))
      await this.retainSnapshots(5)
    } catch (error) {
      // P2-5 (v11): a mid-snapshot failure used to leave a manifest-less
      // orphan directory behind — retainSnapshots only counts listed
      // snapshots, so it was never reaped (unbounded growth on repeated
      // failures). Best-effort removal of the half-written snapshot.
      await this.io.remove(dest).catch(() => {})
      throw error
    }
    return dest
  }

  /** Read and normalize a snapshot manifest; null when the file is missing or unparsable. */
  /**
   * V26-03 (v25/v26): sanitize the manifest's `skipped` list before it can
   * reach a user-visible restore message. Entries must pass the same name
   * gate as snapshot entries (a corrupted or hand-edited manifest cannot
   * inject arbitrary text into the result), bounded to 50 entries of at most
   * 64 chars each (the name-rule maximum — real skill names always fit).
   */
  ,sanitizeSkippedNames(this: SkillSnapshotHost, raw: unknown): string[] {
    if (!Array.isArray(raw)) return []
    const out: string[] = []
    for (const entry of raw) {
      if (typeof entry !== 'string') continue
      if (!this.safeSnapshotEntryName(entry)) continue
      out.push(entry.length > 64 ? entry.slice(0, 64) : entry)
      if (out.length >= 50) break
    }
    return out
  }

  /**
   * V27 G0.4 (core-a-01): the per-entry gate `skipped` already has. A corrupted
   * or hand-edited manifest could carry `extras: [123]`: the array check passed,
   * `SNAPSHOT_EXTRA_NAME_RE.test(123)` coerced the number to the string "123"
   * and matched, and the value then threw `TypeError` inside `path.join` — which
   * `readSnapshotExtras` reached only AFTER a whole-tree restore had committed.
   * Extras are path components under `extras/`, so they take the entry gate too;
   * bounded like `skipped` so a hostile manifest cannot grow the read set.
   */
  ,sanitizeExtraNames(this: SkillSnapshotHost, raw: unknown): string[] {
    if (!Array.isArray(raw)) return []
    const out: string[] = []
    for (const entry of raw) {
      if (typeof entry !== 'string') continue
      if (!SNAPSHOT_EXTRA_NAME_RE.test(entry)) continue
      if (!this.safeSnapshotEntryName(entry)) continue
      out.push(entry)
      if (out.length >= 50) break
    }
    return out
  }

  ,async readSnapshotManifest(this: SkillSnapshotHost, path: string): Promise<SnapshotManifest | null> {
    const raw = await this.io.readText(join(path, 'manifest.json'))
    if (raw === null) return null
    try {
      const manifest = JSON.parse(raw) as Partial<SnapshotManifest>
      // A1-3 (v18): `skills` is the authoritative list that drives the
      // destructive clear. A manifest without it (or with a non-array value)
      // is invalid — returning `[]` here made restore clear the whole tree and
      // report success. The caller refuses an existing-but-invalid manifest
      // before touching the live tree.
      if (!Array.isArray(manifest.skills)) return null
      return {
        reason: typeof manifest.reason === 'string' ? manifest.reason : '',
        createdAt: typeof manifest.createdAt === 'string' ? manifest.createdAt : '',
        skills: manifest.skills,
        // V25-05 (v25): preserve the skipped list so the restore path can
        // surface the skills a whole-tree restore will NOT bring back.
        // V26-03 (v26): the list is SANITIZED before it can reach a
        // user-visible message — entries must pass the same name gate as
        // snapshot entries (a corrupted/hand-edited manifest cannot inject
        // arbitrary text), bounded to 50 entries × 64 chars (the name-rule
        // maximum).
        skipped: this.sanitizeSkippedNames(manifest.skipped),
        sidecars: Array.isArray(manifest.sidecars) ? manifest.sidecars : [],
        ...typeof manifest.hasArchive === 'boolean' ? { hasArchive: manifest.hasArchive } : {},
        extras: this.sanitizeExtraNames(manifest.extras),
      }
    } catch {
      return null
    }
  }

  /** Keep only the newest N snapshots (Hermes keep=5 parity); older ones are removed outright. */
  /**
   * G3/3.4: can a snapshot actually be used right now?
   *
   * The recovery messages used to promise "restore it from a snapshot" without asking whether a usable
   * snapshot exists (audit S1-01: the message promised recoverability from a chain that is five deep and
   * whose newest member held 9 of 35 skills). Three states, like every other reading here: a fragment
   * naming the usable snapshot, a fragment saying there is none, or a fragment saying the directory could
   * not be read - the caller embeds whichever it gets, so the sentence is generated by the capability.
   */
  ,async snapshotRecoveryAvailability(this: SkillSnapshotHost): Promise<string> {
    const listed = await this.listSnapshots()
    if (isUnknown(listed)) {
      return '快照目录读不出来（' + listed.reason + '）'
    }
    const latest = isPresent(listed) ? listed.value[0] : undefined
    if (!latest) return '当前没有可用快照'
    return '最新快照 ' + latest.path
  }

  ,async retainSnapshots(this: SkillSnapshotHost, keep: number): Promise<void> {
    const listed = await this.listSnapshots()
    // N14: an UNREADABLE .backups is not "no snapshots". Pruning nothing is the
    // only safe answer there (never delete what we cannot enumerate).
    if (isUnknown(listed)) {
      console.warn(`skill-store: snapshot retention skipped — the snapshot directory could not be listed (${listed.reason})`)
      return
    }
    const snapshots = isPresent(listed) ? listed.value : []
    for (const snapshot of snapshots.slice(keep)) {
      try {
        await this.io.remove(snapshot.path)
      } catch {
        // Best-effort pruning: a failed removal must not fail the snapshot itself.
      }
    }
  }

  /** Snapshots as a THREE-state read (N14): absent = no .backups directory,
   * unknown = it exists but could not be listed (a caller must not read a
   * failed listing as "no snapshots to restore"). */
  ,async listSnapshots(this: SkillSnapshotHost): Promise<Probe<Array<{ path: string; createdAt: string; reason: string; manifest?: SnapshotManifest | null }>>> {
    const backupRoot = join(this.root, '.backups')
    const listed = await probeList(this.io, backupRoot)
    if (!isPresent(listed)) return listed
    const out: Array<{ path: string; createdAt: string; reason: string; manifest?: SnapshotManifest | null }> = []
    for (const name of listed.value.sort().reverse()) {
      if (!name.startsWith('skills-')) continue
      let manifest: SnapshotManifest | null
      try {
        manifest = await this.readSnapshotManifest(join(backupRoot, name))
      } catch (error) {
        // One unreadable manifest must not poison snapshot creation: retention
        // used to reject here, and snapshotAllCore's catch then deleted the
        // snapshot it had just written (C2a-03). Surface it as an unreadable
        // orphan (oldest) so retention reaps it first and restore can skip it.
        out.push({ path: join(backupRoot, name), createdAt: '', reason: '清单读不出来或缺失（孤儿快照）', manifest: null })
        console.warn(`skill-store: snapshot manifest ${name} could not be read (${error instanceof Error ? error.message : String(error)}); treating it as an orphan`)
        continue
      }
      if (manifest === null) {
        // v23 (ML-2): a manifest-less/corrupt snapshot used to ESCAPE the
        // retention window entirely (list → skip → never reaped), and each
        // orphan is a full tree+.archive copy. Surface it with an empty
        // createdAt — the sort treats '' as oldest, so retainSnapshots evicts
        // orphans FIRST while a genuinely recent valid snapshot stays ahead.
        out.push({ path: join(backupRoot, name), createdAt: '', reason: '清单读不出来或缺失（孤儿快照）' })
        continue
      }
      out.push({ path: join(backupRoot, name), createdAt: manifest.createdAt, reason: manifest.reason, manifest })
    }
    // A1-21 (v18): the manifest's createdAt is the authoritative recency
    // (same-millisecond random-suffix names can sort wrongly by name).
    out.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '') || b.path.localeCompare(a.path))
    return probePresent(out)
  }

  /**
   * Read the extras of a snapshot, restricted to the names declared in the
   * manifest — an `extras/` directory is never listed directly, so unknown
   * files cannot leak back as state on the next restore.
   */
  ,async readSnapshotExtras(this: SkillSnapshotHost, path: string, known?: SnapshotManifest | null): Promise<SnapshotExtra[]> {
    const manifest = known === undefined ? await this.readSnapshotManifest(path) : known
    if (manifest === null) return []
    const extras: SnapshotExtra[] = []
    // manifest.extras was already sanitized by readSnapshotManifest (shape + name gate).
    for (const name of manifest.extras) {
      const content = await this.io.readText(join(path, 'extras', name))
      if (content !== null) extras.push({ name, content })
    }
    return extras
  }

  /**
   * Manifest-driven restore of the latest snapshot: active tree, sidecars,
   * `.archive/` and (for full-state snapshots) the extras read back by the
   * caller. `extras` are additionally written into the pre-rollback safety
   * snapshot so the rollback itself is undoable with the same state.
   */
  ,async restoreLatestSnapshot(this: SkillSnapshotHost, extras: SnapshotExtra[] = []): Promise<SkillActionResult & { extras?: SnapshotExtra[] }> {
    // C2a-01: whole-tree restore holds the same exclusive root gate as any
    // structural mutation. The core body calls snapshotAllCore so the gate is
    // not re-entered.
    return await this.rootGate.write(() => this.restoreLatestSnapshotCore(extras))
  }

  ,async restoreLatestSnapshotCore(this: SkillSnapshotHost, extras: SnapshotExtra[] = []): Promise<SkillActionResult & { extras?: SnapshotExtra[] }> {
    const listed = await this.listSnapshots()
    // N14: a failed listing is NOT "no snapshot" — say which one happened, and
    // refuse before the pre-rollback snapshot (nothing has changed yet).
    if (isUnknown(listed)) {
      return { ok: false, message: `拒绝快照恢复：快照目录读不出来（${listed.reason}）—— 未做任何改动。` }
    }
    const latest = isPresent(listed) ? listed.value[0] : undefined
    if (!latest) return { ok: false, message: '没有可用的技能快照。' }
    // v29 SK-07: the pre-rollback snapshot is the rollback INSURANCE, not part
    // of the restore — a failure taking it (win32 AV/indexer hold on the copy,
    // ENOSPC) used to reject raw out of this method before the E-13 rollback
    // machinery could speak. Nothing has been cleared at this point, so the
    // refusal is structured and says the tree is untouched.
    let preRollbackPath: string
    try {
      preRollbackPath = await this.snapshotAllCore('pre-rollback', extras)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return { ok: false, message: `在任何清理之前就拒绝了快照恢复：生成回滚前快照失败（${reason}）—— 活动目录树未改变。请解决快照写入失败后重试。` }
    }
    // V27 G0.4 (core-a-01): the extras read happens BEFORE the destructive
    // replace. It used to run after the commit point and outside the rollback
    // try, so a corrupt manifest (`extras: [123]`) or one real read failure
    // (EACCES/EBUSY — the seam maps only "missing" to null) threw once the tree
    // had already been replaced: the mutation event never fired (the catalog
    // kept serving the pre-restore view) and the caller was told the restore
    // failed even though it had succeeded — and retrying cleared the tree again.
    // Reading here means a bad manifest aborts before anything is cleared.
    // S1-E2: a real READ failure on the manifest/extras (transient win32 AV or
    // indexer hold) used to escape this method as a raw rejection BETWEEN the
    // two protected tries — the caller's structured SkillActionResult contract
    // broke exactly on the path the comment above claims is covered. Nothing
    // has been cleared, so the refusal is structured and retryable, matching
    // the pre-rollback posture above.
    const latestManifest = latest.manifest === undefined ? await this.readSnapshotManifest(latest.path) : latest.manifest
    let snapshotExtras: SnapshotExtra[]
    try {
      snapshotExtras = await this.readSnapshotExtras(latest.path, latestManifest)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      return { ok: false, message: `在任何清理之前就拒绝了快照恢复：读取快照清单或附属文件失败（${reason}）—— 活动目录树未改变。请解决读取失败后重试。` }
    }
    try {
      await this.restoreSnapshotIntoRoot(latest.path, latestManifest)
    } catch (error) {
      // 0.3.16 (E-13): the old shape cleared the active root and then restored
      // with NO protection — a damaged/incomplete snapshot left the tree
      // empty and the caller received a raw rejection. Roll back to the
      // pre-rollback snapshot just taken; if that fails too, name both paths
      // so the operator can rescue by hand.
      const reason = error instanceof Error ? error.message : String(error)
      try {
        await this.restoreSnapshotIntoRoot(preRollbackPath)
        return { ok: false, message: `快照恢复失败（${reason}）；活动目录树已回滚到回滚前的快照。` }
      } catch (rollbackError) {
        const rb = rollbackError instanceof Error ? rollbackError.message : String(rollbackError)
        // v28 G2.5 (CORE-SK-03): both failures were PRE-CLEAR refusals
        // (manifest / completeness / live-writer gates) — the active tree is
        // byte-identical to before the attempt, so the old "Rescue manually"
        // sent operators hand-rescuing an intact library (and repeated on
        // every retry while the writer held the lock).
        if (isPreClearRefusal(reason) && isPreClearRefusal(rb)) {
          return {
            ok: false,
            message: `在任何清理之前就拒绝了快照恢复； 活动目录树未改变。\n- 目标：${reason}\n- 回滚前快照：${rb}\n请解决原因（有存活的技能写入，或快照不完整）后重试 —— 无需手动抢救。`,
          }
        }
        return { ok: false, message: `快照恢复失败（${reason}），且回滚前快照的恢复也失败（${rb}）。请手动抢救：${preRollbackPath}（回滚前）、${latest.path}（目标）。` }
      }
    }
    // Whole-tree replacement: a single synthetic event invalidates the catalog
    // regardless of how many skills the restore touched (decision C).
    this.notifyMutation({ action: 'restore', name: 'snapshot' })
    // V27 G0.1 (core-a-10): a successful restore is always COMPLETE — an
    // incomplete snapshot is refused before the clear (see
    // `restoreSnapshotIntoRoot`), so there is no "skipped but restored" message
    // to render any more: the refusal names the skills instead.
    return {
      ok: true,
      message: `已从 ${latest.path} 恢复技能目录树`,
      path: latest.path,
      ...snapshotExtras.length === 0 ? {} : { extras: snapshotExtras },
    }
  }

  /**
   * Whole-tree replacement from one snapshot path (rc.50 P2-14): every
   * NON-system entry in the active root is cleared first, then the manifest
   * drives the repopulation (skills, sidecars, `.archive`). Extracted from
   * restoreLatestSnapshot so a failed restore can roll itself back (E-13).
   */
  ,async restoreSnapshotIntoRoot(this: SkillSnapshotHost, snapshotPath: string, known?: SnapshotManifest | null): Promise<void> {
    // A1-3 (v18): read and validate the manifest BEFORE clearing anything.
    // The old order cleared the active tree first, then treated an
    // unreadable/skills-less manifest as "restore nothing" and still reported
    // ok:true. A manifest.json that exists but cannot be parsed is corruption,
    // not a legacy snapshot, and must refuse before the destructive clear.
    const manifest = known === undefined ? await this.readSnapshotManifest(snapshotPath) : known
    if (manifest === null) {
      // A1-16 + P2-3 (v19): the refusal must precede EVERY destructive step.
      // The v18 shape cleared the active tree first and only then rejected a
      // manifest-less snapshot, so a manifest lost between listSnapshots and
      // this restore emptied the live library before failing.
      throw new Error(await this.io.exists(join(snapshotPath, 'manifest.json'))
        ? `snapshot ${snapshotPath} has an unreadable manifest.json; refusing to clear the active tree`
        : `snapshot ${snapshotPath} has no readable manifest.json; refusing to restore`)
    }
    {
      // A1-4 (v18): every manifest-declared name is a path component copied
      // into the skills root — reject traversal/absolute shapes up front.
      for (const name of [...manifest.skills, ...manifest.sidecars]) {
        if (!this.safeSnapshotEntryName(name)) {
          throw new Error(`snapshot ${snapshotPath} declares an unsafe entry name ${JSON.stringify(name)}; refusing to restore`)
        }
      }
      // V27 G0.1 (core-a-10): a snapshot that skipped skills is INCOMPLETE and
      // must never authorize the destructive clear. `snapshotAll` records every
      // skill it could not copy (a live byte-writer held its write lock) in
      // `manifest.skipped`, so such a snapshot holds everything EXCEPT those
      // skills; restoring it clears the live root and copies back only
      // `manifest.skills`, which DELETES the skipped skills from the live
      // library while reporting ok:true (v25 only added a message note). With
      // every skill locked the snapshot is empty and the whole library is wiped.
      // v24-20b (skip instead of tear) and v19 P1-2 (allow a genuinely empty
      // tree) are both right on their own; `skipped` was simply never consulted
      // for completeness. Restoring is therefore limited to COMPLETE snapshots:
      // the pre-rollback snapshot keeps the current tree, and the refusal names
      // the skills so the operator can retry once the writer has finished.
      if (manifest.skipped.length > 0) {
        throw new Error(
          `snapshot ${snapshotPath} is incomplete: ${manifest.skipped.length} skill(s) were skipped when it was taken `
          + `(a live writer held their write lock: ${manifest.skipped.join(', ')}); restoring it would clear the active tree `
          + 'without bringing them back — let the writer finish and take a fresh snapshot, then restore that one',
        )
      }
      // A1-3 (v18): a manifest that declares no skills while the snapshot
      // directory contains UNDECLARED entries is inconsistent (a corrupted/
      // truncated manifest); clearing to an empty tree would lose the live
      // library. P1-2 (v19): the allowed set is derived from the manifest's own
      // declaration — `snapshotAll` co-copies the usage/suppression sidecars
      // into the snapshot root and lists them in `manifest.sidecars`, so the
      // v18 hardcoded three-name list rejected every healthy empty-tree
      // snapshot and killed the rollback channel.
      if (manifest.skills.length === 0) {
        const snapshotEntries = await this.io.list(snapshotPath)
        const declared = new Set<string>(['manifest.json', 'extras', '.archive', ...manifest.skills, ...manifest.sidecars])
        const undeclared = snapshotEntries.filter(entry => !declared.has(entry))
        if (undeclared.length > 0) {
          throw new Error(`snapshot ${snapshotPath} declares no skills but contains undeclared entries (${undeclared.join(', ')}); refusing to clear the active tree`)
        }
      }
    }
    let rootEntries: string[]
    try {
      rootEntries = await this.io.list(this.root)
    } catch (error) {
      // S1.4 (v37 P1-5): a failed root listing must NOT read as "no entries".
      // The clear loop below would silently degrade into a merge (post-snapshot
      // skills survive), the live-writer refusal right after it would never run,
      // and the caller was still told ok:true.
      throw new Error(`snapshot restore refused: the skill root could not be listed (${error instanceof Error ? error.message : String(error)}) — nothing was changed`)
    }
    // A1-7 (v18): the snapshot channel has no writer probe in v17. Refuse while
    // a skill writer is active; dead lock residue is swept first so a crashed
    // writer does not block recovery. Root-level sidecar locks are checked the
    // same way (a live `.usage.json.lock` must not be deleted by the clear).
    for (const entry of rootEntries) {
      if (entry === '.archive' || entry === '.backups' || entry === '.mutations.json' || entry === '.curator-suppressed.json' || entry === HISTORY_DIR) continue
      if (entry.startsWith('.unit-')) continue
      const dir = join(this.root, entry)
      if (await this.io.exists(join(dir, 'SKILL.md'))) {
        if (await this.supportDirsUnlistable(dir)) {
          throw new Error(`snapshot restore refused: skill "${entry}" is being written (write lock present); retry once the write completes`)
        }
      }
    }
    // A1-19 (v18): a snapshot that does not carry `.curator-suppressed.json`
    // must roll the live one away too (otherwise a post-snapshot suppression
    // survives as a ghost). The manifest branch copies it back when present.
    const restoresSuppressed = manifest.sidecars.includes('.curator-suppressed.json')
    // F-316 (0.3.25): only the system directories and the durable sidecars are
    // survived by a snapshot restore. A dot-entry that appeared AFTER the
    // snapshot (e.g. a fresh `.usage.json`) used to be kept by the blanket
    // `startsWith('.')` skip, leaving a ghost record that disagrees with the
    // restored tree (E-15 self-heal could converge, but the intermediate state
    // is observable). Usage is derived data — the next curator run seeds
    // empty records — so it is dropped with the tree; the mutation audit is
    // real history and stays. `.curator-suppressed.json` is a co-snapshotted
    // sidecar and comes back with the snapshot (a later suppression made after
    // the snapshot is rolled back with it — the correct rollback semantics).
    // A1-7 (v18): lock files are protocol state, never snapshot content; the
    // clear skips them (a live one was refused above, a dead one swept).
    // G3/3.1 (audit 3.1 + 1.6): the clear set is DERIVED and it is REPORTED before anything is removed.
    // Until this guard the loop walked the LIVE root and removed whatever the snapshot did not declare,
    // so "what will this restore delete" was stated nowhere; the only protection was the completeness
    // gate above. `doomed` is the derived difference: live entries minus the survival set minus every
    // name the manifest declares. It is warned about here and then used as the loop itself.
    const declared = new Set<string>([...manifest.skills, ...manifest.sidecars])
    const doomed = rootEntries.filter((entry) => {
      if (entry === '.archive' || entry === '.backups' || entry === '.mutations.json') return false
      if (entry === HISTORY_DIR) return false
      if (entry.startsWith('.unit-')) return false
      if (entry === '.curator-suppressed.json' && restoresSuppressed) return false
      return !declared.has(entry)
    })
    if (doomed.length > 0) {
      console.warn('skill-store: snapshot restore will delete ' + String(doomed.length) + ' live entr(y|ies) the snapshot does not declare: ' + doomed.join(', '))
    }
    for (const entry of doomed) {
      // SYS-G4-R7: a sidecar body has no live file under a v2 home; the port
      // owns dropping it (usage is derived data, suppressed follows the manifest).
      if (this.sidecars.owns(entry)) await this.sidecars.remove(entry)
      else await this.io.remove(join(this.root, entry))
    }
    // P2-3 (v19): `manifest` is non-null here — the refusal above precedes the
    // clear, so this branch cannot leave an emptied tree behind.
    for (const name of manifest.skills) {
      await this.io.copy(join(snapshotPath, name), join(this.root, name))
    }
    for (const sidecar of manifest.sidecars) {
      // The snapshot body is a real file; the live sidecar goes through the port.
      const text = await this.io.readText(join(snapshotPath, sidecar))
      if (text === null) throw new Error(`snapshot restore refused: the manifest declares sidecar "${sidecar}" but the snapshot does not carry it`)
      await this.sidecars.write(sidecar, text)
    }
    {
      // Archive is part of the whole-state rollback: a snapshot that carried
      // `.archive/` replaces the current one; a snapshot with no archive
      // means the archive content post-dates it, so it is rolled away too
      // (the pre-rollback snapshot above preserved it). Legacy manifests
      // without the field leave `.archive` untouched.
      const archiveRoot = join(this.root, '.archive')
      if (manifest.hasArchive === true) {
        await this.io.remove(archiveRoot)
        await this.io.copy(join(snapshotPath, '.archive'), archiveRoot)
      } else if (manifest.hasArchive === false) {
        await this.io.remove(archiveRoot)
      }
    }
    // P3 (v17): the snapshot channel has the same stranded-lock hazard as
    // restoreFromArchive (v16 fixed only that entry point) — a writer lock
    // that rode into the snapshot rides back into the live root here, where
    // its live-pid body structurally closes the writers' self-heal. Sweep it
    // through the lock port (best effort) — the old empty `io.list` loop did
    // no sweep AND a failed listing after a COMMITTED restore made the caller
    // report "restore failed" and run the rollback a second time (C2a-02).
    try { await this.lockPort().repair?.() } catch (error) {
      console.warn('evolution-skill-store: restore succeeded but stale lock repair failed: ' + (error instanceof Error ? error.message : String(error)))
    }
  }
}
