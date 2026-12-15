/** Skill-store contracts and top-level helpers (split from skill-store.ts). */
import { join, resolve } from 'node:path'
import { evolutionHome } from './state-store.ts'
import { contentHash } from './mutations.ts'
import type { RevisionAnchor } from './skill-revision.ts'
import type { UnitHead } from './skill-history.ts'
import { currentReviewContext } from './review-context.ts'
import { isReviewChannelSession } from './review-channel.ts'
import { isCommittedWarning, type EvolutionIo } from './io.ts'
import { SUPPORT_DIRS, WIN32_RESERVED_DEVICE_NAMES } from './constants.ts'
import { splitFrontmatter, joinFrontmatter } from './frontmatter.ts'
import { selectSections } from './section-selection.ts'
import type { EvolutionSkillMutatedEvent } from './events.ts'

export interface SkillSummary {
  name: string
  description: string
  path: string
  protectedBy: string | null
  /** A1-17 (v18): the marker probe itself failed (EACCES/EIO), so "no marker"
   * cannot be told apart from "directory unreadable". Consumers must treat this
   * as protected, never as unprotected.
   * v41: this flag and `protectedBy` ARE the read three-state —
   * (null, false) = no marker, (X, false) = present, (_, true) = unreadable.
   * Read them together, never this flag alone; it is a published field, so the
   * encoding stays (core's `Probe<T>` is for internal decisions, not for this
   * contract). */
  protectionUnknown: boolean
  managed: boolean
  /** E-11 (v18): the frontmatter `whenToUse` routing hint, published so the
   * platform catalog keeps it while this provider shadows the upstream
   * filesystem provider. Absent when the frontmatter has none. */
  whenToUse?: string
  /** v35 C11: the whole SKILL.md body, present only for
   * {@link SkillLibrary.list} calls that pass `{ withContent: true }`. A consumer
   * that needs both the summary fields and the body (tree hashing, enrichment,
   * drift scans) saves the second per-skill read; the default stays body-free so
   * the common listing does not hold a whole tree in memory. */
  content?: string
  /** T2-07/A22: the parsed frontmatter record, present only for
   * {@link SkillLibrary.list} calls that pass `{ withFrontmatter: true }`. The
   * listing parses the file it already read, so a consumer that derives a policy
   * from frontmatter (the catalog’s invocation map) shares that ONE read instead
   * of paying a second per-skill read. Absent when the file carries no parseable
   * frontmatter — the same posture as its description. */
  frontmatter?: Record<string, unknown>
}

/**
 * Stage-time anchor for a full-content write (v35 C9): the sha256 the caller read
 * when it staged the plan, or `absent` when the target did not exist then. The
 * library compares it against the bytes it reads INSIDE the write's own lock — the
 * same read the write commits — so a concurrent writer landing between staging and
 * commit is refused instead of silently overwritten.
 */
export type WriteAnchor = { readonly sha256: string } | { readonly absent: true }

/**
 * What the write lock observed about an anchor target.
 * - `match`: the anchor holds; the write proceeds.
 * - `drift`: the target exists with different bytes.
 * - `missing`: the target does not exist (an `absent` anchor `match`es this).
 */
export type AnchorVerdict = 'match' | 'drift' | 'missing'

/**
 * Evaluate a stage-time anchor against the bytes a locked read observed.
 * @param anchor - the caller's anchor, or `undefined` for an unanchored write.
 * @param current - the bytes the write lock read (`null` = the target is absent).
 * @returns `match` when the write may proceed, otherwise the refusal verdict.
 */
export function anchorVerdict(anchor: WriteAnchor | undefined, current: string | null): AnchorVerdict {
  if (anchor === undefined) return 'match'
  if ('absent' in anchor) return current === null ? 'match' : 'drift'
  if (current === null) return 'missing'
  return contentHash(current) === anchor.sha256 ? 'match' : 'drift'
}

