/**
 * Native `ctx.skills` provider for the evolution-managed skill tree.
 *
 * `tool-skill-manage` writes skills through `ctx.evolutionIo`; this provider
 * publishes the same tree into DSH's skill registry and invalidates its
 * catalog synchronously on `evolution/skill-mutated`, removing the
 * filesystem-watcher latency/window from the write → visible loop.
 * @module @deepseek-ai/dsh-evolution-skill-catalog
 */

import type {} from '@deepseek-ai/dsh-evolution-core/io-registry'
import { platformEvents } from '@deepseek-ai/dsh-evolution-platform/ports'
import type { Context } from '@deepseek-ai/cordis'
import { authorityFrom, mutationLockFrom } from '@deepseek-ai/dsh-evolution-core'
import z from '@deepseek-ai/schemastery'
import type { SkillCandidate, SkillDefinition, SkillInvocationPolicy, SkillLookupOptions, SkillProvider, SkillProviderControl, SkillProviderObservation } from '@deepseek-ai/dsh-evolution-platform/contract'
import type {} from '@deepseek-ai/dsh-evolution-core'
import { evolutionIoAdapter, isAbsent, isUnknown, probeList, SKILL_NAME_RE } from '@deepseek-ai/dsh-evolution-core'
import { parseFrontmatter } from '@deepseek-ai/dsh-evolution-core/skills'
import { newSkillLibrary, type SkillSummary } from '@deepseek-ai/dsh-evolution-core/skills'
import { join } from 'node:path'

export const name = 'evolution-skill-catalog'
export const inject = ['skills', 'evolutionIo', 'evolutionActivationReady']

export interface Config {
  root?: string
  /** Row-level DEFAULT invocation policy. OPT-10 (2026-09): a skill's own
   * SKILL.md frontmatter (`disable-model-invocation` / `user-invocable`) now
   * overrides this per skill — before, the row default was stamped onto every
   * candidate and a user's `disable-model-invocation: true` in the shared
   * tree was silently re-advertised as model-invocable. */
  modelInvocable?: boolean
  /** Whether catalog skills are advertised/loadable from user surfaces
   * (per-skill `user-invocable` frontmatter overrides — see modelInvocable). */
  userInvocable?: boolean
  /** Restrict the published catalog to these skill names (empty = all). */
  includeSkillNames?: string[]
  /** Hide these skill names from the published catalog. */
  excludeSkillNames?: string[]
}

export const Config: z<Config> = z.object({
  root: z.string().default(''),
  modelInvocable: z.boolean().default(true),
  userInvocable: z.boolean().default(true),
  includeSkillNames: z.array(z.string()).default([]),
  excludeSkillNames: z.array(z.string()).default([]),
})

/**
 * Below filesystem's user rank so the evolution-owned tree wins duplicates.
 *
 * P2-10 rank contract — this is a deliberate SHADOW of the upstream
 * `skill-filesystem` provider, not an arbitrary number:
 * - upstream `USER_DSH_RANK = 400` (skill-filesystem/src/index.ts) registers
 *   the SAME `user-dsh` source over the same `$DSH_HOME/skills` tree; the
 *   registry resolves duplicate names by "lower rank wins within a layer", so
 *   this provider must stay BELOW 400 to win.
 * - The shadow exists to remove the filesystem-watcher latency/window from the
 *   write → visible loop (this provider invalidates synchronously on
 *   `evolution/skill-mutated`).
 * - UPSTREAM UPGRADE CHECK: re-verify `USER_DSH_RANK` (and the duplicate-name
 *   comparison semantics) on every upstream bump — both constants are private
 *   to their packages, so a silent upstream change would flip the shadow
 *   without an error. The rank-contract test in tests/rank-contract.spec.ts
 *   pins the "lower rank wins" resolution on the registry side.
 */
const EVOLUTION_SKILL_RANK = 390