/**
 * Build the refusal for a skill write whose anchor did not hold. The wording is
 * the library's own; a caller with staged-replay wording (the skill tool, the
 * review plan) re-words it from {@link SkillActionResult.anchor}.
 * @param name - the skill name the refusal names.
 * @param verdict - the non-matching verdict.
 * @returns the refusal result (nothing was written).
 */
export function anchorRefusal(name: string, verdict: Exclude<AnchorVerdict, 'match'>): SkillActionResult {
  return {
    ok: false,
    stale: true,
    anchor: verdict,
    message: verdict === 'missing'
      ? `技能「${name}」不存在。`
      : `技能 "${name}" 在读取之后被改动过；为避免覆盖更新的内容，本次写入被拒绝。`,
  }
}

/**
 * Refusal for a target the locked read could not verify at all (EISDIR, an
 * unreadable file). A staged replay reports "could not be verified" instead of
 * propagating an exception: nothing was read, so nothing can have been written.
 * @param name - the owning skill name.
 * @param filePath - the support-file path, or `null` for the skill body.
 * @returns the refusal result.
 */
export function anchorUnverifiable(name: string, filePath: string | null): SkillActionResult {
  return {
    ok: false,
    stale: true,
    anchor: 'drift',
    message: filePath === null
      ? `无法读取技能 "${name}" 以校验暂存内容。`
      : `无法读取技能 "${name}" 的支撑文件 "${filePath}" 以校验暂存内容。`,
  }
}

/** Refusal for a support-file write/remove whose anchor did not hold. */
export function anchorRefusalFile(name: string, filePath: string, verdict: Exclude<AnchorVerdict, 'match'>): SkillActionResult {
  return {
    ok: false,
    stale: true,
    anchor: verdict,
    message: verdict === 'missing'
      ? `文件「${filePath}」不在技能「${name}」里。`
      : `技能 "${name}" 的支撑文件 "${filePath}" 在读取之后被改动过；为避免覆盖更新的内容，本次写入被拒绝。`,
  }
}

/**
 * v43 S2-14 (FLOW2-1/flow-3): the target could not be READ at all — EISDIR, an
 * unreadable file, a failing backend. `io.readText` returns null only for a
 * genuinely missing path and throws for everything else, so a raw errno used to
 * escape `update` / `patch` / `write_file` to the model while the remove path had
 * classified the same condition since A-5 (v15). Structured refusal, nothing
 * written.
 *
 * @param label - `name` or `name/filePath`, as the caller's surface names it.
 * @param error - the read failure.
 * @returns the refusal result.
 */
export function unreadableTarget(label: string, error: unknown): SkillActionResult {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
    ?? (typeof error === 'string' && error.startsWith('EISDIR') ? 'EISDIR' : undefined)
  const detail = code === 'EISDIR'
    ? 'the path is a DIRECTORY, not a file'
    : error instanceof Error ? error.message : String(error)
  return { ok: false, message: `读不出「${label}」：${detail}。没有写入任何内容。` }
}

export interface SkillActionResult {
  ok: boolean
  message: string
  /**
   * Machine refusal code, when the mutator knows one. The approval replay maps
   * `SKILL_STALE_VERSION` to a re-stageable refusal; everything else stays a
   * generic replay failure. Only refusals that a caller can act on differently
   * carry one; absent means "no typed reason".
   */
  code?: string
  path?: string
  /** Frontmatter keys auto-quoted for catalog-loadable YAML (0.3.11) — set
   * only when the write path modified the block. */
  normalizedFrontmatterFields?: string[]
  /** 0.3.18 (E-68): patch produced byte-identical content (old===new) — no
   * write, no audit, no mutation event; callers must not count a patch. */
  noop?: boolean
  /** Set when the caller passed a {@link WriteAnchor} that the locked read did
   * not satisfy: nothing was written. Carries {@link SkillActionResult.anchor}
   * so a caller with staged-replay wording can translate it (v35 C9). */
  stale?: true
  /** The locked read's verdict for the caller's anchor. */
  anchor?: AnchorVerdict
  /** Committed bytes of this write; null for a removal. */
  after?: string | null
  /** Non-fatal degradations the caller must surface (C1-05: content history not recorded). */
  warnings?: readonly string[]
}

/**
 * One incremental section edit: replace a whole H2 content area or an exact sub-block.
 */
export interface SkillSectionEdit {
  /** Exact `##` heading title (without the leading `## `). */
  heading: string
  /** Optional inclusive content anchors; both must be provided together. */
  start?: string
  end?: string
  /** Replacement content (without the `##` heading line for a whole-section edit). */
  content: string
}

/** F-20 (v18): the character rule shared by support-file names and snapshot
 * `extras/` entry names. The two exported names used to carry the same literal
 * independently; both now derive from this one. */
export const SUPPORT_ENTRY_NAME_RE = /^[a-z0-9][a-z0-9._-]*$/

/** Extra file name carried inside a snapshot's `extras/` directory. */
export const SNAPSHOT_EXTRA_NAME_RE = SUPPORT_ENTRY_NAME_RE

/** An opaque side file stored under a snapshot's `extras/` (curator state etc.). */
export interface SnapshotExtra {
  name: string
  content: string
}

/** Normalized manifest of a skills snapshot. */
export interface SnapshotManifest {
  reason: string
  createdAt: string
  /** Active skill names at snapshot time. */
  skills: string[]
  /** V25-05 (v25): skills that were SKIPPED by the write-lock probe at
   * snapshot time (a live byte-writer held them) — they are NOT in the
   * snapshot directory and are NOT restored by a whole-tree restore, which
   * clears the live tree and copies back only `skills`. Consumers must
   * surface this list; restore reports it in its result message. Absent
   * (empty) on pre-0.3.67 manifests. */
  skipped: string[]
  /** Co-copied sidecar file names (usage/suppression). */
  sidecars: string[]
  /** Whether `.archive/` was co-copied; absent on legacy manifests (do not touch archive on restore). */
  hasArchive?: boolean
  /** Extras declared under `extras/`; only these names are ever read back. */
  extras: string[]
}

/** Who is writing: a foreground user-directed tool call, or the autonomous review/curator pipeline. */
export type WriteOrigin = 'foreground' | 'subagent' | 'background_review'

/** Options for `SkillLibrary.archive`. The absorbed-into name and the archival reason are distinct fields. */
export interface ArchiveOptions {
  /** Umbrella skill this one was consolidated into; when set it must exist (consolidate semantics). */
  absorbedInto?: string
  /** Human-readable reason written to `.archive-reason`; default derives from `absorbedInto`. */
  reason?: string
  /** Permit archiving a bundled skill (curator prune-builtins only; hub-installed and pinned stay protected). */
  allowBundled?: boolean
  /** Unit shared with the rest of a multi-skill transaction (merge). */
  unitId?: string
  /** Cross-skill landmark for the unit; a merge source names the target. */
  unitHead?: UnitHead
}

/** One multi-skill merge commit: target body + support files, with the source names it absorbs. */
export interface CommitMergePlan {
  /** The merge UnitTransaction already holds the home fence; nested tree writes must not re-acquire it. */
  readonly nested?: boolean
  readonly runId?: string
  /** The unit transaction id; history must record this exact id for undo. */
  readonly unitId?: string
  readonly target: string
  /** Whether the target already exists. The caller planned this; commit re-checks it. */
  readonly targetExists: boolean
  readonly sources: readonly string[]
  readonly body: string
  readonly supportFiles: readonly { readonly path: string; readonly content: string }[]
  /** Plan-time target body; null for a create. */
  readonly expectedTargetBody: string | null
  readonly expectedSourceBodies: readonly { readonly name: string; readonly body: string }[]
  /** Stage limits snapshot; absent uses the deployed store limits. */
  readonly limits?: import('./limits.ts').SkillLimits
  readonly targetRevision?: RevisionAnchor
  readonly sourceRevisions?: Readonly<Record<string, RevisionAnchor>>
  readonly supportDigest?: string
  readonly origin: WriteOrigin
  readonly summary: string
  /** Real write-phase callback used by UnitTransaction; not persisted. */
  readonly onPhase?: (phase: 'target-pending' | 'target-applied' | 'target-written' | 'source-archiving' | 'sources-archived' | 'support-pending' | 'unit-written', detail?: { source?: string }) => void | Promise<void>
  /** Phase-boundary cancellation; checked before target/source writes. */
  readonly signal?: AbortSignal
  /** Tree-fence guard; checked before every tree/source write. */
  readonly assertFence?: () => Promise<boolean>
}