/**
 * The mirror's `SKILL_NAME_RE` now carries the same shape (计划 B-4, v18), but
 * this provider still filters: an EXISTING tree entry created before the
 * tightening (trailing/consecutive hyphen) must not be forwarded, because
 * upstream `validateCandidate` throws on it and that throw aborts the WHOLE
 * `ctx.skills` collection (the caller is outside the provider try/catch),
 * taking down `agent/pre-step` and the `skill` tool for the session.
 */
const UPSTREAM_SKILL_NAME_RE = SKILL_NAME_RE

/** Upstream `validateCandidate` also refuses an empty description; the
 * mirror's `SkillLibrary.list()` legitimately reports `''` for a 0-byte or
 * malformed SKILL.md (C-14 keeps it visible to the curator). Such an entry
 * must not reach the platform registry. */
function publishableSkill(name: string, description: string): boolean {
  return UPSTREAM_SKILL_NAME_RE.test(name) && description.trim().length > 0
}

export function apply(ctx: Context, rawConfig: Config = {}): void {
  const invocation: SkillInvocationPolicy = {
    modelInvocable: rawConfig.modelInvocable ?? true,
    userInvocable: rawConfig.userInvocable ?? true,
  }
  // G2 S1 (contract C2): this consumer only reads, so it prefers the platform backend when the
  // deployment mounts the node backend (evolution-io-node) and otherwise falls back to the registry default.
  const io = evolutionIoAdapter(() => ctx.evolutionIo.provider())
  const library = newSkillLibrary({ authority: authorityFrom({ origin: 'foreground' }), config: rawConfig, io, ctx, ...(mutationLockFrom(ctx) === undefined ? {} : { mutationLock: mutationLockFrom(ctx)! }) })
  const included = new Set(rawConfig.includeSkillNames ?? [])
  const excluded = new Set(rawConfig.excludeSkillNames ?? [])
  const visible = (name: string) => (included.size === 0 || included.has(name)) && !excluded.has(name)
  // P1-1 (v18): one warn per unpublishable name — a malformed entry is an
  // operator-visible data problem, but a per-call warn would flood the log
  // once per snapshot/list/get.
  const warnedUnpublishable = new Set<string>()
  const warnUnpublishable = (name: string, description: string): void => {
    if (warnedUnpublishable.has(name)) return
    warnedUnpublishable.add(name)
    ctx.logger.warn(`evolution-skill-catalog: not publishing "${name}" — ${description.trim().length === 0 ? 'empty description' : 'name is not accepted by the upstream skill registry'} (fix the SKILL.md frontmatter; the curator still sees the entry)`)
  }
  let control: SkillProviderControl | undefined
  // 0.3.18 (S4.5, X-7): process-internal summaries cache — every `get()` used
  // to run a full tree scan (read + parse every SKILL.md). Dropped on
  // `evolution/skill-mutated` (in-band writes) and on `evolution/skills-refresh`.
  // P3 (v15, A1 correction; refined v16 after upstream re-read): the root
  // STAMP probe (S3-P2-10: the non-dot entry-name set, not an mtime) is a
  // best-effort SECOND signal that only fires when this provider is CONSULTED — it is not the reason an out-of-band write stays
  // invisible from `ctx.skills.list()`. E-71's pinned invisibility comes from
  // the UPSTREAM skill registry: `snapshot()`/`list()` resolve against the
  // collectCache and never call providers until a `control.invalidate()`
  // bumps the revision (the refresh event / `evolution/skill-mutated` do
  // that; a new root-level directory DOES change that name set, so the
  // probe itself would catch it — if it were ever asked). `ctx.skills.get()`
  // of an ALREADY-INDEXED name still calls `provider.get()` per invocation,
  // so an out-of-band CONTENT edit becomes visible there immediately (with a
  // stale description from the summaries cache); a NEW name stays invisible.
  // Out-of-band structural changes therefore require the explicit refresh
  // (decision C keeps no filesystem watcher); see README Known Limitations.
  let summariesCache: SkillSummary[] | null = null
  // S3-P2-10: the stamp is the root's non-dot ENTRY-NAME set (a string), not
  // an mtime — sidecar flushes in the root no longer invalidate the cache.
  let summariesStamp: string | null = null
  // V24-02 (v24): generation counter — `dropSummariesCache` bumps it, and a
  // scan that started BEFORE a drop discards its result instead of caching
  // it. Without this, an in-flight `library.list()` (a full tree scan that
  // can interleave a concurrent skill_manage/curator write in multi-session
  // hosts) repopulated the cache with the PRE-mutation list after the drop,
  // and — because a content-only edit does not change the root's entry-name set —
  // every later consult then hit `summariesStamp === stamp` and served the
  // stale descriptions until the next structural change.
  let summariesEpoch = 0
  // v31 CAT-01: warn-once per DISTINCT scan failure (consults repeat per turn).
  let lastScanWarn = ''
  // OPT-10 (2026-09): per-skill invocation policy parsed from the SAME
  // frontmatter keys the shadowed upstream provider reads
  // (`disable-model-invocation` / `user-invocable`). Upstream THROWS on the
  // legacy/misspelled keys and on non-boolean values; the shadow WARNS ONCE
  // and falls back to the row default instead — a malformed frontmatter file
  // must not break the whole catalog scan (same posture as CAT-01).
  let invocationCache: Map<string, SkillInvocationPolicy> | null = null
  const warnedFrontmatter = new Set<string>()
  const warnFrontmatterOnce = (name: string, key: string, detail: string): void => {
    const slot = `${name}:${key}`
    if (warnedFrontmatter.has(slot)) return
    warnedFrontmatter.add(slot)
    ctx.logger.warn(`evolution-skill-catalog: "${name}" frontmatter ${detail}`)
  }
  const frontmatterBool = (name: string, data: Record<string, unknown>, key: string): boolean | undefined => {
    if (!Object.hasOwn(data, key)) return undefined
    const value = data[key]
    if (typeof value === 'boolean') return value
    if (value === 1 || value === '1') return true
    if (value === 0 || value === '0') return false
    if (typeof value === 'string') {
      const lowered = value.toLowerCase()
      if (lowered === 'true' || lowered === 'yes' || lowered === 'on') return true
      if (lowered === 'false' || lowered === 'no' || lowered === 'off') return false
    }
    warnFrontmatterOnce(name, key, `"${key}" must be a boolean; the row-level default applies until fixed`)
    return undefined
  }
  const invocationFromFrontmatter = (name: string, data: Record<string, unknown>): SkillInvocationPolicy => {
    // Upstream rejects these legacy/alias keys outright; the mirror never
    // accepted them either (they are NOT the row config), so a file carrying
    // one is authoring drift worth one warn.
    for (const legacy of ['disableModelInvocation', 'modelInvocable', 'userInvocable'] as const) {
      if (Object.hasOwn(data, legacy)) warnFrontmatterOnce(name, legacy, `field "${legacy}" is not accepted by the upstream registry; use the canonical kebab key`)
    }
    // PLAN S2.1-adjacent P2-30 (2026-09-16): a legacy `disableModelInvocation`
    // key means the author asked for DISABLE — upstream (skill-filesystem)
    // throws on the key and drops the whole file from directory discovery,
    // while this provider's rank-390 shadow of the same `user-dsh` source
    // makes its publish decision final. The old row-default fallback
    // (`modelInvocable: true`) therefore INVERTED the author's intent
    // ("disable" became "advertise to the model"), so the fallback for a file
    // carrying the legacy disable key is `false` — regardless of whether
    // the key's value parses (conservative: rather not hand the skill to the
    // model directory).
    // PLAN-R2 P2-9 (2026-09-16): the same inversion applies to the other two
    // legacy keys — upstream's throw drops the file from BOTH invocation
    // surfaces, so a `modelInvocable: false` author publishing as the row
    // default (true) had their opt-out erased too. A parseable legacy
    // `modelInvocable` / `userInvocable` value is now honored verbatim
    // (false→false, true→true); an unparseable one falls back conservatively
    // to `false`, the direction of upstream's whole-file drop. The published
    // surface carries BOTH fields (the SkillInvocationPolicy on every
    // candidate/definition), so `userInvocable` gets the symmetric treatment
    // instead of warn+ignore. Canonical keys keep priority and
    // `disableModelInvocation` keeps its P2-30 handling.
    const legacyDisable = Object.hasOwn(data, 'disableModelInvocation')
    const hasLegacyModel = Object.hasOwn(data, 'modelInvocable')
    const hasLegacyUser = Object.hasOwn(data, 'userInvocable')
    const disableModel = frontmatterBool(name, data, 'disable-model-invocation')
    const user = frontmatterBool(name, data, 'user-invocable')
    // frontmatterBool returns undefined BOTH for an absent key and for a value
    // that fails the boolean parse — the hasLegacy* guards separate "the
    // author did not use the legacy key" (row default) from "used it with a
    // bad value" (conservative false). For a legacy key the loop's warn above
    // owns the warn-once slot, so frontmatterBool's own parse warn stays
    // silent (one warn per file+key, as before).
    const legacyModel = hasLegacyModel ? frontmatterBool(name, data, 'modelInvocable') : undefined
    const legacyUser = hasLegacyUser ? frontmatterBool(name, data, 'userInvocable') : undefined
    // Per-FIELD override: a frontmatter key the file does not set falls back
    // to the ROW-level default (which upstream models as its constant `true`).
    return {
      modelInvocable: disableModel !== undefined
        ? !disableModel
        : legacyDisable
          ? false
          : hasLegacyModel
            ? legacyModel ?? false
            : invocation.modelInvocable,
      userInvocable: user !== undefined
        ? user
        : hasLegacyUser
          ? legacyUser ?? false
          : invocation.userInvocable,
    }
  }
  // §9 I-2: the scan reports its own completeness — a degraded read must
  // reach `list()` as an explicit incomplete observation, never as the bare
  // array the platform reads as "complete" and caches.
  // S3-P2-10: the cache stamp is the SET of non-dot root entry names, not the
  // root's mtime. The mtime stamp was invalidated by the family's OWN sidecar
  // flushes (`.usage.json` / `.curator-suppressed.json` live in the root, and
  // their tmp+rename bumps the root mtime), so every usage-counter write paid
  // a full tree rescan. A names stamp is immune to sidecar churn (their names
  // never change), still catches external skill add/remove/rename, and works
  // on mtime-less backends (`list` is a required seam method). A catalog
  // description change WITHOUT a name change (a direct content edit) is caught
  // by the event-driven invalidation, exactly as before.
  async function libraryStamp(): Promise<string | null> {
    // S3-P2-10: the read goes through the sanctioned three-state probe (N14
    // discipline — no swallowed durable read here): absent root → empty names
    // (a stale non-empty cache invalidates); a real listing failure → null
    // (serve the cache; the scan path re-arms via CAT-01/CAT-02).
    const probe = await probeList(io, library.root)
    if (isUnknown(probe)) return null
    if (isAbsent(probe)) return ''
    return probe.value.filter(name => !name.startsWith('.')).sort().join('\n')
  }
  /**
   * ONE observation: the summaries AND the invocation map derived from the SAME bytes.
   *
   * T2-V1/A26: the two caches are committed and cleared together, so handing them out together is what
   * keeps a consumer from pairing one scan's listing with another generation's policies. Reading the
   * module cache again after the scan (`invocationFor` used to do exactly that) meant a scan whose commit
   * was skipped by a mid-flight drop published the FRESH summaries with the row default for every skill —
   * a half-state that, for a `disable-model-invocation` opt-out, reads as model-invocable.
   * `invocation === null` = no map was ever observed (a degraded scan with no cache): the row default
   * applies, which is the same value an absent map entry gets.
   */
  async function summaries(): Promise<{
    summaries: SkillSummary[]
    invocation: ReadonlyMap<string, SkillInvocationPolicy> | null
    complete: boolean
  }> {
    const stamp = await libraryStamp()
    if (summariesCache !== null && (stamp === null || summariesStamp === stamp)) {
      // A9 (audit P2 low): `stamp === null` means the root LISTING failed, not
      // that the cache is current — serving that cache with `complete: true`
      // let the platform registry cache a stale observation as authoritative
      // until the next invalidation. Report it the way a scan-body failure is
      // reported (`complete: false`), so the registry re-consults instead of
      // caching; serving the stale names themselves keeps the catalog
      // available through the transient failure.
      return { summaries: summariesCache, invocation: invocationCache, complete: stamp !== null }
    }
    if (summariesCache !== null && stamp !== null) control?.invalidate()
    const epochAtScanStart = summariesEpoch
    // v31 CAT-01: a loud read failure on ONE SKILL.md (EACCES — the REG-01
    // posture) must not abort the whole platform collection: this provider is
    // called OUTSIDE any try/catch, so the throw used to kill agent/pre-step
    // and the skill tool for the entire session. Degrade to the last coherent
    // cache (or empty) with a warn; the cache is not assigned, so the next
    // successful scan repopulates normally.
    let scanned: SkillSummary[]
    try {
      // T2-07/A22: ONE read per SKILL.md — the listing parses the frontmatter it already read,
      // so the invocation map below derives from THAT record instead of a second pass over every
      // file in the tree (the extra loop cost 2N reads per scan, so a refresh paid the tree twice).
      scanned = await library.list({ withFrontmatter: true })
    } catch (error) {
      const message = `skill tree scan failed (${error instanceof Error ? error.message : String(error)}) — serving ${summariesCache?.length ?? 0} cached summaries`
      if (lastScanWarn !== message) {
        lastScanWarn = message
        ctx.logger.warn(`evolution-skill-catalog: ${message}`)
      }
      return { summaries: summariesCache ?? [], invocation: invocationCache, complete: false }
    }
    if (lastScanWarn !== '') {
      // v31 CAT-02: recovery after a degraded consult — the registry cached
      // the empty fallback, and the invalidate gate below requires a non-null
      // cache, which a recovery scan does not have. Re-arm the registry here
      // so it re-consults and picks up the repopulated list.
      control?.invalidate()
      lastScanWarn = ''
    }
    // OPT-10: the per-skill invocation map is built from the scan’s OWN read (A22). A file whose
    // frontmatter cannot be parsed keeps the row default (absent from the map), same posture as
    // its description.
    // S3-P2-10: with the names-based stamp (see `libraryStamp`) the scan runs
    // on real tree changes (name-set changes, event-driven invalidation) and
    // NO LONGER on every usage-counter flush — the sidecars still live in the
    // root, but their renames no longer move a stamp this provider reads.
    const invocationMap = new Map<string, SkillInvocationPolicy>()
    for (const summary of scanned) {
      if (summary.frontmatter === undefined) continue
      invocationMap.set(summary.name, invocationFromFrontmatter(summary.name, summary.frontmatter))
    }
    // P1-12: BOTH caches live under the guard — an unguarded invocationCache
    // write let a scan that started before a drop republish pre-mutation
    // policies over a newer scan's map.
    if (epochAtScanStart === summariesEpoch) {
      summariesCache = scanned
      summariesStamp = stamp
      invocationCache = invocationMap
    }
    // A drop during the scan returns the scanned list to THIS caller (it is
    // a coherent snapshot) but leaves the cache empty — the next consult
    // rescans and observes the mutation. The map handed back is the one built
    // from THESE bytes (A26), whether or not the commit ran.
    return { summaries: scanned, invocation: invocationMap, complete: true }
  }
  const dropSummariesCache = (): void => {
    summariesEpoch += 1
    summariesCache = null
    invocationCache = null
    control?.invalidate()
  }
  // OPT-10: the row-level policy is the FALLBACK — a per-skill frontmatter
  // policy wins for that skill (absent entry = unparseable/unreadable file).
  // T2-V1/A26: `observed` is REQUIRED and comes from the caller's own `summaries()` observation, so a
  // publish cannot read a cache generation other than the one its listing came from.
  const invocationFor = (
    name: string,
    observed: ReadonlyMap<string, SkillInvocationPolicy> | null,
  ): SkillInvocationPolicy => observed?.get(name) ?? invocation

  const provider: SkillProvider = {
    name: 'dsh-evolution',

    async list(options: SkillLookupOptions): Promise<readonly SkillCandidate[] | SkillProviderObservation> {
      // E-10 (v18): the upstream registry aborts discovery; honor the signal
      // before and after the tree scan so a cancelled call settles promptly.
      options.signal?.throwIfAborted()
      const scan = await summaries()
      options.signal?.throwIfAborted()
      const candidates = scan.summaries.filter((summary) => {
        if (!visible(summary.name)) return false
        if (!publishableSkill(summary.name, summary.description)) {
          warnUnpublishable(summary.name, summary.description)
          return false
        }
        return true
      }).map(summary => ({
        name: summary.name,
        description: summary.description,
        // E-11 (v18): the upstream provider publishes `whenToUse` from the
        // frontmatter; this shadowing provider must too, or the host/UI routing
        // hint disappears while it shadows `skill-filesystem`.
        ...summary.whenToUse !== undefined ? { whenToUse: summary.whenToUse } : {},
        invocation: invocationFor(summary.name, scan.invocation),
        source: 'user-dsh' as const,
        provider: 'dsh-evolution',
        rank: EVOLUTION_SKILL_RANK,
        locator: { name: summary.name },
        path: join(summary.path, 'SKILL.md'),
        resourceBase: { kind: 'directory' as const, path: summary.path },
      }))
      // §9 I-2: a degraded scan is an INCOMPLETE observation. The bare array is
      // the platform's `complete: true` shorthand, so the degraded catalog used
      // to be cached until the next revision.
      return scan.complete ? candidates : { candidates, complete: false }
    },

    async get(candidate: SkillCandidate, options?: SkillLookupOptions): Promise<SkillDefinition | undefined> {
      options?.signal?.throwIfAborted()
      const name = candidate.name
      if (!visible(name)) return undefined
      const scan = await summaries()
      const summary = scan.summaries.find(item => item.name === name)
      if (!summary) return undefined
      // P1-1 (v18): get() is the second publish path — an invalid candidate
      // must not reach the upstream registry here either.
      if (!publishableSkill(summary.name, summary.description)) {
        warnUnpublishable(summary.name, summary.description)
        return undefined
      }
      const raw = await library.read(name)
      if (raw === null) return undefined
      // V27 G5.3: the upstream filesystem provider publishes the BODY
      // (`skill-filesystem`: `content: parsed.body.trim()`). This provider
      // shadows it for the same skills, so publishing the whole file made the
      // model see a different skill depending on which provider served it — the
      // frontmatter block leaked into the content the model loads. A file whose
      // frontmatter cannot be read keeps its raw text: this provider's job is to
      // keep the skill visible, and the audit already flags such a file
      // (`frontmatterCatalogInvalid`).
      const content = parseFrontmatter(raw)?.body ?? raw
      return {
        name,
        description: summary.description,
        ...summary.whenToUse !== undefined ? { whenToUse: summary.whenToUse } : {},
        invocation: invocationFor(name, scan.invocation),
        source: 'user-dsh',
        provider: 'dsh-evolution',
        resourceBase: { kind: 'directory', path: summary.path },
        content,
        path: join(summary.path, 'SKILL.md'),
      }
    },
  }

  ctx.effect(() => {
    const unregister = ctx.skills.registerProvider((providerControl) => {
      control = providerControl
      return provider
    })
    const disposeEvent = platformEvents(ctx).on('evolution/skill-mutated', () => {
      dropSummariesCache()
    })
    const disposeRefresh = platformEvents(ctx).on('evolution/skills-refresh', () => {
      dropSummariesCache()
    })
    return () => {
      disposeRefresh()
      disposeEvent()
      unregister()
      control = undefined
    }
  }, 'evolution-skill-catalog.provider')
}