export interface CommitMergeResult {
  readonly ok: boolean
  readonly message: string
  /** Typed refusal kind for the revision CAS (target/source/support changed after the plan). */
  readonly code?: 'target-changed' | 'source-changed' | 'support-changed'
  readonly unitId?: string
  readonly targetPath?: string
  readonly archived?: readonly string[]
  /** One per skill written: target + each source. */
  readonly mutations?: number
  /** The commit landed, but a post-commit fence step failed (M3-04). */
  readonly degraded?: boolean
}

export function skillsRoot(env: NodeJS.ProcessEnv = process.env): string {
  // 0.68.0: family-owned skills live under `<DSH_HOME>/evolution/skills`, a
  // root the platform skill-filesystem does not scan. The old
  // `<DSH_HOME>/skills` remains the platform/native root; migration moves only
  // proven family-owned entries (see skill-root-migration.ts / DCR-01).
  return join(evolutionHome(env), 'skills')
}

/** 0.3.18 (S4.1, E-30): the ONE root resolution for every member that reads
 * the skills tree — tool-skill-manage / evolution-skill-catalog / skill-usage
 * / evolution-learning-graph used to each resolve `config.root || skillsRoot()`
 * (and the graph ignored config entirely). Empty/whitespace config falls
 * through to the default; callers pass their raw Config. The optional field is
 * declared `| undefined` so a config object whose root field is explicitly
 * `string | undefined` still assignable under exactOptionalPropertyTypes.
 * P2-31 core half (S2.2 batch, PLAN 2026-09-16): an explicit non-empty root
 * is `resolve()`d — the same normalization `evolutionRoot` applies and the
 * same one upstream skill-filesystem applies to `customSkillDirs`
 * (`(config.customSkillDirs ?? []).map(root => resolve(root))`). The former
 * verbatim return left a RELATIVE config root CWD-relative, so the family's
 * skill tree moved with the host process's launch directory while every
 * absolute consumer (watchers, the platform catalog) resolved it — a
 * split-brain tree; a trailing slash or `..` segment likewise landed
 * unnormalized. A clean absolute root is byte-identical (resolve is a no-op). */
export function resolveSkillsRoot(config: { root?: string | undefined } = {}): string {
  const explicit = (config.root ?? '').trim()
  return explicit ? resolve(explicit) : skillsRoot()
}

/** E-7 (v18) → V27 G2.4 (M-08): every family row reads ONE root key. `root` is
 * canonical; the `skillsRoot` alias was honoured for one minor version and its
 * window closed at 0.3.65 — it is now two releases past expiry, so this
 * resolver no longer reads it at all. A deployment that still sets the alias
 * must fail LOUDLY at load (see {@link assertSkillsRootAliasRetired}): silently
 * ignoring a config key leaves the deployment pointing at a root nobody reads,
 * which is the worst form of compatibility.
 * @param config - the raw plugin config.
 * @returns the effective root (empty when the key is unset or blank).
 */
export function resolveRootConfig(config: { root?: string | undefined } = {}): { root: string } {
  return { root: (config.root ?? '').trim() }
}

/** V27 G2.4 (M-08): the retirement gate for the expired `skillsRoot` alias.
 * Called at each plugin's load boundary (before the root is resolved), it turns
 * a stale key into an explicit load error naming the replacement — the
 * fail-loud form the plan requires instead of a silent no-op.
 * @param config - the raw plugin config (the alias field stays DECLARED in each
 * schema so the loader can hand it here instead of dropping it).
 */
export function assertSkillsRootAliasRetired(config: { skillsRoot?: string | undefined } = {}): void {
  if ((config.skillsRoot ?? '').trim() !== '') {
    throw new Error('evolution: config "skillsRoot" was removed after 0.3.65 — rename the key to "root" (the alias is no longer honoured)')
  }
}

/**
 * Map a requesting session onto the two origin surfaces (rc.44 plan M2-2.3):
 * the APPROVAL surface treats every delegated subagent as the autonomous
 * review channel, while the LIBRARY surface keeps the Hermes distinction -
 * the review fork is 'background_review' (the pinned guard blocks its
 * writes) and any other subagent is 'subagent' (agent-authored, not
 * review-channel). `isReview` marks the caller as the background review
 * pipeline itself. Single source: the two tools and the review executor all
 * read this table instead of re-deriving it.
 */
export function resolveOrigins(
  headerOrigin: string | undefined,
  isReview = false,
): { approval: 'foreground' | 'background_review'; library: WriteOrigin } {
  if (isReview) return { approval: 'background_review', library: 'background_review' }
  if (headerOrigin === 'subagent') return { approval: 'background_review', library: 'subagent' }
  return { approval: 'foreground', library: 'foreground' }
}

/** Minimal structural view of a tool execution context, so the helper below
 * stays decoupled from the platform's exec type (extra fields are ignored). */
export interface EvolutionExecOriginView {
  agent?: {
    session?: {
      id?: unknown
      header?: { origin?: string }
    }
  }
}

/**
 * S1-E8 (0.3.80): ONE exec→origins resolution for the two write tools — reads
 * the session header origin AND the v37 S2.2 review-channel session mark, so a
 * tool cannot forget the mark half (tool-memory shipped without it, which
 * mislabeled every inject-mode review memory write as `foreground` and let it
 * bypass staging under `stageForeground: false`).
 * Single source: both tools call this instead of re-deriving the pair.
 */
export function resolveExecOrigins(
  exec: EvolutionExecOriginView | undefined,
): { approval: 'foreground' | 'background_review'; library: WriteOrigin } {
  if (currentReviewContext() !== undefined) return { approval: 'background_review', library: 'background_review' }
  const session = exec?.agent?.session
  return resolveOrigins(
    session?.header?.origin,
    isReviewChannelSession(typeof session?.id === 'string' ? session.id : undefined),
  )
}

export function skillDir(root: string, name: string): string {
  return join(root, name)
}

/** Dot-prefixed on-disk marker name. SINGLE source: `list()` matches directory
 * entries against this name, and path builders must never hardcode a marker
 * literal (N-1: the rc.49 exists()-probe convergence dropped the dot,
 * poisoning every protectedBy/managed report). Exported for cross-package
 * consumers that must probe markers without re-deriving the name (curator's
 * archive-copy bundled probe, 0.3.26 V4-02). */
export function markerEntryName(marker: 'bundled' | 'hub-installed' | 'pinned' | 'hermes-managed'): string {
  return `.${marker}`
}

/** v23 (ML-1): `.archive` retention window (see pruneExpiredArchives). */
const ARCHIVE_RETENTION_DAYS = 365

/** The archive-retention window in days (the ledger's bounded-store cap). */
export function archiveRetentionDays(): number {
  return ARCHIVE_RETENTION_DAYS
}

export function markerPath(dir: string, marker: 'bundled' | 'hub-installed' | 'pinned' | 'hermes-managed'): string {
  return join(dir, markerEntryName(marker))
}

export function isCommittedOnly(error: unknown): boolean {
  return isCommittedWarning(error)
}

/** v28 G2.5 (CORE-SK-03): every pre-clear refusal in restoreSnapshotIntoRoot
 * says "refus…" (manifest / traversal / live-writer gates) or "is incomplete"
 * (completeness gate). Anything else thrown from that method means the
 * destructive clear already happened and a rollback is load-bearing. */
export function isPreClearRefusal(message: string): boolean {
  return message.includes('refus') || message.includes('is incomplete')
}

export async function listNames(root: string, io: EvolutionIo): Promise<string[]> {
  const entries = await io.list(root)
  const names: string[] = []
  for (const entry of entries) {
    if (entry.startsWith('.')) continue
    if (await io.exists(join(root, entry, 'SKILL.md'))) names.push(entry)
  }
  return names.sort()
}

/** C-18: support file names are restricted to the
 * RESTRUCTURE_TARGET_RE character class (leading `[a-z0-9]`, then
 * `[a-z0-9._-]`) — drive-colon / odd-character / uppercase names can no
 * longer reach the filesystem through writeSupportFile / patch /
 * removeSupportFile. */
export const SUPPORT_FILE_NAME_RE = SUPPORT_ENTRY_NAME_RE

export function validateSupportPath(filePath: string): string | null {
  const normalized = filePath.replace(/\\/g, '/')
  if (normalized.includes('..')) return '不允许路径穿越。'
  const parts = normalized.split('/').filter(Boolean)
  if (parts.length === 0 || !SUPPORT_DIRS.includes(parts[0] as typeof SUPPORT_DIRS[number])) {
    return `file_path must be under one of: ${SUPPORT_DIRS.join(', ')}.`
  }
  if (parts.length < 2) return '请给出文件名，不能只给目录。'
  for (const part of parts.slice(1)) {
    if (!SUPPORT_FILE_NAME_RE.test(part)) {
      return `不支持的文件名「${part}」：请只用小写字母、数字、点、连字符和下划线（首字符须为字母或数字）。`
    }
    // G2 S4: the `.lock` suffix is no longer reserved. It was reserved because a user file named
    // `*.lock` was indistinguishable from the io writer lock; that protocol is retired (writes go
    // through the provider's versioned writes), so the name is a user file name like any other.
    // A1-1 (v18): `.corrupt` and `.tmp` are the io layer's protocol artifacts
    // (quarantine copy / durable-write tmp). A user support file with either
    // suffix was eligible for sweepStaleTmps deletion; reserve them too.
    if (part.toLowerCase().endsWith('.corrupt') || part.toLowerCase().endsWith('.tmp')) {
      return `不支持的文件名「${part}」：.corrupt/.tmp 后缀由状态与 IO 协议保留。`
    }
    const stem = part.split('.')[0]?.toLowerCase() ?? ''
    if (WIN32_RESERVED_DEVICE_NAMES.has(stem)) {
      return `不支持的文件名「${part}」：这是 Windows 保留设备名。`
    }
  }
  return null
}

/**
 * One content write of a tree-change plan; `target` is an absolute path.
 * `expected` (v24 V24-01) is the PLAN-TIME bytes the caller built `content`
 * from — the same read `content` was composed over. When present, the commit
 * CAS compares the disk against `expected` instead of the kernel's own
 * just-before-commit pre-read: a concurrent writer landing between planning
 * and commit must abort the plan (drift), not silently win a silent-overwrite
 * baseline. Omit it only for writes whose content does not derive from a
 * plan-time read.
 */
export interface TreeChangeWrite {
  target: string
  content: string
  expected?: string | null
  /** Skill this path belongs to; omitted on the legacy single-root plan. */
  skill?: string
}

/**
 * Deterministic tree-change plan: one skill root, a batch of content writes, and
 * one commit point. The caller composes writes; the kernel owns validation
 * order, pre-read versions, rollback bytes, audit and the mutation event.
 */
export interface TreeChangePlan {
  /** The caller already holds the home fence (e.g. merge's outer UnitTransaction). */
  readonly nested?: boolean
  /** The one skill this plan writes under. */
  name: string
  origin: WriteOrigin
  protection: 'write' | 'delete' | 'none'
  writes: TreeChangeWrite[]
  auditAction: string
  auditSummary: string
  eventAction: string
  // G3a: the unit this plan belongs to. A user-level operation that fans out into SEVERAL tree
  // writes (restructure writes a support file and then the body) mints ONE id and hands it to every
  // plan it composes, so the entries they record are pruned and undone as one unit. Absent ⇒ the
  // tree change mints its own (a single-write operation is a unit of one).
  unitId?: string
  /** Override the kernel-computed head (a merge names both the target and every archived source). */
  unitHead?: UnitHead
}
/**
 * R2/T1-05: project one section edit to the exact SKILL.md the write path stores.
 *
 * The write path (`patchSectionCore`) and the approval preview both call this
 * function, so the diff an operator approves and the bytes that land cannot be
 * computed by two different implementations.
 * @param markdown - the current SKILL.md.
 * @param edit - heading plus replacement content (optionally a start/end sub-block).
 * @returns the projected markdown (or a refusal), and whether nothing would change.
 */
export function projectSectionEdit(markdown: string, edit: SkillSectionEdit): { ok: true; markdown: string; noop: boolean } | { ok: false; message: string } {
  if (typeof edit.heading !== 'string' || edit.heading.trim() === '') return { ok: false, message: '章节改写需要非空 heading。' }
  const parts = splitFrontmatter(markdown)
  if (!parts) return { ok: false, message: 'SKILL.md 没有有效的 frontmatter；拒绝章节改写。' }
  const body = parts.body
  const selection = selectSections(body, [{
    heading: edit.heading,
    ...edit.start === undefined ? {} : { start: edit.start },
    ...edit.end === undefined ? {} : { end: edit.end },
  }])
  if (!selection.ok) return { ok: false, message: `章节改写被拒绝：${selection.message}` }
  const section = selection.sections[0]
  if (section === undefined) return { ok: false, message: '章节改写被拒绝：没有匹配的章节。' }
  const lines = body.split('\n')
  const start = section.anchorStart === undefined ? section.start + 1 : section.start
  const end = section.end
  const replacement = edit.content === '' ? [] : edit.content.replace(/\r\n/g, '\n').split('\n')
  const nextBody = [...lines.slice(0, start), ...replacement, ...lines.slice(end)].join('\n')
  const finalMd = joinFrontmatter(parts, nextBody)
  return { ok: true, markdown: finalMd, noop: finalMd.trimEnd() === markdown.trimEnd() }
}

/**
 * One single-file read-modify-write outcome: the caller-facing result, the
 * next bytes to write (`write: null` = leave the file untouched), the audit
 * record and the mutation event. Audit/notify fire only when `write` landed.
 */
export interface SingleWriteOutcome {
  result: SkillActionResult
  write: string | null
  audit?: { skillName: string; action: string; before: string | null; after: string | null; summary: string; path?: string }
  event?: EvolutionSkillMutatedEvent
  hardCapHit?: { bodyChars: number; supportFiles: number | null }
}

/**
 * SYS-G6-APPLYMULTI: the PREPARE phase's output.
 *
 * A multi-op plan prepares every op first (validation, reads, CAS anchor) and
 * commits nothing until all of them passed. The old implementation carried this
 * collection in an `AsyncLocalStorage` sink that each mutator's fake unit wrote
 * into — an implicit channel with four special cases. The collection is now an
 * explicit value: the plan passes one sink down, each prepare call appends its
 * would-be write, and ONE commit applies them. `applyOne` and `applyMulti`
 * share the same `PreparedWrite` shape.
 */
export interface PreparedWrite {
  readonly target: string
  readonly expected: string | null
  readonly content: string | null
  readonly skill: string
  readonly path: string | undefined
  readonly auditAction: string
  readonly auditSummary: string
}

/** The prepare-phase collector one multi-op plan passes to every prepare call. */
export interface PreparedWriteSink {
  readonly writes: PreparedWrite[]
}

