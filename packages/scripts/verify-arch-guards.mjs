#!/usr/bin/env node
/**
 * G7.1 architecture guards: two zero-tolerance checks that keep the family
 * converging on its single-source contracts.
 *   N1. `process.env.DSH_HOME` may only appear in evolution-core/src — every
 *       other package must route DSH_HOME through core's home resolver, so the
 *       directory never drifts between producers.
 *   N2. `ApprovalPolicyLike` / `effectiveSessionPolicy` are single-sourced in
 *       the approval package (0.3.22 G4.8; previously evolution-core) — a local
 *       copy anywhere else is a drift that will silently diverge from the
 *       contract.
 *   N3. every Config numeric field carries a value clamp (`.min(`/`.max(`/
 *       `.finite(`/`.nonnegative(`): schemastery lets NaN and ±Infinity through a
 *       bare `z.number()`, and the assembly-time clampedNumber() fallback is the
 *       authoritative guard (G3.1). Field-level single-line heuristic.
 *   H2. a probed `evolution[A-Z]\w+` service key must have a provider SOMEWHERE
 *       in the tree: doctor probed `evolutionReview` for five releases with zero
 *       providers and the self-check silently lied (P0-1 class).
 *   N5. `evolution-core` is the kernel: it must not import any other family
 *       package except the L0 seams (state, memory, contract). Dependency
 *       closure owns the full graph; this is the reverse-direction tripwire.
 *   N6. composition bundles (host/all/preset/agent) carry no runtime code —
 *       their substance is the manifest's YAML rows, so every src module
 *       must reduce to imports / re-exports / `export {}`.
 *   N7. `new SkillLibrary(...)` must route through core's newSkillLibrary()
 *       helper so root/limits parsing stays single-sourced (S3.1). Landed in
 *       0.3.75 (v41 P2-26): all 11 pre-v39 sites went through the helper and
 *       SKILL_LIBRARY_TODO is EMPTY — the rule now bites any new direct
 *       construction. Keep it empty: a new exception is a new divergence.
 *   N9. the S0.4 invariant (the obfuscation splitter must be a superset of
 *       the format-control detector) is structural: both derive from
 *       FORMAT_CONTROL_CLASS in threats.ts. A hand-written second class is
 *       the one way it can silently fork, so any `new RegExp(`[...]`)` class
 *       mentioning \p{Cf} must be built from that constant.
 *   N10. a NEW `ctx.get('<platform service>')` probe must come with a
 *       platform-declaration anchor in the same file (the pre-v39 counts are
 *       the baseline map; files already mentioning the platform pass). And
 *       (N10b, S3.4/A99) every probed service must be DECLARED in core's
 *       `PLATFORM_SERVICE_PROBES` — the table `/evolution doctor` judges capability
 *       absence from — with every declared entry still probed. The O-2 gap was
 *       doctor covering 6 of 26 probes: an absent capability was a silent
 *       downgrade nobody could see, and a new probe would have stayed invisible.
 *   N11. the platform's dispatch event types (`tool/call`, `tool/result`,
 *       `tool/ptc-dispatch-start`, `tool/ptc-dispatch`) are matched in exactly
 *       ONE module — `evolution-core/src/tool-dispatch.ts`. The platform writes
 *       ONE vocabulary per dispatch according to the mounted runtime mode
 *       (native vs PTC), so a second matcher is by construction blind to the
 *       other mode while looking correct; every consumer matches
 *       `ToolDispatchSignal.kind` instead. Comments and string literals are
 *       inert (the check strips them), so prose may name the types, and test
 *       files may CONSTRUCT them as fixtures (DISPATCH_GUARD_TEST_SUFFIXES).
 *       Only the literal and the core constants count as a match.
 *   N8. No package publishes a `./invariant` companion (v37 S2.1 / I-3): the
 *       platform auto-assembles nothing, so a companion nobody mounts is a
 *       dead channel — and the family mounts zero `<pkg>/invariant` rows.
 *   N12. module-scope MUTABLE process state (a `const X = new Set|Map|WeakMap`
 *       the file itself writes) must be registered with four facts: the platform
 *       gap it compensates for, its lifecycle owner functions, a test anchor,
 *       and its validity domain (single-process today). The platform exposes no
 *       per-turn attribution and no per-session warn channel, so the family
 *       keeps process-local state — the rule forces each such store to name its
 *       gap and its exit condition instead of growing silently.
 *   N13a. a must-execute payload may not ride the NON-waking primitive: an
 *       `agent.inject(msg)` call is registered with the `deliverEnsuringWake`
 *       debt (followup -> steer -> typed failure). `ctx.inject([deps], cb)` is
 *       cordis DI, not delivery, and is inert here.
 *   N13b. a wake primitive (`followup`/`steer`) may not be read into a local
 *       before being called: the platform Agent methods are PROTOTYPE methods
 *       that call `this.send(...)`, so a detached reference throws and the
 *       delivery vanishes while the caller still counts the segment as served
 *       (0.3.73: six days of silently eaten review prompts).
 *   N14. a `catch` that serves a durable-read failure as `absent` must be
 *       registered: read failure and "nothing is there" are different states
 *       (the read three-state discipline); each entry names its migration path.
 *       0.3.78 (B3): the four registered debts landed on probeList/probeMtime
 *       (evolution-core/src/probe.ts); three deliberate legacy exceptions remain
 *       in SWALLOW_CATCH (each names why it is safe), and the rule bites only NEW
 *       two-state reads.
 *   N15. a family code anchor (`evolution-core/src/x.ts:42`, and since v46 S2.7 also the bare
 *       `file.mjs:42` form when the basename is unique) must resolve in EVERY citation surface —
 *       Markdown, script comments and source comments:
 *       the file exists and the cited line is inside it. Prose that cites code
 *       cannot fail a build, so a moved/renamed/deleted symbol leaves the
 *       document describing a tree that no longer exists — audit-v37's
 *       `core/io.ts:475-481` conclusion survived two audit rounds that way.
 *       Family-relative `<pkg>/<file>` is the single-src shorthand; platform
 *       anchors (upstream paths) are out of scope — verify-platform-contract
 *       owns the recorded platform anchors.
 *   N16. a platform REGISTRY read that a decision depends on must be asked in
 *       the calling scope: `skills.list()` documents its `scope` as the calling
 *       agent with "OMITTED READS THE GLOBAL LAYER ALONE"
 *       (skill/skill/src/index.ts:113-120) and `tools.get(name)` resolves the
 *       same way (core/tools/src/index.ts:239 — the method never reads
 *       this.ctx). A preset-mounted family row lives in its preset's standing
 *       scope, so a scope-less read calls a healthy tree "empty"/"missing" —
 *       that is the whole asymmetry between "evolution mounted onto the
 *       original preset" and the evolution variant preset. Route the read
 *       through callingScope(ctx); a DELIBERATE global-layer read (diagnostics
 *       only) is registered in SCOPE_READ_REGISTER with its reason.
 *   N17. modality-BLIND accounting: `ToolDispatchSignal.kind` may be
 *       discriminated only where the counting unit itself is defined —
 *       `evolution-core/src/signals.ts` splits a program's sub-dispatches from
 *       model-facing calls so that one 50-operation program does not advance the
 *       review cadence by 50 turns. Every other consumer reads the record's
 *       NAMES and COUNTS and never asks how the platform delivered it: the
 *       per-modality branch is exactly how PTC accounting went blind while the
 *       code still looked correct (v37 P7a), and route/dedup is the normalizer's
 *       job. A deliberate exception is registered in MODALITY_BRANCH_REGISTER
 *       with its reason.
 *   N18. a family consumer that subscribes to the platform's SESSION-scoped
 *       stream must consult the opt-in gate (evolution-core/src/opt-in.ts). In
 *       the variant install form the family's model rows live inside a variant
 *       preset, so a session running a platform ORIGINAL preset never opted in:
 *       a listener on `session/event` that never asks `sessionAudited` acts on
 *       sessions the family was never mounted into — the 0.3.77 C-axis class
 *       (review injected prompts into original-preset sessions and skill-usage
 *       counted their reads). The gate is
 *       `sessionAudited(ctx, session.id, config.sessionScoped)` (each row's own
 *       sessionScoped field); a deliberate exception is registered in
 *       SESSION_GATE_REGISTER with its reason. Comments are inert (stripped), so
 *       prose may name the stream; a string literal is not — the subscription
 *       literal is the signal (N17's posture).
 *   N19. one home per family fact: scripts/family-facts.json names the ONE
 *       document that states each cross-file fact, every other document cites it
 *       (a second copy fails), and the machine owners re-derive the values, so a
 *       stale number or a denied base fails with the value that moved.
 *   N20. the persisted-write inventory must match the code it describes: every
 *       declared site names a writer that (a) exists and (b) carries the
 *       serialization the row declares — the transact marker, the skill-tree
 *       write lock, or an instance claim held by that writer — and every N12
 *       state key a row references is live. The family's per-instance serial
 *       queues (`makeSerialQueue`) are the second serialization layer, so a
 *       write site with neither a cross-process lock nor an instance claim is
 *       the "two instances, one file" class: it looks serialized, is not, and
 *       is invisible until it corrupts a file. Read with
 *       evolution-core/persisted-write-inventory.json. G2 (0.22) put the paths on the same
 *       footing: the asset is an `{ symbols, sites }` envelope, and every site path must open
 *       with a `<root>` the table's own legend declares (brackets later in a path are filename
 *       placeholders, not roots). The legend's segments are checked against the resolver's source
 *       by `verify-write-inventory.mjs`, which also proves each path still lands inside the home.
 *       The rule arms on that table: malformed or empty fails, absent is noted here (its presence is
 *       enforced by core's import-time read and write-inventory.spec.ts).
 *   N39. the `<home>/profiles` surface has ONE owner (`evolution-commands/src/profiles.ts`): a second
 *       reader of that directory is how the diagnostic question ("every profile here") and the
 *       write-path question ("does THIS plane double-mount") got the same answer, which the
 *       two-plane split turned into a false refusal. Predicate: readdirSync on it, a
 *       `join(..., 'profiles')` segment, or a `'profiles/…'` literal, comments stripped.
 *
 * Rule ids are APPEND-ONLY labels: docs, probes and register keys reference them,
 * so a landed id is never reused or renumbered. A new rule takes the next free
 * number; --list-rules prints the registry and the docblock inventory must match
 * it (checked at startup, so a rule can never land undocumented).
 *
 * The checks are intentionally fail-loud (zero tolerance): until the G3/G4
 * convergence lands, they report the outstanding copies as a TODO list rather
 * than letting a duplicate drift get merged silently.
 *
 * 0.3.21: runs in WARN mode by default (the 5 outstanding copies are the
 * G3.2/G4.8 convergence TODO — blocking CI on them would hold back this
 * release). Pass `--strict` (or set DSH_EVOLUTION_ARCH_STRICT=1) to fail
 * loud; flip the CI invocation to strict once G3/G4 convergence lands.
 * 0.3.22 (G4.8): N2 single-source moved to evolution-approval/src — the
 * exemption list follows the authority.
 *
 * H2 (0.3.58) heuristic boundary (v12 audit finding N18 — NOT the arch rule of
 * the same id above): the ghost-service-key probe is
 * textual — it detects `has('evolutionX…')` probes and `super(ctx,'…')` /
 * `.provide('…')` declarations. Forms it does NOT see: double-quoted calls,
 * array-form `inject(['evolutionX'])` declarations, and constant indirection
 * where the key never appears as a string literal. Documented, not a
 * guarantee: a new ghost key hidden behind indirection needs the pairing
 * inventory (verify-event-pairing / service-key listing), not this script.
 *
 * Usage (works from BOTH layouts — dev `packages/evolution/scripts/…`, flat
 * mirror `packages/scripts/…`; the packages root argument is the evolution
 * tree regardless of layout):
 *   node <scripts-dir>/verify-arch-guards.mjs <packages/evolution-root> [--strict]
 *   N21. the error codes are spelled ONCE: every `E-3xx:` message lives in the
 *       table at `evolution-core/src/errors.ts`, and any other `src` file that
 *       spells one inside a string literal fails here. The codes used to be
 *       inline at 33 call sites across two packages, so one code's wording could
 *       drift between the branches that answer it and nothing could see the
 *       drift; prose that NAMES a code (the comments explaining which branch
 *       answers which error) stays legal, because the rule reads string
 *       literals only. Render one with `errorText('<scenario>', { a1: ... })`.
 *   N22. a settings namespace is spelled in the registry, never in a domain: the
 *       owner → namespace map (`PARAM_NAMESPACES`) is the one home, and a package
 *       reads the live row id through `paramRowId(owner)`. A private `X_SETTINGS_NAMESPACE`
 *       constant, or a `?? X_SETTINGS_NAMESPACE` fallback beside the map read, is
 *       a second copy that the registry cannot see — the three that existed here
 *       were all equal to their map entry, so the fallback could never fire and
 *       nobody would have noticed a package whose entry moved.
 *   N23. a durable-file WRITE lives in the IO seam: outside `evolution-core/src/io.ts`
 *       (the node:fs provider) a `src` file that imports `writeFile(Sync)`, `mkdir(Sync)`,
 *       `rename(Sync)`, `copyFile(Sync)`, `rm(Sync)`, `unlink(Sync)`, `appendFileSync` or
 *       `createWriteStream` from `node:fs` fails here unless it is in the register above
 *       with its reason. The seam owns the lock/transaction protocol, so an unregistered
 *       raw writer is exactly the class that skips it silently. Reading is out of scope:
 *       `readFileSync`/`existsSync`/`readdirSync`/`lstat` stay legal anywhere (the audit
 *       behind this rule found four such readers and no fifth writer).
 *   N24. the CLIENT halves carry no literal TYPE or COLOUR: inside any package's
 *       `src/client` tree, a `font-size`/`font`/`font-family` (or their
 *       `fontSize`/`fontFamily` camel forms) whose value is neither `var(--…)`, `calc(…)` nor a
 *       CSS-wide keyword, and any literal colour (`#rgb`/`#rrggbb`, `rgb()`/`hsl()`), fail here.
 *       The panel stylesheet ships as a string inside the bundle, so the platform's
 *       CSS-Modules discipline (tokens only) has to be enforced by the family instead.
 *   N25. the CLIENT halves take radii and hairlines from the family scale: a
 *       `border-radius` that is not `var(--evo-radius-…)`/`0`/`50%`, and a `border`
 *       width that is not `var(--evo-hairline-…)`/`0`/`none`, fail here. The scale is
 *       `packages/scripts/client-tokens.json`, generated into both packages; before it
 *       existed the panel and the settings card used 8/12/999 against 8/6/4.
 *   N26. interaction COLOUR only on an element an interaction reaches: a rule whose
 *       selector has no `:hover`/`:focus`/`:active`/`[aria-…]`/control element and whose
 *       body names `--dsw-alias-interactive-bg-*` or `--dsw-alias-button-primary-*` fails.
 *       The panel's state chip borrowed the interaction fill once, which made a fact read
 *       as something to click (W9).
 *   N27. the CLIENT halves take GEOMETRY from the scale: a padding/margin/gap/size/inset
 *       value that carries a bare pixel length fails. `font-size` and `color` were already
 *       covered by N24; the same drift lived on in shapes (7px against 6px, 264px against
 *       280px). Membership is judged on the string, because jsdom resolves no `var()`.
 *   N28. (E1 in the 0.15.0 plan) a browser half importing a Node builtin (`node:fs`, `node:path`, …) or calling a
 *       byte-changing function (`writeFile(Sync)`, `mkdir(Sync)`, `rm(Sync)`, …) fails: the
 *       client bundle runs in the platform's page, where neither exists, and the host half
 *       owns every byte the family stores.
 *   N29. a client half reads a platform service through a CALLABLE probe, never into a binding at the
 *       apply body's level: a value captured once (`const forms = ctx.get('configForms')`) is read
 *       before the settings shell that provides the seat exists, so the row that activates first
 *       pins every card to the empty state for the life of its fiber — silently, because a missing
 *       seat is a legal state for an optional-service read.
 *   N41. a client half styles FOCUS with `:focus-visible` (or `:focus-within`), never with a bare
 *       `:focus`: the bare selector hands the keyboard user the same ring a pointer click leaves
 *       behind, and — having no gate to live in — it is what made the two client halves hand-copy
 *       the same assertion word for word (the audit's cross-package pair).
 *   N30. an observable source has ONE owner: `getSnapshot` may be defined only in
 *   N31. every bounded store is declared in ONE ledger (a cap constant no ledger entry names is red)
 *       `evolution-settings-ui/src/client/source.ts`, and a `hooks` compartment member must be a
 *       REFERENCE to what that module built. The renderer caches one hook binding per source object
 *       and compares the snapshot by reference, so a source built per render re-binds the hook and a
 *       `getSnapshot` that builds an object per call never compares equal: React aborts the card
 *       (minified invariant #185) and the slot error boundary swaps it for an empty placeholder —
 *       which is how all five parameter cards disappeared on the 0.2.0 desktop.
 *   N34. the settings USER LAYER is read in exactly ONE place: `evolution-core/src/params.ts`
 *       (`userSetKeys(ctx, paramRowId(owner))`). A package that reads
 *       `describe({ redactSecrets: false })` and takes `Object.keys(entry.user)` for itself holds a
 *       second copy of a platform fact, and the precedence rule (user > policy > row) can then
 *       resolve one key two ways — the four copies that had grown (review, curator, memory-files,
 *       tool-skill-manage) each carried their own clamp-and-warn helper beside them too.
 *   N35. a PLATFORM `file:line` citation is a FROZEN BASELINE. N15 resolves the family's own
 *       anchors; a platform path names another repository's file, so its line number rots at every
 *       upstream bump and nothing here can re-derive it. 55 such cites exist at this revision
 *       (hand-checked then, T2-08/A23 is where they surfaced). The rule freezes the count PER FILE:
 *       a new citation fails, and the register burns down as files are touched — the fix is the one
 *       S2.7 applied to the family's own comments, a symbol citation instead of a line number.
 *       `packages/docs/**` (the machine-local archive) is fenced by name.
 *   N32. a `ctx.<service>` PROPERTY read must be declared — the plugin's `inject` (module export or
 *        `static inject` on a Service class) or the sanctioned optional form `ctx.get(<service>)`.
 *        `ctx.<name>` is topology-sensitive (it resolves through the declaring fiber), so an
 *        undeclared read is a dependency nobody can see (A105 / 6-6). A cast-property read
 *        (`(ctx as ... { fs?: ... }).fs`) and an indexed read (`ctx['fs']`) are the same accessor
 *        and are judged too (SYS-G18-OPTIONAL-SERVICE).
 *   N33. every `evolution/*` event DECLARES its cordis dispatch mode (`@mode emit|waterfall|serial|parallel|bail`)
 *        in the docblock above the declaration, and the declaration agrees with the dispatch site. The
 *        list is not restated: it comes from the fact's home (`evolution-core/README.md`,
 *        `machine.kind = event-mode`), whose table is the set's ONE home (A98 / finding O-1).
 *        out-of-section side effect.
 *   N42. `SkillTargetLocks` is constructed only by the skill provider (`evolution-core/src/skill-store.ts`):
 *        a second lock table would split the single-target queue again.
 *   N44. `tool-skill-manage` never calls a provider content mutator (`update`/`patch`/`patchSection`/
 *        `writeSupportFile`/`removeSupportFile`) directly: every content write goes through
 *        `SkillWriteService.apply(plan)`. Structural actions (archive/pin/restructure/extract) stay
 *        on the library and are not part of this rule.
 *   N43. a `SkillTarget.targetKey` literal exists only in the observation target factory
 *        (`evolution-core/src/skill-observation.ts`): every other target is built through
 *        skillBodyTarget/skillSupportTarget/skillTargetFromHostPath so identity stays single-sourced.
 *   N37. family production code reads no DEPRECATED platform session-log accessor
 *        (`snapshotEvents`/`eventAt`/`ownEvents`): the read-before-write fallback takes the family
 *        structural view (`readEvents`), and the projection registry's capability probe is the one
 *        registered exception (A69 / audit 6-2).
 *   N36. the EXPRESSION form of the N14 swallow is a FROZEN BASELINE. N14's regex requires the
 *       `catch` to be followed by `{`, so `await io.readText(p).catch(() => null)` — a read
 *       FAILURE served as ABSENT — was structurally invisible while the family's own register
 *       claimed the class was clean. 18 such sites remain after the S3.2 migrations that mattered
 *       (the skill-history rescue path and the archive restore's three reads); the rest are
 *       reviewed and listed per file. A new one fails; the register only burns down, and the whole
 *       class is scheduled for the three-state sweep (O-7).
 *   N38. a config field read goes through the core ONE live reader (`evolution-core/src/live.ts`):
 *       a raw `?.get()` on a config member elsewhere is the silent-failure class (`=== true` is never true
 *       for a live reference, and `?.get()` throws on a plain object field). Anchored on the RECEIVER
 *       (`rawConfig.` / `config.` / `this.config[...]`), so platform SERVICE accessors
 *       (`ctx.get('x')`, `policy?.get()`) never match: they read a snapshot, not a volatile field.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { docFactViolations, factTableProblems, formatDocFacts } from './lib-doc-facts.mjs'
import { stripComments } from './lib-source-text.mjs'

const root = process.argv[2] ?? 'packages/evolution'
// R-03: a missing root used to surface as a raw ENOENT from readdirSync —
// report the usage line instead (same posture as verify-dependency-closure).
if (!existsSync(root)) {
  console.error(`usage: verify-arch-guards.mjs <packages/evolution-root> [--strict] (root not found: ${root})`)
  process.exit(2)
}
const strict = process.argv.includes('--strict') || process.env.DSH_EVOLUTION_ARCH_STRICT === '1'
const CORE_SRC = 'evolution-core/src'

/** N21: the one file allowed to spell an error message. */
const ERROR_TABLE_OWNER = CORE_SRC + '/errors.ts'

/**
 * N21: `E-3xx:` messages spelled OUTSIDE the table.
 * @param text - one file's source.
 * @returns the codes spelled inside a string literal on the same line.
 */
function errorCodeLiterals(text) {
  const out = []
  for (const match of text.matchAll(/E-3[0-9][0-9]:/g)) {
    const before = text.slice(0, match.index)
    const line = before.slice(before.lastIndexOf('\n') + 1)
    let quote = null
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]
      if (ch === '\\') { i += 1; continue }
      if (quote === null && (ch === "'" || ch === '"' || ch === '`')) quote = ch
      else if (quote !== null && ch === quote) quote = null
    }
    if (quote !== null) out.push(match[0].slice(0, -1))
  }
  return out
}

/** N23: the files allowed to write durable files directly, and why. */
const IO_SEAM_WRITERS = new Set([CORE_SRC + '/io.ts'])
const RAW_WRITE_REGISTER = new Set([
  // The preset installer writes DEPLOYMENT assets (not the state medium) with its own
  // atomic stage→rename protocol and an injectable FsOps surface (F-211); routing it
  // through ctx.evolutionIo would couple a one-shot installer to the runtime seam.
  // W9-authority: the authority creates the lock directory and removes a stale lock file after a
  // failed release. Both are lock protocol, not the durable state medium (the platform
  // withFileLock owns the lock file it creates), so routing them through the IO seam would put the
  // seam inside the lock it exists to take.
  // W9-state-lock: the migration/state lock lives under the evolution home and the
  // platform withFileLock requires its parent; creating that directory is lock protocol,
  // not a second state medium (the bytes still go through transactIo / createTextIfAbsent).
  // read-only observation (audit T1-03): open/fstat/read on ONE handle binds the
  // platform version to the exact bytes; the module never writes (all mutation
  // goes through the IO seam). The single-handle read is the point of the rule.
  'tool-skill-manage/src/skill-observations.ts',
  'evolution-core/src/state/index.ts',
  'evolution-core/src/state/migrate.ts',
  'evolution-core/src/authority.ts',
  'evolution-commands/src/index.ts',
  'evolution-merge/src/domain/state-v3.ts',
  'evolution-merge/src/target-claim.ts',
  // chmod only flips the read-only bit on the v2 backup; the bytes went through the IO seam.
  'evolution-merge/src/domain/pre-1b-backup.ts',
  'evolution-merge/src/domain/state-bootstrap.ts',
])

/** `node:fs` specifiers, either face, with or without the `node:` prefix. */
const FS_SPECIFIER = /^(?:node:)?fs(?:\/promises)?$/

/**
 * The fs APIs that only READ. Every other name imported from an fs specifier counts as a
 * write, so an unrecognized API (`open`, `openSync`, a future addition) fails closed.
 */
const FS_READ_APIS = new Set([
  'readFileSync', 'readFile', 'readdirSync', 'readdir', 'opendirSync', 'opendir',
  'existsSync', 'statSync', 'stat', 'lstatSync', 'lstat', 'realpathSync', 'realpath',
  'accessSync', 'access', 'readlinkSync', 'readlink', 'createReadStream', 'watch', 'watchFile',
])

/**
 * N23: fs imports a `/src/` file could write through.
 *
 * Judged in reverse of a write-name whitelist, which missed `open` + `writeFile`,
 * `promises as fsp`, the specifier without the `node:` prefix, and the dynamic forms —
 * each of them reaches the same syscalls while the rule stayed green.
 * @param text - one file's source.
 * @returns the offending imports (a namespace import reads `<name> (namespace)`, a dynamic
 *   import or `require` call reads `<dynamic> <specifier>`).
 */
function fsWriteImports(text) {
  const found = []
  for (const match of text.matchAll(/import\s+([^;]+?)\s+from\s+['\"]([^'\"]+)['\"]/g)) {
    if (!FS_SPECIFIER.test(match[2])) continue
    const clause = match[1].trim()
    // `import type { Dirent } from 'node:fs'` is a TYPE import: it writes nothing (the
    // shape that produced this rule's first false positive).
    if (clause.startsWith('type')) continue
    if (!clause.startsWith('{')) { found.push(clause.split(/\s+as\s+/)[0] + ' (namespace)'); continue }
    for (const raw of clause.slice(clause.indexOf('{') + 1, clause.lastIndexOf('}')).split(',')) {
      const cell = raw.trim()
      if (cell === '' || cell.startsWith('type ')) continue
      const name = cell.split(/\s+as\s+/)[0]
      if (!FS_READ_APIS.has(name)) found.push(name)
    }
  }
  for (const match of text.matchAll(/(?:import\s*\(|require\s*\()\s*['\"]([^'\"]+)['\"]\s*\)/g)) {
    if (FS_SPECIFIER.test(match[1])) found.push('<dynamic> ' + match[1])
  }
  return found
}

/**
 * N22: settings-namespace literals declared outside the registry.
 * @param text - one file's source.
 * @returns the offending spellings (a duplicate constant, or a `??` fallback).
 */
function namespaceSplits(text) {
  const out = []
  for (const match of text.matchAll(/export const ([A-Z_]+_SETTINGS_NAMESPACE)[\s]*=/g)) out.push(match[1])
  for (const match of text.matchAll(/[\?][\?][\s]*([A-Z_]+_SETTINGS_NAMESPACE)/g)) out.push(match[1] + ' (fallback)')
  return out
}
/**
 * N34: a settings USER-LAYER key read outside evolution-core.
 * @param text - one file's source.
 * @returns the offending excerpt, one entry per read.
 */
function settingsUserLayerReads(text) {
  const out = []
  for (const match of text.matchAll(/Object\.keys\([A-Za-z_$][\w$]*\?\.user \?\? \{\}\)/g)) {
    // v46 review follow-up: prose is not a read — a comment or docblock line that names the banned
    // pattern (the family's own READMEs do, to explain the rule) used to redden the guard.
    const lineStart = text.lastIndexOf('\n', match.index) + 1
    const prefix = text.slice(lineStart, match.index).trimStart()
    if (prefix.startsWith('//') || prefix.startsWith('*') || prefix.startsWith('/*')) continue
    out.push(match[0])
  }
  return out
}
/**
 * N35: PLATFORM (another repository's) `file:line` citations in this tree.
 *
 * A citation resolves as a family anchor when its path exists under the root; anything else names a
 * file this repository does not own.
 * @param root - the family root.
 * @param text - one file's source.
 * @returns the cited strings that do not resolve inside the family tree.
 */
function platformCiteSites(root, text) {
  const out = []
  for (const match of text.matchAll(/(?<![\w/.-])(?:packages\/)?(?:[a-z0-9-]+\/)+[A-Za-z0-9_.-]+\.(?:ts|mjs|cjs):\d+/g)) {
    const path = match[0].replace(/:\d+$/, '').replace(/^packages\//, '')
    if (existsSync(join(root, path))) continue
    out.push(match[0])
  }
  return out
}

/** N35's frozen baseline: how many platform line-cites each file carried when the rule landed
 * (S2.9, after A23 surfaced the class). Burn-down only: as a file is touched, convert its cites to
 * symbol citations and lower its number here. A file absent from this map may carry none.
 *
 * The map must cover EXACTLY the files the scan reaches, and the scan has TWO halves: every `.ts`
 * file (the main walk below) and every `.mjs`/`.cjs` file (the script half, added by the v46 review —
 * the register already carried four `.mjs` rows that a `.ts`-only walk could never reach, so those
 * entries were dead). Both halves skip this guard's own file (`SELF_REL`, the same exemption N15
 * uses); an entry for it would make the register disagree with the scan. */
const PLATFORM_CITE_BASELINE = new Map([
  ['memory/src/tools/index.ts', 1],
  ['evolution-commands/src/index.ts', 3],
  ['evolution-core/src/constants.ts', 1],
  ['evolution-core/src/io.ts', 1],
  ['evolution-core/src/opt-in.ts', 1],
  ['evolution-core/src/preset-composition.ts', 1],
  ['evolution-core/src/scope.ts', 2],
  ['evolution-core/src/session-projection.ts', 2],
  ['evolution-core/src/tool-dispatch.ts', 4],
  ['evolution-core/tests/preset-composition.spec.ts', 1],
  ['evolution-core/tests/tool-dispatch.spec.ts', 2],
  ['evolution-curator/src/index.ts', 4],
  ['evolution-host/tests/guard-scripts.spec.ts', 1],
  ['evolution-host/tests/installer-preset-base.spec.ts', 1],
  ['evolution-host/tests/installer.spec.ts', 1],
  ['evolution-maintenance/src/tools.ts', 1],
  ['evolution-review/src/index.ts', 4],
  ['evolution-review/src/review-notice.ts', 1],
  ['evolution-review/tests/review.spec.ts', 1],
  ['evolution-ui/src/panels/settings/seam.ts', 1],
  ['memory/src/files/index.ts', 1],
  ['scripts/gen-param-client-view.mjs', 1],
  ['scripts/install-layered.mjs', 2],
  ['scripts/verify-param-channel-parity.mjs', 4],
  ['scripts/verify-platform-contract.mjs', 2],
  ['memory/src/tools/index.ts', 1],
  ['evolution-tool-skill-manage/src/index.ts', 5],
  ['evolution-tool-skill-manage/tests/skill-settings.spec.ts', 1],
])

/** N36: promise-form swallows of a durable read — the line calls a read method AND its `catch`
 * answers an absent literal. Line-local by design (same posture as N14).
 * @param text - one file's source.
 * @returns the 1-based line numbers of the matches.
 */
function swallowedReadSites(text) {
  const out = []
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!READ_METHOD_RE.test(line)) continue
    if (!ABSENT_CATCH_RE.test(line)) continue
    out.push(index + 1)
  }
  return out
}
/** The read vocabulary whose failure must stay distinguishable from absence. */
// G0/0.7 review fix (2026-10-15): the vocabulary was missing the family OWN SKILL read, `read` - the very
// method the three-state sweep (S4-01) exists for. With an EMPTY baseline ("an empty table is the class
// closed"), every `library.read(...).catch(() => null)` was therefore invisible to this rule.
const READ_METHOD_RE = /\.(readSkillProbe|readSupportFileProbe|readSupportFile|readText|readJson|readFile|size|list|mtime|exists|loadAll|read)\s*\(/
/** The absent literals a swallowed read may answer with. */
// G0/0.7 review fix: an arrow may carry a RETURN TYPE (`( ): undefined => undefined`). The parameter
// alternative stopped at the first `)`, so that shape - which hides the same swallow - never matched.
const ABSENT_CATCH_RE = /\.catch\s*\(\s*(?:\([^)]*\)\s*(?::\s*[^=)]+)?|[A-Za-z_$][\w$]*)?\s*=>\s*(?:null|undefined|false|\[\s*\]|''|"")\s*\)/

/** N36's frozen baseline: reviewed expression-form swallows per file. EMPTY since the group-5
 * three-state sweep (S5.6g, 2026) migrated every measured site to probeText/probeList/probeMtime — the
 * table is burn-down only (a site migrated by any step lowers its number, and the skill-catalog row went
 * when T2-07/A22 deleted the invocation map's second read), and an empty table is the class closed:
 * any NEW expression-form swallow of a durable read is a violation, not a debt. */
const SWALLOWED_READ_BASELINE = new Map()

/**
 * N32's pure half: `ctx.<service>` property reads vs the declarations in the same file.
 *
 * The service NAMES come from core's `PLATFORM_SERVICE_PROBES` table (the same list the doctor
 * judges capability absence from) — never restated here. Both declaration forms count: the module
 * export (`export const inject = [...]`) and a Service class's `static inject`. A read on a
 * comment-only line is prose, not a read.
 * @param serviceTableText - the text of core's `platform-services.generated.ts`.
 * @param sources - production sources as `{ rel, text }`.
 * @returns violation messages, one per undeclared read.
 */
function serviceReadViolationsFrom(serviceTableText, sources) {
  const services = new Set()
  for (const match of serviceTableText.matchAll(/\{\s*service:\s*'([A-Za-z][\w-]*)'/g)) services.add(match[1])
  if (services.size === 0) return ['the platform-service table names no service — N32 reads its list from that table, and an empty one is not a pass (vacuity)']
  const out = []
  const byRel = new Map(sources.map(source => [source.rel.split('\\').join('/'), source.text]))
  for (const { rel, text } of sources) {
    if (!rel.includes('/src/')) continue
    const deps = new Set()
    for (const re of [/export const inject\s*=\s*\[([^\]]*)\]/g, /static inject\s*=\s*\[([^\]]*)\]/g]) {
      for (const match of text.matchAll(re)) {
        for (const name of match[1].matchAll(/'([^']+)'/g)) deps.add(name[1])
      }
    }
    // G1b interim: a source may re-export the generated per-entry inject file.
    // Read that file's declaration before N32 judges the read; G4 replaces N32
    // with the capability-graph validator, so this adapter is deleted there.
    const sourceRel = rel.split('\\').join('/')
    const sourceDir = sourceRel.slice(0, sourceRel.lastIndexOf('/'))
    for (const match of text.matchAll(/import\s*\{\s*inject\s+as\s+(\w+)\s*\}\s*from\s*['"]([^'"]+)['"]/g)) {
      if (!new RegExp('static\\s+inject\\s*=\\s*' + match[1]).test(text)) continue
      const specifier = match[2].replace(/^\.\//, '')
      const generated = byRel.get(sourceDir + '/' + specifier)
      if (generated === undefined) continue
      for (const arrayMatch of generated.matchAll(/export const inject\s*=\s*\[([^\]]*)\]/g)) {
        for (const name of arrayMatch[1].matchAll(/'([^']+)'/g)) deps.add(name[1])
      }
    }
    for (const match of text.matchAll(/export\s*\{\s*inject\s*\}\s*from\s*['"]([^'"]+)['"]/g)) {
      const specifier = match[1].replace(/^\.\//, '')
      const generated = byRel.get(sourceDir + '/' + specifier)
      if (generated === undefined) continue
      for (const arrayMatch of generated.matchAll(/export const inject\s*=\s*\[([^\]]*)\]/g)) {
        for (const name of arrayMatch[1].matchAll(/'([^']+)'/g)) deps.add(name[1])
      }
    }
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      const trimmed = line.trim()
      if (trimmed.startsWith('*') || trimmed.startsWith('//') || trimmed.startsWith('/*')) continue
      // A service read is not always spelled `ctx.<name>`: a cast
      // (`(ctx as Context & { fs?: ... }).fs`) or an indexed read
      // (`ctx['fs']`) reaches the same Cordis service accessor. Those forms
      // skipped the rule entirely (SYS-G18-OPTIONAL-SERVICE).
      const names = new Set()
      for (const re of [
        /\bctx\.([A-Za-z_$][\w$]*)/g,
        /\bctx\?\.([A-Za-z_$][\w$]*)/g,
        /\(\s*ctx\s+as\s+[^)]*\)\s*\.\s*([A-Za-z_$][\w$]*)/g,
        /\bctx\s*\[\s*['"]([A-Za-z_$][\w$]*)['"]\s*\]/g,
        /\b[A-Za-z_$][\w$]*\s*\.\s*ctx\s*\.\s*([A-Za-z_$][\w$]*)/g,
        /\(\s*[A-Za-z_$][\w$]*\.ctx\s+as\s+[^)]*\)\s*\.\s*([A-Za-z_$][\w$]*)/g,
      ]) {
        for (const match of line.matchAll(re)) names.add(match[1])
      }
      for (const name of names) {
        if (!services.has(name)) continue
        if (deps.has(name)) continue
        out.push(`${rel}:${index + 1}: reads ctx.${name} but the file declares no such dependency — declare it in \`inject\` (module export or \`static inject\`), or read it optionally with ctx.get('${name}') (rule N32)`)
      }
    }
  }
  return out
}

/** N32's tree-walking half: core's service table plus every production source under `root`. */
function serviceReadViolations(root) {
  const table = join(root, 'evolution-core', 'src', 'platform-services.generated.ts')
  // A SUB-SCOPE (the guard's synthetic trees, a package-local run) has no service table: judge
  // nothing there. The empty-TABLE case below stays a violation for the real tree.
  if (!existsSync(table)) return []
  const sources = []
  const collect = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) collect(join(dir, entry.name))
        continue
      }
      if (!entry.name.endsWith('.ts')) continue
      const path = join(dir, entry.name)
      sources.push({ rel: relative(root, path).split('\\').join('/'), text: readFileSync(path, 'utf8') })
    }
  }
  collect(root)
  return serviceReadViolationsFrom(readFileSync(table, 'utf8'), sources)
}

/**
 * N33's pure half: judge one (fact table, production sources) pair.
 *
 * The table's rows are the SET (its home re-derives it, `machine.kind = event-mode`), so this rule
 * never restates the list. Per row: the declaration exists, carries `@mode <mode>`, and some
 * production site dispatches it with `ctx.<mode>('<name>'` — declaration and dispatch must agree.
 * @param tableText - the fact home's text (the event table).
 * @param sources - production sources as `{ rel, text }`.
 * @returns violation messages, one per drifted row.
 */
function eventModeViolationsFrom(tableText, sources) {
  const rows = new Map()
  const unreadable = []
  for (const line of tableText.split(/\r?\n/)) {
    if (!line.startsWith('|')) continue
    const cells = line.split('|').map((cell) => cell.trim())
    const name = /^`(evolution\/[a-z0-9-]+)`$/.exec(cells[1] ?? '')?.[1]
    if (name === undefined) continue
    const mode = /^([a-z]+)\s*\(/.exec(cells[2] ?? '')?.[1]
    // v46 review follow-up: a mode cell this rule cannot read used to drop the row, which disarmed
    // the @mode check for that event silently (rewriting `emit (notification)` as `emit — …` was
    // enough). The list lives in the fact home, so an unreadable row is a violation, not an absence.
    if (mode === undefined) { unreadable.push(name); continue }
    rows.set(name, mode)
  }
  const out = []
  for (const name of unreadable) {
    out.push(`${name}: the fact table's mode cell is unreadable (expected \`<mode> (<word>)\`) — an unreadable row must not disarm the @mode check (rule N33)`)
  }
  if (rows.size === 0 && unreadable.length === 0) return ['the event table names no event — N33 reads its list from the fact home, and an empty table is not a pass (vacuity)']
  const declared = new Map()
  const dispatched = new Set()
  for (const { rel, text } of sources) {
    if (!rel.includes('/src/')) continue
    // GAP-04: match CODE, not comments. stripComments keeps offsets and lines,
    // so the docblock lookup below still reads the raw source at the same spot.
    const code = stripComments(text)
    for (const match of code.matchAll(/'(evolution\/[a-z0-9-]+)'\s*\(/g)) {
      const before = text.slice(0, match.index)
      const open = before.lastIndexOf('/**')
      const close = before.lastIndexOf('*/')
      const block = open !== -1 && close !== -1 && open < close ? before.slice(open, close) : ''
      const mode = /@mode\s+([a-z]+)/.exec(block)?.[1] ?? null
      if (!declared.has(match[1]) || mode !== null) declared.set(match[1], mode)
    }
    for (const match of code.matchAll(/ctx\.(emit|waterfall|serial|parallel|bail)\(\s*'(evolution\/[a-z0-9-]+)'/g)) {
      dispatched.add(`${match[2]} :: ${match[1]}`)
    }
    // The family's single event emitter is `emitEvolution(ctx, name, payload)`;
    // N33 must recognize it as an `emit` dispatch site, not require a second
    // literal `ctx.emit` call next to it (API-3-05).
    for (const match of code.matchAll(/emitEvolution\(\s*[^,]+,\s*'(evolution\/[a-z0-9-]+)'/g)) {
      dispatched.add(`${match[1]} :: emit`)
    }
  }
  for (const [name, mode] of rows) {
    if (!declared.has(name)) {
      out.push(`${name}: the fact table lists it but no production declaration carries it (rule N33)`)
      continue
    }
    const declaredMode = declared.get(name)
    if (declaredMode === null) out.push(`${name}: the declaration carries no @mode — add \`@mode ${mode}\` to the docblock above it (rule N33)`)
    else if (declaredMode !== mode) out.push(`${name}: declares @mode ${declaredMode} while the fact table's mode today is ${mode} — declaration and table disagree (rule N33)`)
    if (!dispatched.has(`${name} :: ${mode}`)) out.push(`${name}: the declaration says @mode ${mode} but no \`ctx.${mode}('${name}'\` dispatch site exists in production — declaration and dispatch point disagree (rule N33)`)
  }
  return out
}

/** N33's tree-walking half: the fact home plus every production source under `root`. */
function eventModeViolations(root) {
  const home = join(root, 'evolution-core', 'README.md')
  // A SUB-SCOPE (the guard's own synthetic trees, a package-local run) has no fact home: N33 judges
  // nothing there instead of reporting a vacuum — a vacuity check on a subtree is not a pass, it is a
  // false alarm the sentry's fixtures would have to carry. The rule arms where the fact lives; the
  // empty-TABLE case below stays a violation for the real tree.
  if (!existsSync(home)) return []
  const sources = []
  const collect = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) collect(join(dir, entry.name))
        continue
      }
      if (!entry.name.endsWith('.ts')) continue
      const path = join(dir, entry.name)
      sources.push({ rel: relative(root, path).split('\\').join('/'), text: readFileSync(path, 'utf8') })
    }
  }
  collect(root)
  return eventModeViolationsFrom(readFileSync(home, 'utf8'), sources)
}

/** N37: a READ of a deprecated platform session-log accessor. Comment-only lines are skipped — the
 * family documents the migration in prose (`*`/`//` lines name the accessors on purpose) — and the
 * register excuses the capability probes, whose grain is ONE code line per file. */
function deprecatedLogAccessorLines(text) {
  const out = []
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const trimmed = line.trim()
    if (trimmed.startsWith('*') || trimmed.startsWith('//') || trimmed.startsWith('/*')) continue
    if (DEPRECATED_LOG_ACCESSOR_RE.test(line)) out.push(index + 1)
  }
  return out
}
/** The deprecated synchronous log reads the platform keeps for older logic (0.2.x deprecation). */
const DEPRECATED_LOG_ACCESSOR_RE = /\.(snapshotEvents|eventAt|ownEvents)\b/
/** Registered capability probes: `isProjectableSession` asks whether an object carries the accessors
 * at all before the registry folds it (it reads no history; oxlint's no-deprecated is disabled on
 * those two lines for the same reason). Grain = one code line. */
const DEPRECATED_LOG_ACCESSOR_REGISTER = new Map([
  ['evolution-core/src/session-projection.ts', 2],
  // The live Session is the only complete seed source for a plugin-side review branch;
  // the query service has no full ordered event reader (0.30.30 acceptance finding).
  ['evolution-review/src/index.ts', 1],
  // Discovery asks whether a projection message is visible before prepending a duplicate; the
  // family structural reader has no visible-seq view, so this is one registered capability probe.
  ['evolution-skill-discovery/src/adapter.ts', 1],
])

const APPROVAL_SRC = 'evolution-approval/src'
const SKIP = new Set(['archive', 'node_modules', 'lib', 'dist', 'dist.next', 'dist.previous', '.release-staging', '.git', '.next', '.release-staging.next', '.release-staging.previous', 'tsdown', 'vendor'])
const DSH_HOME_RE = /process\.env\.DSH_HOME|process\.env\[['\"]DSH_HOME['\"]\]/
const COPY_RE = /interface\s+ApprovalPolicyLike|function\s+effectiveSessionPolicy/
// N5 (v39): family package imports — L0 seams are the only ones the kernel
// may reach; everything else is a layering inversion.
const FAMILY_IMPORT_RE = /from\s+['"](@deepseek-ai\/dsh-evolution-[a-z0-9-]+|@deepseek-ai\/dsh-memory)['"]/g
const CORE_ALLOWED_FAMILY = new Set([
  '@deepseek-ai/dsh-evolution-core',
  '@deepseek-ai/dsh-evolution-core/contract',
  '@deepseek-ai/dsh-evolution-platform/contract',
  '@deepseek-ai/dsh-evolution-platform',
  '@deepseek-ai/dsh-evolution-core/state',
  '@deepseek-ai/dsh-evolution-memory',
])
// N6 (v39): composition-only packages (see docblock).
const BUNDLE_PKGS = new Set(['evolution-host', 'evolution-all', 'evolution-agent'])
// N7 (v39, S3.1; converged 0.3.75, v41 P2-26): direct construction sites.
// The list is EMPTY on purpose — every site routes through core's
// newSkillLibrary(), so a new entry means someone re-opened the divergence.
const SKILL_LIBRARY_RE = /\bnew SkillLibrary\(/
const SKILL_LIBRARY_TODO = new Set([])
// N9 (v39, S0.4 invariant): format-control classes must not be hand-written.
const REGEXP_CLASS_RE = /new RegExp\(`\[([^`]*)\]`/g
const FORMAT_CLASS_TOKEN_RE = /\\p\{Cf\}/
// N10 (v39, S3.4 rule ④): a NEW `ctx.get('<platform service>')` probe must
// carry a platform-declaration anchor in its file (optional services are read
// through ctx.get — postmortem 0001). Baselines are the pre-v39 site counts;
// a file already mentioning the platform passes.
const PLATFORM_GET_RE = /ctx\.get\(\s*['"](?!evolution)[A-Za-z][\w-]*['"]\s*\)/g
/** The ONLY N10 file-level exemption (G1.2): an explicit declaration marker in the file. */
const PLATFORM_DECLARATION_RE = /platform-declaration\s+anchor/i
const PLATFORM_GET_BASELINE = new Map([
  ['evolution-commands/src/index.ts', 4],
  ['evolution-approval/src/index.ts', 3],
  ['evolution-curator/src/index.ts', 2],
  ['evolution-tool-skill-manage/src/index.ts', 2],
  ['evolution-activity/src/learning-graph/index.ts', 2],
  ['evolution-core/src/state/domain/index.ts', 1],
  ['evolution-review/src/index.ts', 9],
  ['evolution-maintenance/src/orchestrate.ts', 1],
  ['evolution-maintenance/src/enrichment.ts', 1],
  ['memory/src/tools/index.ts', 1],
])
// N11 (v37 P7a): the platform dispatch vocabulary has ONE reader.
const DISPATCH_EVENT_TYPE_RE = /['"`](tool\/(?:call|result|ptc-dispatch-start|ptc-dispatch))['"`]|\b(?:PTC_DISPATCH_START_EVENT|PTC_DISPATCH_EVENT|NATIVE_CALL_EVENT|NATIVE_RESULT_EVENT)\b|\bDISPATCH_EVENT_TYPES\b/g
const DISPATCH_GUARD_MODULE = 'evolution-core/src/tool-dispatch.ts'
/** Synthetic session logs are built in tests; a test may name the types it writes. */
const DISPATCH_GUARD_TEST_SUFFIXES = ['.spec.ts', '.test.ts', '.probe.ts', '.e2e.ts']
// N17 (0.3.77): the dispatch KIND is a route fact owned by tool-dispatch.ts.
// The literals are the signal (so string literals are NOT masked here, unlike
// the delivery rules); prose in comments still is.
const MODALITY_KIND_RE = /\b[A-Za-z_$][\w$]*\.kind\s*(?:===|!==)\s*(['"])(?:native|program|program-root)\1|(['"])(?:native|program|program-root)\2\s*(?:===|!==)\s*[A-Za-z_$][\w$]*\.kind\b/g
const DISPATCH_KIND_OWNER = 'evolution-core/src/tool-dispatch.ts'
const MODALITY_BRANCH_REGISTER = new Map([
  ["evolution-core/src/signals.ts :: dispatch.kind !== 'program'", 'v37 P7a: the ONE split that must exist — toolCalls feeds the review cadence, and the sub-dispatches of a program are not model calls (counting them would let one 50-operation program advance the interval by 50 turns). Every other consumer reads names/counts through skillReadNameOf / countDispatches, which are modality-blind.'],
])
/** N17: every comparison of a dispatch kind against a modality literal. */
function modalityBranchKeys(text) {
  const code = text
    .replace(/\/\*[\s\S]*?\*\//g, mask)
    .replace(/^[ \t]*\/\/.*$/gm, mask)
  return [...code.matchAll(MODALITY_KIND_RE)].map(match => squash(match[0]))
}
// N18 (0.3.77): a `session/event` listener that never asks the opt-in gate acts
// on sessions the family was never mounted into (the C-axis class); the receiver
// idiom is event-pairing's `\w*[Cc]tx` (camelCase aliases count).
const SESSION_STREAM_RE = /\w*[Cc]tx\.on\(\s*['"`]session\/event['"`]/g
const SESSION_GATE_RE = /sessionAudited\(|sessionSeesFamilyTools\(/
const SESSION_GATE_REGISTER = new Map([
  // EMPTY on purpose (0.3.77, verified): the family's two session/event consumers
  // (evolution-review, skill-usage) both call sessionAudited at the top of the
  // listener, so a new entry here is a new divergence, not a debt.
])
/** N18: session/event subscriptions in a file that never consults the gate. */
function ungatedSessionStreamKeys(text) {
  const code = text
    .replace(/\/\*[\s\S]*?\*\//g, mask)
    .replace(/^[ \t]*\/\/.*$/gm, mask)
  if (SESSION_GATE_RE.test(code)) return []
  return [...new Set([...code.matchAll(SESSION_STREAM_RE)].map(match => squash(match[0])))]
}
// N12 (P5): module-scope mutable process state. Key = '<file> :: <binding>'.
const MUTABLE_STATE_RE = /^const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*new\s+(?:Set|Map|WeakMap)\b/gm
// S4.4 (O-6/A104): every entry now states WHY the store must be module scope. The three
// evolution-state-json entries (recordGateWarned / corruptWritten / corruptWriteWarned) were MOVED
// into the provider instance as `QuarantineMemory` — their own comment admitted the cost of module
// scope ("dedup across instances and roots keyed by file NAME only"), and the module function that
// needed them now takes the memory as an argument.
const MUTABLE_STATE = new Map([
  ['evolution-core/src/runtime/minimal-preset.ts :: SESSION_PRESETS', 'WHY MODULE SCOPE (DCR-03): prompt sections registered at profile root read the effective preset through this WeakMap while assembling a specific Session; the runtime guard writes it on agent/created and agent-preset/selected. WeakMap keys are Session objects (a disposed session is collected), the value is only the preset id, and validity is single-host-process. Platform gap: the platform exposes no per-session tool-restriction predicate, so the guard projects the preset into this process map.'],
  ['evolution-core/src/io.ts :: PROCESS_WRITE_QUEUES', 'WHY MODULE SCOPE (C7-01): the same-path serialization must cover every `nodeEvolutionIo()` instance in this process — the provider row is a module singleton, so a per-instance map would let a second backend interleave the same file. Lifecycle: entries are the in-flight promise per path and are deleted when the chain settles; no timers, no dispose needed; evidence evolution-core/tests/io.spec.ts; validity single-process (cross-process exclusion is HomeAuthority/platform lock).'],
  ['evolution-core/src/state/store-plugin.ts :: providers', 'WHY MODULE SCOPE: the provider is a stable registrant per evolution home; Cordis HMR re-applies the row and the storage registry only treats the SAME object as idempotent. Lifecycle: lazy get-or-create per home, bounded to the process lifetime, no dispose needed because the row owns the registration effect; evidence evolution-core/tests/state/state-auto.spec.ts and evolution-host/tests/host-composition.spec.ts; validity single-process (the file medium is cross-process via createTextIfAbsent/transact).'],
  ['evolution-core/src/composition/composer.ts :: overridesCache', 'WHY MODULE SCOPE (S4.4): the cache is an immutable-data memo keyed by the manifest PATH, shared by every composition caller; process scope changes no behaviour and threading it through callers would buy nothing (same rationale as the former preset-composition.ts entry this refactor replaced). Lifecycle: lazy get-or-set on first read, replaced when its source manifest is re-read; evidence evolution-core/tests/real-preset-composition.spec.ts; validity single-process cache over on-disk data.'],
  ['evolution-core/src/composition/ensure.ts :: SLOTS', 'WHY MODULE SCOPE (S4.4): the single-flight registration table is keyed by Context through a WeakMap, so a disposed fiber\'s slots die with it; lazy ensureRestrictedPreset calls for the same context must share it (a per-instance table would register the same preset twice), and the WeakMap key is exactly the lifecycle owner. Lifecycle: get-or-create per kind, release via ctx.effect on dispose; evidence evolution-core/tests/subagent-channel.spec.ts and evolution-host/tests/subagent-restrictor.spec.ts; validity single-process.'],
  // The "validity single-process" tail of every row is the assumption N20 makes
  // explicit: evolution-core/persisted-write-inventory.json declares, per write
  // site, what keeps two writers apart (transact / write-lock / instance claim),
  // and N20 fails when the declared serialization is not in the code.
  ['evolution-core/src/instance-scope.ts :: claims', 'WHY MODULE SCOPE (S4.4): this IS the process-wide coordination table — two different plugins, each with its own fiber and instance, consult the SAME claim for one home; an instance field would give each plugin its own table and the single-instance exclusion would stop excluding. B3 / G4 (0.3.78): the per-home single-instance claims (home :: key -> holder). Every sidecar writer runs on a per-instance serial queue, so ONE instance per home may own a writer key; lifecycle claimInstance (get-or-set, re-entrant for the same owner) / releaseInstance (owner-only delete, called from the consumer disposer); evidence evolution-core/tests/instance-scope.spec.ts and evolution-curator/tests/instance-claim.spec.ts; validity single-process (the cross-process half is the IO write lock), listed in persisted-write-inventory.json.'],
  ['evolution-platform/src/advisory.ts :: counters', 'WHY MODULE SCOPE: advisory failures are keyed by Context through a WeakMap, so a disposed fiber dies with its counter; the helper is a free function with no service instance to hang the counter on. Lifecycle: get-or-create per context, weak keys, no timers/dispose; evidence evolution-platform/tests/runtime.spec.ts; validity single-process diagnostics only.'],
    ['evolution-core/src/review-channel.ts :: markedSessions', 'WHY MODULE SCOPE (S4.4): the marker rides three FREE functions (markReviewChannel / clearReviewChannel / sweepReviewChannelSessions) that other packages call with a Session — there is no service instance in the picture, so an instance field would have no owner to live on. v37 S2.2: session.header.origin is a closed set (only \'subagent\'), so a plugin-driven turn cannot be attributed by the platform; evidence evolution-core/tests/review-channel.spec.ts; validity single-process.'],
  ['evolution-core/src/preset-composition.ts :: overridesCache', 'WHY MODULE SCOPE (S4.4): the override table is IMMUTABLE data read from disk, so process scope changes no behaviour; the cache is keyed by PATH because the plugin side and the generated installer port each resolve their own root (G6.1/M1), and re-parsing the table on every composition buys nothing.'],
  ['evolution-skill-discovery/src/projection-runtime.ts :: fullTextCache', 'WHY MODULE SCOPE (G7 P1-11): capture->catalog-text is a PURE function of an immutable CatalogCapture; the memo is keyed by the capture OBJECT through a WeakMap, so entries die with the capture and a per-instance cache would only re-render the same object after restore. Lifecycle: get-or-set on first derivation, no timers/dispose (weak keys); evidence evolution-skill-discovery/tests/projection-runtime.spec.ts; validity single-process.'],
  ['evolution-skill-discovery/src/projection-runtime.ts :: fullCaptureCache', 'WHY MODULE SCOPE (G7 P1-11): same immutable capture -> full-capture derivation as fullTextCache, weak-keyed by the capture; shared by pre-step and restore so one capture is rendered once. Lifecycle: get-or-set, weak keys, no dispose; evidence evolution-skill-discovery/tests/projection-runtime.spec.ts; validity single-process.'],
  ['evolution-core/src/signals.ts :: dispatchLedgers', 'WHY MODULE SCOPE (S4.4): the store is keyed by the SIGNAL OBJECT through a WeakMap (entries die with the object) and is reached from the core fold, which has no service instance to hang it on; a per-instance store would have to be threaded through the whole fold for no ownership gain. v37 P7a: the platform writes ONE dispatch vocabulary per mounted runtime mode, and the fold needs per-turn state the TurnSignals value cannot carry; lifecycle normalizerForSignal (get-or-create) with weak keys; evidence evolution-core/tests/tool-dispatch.spec.ts; validity single-process.'],
  ['evolution-core/src/skill-store.ts :: ROOT_SERIAL', 'WHY MODULE SCOPE (S4.4): the per-ROOT serial queue, shared by every SkillLibrary instance. Six services each build their own store over one skill tree, and the per-instance queue this replaced ordered nothing between them (S2-02/G1-1.4). The mutex cannot live on an instance because instances share nothing, and it cannot be a file lock because its job is to order in-process phases before the io transact layer. Keyed by resolved root so two roots stay independent.'],
  ['evolution-core/src/skill-store.ts :: ROOT_TREE_EPOCHS', 'WHY MODULE SCOPE (review R2-02): the per-ROOT mutation generation, shared by every SkillLibrary instance over one tree. The curator binds a scan to this generation; a restore through a different library (commands/merge/catalog each build their own) must bump it or the stale scan is applied to the restored tree. Lifecycle: get-or-set per canonical root for process lifetime, no teardown; evidence evolution-core/tests/skill-tree-epoch.spec.ts; validity single-process — a restore in ANOTHER process does not bump this map, so cross-plane recovery still needs a durable generation.'],
  ['evolution-core/src/skill-store.ts :: ROOT_GATES', 'WHY MODULE SCOPE: one shared/exclusive structural gate per canonical skill root, shared by every SkillLibrary instance over that root. Instances do not share fields, and a structural archive/restore from one service must exclude single-file readers from another (the G1/1.4 same-root case). Lifecycle: get-or-create keyed by canonical realpath/resolve for process lifetime, no teardown; evidence evolution-core/tests/shared-root-queue.spec.ts and skill-store.spec.ts; validity single-process, cross-process structural exclusion stays in TargetLockSet.'],
['evolution-core/src/skill-store.ts :: TARGET_LOCKS_BY_ROOT', 'WHY MODULE SCOPE (S4.4): the per-ROOT target-lock registry, shared by every SkillLibrary instance that opens the same skill tree. The per-instance lock table this shadows would order nothing between two libraries over one root (the G1/1.4 lost-update case), while cross-process exclusion is the platform file lock inside TargetLockSet; lifecycle: get-or-create keyed by the resolved root for process lifetime, no teardown; evidence evolution-core/tests/shared-root-queue.spec.ts and skill-keyed-concurrency.spec.ts; validity single-process registry.'],
  ['evolution-core/src/io-registry.ts :: mediumObservations', 'WHY MODULE SCOPE (S4.4): a WeakMap keyed by the registry object. The observation must stay readable AFTER preferProvider returns (a consumer asks later, from another call site) and its key IS the registry, so it cannot outlive the registry. Attaching it to the registry would mutate a caller-owned object; re-resolving per read would make the read face a second resolution path - and preferProvider documents itself as the ONE sanctioned place that turns not-registered into a fallback.'],
  ['evolution-client-kit/src/settings-seat.ts :: seats', 'WHY MODULE SCOPE (DSH evolution G4): the WeakMap key IS the client plugin context, so every consumer of one ctx (settings page, history pending card) shares one form and one describe; entries die with the context. Lifecycle: lazy get-or-create, no global teardown; evidence evolution-ui/tests/settings-section.client.spec.ts; validity single browser process.'],
  ['evolution-core/src/authority.ts :: SHARED_AUTHORITIES', 'WHY MODULE SCOPE (C4-06): the re-entrancy context is tracked per instance, so independent HomeAuthority instances over one home made a nested scope wait on the platform lock (a measured 5s false-busy). One shared instance per canonical home lets every production mount (HomeFence default, curator tree lock, unit-protocol fallback) see the same held context and queue; lifecycle: lazy get-or-create per resolved home for process lifetime, never disposed (the authority owns only the platform lock, no timers); evidence evolution-core/tests/home-fence.spec.ts; validity single-process (cross-process exclusion remains the platform file lock).'],

])
// N13a (P5): must-execute payloads still on the non-waking primitive.
const AGENT_INJECT_RE = /([A-Za-z_$][\w$.]*)\.inject\(/g
const INJECT_SITES = new Map([
  ['evolution-review/src/index.ts :: agent.inject(message)', 'pre-deliverEnsuringWake gap: the reviewWakeInject:false / host-without-followup degradation; migrate to deliverEnsuringWake() (followup -> steer -> typed failure).'],
  ['evolution-commands/src/index.ts :: invocation.agent.inject(message)', 'pre-deliverEnsuringWake gap: /evolution learn on a host without followup; same migration.'],
])
// N13b (P5, 0.3.73): a wake primitive read into a local loses its receiver.
// Sensitivity follows the INCIDENT SHAPES, not the simplest spelling: the
// 0.3.73 code took it through a type assertion
// (`agent as { followup?: (m: unknown) => void }`), so leading assertions and
// parens are stripped before the member test, and the destructuring form
// (`const { inject } = invocation.agent`) counts as well — a detached method
// loses `this` whichever primitive it is. F1 (v41 phase-1 review).
// A REFERENCE to the member (not a call to it): assertions/parens may wrap the
// receiver, but `agent.followup(msg)` — whose RESULT is legitimately
// assignable — must stay clean, hence the call lookahead.
const WAKE_MEMBER_RE = /\.(?:followup|steer)\b(?!\s*\()/
const AGENT_DESTRUCTURE_RE = /(?:const|let|var)\s*\{[^}]*\}\s*=\s*[A-Za-z_$][\w$.]*\b(?:agent|followup|steer)\b/g

function wakeLocalKeys(text) {
  const keys = []
  for (const match of text.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([^\n;]+)/g)) {
    const rhs = match[2] ?? ''
    // `typeof x.followup === 'function'` is a capability PROBE: nothing is
    // detached and nothing is called (the real site in evolution-commands).
    // A ternary over the probe is still a detachment, so only a plain typeof
    // comparison is exempt.
    // Strip `as { … }` assertions first: their optional markers are not a
    // ternary, and a plain `typeof` probe that is not part of one is exempt.
    const probe = rhs.replace(/\bas\s*\{[^}]*\}/g, '')
    if (/^\s*typeof\b/.test(probe) && !probe.includes('?')) continue
    if (WAKE_MEMBER_RE.test(rhs)) keys.push(match[0])
  }
  for (const match of text.matchAll(AGENT_DESTRUCTURE_RE)) keys.push(match[0])
  return keys
}
// N14 (P5): a durable-read failure degraded to 'absent'. Key = 'try {<100 chars>} catch -> absent'.
const CATCH_ABSENT_RE = /catch\s*(?:\([^)]*\))?\s*\{/g
const DURABLE_READ_RE = /\b(?:readSkillProbe|readSupportFileProbe|readSupportFile|readFile|readdir|statSync|readText|list|listFiles)\s*\(/
// v41/B3 (0.3.78): `evolution-core/src/probe.ts` owns the read three-state
// (`Probe<T>` = present | absent | unknown{reason}); the four migrations this
// register used to track have landed (evolution-commands' fs adapter,
// listSupportFiles, listSnapshots, and latestReport/retainReports all separate
// unknown from absent). Three deliberate legacy exceptions remain below, each
// with its own safe reason. A new entry means a new two-state read — migrate it,
// do not grow this.
const SWALLOW_CATCH = new Map([
  ['evolution-skill-discovery/src/domain-composition.ts :: try {const text = await io.readText(isAbsolute(path) ? path : resolve(cwd, path)) return text === null ? } catch -> absent', 'unreadable policy layer is optional; the warning is emitted and the configured fallback is used'],
  ['evolution-merge/src/domain/staging-index.ts :: try {raw = await io.readText(stagingIndexPath(home, rowId))} catch -> absent', 'missing staging index means no entry'],
  ['evolution-merge/src/state.ts :: try {const raw = await io.readText(mergeStatePath(home)) if (raw === null) return null const parsed = JSO} catch -> absent', 'unreadable state is reported by the caller as unreadable, not absent'],
])
/** N3 (gate): bare `z.number()` config fields with no bound, one finding per line.
 * Single-line scanning on purpose (the boundary note lives at the call site): a
 * chained `.min()` on the next line is not consulted.
 * @param text - the file's source.
 * @returns the offending line numbers.
 */
function unclampedNumericFieldLines(text) {
  const found = []
  const lines = text.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const code = (lines[i] ?? '').replace(/\/\/.*$/, '').trim()
    if (!/z\.number\(\)/.test(code)) continue
    if (/\.(?:min|max|finite|nonnegative)\(/.test(code)) continue
    found.push(i + 1)
  }
  return found
}

/** N6: what a composition bundle file carries besides imports, re-exports and `export {}`.
 * @param text - the file's source.
 * @returns the residue (empty string when the file is composition only).
 */
function bundleRuntimeResidue(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
    .replace(/import\s+(?:type\s+)?[\s\S]*?from\s*['"][^'"]+['"];?/g, '')
    .replace(/export\s+(?:type\s+)?[\s\S]*?from\s*['"][^'"]+['"];?/g, '')
    .replace(/export\s*\{\s*\};?/g, '')
    .trim()
}

/** H2 (v11): probed evolution service keys with no provider anywhere (the P0-1 class).
 * @param probed - the keys the tree probes.
 * @param provided - the keys some package provides.
 * @returns the ghost keys.
 */
function ghostServiceKeys(probed, provided) {
  return [...probed].filter(key => !provided.has(key))
}

/** N8 (v37 S2.1 / I-3): is this package an `./invariant` companion nobody mounts?
 * The scan supplies the facts; the decision lives here so it can be self-tested.
 * @param hasSrcInvariant - `src/invariant.ts` exists.
 * @param manifestPublishes - the manifest publishes `./invariant`.
 * @returns true when the package would be reported.
 */
function isInvariantCompanion(hasSrcInvariant, manifestPublishes) {
  return hasSrcInvariant || manifestPublishes
}

/** N10 (v39, S3.4 rule 4): new platform-service probes in a file that carries no anchor.
 * G1.2 fixed two defects here, both found by the arming audit:
 *  - the file-level exemption was ANY occurrence of the substring `platform` (it silently exempted
 *    every file that merely mentioned the word) — it is now an EXPLICIT declaration marker;
 *  - the probe count ran over the RAW text, so a `ctx.get('server')` mentioned in a comment counted
 *    as a probe (skill-history was reported for a comment). Counts are taken on stripped text; the
 *    declaration marker is looked up in the RAW text, because that is where comments live.
 * @param text - the file's source.
 * @param rel - the tree-relative path.
 * @param baseline - how many probes this file is already recorded as carrying.
 * @param hasDeclaration - whether the RAW file carries a `platform-declaration anchor:` marker.
 * @returns the number of unanchored probes.
 */
function unanchoredPlatformProbes(text, rel, baseline, hasDeclaration) {
  const sites = (text.match(PLATFORM_GET_RE) ?? []).length
  if (!rel.includes('/src/') || sites <= baseline || hasDeclaration) return 0
  return sites - baseline
}

/** N11 (v37 P7a): dispatch-vocabulary sites in a file that is not the guard module.
 * Prose is inert: comments are stripped, and only string literals short enough to BE
 * an event type survive (longer ones are prompt text that merely mentions a type).
 * @param text - the file's source.
 * @returns the matched fragments.
 */
function dispatchVocabularySites(text) {
  const code = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
    .replace(/(['"`])(?:\\.|(?!\1)[^\\\n])*\1/g, match => match.length <= 40 ? match : '""')
  return [...code.matchAll(DISPATCH_EVENT_TYPE_RE)].map(match => match[0])
}
/**
 * N31 (G3/3.2): bounded stores live in ONE ledger, and the ledger may not lie.
 *
 * Pure over a reader so the startup self-test can prove it bites. Forward: every `named` declare must
 * resolve to `export const <name>` in the module it names, and every `inline` declare must still match
 * its snippet. Reverse (the direction that makes a new store red): a cap-shaped constant in a module
 * the LEDGER names, referenced by no entry, is a bounded store nobody registered. The sweep stops at
 * the ledger-named modules on purpose - a list of cap modules kept in the guard would be the second
 * list this rule exists to prevent.
 * @param reader - maps a repo-relative package path to its source, or null when absent.
 * @returns every violation, as the message the guard prints.
 */
function storeLedgerViolations(reader) {
  const violations = []
  const ledgerText = reader("evolution-core/src/store-ledger.ts")
  if (ledgerText === null) {
    console.log('verify-arch-guards: N31 not armed: no evolution-core/src/store-ledger.ts in this tree (a synthetic fixture tree, not the family tree)')
    return []
  }
  const ids = [...ledgerText.matchAll(/id: ['\"]([^'\"]+)['\"]/g)].map(match => match[1])
  if (ids.length === 0) {
    console.log('verify-arch-guards: N31 not armed: the store ledger in this tree declares no id')
    return []
  }
  const named = [...ledgerText.matchAll(/kind: 'named', module: ['\"]([^'\"]+)['\"], name: ['\"]([^'\"]+)['\"]/g)].map(match => ({ module: match[1], name: match[2] }))
  const inline = [...ledgerText.matchAll(/kind: 'inline', file: ['\"]([^'\"]+)['\"], contains: ['\"]([^'\"]+)['\"]/g)].map(match => ({ file: match[1], contains: match[2] }))
  for (const item of named) {
    const moduleText = reader(item.module)
    if (moduleText === null || !moduleText.includes("export const " + item.name)) {
      violations.push("verify-arch-guards (N31): the ledger names " + item.name + " in " + item.module + ", which does not export it")
    }
  }
  for (const item of inline) {
    const fileText = reader(item.file)
    if (fileText === null || !fileText.includes(item.contains)) {
      violations.push("verify-arch-guards (N31): the ledger matches " + item.contains + " in " + item.file + ", which no longer contains it")
    }
  }
  const referenced = new Set(named.map(item => item.name))
  // The sweep covers every module ANY declare names (named and inline alike): a store whose bound is
  // declared inline still lives in a module, and that module is exactly where a NEW cap would appear.
  const sweptModules = [...new Set([...named.map(item => item.module), ...inline.map(item => item.file)])]
  for (const moduleRel of sweptModules) {
    const moduleText = reader(moduleRel)
    if (moduleText === null) continue
    for (const match of moduleText.matchAll(/export const ([A-Z0-9_]+) =/g)) {
      const name = match[1]
      // Narrow on purpose: in this family MAX_* names a VALUE limit (a name length, a content size),
      // not how many records a store keeps, so sweeping MAX_* reported 942 false positives. The blind
      // spot - a store bounded by a MAX_* name - is declared in the rule's vacuity field instead of
      // being guessed at here.
      const bounded = /(_CAP|_KEEP|RETENTION_DAYS|RETAIN_ARCHIVES|RUN_RECORDS)$/.test(name)
      if (bounded && !referenced.has(name)) {
        violations.push(moduleRel + ": " + name + " is a bounded-store cap the ledger does not register - add it to STORE_LEDGER")
      }
    }
  }
  return violations
}

/** A synthetic reader for the N31 self-test: inline source per repo-relative path. */
function sampleReader(files) {
  return (relPath) => Object.prototype.hasOwnProperty.call(files, relPath) ? files[relPath] : null
}

/** Rule registry (append-only; --list-rules prints it and the docblock must match). */
/** Rule registry (append-only; --list-rules prints it and the docblock must match).
 * Every entry carries its own contract: `incident` (the shape the rule exists for),
 * `canonicalForm` (what a clean tree looks like), `vacuity` (how the rule proves it is
 * not vacuous) and `sample` (where that proof lives). `sample: detector` means the
 * startup self-test below covers it; `sample: pending` with a `sampleExpiry` is a
 * registered, expiring debt — never a silent pass (the F-103 class, one level up). */
const RULES = [
  { id: 'N1', title: 'DSH_HOME single source (evolution-core/src only)', incident: 'a second file reads env.DSH_HOME and the home path forks silently', canonicalForm: 'only evolution-core resolves the home; every other package takes it from the seam', vacuity: '.ts files absent under the root ⇒ the scan guard fires; the sample carries the proof', sample: 'detector' },
  { id: 'N2', title: 'ApprovalPolicyLike / effectiveSessionPolicy single-sourced in evolution-approval', incident: 'effectiveSessionPolicy re-implemented outside evolution-approval', canonicalForm: 'one definition in evolution-approval; other packages import it', vacuity: 'no policy copy in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N3', title: 'Config numeric fields carry a value clamp', incident: 'a z.number() config field with no bound, so an out-of-range value lands', canonicalForm: 'clampedNumber(min, max) or explicit .min/.max on every numeric config field', vacuity: 'no numeric config field in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'H2', title: 'no ghost evolution* service key (probe without provider)', incident: 'a probe for an evolutionX service key with no provider registered anywhere: a silent absent', canonicalForm: 'every probed evolution* key has a provider registration somewhere in the tree', vacuity: 'no evolution* probe in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N5', title: 'evolution-core imports only the L0 seams', incident: 'evolution-core importing an L1 package (layer inversion)', canonicalForm: 'evolution-core imports only its L0 seams', vacuity: 'the kernel imports nothing ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N6', title: 'composition bundles carry no runtime code', incident: 'a composition bundle shipping runtime code', canonicalForm: 'bundles are composition only (patch rows and preset rows)', vacuity: 'no bundle ships a src file ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N7', title: 'new SkillLibrary() only through the core helper', incident: 'a package constructing SkillLibrary directly: a second construction path', canonicalForm: 'construction goes through the helper exported by evolution-core', vacuity: 'no construction site ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N8', title: 'no unpublished ./invariant companion', incident: 'an ./invariant subpath that the published manifest does not declare', canonicalForm: 'every exported subpath is declared and published', vacuity: 'zero manifests read is a VIOLATION (a vacuum pass is not a pass); the sample carries the decision proof', sample: 'detector' },
  { id: 'N9', title: 'format-control classes built from FORMAT_CONTROL_CLASS', incident: 'a literal format-control class string', canonicalForm: 'classes come from FORMAT_CONTROL_CLASS', vacuity: 'the threats file is absent ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N10', title: 'new platform-service probe carries a declaration anchor and a probe-table entry', incident: 'a new ctx.get(<platform service>) with no CONTRACT_ANCHORS entry, or a probe the capability-absence table does not declare', canonicalForm: 'each platform probe carries an anchor in the contract probe table AND is declared in core PLATFORM_SERVICE_PROBES (the O-2 capability-absence home)', vacuity: 'no platform probe in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N11', title: 'ONE reader for the platform dispatch vocabulary', incident: 'a second reader of the dispatch kind vocabulary', canonicalForm: 'one module owns the vocabulary and everyone else imports it', vacuity: 'no dispatch literal outside the guard module ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N12', title: 'module-scope mutable process state is registered', incident: 'module-scope mutable state with no registration', canonicalForm: 'registered with owner, lifetime and evidence', vacuity: 'an empty registration table is clean by design; the sample carries the proof', sample: 'detector' },
  { id: 'N13a', title: 'must-execute payload not on the non-waking primitive', incident: 'a must-execute payload sent through the non-waking primitive', canonicalForm: 'must-execute payloads use the waking primitive (followup)', vacuity: 'an empty debt register is clean by design; the sample carries the proof', sample: 'detector' },
  { id: 'N13b', title: 'wake primitive called on its receiver', incident: 'the wake primitive detached (destructured or aliased) and then called', canonicalForm: 'the wake primitive is called on its receiver: agent.followup(message)', vacuity: 'an empty debt register is clean by design; the sample carries the proof', sample: 'detector' },
  { id: 'N14', title: 'durable-read failure not served as absent', incident: 'catch { return [] }: a read failure served as absent', canonicalForm: 'Probe<T> three states; a failure keeps its reason', vacuity: 'an empty swallow register is clean by design; the sample carries the proof', sample: 'detector' },
  { id: 'N32', title: 'service property reads are declared', incident: 'a `ctx.<service>` read with no `inject` entry: the dependency is invisible to the Loader (it cannot order or refuse the mount), and the read throws where `ctx.get` would have degraded', canonicalForm: 'every `ctx.<service>` read is declared in the plugin\'s `inject` (module export or `static inject`); an optional service is read with `ctx.get(<service>)`', vacuity: 'the service table is the list; an unreadable table judges nothing (a sub-scope), an EMPTY one is a violation', sample: 'detector' },
  { id: 'N33', title: 'every family event declares its dispatch mode', incident: 'an `evolution/*` event with no `@mode` (and no dispatch site to disagree with): a reader cannot tell an announcement from a decision point, and the declaration can drift from `ctx.emit`', canonicalForm: 'each event declaration carries `@mode <mode>` matching the fact table, and production dispatches it with the same `ctx.<mode>`', vacuity: 'an empty fact table is a violation, not a pass; the sample carries the proof', sample: 'detector' },
  { id: 'N37', title: 'no deprecated platform session-log accessor in production', incident: 'skill-reads.ts folded session.snapshotEvents() — the deprecated synchronous log read — so the family kept the deprecated surface alive in every composition', canonicalForm: 'the read-before-write fallback takes the family structural view (readEvents) or the platform projection; a deprecated accessor appears only as a registered capability probe', vacuity: 'no production line names an accessor ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N15', title: 'family code anchors resolve (Markdown, scripts and source comments)', incident: 'an anchor naming a line that no longer exists, in a document, a script or a source comment', canonicalForm: 'anchors resolve in every citation surface; symbolic references are preferred over line numbers', vacuity: 'no Markdown anchor in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N16', title: 'platform registry read asks in the calling scope', incident: 'ctx.get(<registry>) followed by r.get(name) without a scope', canonicalForm: 'the read asks in the calling scope: r.get(name, scope)', vacuity: 'no registry read in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N17', title: 'dispatch modality is read in registered sites only', incident: 'branching on dispatch.kind outside the registered sites', canonicalForm: 'the single vocabulary reader is consulted only where registered', vacuity: 'no modality branch in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N18', title: 'session/event consumers consult the opt-in gate', incident: 'a session/event consumer that never consults the audited gate', canonicalForm: 'the consumer consults sessionAudited before reading the stream', vacuity: 'no session/event consumer in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N19', title: 'one home per family fact (docs cite, never copy)', incident: 'a fact with no home, no must entry, or an empty table', canonicalForm: 'every fact carries id, home, must, and cites its machine owner', vacuity: 'an empty fact table is a VIOLATION and a fact without a home is too; the sample asserts both', sample: 'detector' },
  { id: 'N39', title: 'one owner for the <home>/profiles surface', incident: 'a second reader of <home>/profiles outside evolution-commands/src/profiles.ts (diagnostics and the write-path exclusion then share one answer)', canonicalForm: 'every profile-directory read lives in profiles.ts (scanProfiles is its only readdirSync)', vacuity: 'no package source scanned ⇒ the rule is NOT ARMED (printed, never silent); the design archive records a drill that injects a join(home, \'profiles\') and expects the file named', sample: 'detector' },
  { id: 'N20', title: 'declared persisted write sites match their writers', incident: 'a writer with the wrong serialization, or a claim nobody makes', canonicalForm: 'persisted-write-inventory.json matches the writers in the tree', vacuity: 'no write inventory under the root ⇒ the rule is NOT ARMED (printed, never silent); the sample carries the proof', sample: 'detector' },
  { id: 'N21', title: 'error codes are spelled once, in evolution-core/src/errors.ts', incident: 'a literal E-3xx string outside errors.ts', canonicalForm: 'codes come from errors.ts (errorText or the code table)', vacuity: 'no error-code literal outside errors.ts ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N22', title: 'settings namespaces are spelled once, in the registry', incident: 'a namespace literal spelled outside PARAM_NAMESPACES', canonicalForm: 'namespaces come from the registry', vacuity: 'no namespace literal outside the registry ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N23', title: 'durable-file writes live in the IO seam', incident: 'a durable-file write outside the IO seam', canonicalForm: 'writes go through the seam (transactIo and friends)', vacuity: 'no raw write import ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N24', title: 'client halves carry no literal type or colour', incident: 'font-size: 13px or #ff0000 inside a client half', canonicalForm: 'type and colour come from tokens', vacuity: 'no client half in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N38', title: 'config reads go through the ONE live reader', incident: 'a raw ?.get() on a config member outside evolution-core/src/live.ts: a live reference read as a value (silent), a plain object field read as a reference (throws)', canonicalForm: 'config fields are read with the core live* helpers or unwrapLive', vacuity: 'no package source scanned under the root ⇒ the rule is NOT ARMED (printed, never silent); the design archive records a drill that injects a raw read and expects the file named', sample: 'detector' },
  { id: 'N25', title: 'client halves take radii and hairlines from the scale', incident: 'a literal border-radius or hairline width', canonicalForm: 'radii and hairlines come from the scale', vacuity: 'no client half in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N26', title: 'interaction colour only on an element an interaction reaches', incident: 'an interaction colour on a static, unreachable element', canonicalForm: 'interaction colour sits only on an element an interaction reaches', vacuity: 'no client half in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N27', title: 'client halves take geometry from the scale', incident: 'a literal padding, gap or size inside a client half', canonicalForm: 'geometry comes from the scale', vacuity: 'no client half in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N28', title: 'client halves import no node builtin and write nothing (E1)', incident: 'a node builtin import or a write call inside a client half', canonicalForm: 'client halves stay pure: no builtins, no writes', vacuity: 'no client half in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N29', title: 'a client entry reads a platform service through a callable probe', incident: 'a direct property read of a platform service in a client entry', canonicalForm: 'the read goes through a callable probe', vacuity: 'no client entry in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N41', title: 'a client half styles focus with :focus-visible, never a bare :focus', incident: 'a bare :focus in a client half: the ring a keyboard user needs is the one a pointer click leaves, which is why the two client halves hand-copied the same assertion', canonicalForm: 'focus styling uses :focus-visible (or :focus-within); a bare :focus carries the ring for every input', vacuity: 'no client half in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N30', title: 'an observable source has one owner; hooks carry references', incident: 'an inline source object built per render, or a hook returning a fresh reference', canonicalForm: 'one owner per source and stable references from hooks', vacuity: 'no observable source in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N34', title: 'the settings user layer is read once, in evolution-core', incident: 'a package reading the settings user layer itself and taking its key names, so one key resolves two ways', canonicalForm: 'userSetKeys(ctx, paramRowId(owner)) is the only reader; consumers pass their own row id', vacuity: 'no user-layer read in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N35', title: 'a platform file:line citation is a frozen baseline', incident: 'a new citation of another repository line number, which no guard here can re-derive when that file moves', canonicalForm: 'platform references cite a symbol, not a line number; the frozen register only burns down', vacuity: 'no platform citation in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N36', title: 'a promise-form swallow of a durable read is a frozen baseline', incident: 'await io.readText(p).catch(() => null): a read failure served as absent, invisible to the catch-block rule', canonicalForm: 'durable reads use the three-state probe; a reviewed expression-form swallow is listed and only burns down', vacuity: 'no expression-form swallow in the tree ⇒ pass; the sample carries the proof', sample: 'detector' },
  { id: 'N31', title: 'every bounded store is declared in ONE ledger', incident: 'a cap constant (retention window, keep count, MAX_* key cap) sitting in code that no ledger entry names: the store is bounded, but no place can answer how long its records live (audit S1 4.3: eight rules across four packages, three of them inline)', canonicalForm: 'bounded stores are registered in evolution-core/src/store-ledger.ts, each entry naming the code that declares its bound', vacuity: 'the ledger file missing or holding no ids ⇒ the rule is NOT ARMED (printed, never silent); the reverse sweep only covers modules the ledger itself names', sample: 'detector' },
  { id: 'N42', title: 'SkillTargetLocks is constructed only by the skill provider', incident: 'a second per-target lock table: two lock ownerships for one skill target, so the locking guarantee only covers the caller that knows its table', canonicalForm: 'new SkillTargetLocks(...) lives only in evolution-core/src/skill-store.ts', vacuity: 'no package source scanned ⇒ NOT ARMED (printed, never silent); the detector sample carries the proof', sample: 'detector' },
  { id: 'N43', title: 'targetKey literals live only in the observation target factory', incident: 'a hand-spelled SkillTarget.targetKey literal outside skill-observation.ts: the observation and approval keys can silently diverge', canonicalForm: 'targetKey strings are built by the observation target factory, never spelled at a call site', vacuity: 'no package source scanned ⇒ NOT ARMED (printed, never silent); the detector sample carries the proof', sample: 'detector' },
  { id: 'N44', title: 'tool-skill-manage never calls a provider content mutator directly', incident: 'a direct library.update/patch/patchSection call bypassing SkillWriteService.apply(plan), so the write misses the plan, approval and receipt path', canonicalForm: 'tool-skill-manage routes content changes through SkillWriteService.apply', vacuity: 'no tool-skill-manage source scanned ⇒ NOT ARMED (printed, never silent); the detector sample carries the proof', sample: 'detector' },
]

// A duplicate id makes a violation's "Nxx" unlocatable and hides one of the two
// rules from the documented/detector sets, which de-duplicate by id (SC1a-07).
const seenRuleIds = new Set()
for (const rule of RULES) {
  if (seenRuleIds.has(rule.id)) {
    console.error('verify-arch-guards: duplicate rule id ' + rule.id + ' — every rule needs one stable id')
    process.exit(1)
  }
  seenRuleIds.add(rule.id)
}

/** Guards whose vacuum face is known and NOT yet handled: a registered, expiring debt.
 * Every entry names the sibling guard, what an empty input looks like there, the step
 * that closes it, and the evidence that it is real. All four fields are required — an
 * entry without them is a bug in this register, not a note. The debt is printed on
 * every run so it cannot be forgotten silently (the F-103 vacant-guard class). */
const GUARD_VACUITY = [
  // EMPTY since v46 S3.8: the one entry (verify-skill-roots.mjs, expiry S3.8) is CLOSED — the
  // guard now judges the EFFECTIVE roots of every derived skill-root consumer (non-vacuous with
  // zero declared rows, which is the shipped state) and exits 2 when the derivation itself comes
  // back empty. A new entry here means a guard that can only pass.
]

/**
 * N24 (0.14): literal type and colour inside a client half, as one finding per occurrence.
 * @param text - the file's source.
 * @returns every offending fragment (`font-size: 13px`, `#ff0000`, …); empty when the file is clean.
 */
function clientStyleLiterals(text) {
  // Comments may discuss a literal without shipping one (`// no font-size here`).
  const stripped = stripComments(text)
  const findings = []
  for (const match of stripped.matchAll(/\b(font-size|font-family|font|fontSize|fontFamily)\s*:\s*(['"]?)([^;'"}\n,]*)/g)) {
    const value = (match[3] ?? '').trim()
    if (value === '' || value.startsWith('var(') || value.startsWith('calc(')) continue
    if (/^(inherit|initial|unset|revert|revert-layer)$/.test(value)) continue
    findings.push(match[1] + ': ' + value)
  }
  for (const match of stripped.matchAll(/#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\s*\(/g)) findings.push(match[0])
  return findings
}

/** A client half's source without its comments: prose may discuss a literal without shipping one. */
import { stripComments as withoutComments } from './lib-source-text.mjs'

/**
 * N25 (0.15): a radius or a hairline width written as a literal inside a client half.
 *
 * The family's two browser halves draw from ONE scale (`packages/scripts/client-tokens.json`, generated
 * into each package): before it existed the panel and the settings card used 8/12/999 against 8/6/4 and
 * four different hairline levels, and nothing could tell them apart. A literal here means someone went
 * around the scale, which is exactly the drift the rule exists to stop.
 * @param text - the file's source.
 * @returns every offending declaration (`border-radius:6px`, `border:.5px solid …`).
 */
function clientScaleLiterals(text) {
  const stripped = withoutComments(text)
  const findings = []
  for (const match of stripped.matchAll(/\bborder-radius\s*:\s*([^;'"}\n]+)/g)) {
    const value = (match[1] ?? '').trim()
    if (value.startsWith('var(--evo-radius-') || value === '0' || value === '50%' || value === 'inherit') continue
    findings.push('border-radius: ' + value)
  }
  for (const match of stripped.matchAll(/\bborder(?:-(?:top|bottom|left|right))?(?:-width)?\s*:\s*([^;'"}\n]+)/g)) {
    // In the shorthand the WIDTH is the first component; a hairline is that component, never a colour.
    const value = (match[1] ?? '').trim()
    const width = value.split(/\s+/)[0] ?? ''
    if (width.startsWith('var(--evo-hairline-') || width === '0' || width === 'none') continue
    findings.push('border: ' + value)
  }
  return findings
}

/** A CSS rule's selector, for the rules written as strings in a client half. */
const CSS_RULE = /'([^'\n]*\{[^'\n]*\})'/g

/** A selector that an interaction can actually reach. */
const INTERACTIVE_SELECTOR = /:(hover|focus|focus-visible|focus-within|active)\b|\[aria-(current|pressed|expanded)|\b(button|input|select|textarea)\s*(?=[:.[,\s{])/

/**
 * N26 (0.15): an INTERACTION colour on a rule no interaction reaches.
 *
 * The panel's state chip borrowed `interactive-bg-active`, which made a fact read as something to
 * click (W9); the same mistake is easy to repeat because the platform's interaction tokens are the
 * most convenient fill in the palette. A static surface takes a layer or a label token instead.
 * @param text - the file's source.
 * @returns one finding per rule that borrows an interaction colour without being interactive.
 */
/**
 * N41 (G5 item 4): a client half must not style focus with a BARE `:focus`.
 *
 * The bare selector draws the ring for pointer and keyboard alike, so the ring a keyboard user
 * needs is the same one a mouse click leaves behind - and it is what made the two client halves
 * copy the same assertion by hand (the audit's cross-package word-for-word pair). `:focus-visible`
 * and `:focus-within` are the canonical forms; the lookahead lets both through.
 *
 * @param text - the file's source.
 * @returns every bare `:focus` occurrence as a line-numbered fragment; empty when the file is clean.
 */
function bareFocusSelectors(text) {
  const stripped = stripComments(text)
  const findings = []
  for (const match of stripped.matchAll(/:focus(?![\w-])/g)) {
    const line = stripped.slice(0, match.index ?? 0).split('\n').length
    findings.push('line ' + line + ': ' + stripped.slice(match.index ?? 0, (match.index ?? 0) + 24).split('\n')[0].trim())
  }
  return findings
}

function interactionColourOffenders(text) {
  const stripped = withoutComments(text)
  const findings = []
  for (const match of stripped.matchAll(CSS_RULE)) {
    const rule = match[1] ?? ''
    const open = rule.indexOf('{')
    const selector = rule.slice(0, open)
    const body = rule.slice(open)
    const borrow = /--dsw-alias-(interactive-bg-[a-z0-9-]+|button-primary-[a-z0-9-]+)/.exec(body)
    if (borrow === null) continue
    if (INTERACTIVE_SELECTOR.test(selector)) continue
    findings.push(selector.trim() + ' uses ' + borrow[0])
  }
  return findings
}

/** A geometry property whose value must come from the scale. */
const GEOMETRY_PROPERTY = /\b(padding|margin|gap|row-gap|column-gap|width|height|min-width|min-height|max-width|max-height|inset|left|top|right|bottom)(?:-(?:top|right|bottom|left))?\s*:\s*([^;'"}\n]+)/g

/**
 * N27 (0.15): geometry written as a pixel literal inside a client half.
 *
 * `font-size` and `color` were already covered (N24); the same drift lived on in shapes — 7px against
 * 6px insets, a 264px column against 280px, radii and gaps that only matched by luck. Scale membership
 * is judged on the STRING, because jsdom resolves neither `var()` nor `calc()`.
 * @param text - the file's source.
 * @returns every declaration that carries a bare pixel length.
 */
function clientGeometryLiterals(text) {
  const stripped = withoutComments(text)
  const findings = []
  for (const match of stripped.matchAll(GEOMETRY_PROPERTY)) {
    const value = (match[2] ?? '').trim()
    if (!/(^|\s)\d+(\.\d+)?px(\s|$)/.test(value)) continue
    findings.push(match[1] + ': ' + value)
  }
  return findings
}

/** A browser half reaching for the host's runtime, which it does not have. */
const NODE_SPECIFIER = /(?:^|[^\w.])((?:node:)?(?:fs|fs\/promises|path|os|child_process|worker_threads|cluster|net|http|https|dns|tls|zlib|stream|crypto|url|util|process))\s*'?/

/** A call that changes bytes on disk. */
const WRITE_CALL = /\b(writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|mkdir|mkdirSync|rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync|rename|renameSync|truncate|truncateSync|copyFile|copyFileSync|openSync|writeSync|chmod|chmodSync)\s*\(/g

// N29 (0.18): a platform service captured into a binding at the apply body's level. Heuristic
// boundary (single-line, like N3): the statement's indentation is what separates an apply-time
// capture (0-2 spaces) from a per-call read inside a callback body (4+ spaces, which is legal and
// deliberate); a capture written at 2 spaces inside a nested block is a false positive, and one
// indented 4 spaces at apply level is a false negative. The scope is a client half's ENTRY file.
const SERVICE_CAPTURE_RE = /^(?: {0,2}|\t)(?:const|let|var)\s+([A-Za-z_$][\w$]*)[^=\n]*=[ \t]*ctx\.get\(/gm

/** The ONE module allowed to define an observable source (N30). */
const OBSERVABLE_OWNER = 'evolution-ui/src/panels/settings/source.ts'

/** A snapshot accessor written in a client half: only the owner module may spell one (N30). */
const SNAPSHOT_DEFINITION_RE = /\bgetSnapshot\s*[:=]/g

/** A `hooks` compartment, whose members must reference an owner-built source (N30). */
const HOOKS_COMPARTMENT_RE = /\bhooks\s*:\s*\{([^}]*)\}/g

/**
 * N29 (0.18): a platform service read into a BINDING at the apply body's level, in a client entry.
 *
 * The renderer re-reads a card's data at render time, so a service captured once during apply is read
 * before the settings shell that provides the seat exists. The row that activates first then pins
 * every card to the empty state for the life of its fiber, and nothing logs: `ctx.get` is the
 * optional-service read, and "no seat yet" is a legal answer. Read through a callable probe instead.
 * @param text - the file's source.
 * @returns the captured binding names, in file order.
 */
function platformServiceCaptures(text) {
  const stripped = withoutComments(text)
  return [...stripped.matchAll(SERVICE_CAPTURE_RE)].map(match => match[1])
}

/**
 * N30 (0.18): a hand-rolled observable source inside a client half.
 *
 * `hooks` compartments carry BARE observables; the renderer binds each one to a `use<Name>` hook and
 * caches that binding per SOURCE object, and it compares the snapshot BY REFERENCE. A source built per
 * render therefore re-binds the hook, and a `getSnapshot` that builds an object per call never compares
 * equal — React aborts the card with minified invariant #185 and the slot error boundary replaces it
 * with an empty placeholder. Both facts live in ONE owner module, and a `hooks` member may only
 * reference what that module built.
 * @param text - the file's source.
 * @returns every hand-rolled source and every non-reference hooks member found.
 */
function handRolledSources(text) {
  const stripped = withoutComments(text)
  const findings = (stripped.match(SNAPSHOT_DEFINITION_RE) ?? []).map(() => 'getSnapshot defined outside ' + OBSERVABLE_OWNER)
  for (const match of stripped.matchAll(HOOKS_COMPARTMENT_RE)) {
    for (const member of (match[1] ?? '').split(',')) {
      const part = member.trim()
      if (part === '') continue
      const colon = part.indexOf(':')
      if (colon < 0) {
        findings.push('hooks carries a spread: ' + part)
        continue
      }
      const value = part.slice(colon + 1).trim()
      if (!/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(value)) findings.push('hooks member is not a reference: ' + part)
    }
  }
  return findings
}

/**
 * E1 (0.15): a browser half importing a Node builtin, or writing to disk.
 *
 * The client bundle runs in the platform's page, where neither exists: an import would become a
 * runtime failure and a write would land in a sandbox that has no filesystem. The rule is the client
 * half of the family's L2/L3 split — the host owns every byte (E1, §15.2 L3).
 * @param text - the file's source.
 * @returns every specifier and every write call found.
 */
function clientHostOffenders(text) {
  const stripped = withoutComments(text)
  const findings = []
  for (const match of stripped.matchAll(/\bimport\s[^'\n]*'([^'\n]+)'/g)) {
    const specifier = match[1] ?? ''
    if (!/^(node:)?(fs|path|os|child_process|worker_threads|cluster|net|http|https|dns|tls|zlib|stream|crypto|url|util|process)(\/|$)/.test(specifier)) continue
    findings.push('imports ' + specifier)
  }
  for (const match of stripped.matchAll(WRITE_CALL)) findings.push('calls ' + match[1] + '()')
  return findings
}

/** Paren-balanced argument text + top-level comma count (N13a's DI filter). */
function callArgs(text, openParen) {
  let depth = 0
  let commas = 0
  let raw = ''
  for (let i = openParen; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '(' || ch === '[' || ch === '{') depth += 1
    else if (ch === ')' || ch === ']' || ch === '}') {
      depth -= 1
      if (depth === 0) return { commas, raw }
    } else if (ch === ',' && depth === 1) commas += 1
    if (depth >= 1 && !(depth === 1 && ch === '(')) raw += ch
  }
  return { commas, raw }
}
const squash = (s) => s.replace(/\s+/g, ' ').trim()

/** Comments and string literals are INERT for the delivery rules: prose may
 * name `agent.inject(...)` / `const wake = agent.followup` (the specs, the
 * 0.3.73 write-up and this file's own docblock all do), and only real code can
 * lose a receiver or ride the non-waking primitive. */
const mask = (match) => match.replace(/[^\n]/g, ' ')
const inertText = (text) => text
  .replace(/\/\*[\s\S]*?\*\//g, mask)
  .replace(/^[ \t]*\/\/.*$/gm, mask)
  .replace(/(['"`])(?:\\.|(?!\1)[^\\\n])*\1/g, mask)

/** N12: module-scope mutable state written by the same file. */
function mutableStateBindings(text) {
  const out = []
  for (const match of text.matchAll(MUTABLE_STATE_RE)) {
    const name = match[1]
    if (new RegExp('\\b' + name + '\\.(?:add|set|delete|clear)\\(').test(text)) out.push(name)
  }
  return out
}

/** N14: catch blocks that serve a durable-read failure as absent. */
function swallowCatchKeys(text) {
  const out = []
  for (const match of text.matchAll(CATCH_ABSENT_RE)) {
    let depth = 0
    let body = ''
    for (let i = match.index + match[0].length - 1; i < text.length; i += 1) {
      const ch = text[i]
      if (ch === '{') depth += 1
      else if (ch === '}') {
        depth -= 1
        if (depth === 0) break
      }
      body += ch
    }
    if (!/return\s+(?:\[\]|null|undefined|false|''|"")\s*;?/.test(body)) continue
    if (/\bthrow\b/.test(body)) continue
    if (/\bisMissing\b|\bENOENT\b|\bcode\s*===/.test(body)) continue
    const tryAt = text.lastIndexOf('try', match.index)
    if (tryAt < 0) continue
    const open = text.indexOf('{', tryAt)
    if (open < 0 || open >= match.index) continue
    let d = 0
    let tryBody = ''
    for (let i = open; i < match.index; i += 1) {
      const ch = text[i]
      if (ch === '{') d += 1
      else if (ch === '}') d -= 1
      else if (d >= 1) tryBody += ch
    }
    if (!DURABLE_READ_RE.test(tryBody)) continue
    out.push('try {' + squash(tryBody).slice(0, 100) + '} catch -> absent')
  }
  return out
}

// N20 (B3 / G4): the single-source table of persisted write sites.
const WRITE_INVENTORY_PATH = 'evolution-core/persisted-write-inventory.json'

/** N20 (B3 / G4): the declared persisted write sites vs the code they describe.
 * Pure over (sites, source reader) so the startup self-test can prove it bites.
 * `readSource(file)` returns the writer's text, or null when the file is gone.
 * `symbols` (G2) is the table's own legend: every `<…>` a path uses must be declared there, so a
 * path can never name a root the legend does not define. Omit it only in self-test probes. */
function inventoryViolations(sites, readSource, symbols) {
  const out = []
  if (sites.length === 0) {
    out.push(`${WRITE_INVENTORY_PATH}: declares no write site — the inventory vouches for nothing (a vacuum pass is not a pass)`)
    return out
  }
  const legend = symbols !== undefined && symbols !== null && typeof symbols === 'object' ? symbols : null
  const ids = new Set()
  for (const site of sites) {
    const id = typeof site?.id === 'string' ? site.id : '<missing id>'
    if (ids.has(id)) out.push(`${WRITE_INVENTORY_PATH}: duplicate site id "${id}"`)
    ids.add(id)
    if (legend !== null) {
      // Only the LEADING symbol is a root: brackets later in a path are filename placeholders
      // (`<name>`, `<review|curator|pending>`), not roots to resolve.
      const path = String(site?.path ?? '')
      const root = /^<[^<>]+>/.exec(path)
      if (root === null) {
        out.push(`${WRITE_INVENTORY_PATH}: ${id} writes ${path} without a leading <root> symbol — the path cannot be resolved against any home (G2)`)
      } else if (!Object.hasOwn(legend, root[0])) {
        out.push(`${WRITE_INVENTORY_PATH}: ${id} writes ${path} but the legend declares no ${root[0]} root (G2: a path symbol must come from the table's own symbols)`)
      }
    }
    const source = readSource(site?.writer)
    if (source === null) {
      out.push(`${WRITE_INVENTORY_PATH}: ${id} names writer ${String(site?.writer)}, which does not exist under ${root}`)
      continue
    }
    if (site.serializedBy === 'instance-claim') {
      if (typeof site.instance !== 'string' || site.instance === '') {
        out.push(`${WRITE_INVENTORY_PATH}: ${id} declares instance-claim without an instance key`)
      } else if (!source.includes('claimInstance(')) {
        out.push(`${WRITE_INVENTORY_PATH}: ${id} declares the instance claim "${site.instance}", but ${site.writer} never calls claimInstance() — the declared serialization is not in the code`)
      }
    } else if (typeof site.marker !== 'string' || !source.includes(site.marker)) {
      out.push(`${WRITE_INVENTORY_PATH}: ${id} declares ${String(site.serializedBy)} with marker ${JSON.stringify(site.marker)}, which ${site.writer} does not contain — the declared serialization is not in the code`)
    }
    for (const key of Array.isArray(site.state) ? site.state : []) {
      if (!MUTABLE_STATE.has(key)) {
        out.push(`${WRITE_INVENTORY_PATH}: ${id} references N12 state key "${key}", which the MUTABLE_STATE registry does not declare`)
      }
    }
  }
  return out
}

let checkedCount = 0

const violations = []
/** N42–N44 predicates live here so the rule, its scan and its detector read ONE definition. */
const constructsSkillTargetLocks = (text) => /new\s+SkillTargetLocks\b/.test(text)
const spellsTargetKeyLiteral = (text) => /(?:^|[^.\w])targetKey\s*:\s*['"`]/.test(text)
const directContentMutators = (text) => [...text.matchAll(/\blibrary\.(update|patch|patchSection|writeSupportFile|removeSupportFile)\s*\(/g)]
/** N3 (gate, 0.3.25): Config numeric fields must carry a value clamp
 * (`.min(`/`.max(`/`.finite(`/`.nonnegative(`) — schemastery lets NaN and
 * ±Infinity through a bare `z.number()`, so the assembly-time clampedNumber()
 * fallback is the authoritative guard (G3.1). Field-level single-line
 * heuristic: a line containing `z.number()` without any clamp call is a
 * violation. 0.3.23 held the remaining fields as a warn-only TODO; 0.3.25
 * clamped them all (N3 = 0), so the check flipped into the violations gate.
 * */
/** H2 (v11): P0-1-class guard — a probed `evolution[A-Z]\w+` service key
 * must have a provider SOMEWHERE in the tree. doctor probed `evolutionReview`
 * for five releases with zero providers and the self-check silently lied;
 * this catches the next ghost key statically. */
/** N20 reverse (v46 S1.12): every `transactIo(` call site seen during the walk. */
const transactSites = []
const probedEvolutionKeys = new Set()
const providedEvolutionKeys = new Set()
/** N10b (S3.4/A99): every service key the tree probes with `ctx.get(<name>)`, family or platform. */
const probedServiceKeys = new Set()
const PROBE_RE = /(?:\bhas|\.get|ctx\.get)\(\s*['"](evolution[A-Z]\w+)['"]\s*\)/g
const PROVIDE_RE = /(?:super\([^)]*,\s*['"]|\.provide\(\s*['"]|provide\(\s*['"])(evolution[A-Z]\w+)['"]/g

/** N8: does one manifest publish `exports['./invariant']`? An unreadable
 * manifest is UNKNOWN (reported), never silently "declares no companion". */
function manifestPublishesInvariant(manifestPath, packageDir) {
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    const exportsMap = manifest.exports
    return exportsMap !== undefined && exportsMap !== null && exportsMap['./invariant'] !== undefined
  } catch (error) {
    violations.push(`${packageDir}/package.json: unreadable manifest (${error instanceof Error ? error.message : String(error)}) — the N8 ./invariant scan cannot decide for this package`)
    return false
  }
}

/** N15 (v46 S2.7): family anchors in EVERY citation surface — Markdown, and the comments of the
 * scripts and sources themselves. The bare `<name>.mjs:42` form is judged only when the basename is
 * UNIQUE in the tree (a bare `index.ts:42` names too many files to mean anything). The guard's own
 * detector samples are not citations, so its file is skipped by name. */
/** N15: family-anchored `path:line` citations (a package segment then the file). */
const FAMILY_ANCHOR_RE = /([A-Za-z0-9_./-]*[A-Za-z0-9_-]\.(?:ts|mjs|cjs|json|ya?ml))[:：](\d+)(?:[-–,，](\d+))?/g
/** N15 (v46 S2.7): the bare `<name>.mjs:42` form, judged only for unique basenames. */
const BARE_ANCHOR_RE = /\b([A-Za-z0-9_-]+\.(?:ts|mjs|cjs))[:：](\d+)/g
const SELF_REL = 'scripts/verify-arch-guards.mjs'

/** N10b (S3.4/A99): the service keys one source probes with `ctx.get(<name>)` (both quote forms).
 * @param text - one file's source.
 * @returns the probed keys.
 */
function probedServiceKeysIn(text) {
  const out = []
  for (const match of text.matchAll(/ctx\.get\(\s*'([A-Za-z][\w.]*)'\s*\)/g)) out.push(match[1])
  for (const match of text.matchAll(/ctx\.get\(\s*"([A-Za-z][\w.]*)"\s*\)/g)) out.push(match[1])
  // SYS-G12 dispatch: a handler may reach the service through the optional context
  // (`context.ctx?.get('evolutionReplay')`) instead of the non-optional `ctx.get`.
  // That is still the same probe; without this form a REAL probe read as absent
  // and N10b told the tree to drop a live declaration.
  for (const match of text.matchAll(/\bctx\?\.get(?:\?\.)?\(\s*'([A-Za-z][\w.]*)'\s*\)/g)) out.push(match[1])
  for (const match of text.matchAll(/\bctx\?\.get(?:\?\.)?\(\s*"([A-Za-z][\w.]*)"\s*\)/g)) out.push(match[1])
  // Client halves probe an optional platform seat through `get?.(...)` on a cast ctx
  // (e.g. `(ctx as { get?: ... }).get?.('configForms')`); without this form a
  // REAL probe looked unprobed to N10b once comments stopped counting (GAP-04).
  for (const match of text.matchAll(/\bget\?\.\(\s*['"]([A-Za-z][\w.]*)['"]\s*\)/g)) out.push(match[1])
  // G2: optionalPort/optionalPortFrom are the runtime-owned optional readers.
  for (const match of text.matchAll(/\boptionalPort(?:From)?\([^,]+,\s*['"]([A-Za-z][\w.]*)['"]/g)) out.push(match[1]) // optionalPort-probe
  return out
}

/** N10b: the service keys core's probe table declares (`{ service: ... }` entries).
 * @param text - `platform-services.generated.ts`.
 * @returns the declared keys, in file order.
 */
function declaredServiceKeysIn(text) {
  const out = []
  for (const match of text.matchAll(/\{\s*service:\s*'([^']+)'/g)) out.push(match[1])
  return out
}

function staleAnchor(anchor, lineCount) {
  return anchor.line > lineCount
}

function docAnchorViolations(dir, packageDirs) {
  const out = []
  const seen = new Set()
  const files = []
  const byBase = new Map()
  const collect = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const path = join(d, entry.name)
      if (entry.isDirectory()) {
        // `packages/docs/**` is gitignored history, not a versionable surface (the fact table's
        // own $comment says so): a historical record keeps the anchors it was written with, the
        // same reason CHANGELOG.md is the reason layer. Judging it would ask us to rewrite history.
        if (!SKIP.has(entry.name) && entry.name !== 'docs') collect(path)
        continue
      }
      if (!/\.(md|ts|mjs|cjs)$/.test(entry.name)) continue
      files.push({ path, rel: relative(root, path).split('\\').join('/') })
      if (/\.(ts|mjs|cjs)$/.test(entry.name)) byBase.set(entry.name, (byBase.get(entry.name) ?? 0) + 1)
    }
  }
  collect(dir)
  const judge = (rel, raw, tail, target, anchorLine) => {
    const key = rel + ' :: ' + raw + ' :: ' + anchorLine
    if (seen.has(key)) return
    seen.add(key)
    if (!existsSync(target)) {
      out.push(`${rel}: anchor "${raw}" names no family file (looked for ${tail})`)
      return
    }
    const lineCount = readFileSync(target, 'utf8').split('\n').length
    if (staleAnchor({ line: anchorLine }, lineCount)) {
      out.push(`${rel}: anchor "${raw}" cites line ${anchorLine} of a ${lineCount}-line ${tail} — re-anchor it to the code (symbols do not rot)`)
    }
  }
  for (const { path, rel } of files) {
    if (rel === SELF_REL) continue
    const text = readFileSync(path, 'utf8')
    for (const match of text.matchAll(FAMILY_ANCHOR_RE)) {
      const segments = match[1].split('/').filter(Boolean)
      const at = segments.findIndex(segment => packageDirs.has(segment))
      if (at < 0) continue
      const tail = segments.slice(at).join('/')
      // `<pkg>/<file>` is the single-src shorthand for `<pkg>/src/<file>`.
      let target = join(root, tail)
      if (!existsSync(target) && segments.length - at === 2) target = join(root, segments[at], 'src', segments[at + 1])
      judge(rel, match[0], tail, target, Number(match[3] ?? match[2]))
    }
    for (const match of text.matchAll(BARE_ANCHOR_RE)) {
      if (byBase.get(match[1]) !== 1) continue
      const found = files.find(file => file.path.endsWith('/' + match[1]) || file.path.endsWith('\\' + match[1]))
      if (found === undefined) continue
      judge(rel, match[0], match[1], found.path, Number(match[2]))
    }
  }
  return out
}

/** N16: a read on a registry receiver taken from `ctx.get('skills'|'tools')`
 * with no scope argument. Text-level by design (same posture as N12/N14). */
const SCOPE_RECEIVER_RE = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*ctx\.get\(\s*['"](?:skills|tools)['"]\s*\)/g
const SCOPE_READ_REGISTER = new Set([
  'evolution-review/src/index.ts :: registry.get(name)',
])

function scopeLessReadKeys(text) {
  const keys = []
  for (const receiver of [...text.matchAll(SCOPE_RECEIVER_RE)].map(match => match[1])) {
    const escaped = receiver.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    for (const call of text.matchAll(new RegExp(`${escaped}\\.(list|get)\\(([^()]*)\\)`, 'g'))) {
      const args = (call[2] ?? '').trim()
      const commas = args === '' ? 0 : args.split(',').length - 1
      const scopeLess = call[1] === 'list' ? args === '' : commas === 0
      if (scopeLess) keys.push(`${receiver}.${call[1]}(${args})`)
    }
  }
  return keys
}

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (SKIP.has(entry.name)) continue
      walk(path)
    } else if ((entry.name.endsWith('.ts') || entry.name.endsWith('.js')) && !entry.name.includes('.bundle.')) {
      checkedCount += 1
      const rel = relative(root, path).split('\\').join('/')
      const text = readFileSync(path, 'utf8')
      // GAP-04: every code-shape rule reads the comment-stripped text; only
      // declaration markers that intentionally live in comments read `text`.
      const stripped = stripComments(text)
      // N20 reverse (v46 S1.12): remember transactional write call sites so the inventory can be
      // judged in both directions once the walk is over.
      if (rel.includes('/src/')) {
        for (const match of text.matchAll(/transactIo\(/g)) {
          transactSites.push({ rel, fragment: text.slice(match.index, match.index + 90) })
        }
      }
      // H2 (v11): collect probe/provider pairs for the ghost-key check.
      for (const match of stripped.matchAll(PROBE_RE)) probedEvolutionKeys.add(match[1])
      // Production probes only: the shipped table describes what the PLUGIN reaches for (a spec that
      // fakes `ctx.get('commands')` is not a capability the family uses).
      if (!rel.includes('/tests/')) {
        for (const key of probedServiceKeysIn(stripped)) probedServiceKeys.add(key)
      }
      for (const match of stripped.matchAll(PROVIDE_RE)) providedEvolutionKeys.add(match[1])
      // N1: production routing — only files under a package's src/ are
      // checked, so test fixtures that set DSH_HOME for an isolated home are
      // not treated as single-source drift.
      if (rel.includes('/src/') && DSH_HOME_RE.test(text) && !rel.startsWith(`${CORE_SRC}/`)) {
        violations.push(`${rel}: reads process.env.DSH_HOME outside ${CORE_SRC} (route through core's home resolver)`)
      }
      // N2: any local copy outside the canonical authority (approval, then core).
      if (rel.includes('/src/') && COPY_RE.test(text) && !rel.startsWith(`${APPROVAL_SRC}/`) && !rel.startsWith(`${CORE_SRC}/`)) {
        violations.push(`${rel}: local copy of ApprovalPolicyLike/effectiveSessionPolicy (single-source in ${APPROVAL_SRC})`)
      }
      // N3 (gate): bare Config numeric fields (see comment above).
      // P2-40 (v11) heuristic boundary: single-LINE scanning only — a
      // chained `z.number()\n  .min(1)` is a FALSE POSITIVE on its first
      // line, and block comments/string literals are NOT stripped (a
      // `z.number()` in prose still flags). The repo's current single-line
      // style keeps both at zero; change the scanning if the style changes.
      if (rel.includes('/src/')) {
        // The line scan (and its single-line boundary) lives in unclampedNumericFieldLines.
        for (const line of unclampedNumericFieldLines(text)) {
          violations.push(`${rel}:${line}: numeric field without a value clamp (route through clampedNumber + a .min/.max schema bound)`)
        }
      }
      // N5 (v39): kernel import direction.
      if (rel.startsWith(`${CORE_SRC}/`)) {
        for (const match of text.matchAll(FAMILY_IMPORT_RE)) {
          if (CORE_ALLOWED_FAMILY.has(match[1])) continue
          violations.push(`${rel}: evolution-core must not import ${match[1]} (the kernel reaches only the L0 seams)`)
        }
      }
      // N6 (v39): composition bundles must reduce to imports / re-exports /
      // `export {}`. The invariant.ts exclusion was dropped once I-3 (S2.1)
      // deleted the 29 empty installers.
      if (BUNDLE_PKGS.has(rel.split('/')[0] ?? '') && rel.includes('/src/')) {
        if (bundleRuntimeResidue(text) !== '') {
          violations.push(`${rel}: composition bundle carries runtime code (bundles own YAML rows only)`)
        }
      }
      // N7 (v39, S3.1): SkillLibrary construction site.
      if (rel.includes('/src/') && SKILL_LIBRARY_RE.test(text) && !rel.startsWith(`${CORE_SRC}/`) && !SKILL_LIBRARY_TODO.has(rel)) {
        violations.push(`${rel}: new SkillLibrary(...) outside core's newSkillLibrary() helper (root/limits parsing is single-sourced) — build it with newSkillLibrary({ config, io, limits?, ctx?, threatExemptLabels? })`)
      }
      // N42: one lock table owner (the provider).
      if (rel.includes('/src/') && rel !== 'evolution-core/src/skill-store.ts' && constructsSkillTargetLocks(text)) {
        violations.push(`${rel}: constructs SkillTargetLocks outside the skill provider (one per-target lock table) — N42`)
      }
      // N43: target-key literals only in the observation target factory.
      if (rel.includes('/src/') && rel !== 'evolution-core/src/skill-observation.ts' && spellsTargetKeyLiteral(text)) {
        violations.push(`${rel}: spells a SkillTarget.targetKey literal outside the observation target factory — N43`)
      }
      // N44: the tool's content writes use the plan/provider seam only.
      if (rel.startsWith('tool-skill-manage/src/')) {
        for (const match of directContentMutators(text)) violations.push(`${rel}: direct library.${match[1]}(...) content mutator — route through SkillWriteService.apply(plan) (N44)`)
      }
      // N10 (v39, S3.4 rule ④): new platform service probe — see docblock.
      {
        const unanchored = unanchoredPlatformProbes(stripComments(text), rel, PLATFORM_GET_BASELINE.get(rel) ?? 0, PLATFORM_DECLARATION_RE.test(text))
        if (unanchored > 0) {
          violations.push(`${rel}: ${unanchored} new ctx.get('<platform service>') probe(s) with no platform-declaration anchor in the file (cite the platform declaration; baseline lives in PLATFORM_GET_BASELINE)`)
        }
      }
      // N11 (v37 P7a): ONE reader for the platform dispatch vocabulary — see
      // the docblock entry. Literals inside comments and string values are
      // inert, so the raw text is stripped first; a match therefore means the
      // file really compares or passes a dispatch event type.
      if (rel !== DISPATCH_GUARD_MODULE && !DISPATCH_GUARD_TEST_SUFFIXES.some(suffix => rel.endsWith(suffix))) {
        const sites = dispatchVocabularySites(text).length
        if (sites > 0) {
          violations.push(`${rel}: ${sites} platform dispatch event-type match(es) outside ${DISPATCH_GUARD_MODULE} (one vocabulary per dispatch mode; match ToolDispatchSignal.kind instead)`)
        }
      }
      // N12 (P5): module-scope mutable process state must be registered.
      // Known blind spot (documented; upgrade path = AST): state declared inside
      // a plugin's `apply()` body is invisible to a line rule — the family's
      // largest cluster (evolution-review's eight registered per-session
      // collections plus reviewInFlight / the one-shot warn flags /
      // deferredFallbackReviews) lives there.
      if (rel.includes('/src/')) {
        for (const name of mutableStateBindings(text)) {
          const key = `${rel} :: ${name}`
          if (!MUTABLE_STATE.has(key)) {
            violations.push(`${rel}: ${name} is module-scope mutable process state with no registration — add this key to MUTABLE_STATE with its platform gap, lifecycle owner, evidence anchor and validity domain: ${key}`)
          }
        }
      }
      // N31 (G3/3.2): bounded stores live in ONE ledger — judged ONCE after the
      // file walk (GAP-10: this used to rerun the whole ledger scan per src file).
      // N13a (P5): a must-execute payload may not ride the non-waking primitive.
      if (rel.includes('/src/')) {
        for (const match of inertText(text).matchAll(AGENT_INJECT_RE)) {
          const receiver = (match[1] ?? '').split('.').pop() ?? ''
          if (/^ctx$/i.test(receiver) || /Ctx$/.test(receiver)) continue // cordis DI
          // The CLIENT slot registry spells its registration `slots.inject(name, cb)`
          // (S4.4): it contributes a component to a declared slot and delivers no
          // payload to any session, so it is not the non-waking primitive this rule
          // is about. Agent delivery keeps its own receiver name (`agent`,
          // `invocation.agent`), which stays flagged.
          if (receiver === 'slots') continue
          const open = match.index + match[0].length - 1
          const args = callArgs(text, open)
          if (/^\s*\[/.test(args.raw)) continue // inject(['dep'], cb) is DI
          const key = `${rel} :: ${match[1]}.inject(${squash(args.raw)})`
          if (!INJECT_SITES.has(key)) {
            violations.push(`${rel}: must-execute payload on the non-waking primitive — either wake it (agent.followup / deliverEnsuringWake) or register the debt in INJECT_SITES with this key: ${key}`)
          }
        }
      }
      // N13b (P5 / 0.3.73): the wake primitive must be called on its receiver.
      for (const key of wakeLocalKeys(inertText(text))) {
        violations.push(`${rel}: wake primitive read into a local (${squash(key)}) — the platform Agent methods are prototype methods that call this.send; call agent.followup(...) / agent.steer(...) on the receiver (0.3.73 receiver loss)`)
      }
      // N14 (P5): a durable-read failure must not be served as absent.
      if (rel.includes('/src/')) {
        for (const key of swallowCatchKeys(text)) {
          const full = `${rel} :: ${key}`
          // Exact match only (F3, v41 phase-1 review): the register's grain is
          // ONE site, so a prefix must never exempt a new neighbour silently.
          // A deliberate family is written with a trailing `*` and is then —
          // and only then — a wildcard.
          const registered = SWALLOW_CATCH.has(full)
            || [...SWALLOW_CATCH.keys()].some(entry => entry.endsWith('*') && full.startsWith(entry.slice(0, -1)))
          if (!registered) {
            violations.push(`${rel}: ${key} — a durable-read failure is served as absent; register it in SWALLOW_CATCH with this key: ${full}`)
          }
        }
      }
      // N16 (v41): scope-less platform registry read — see docblock.
      if (rel.includes('/src/')) {
        for (const key of scopeLessReadKeys(stripped)) {
          const full = `${rel} :: ${key}`
          if (SCOPE_READ_REGISTER.has(full)) continue
          violations.push(`${rel}: ${key} — a scope-less platform registry read sees the GLOBAL layer alone; ask in the calling scope via callingScope(ctx), or register a deliberate global read: ${full}`)
        }
      }
      // N17 (0.3.77): modality-blind accounting — see docblock.
      if (rel !== DISPATCH_KIND_OWNER && rel.includes('/src/')) {
        for (const key of modalityBranchKeys(text)) {
          const full = `${rel} :: ${key}`
          if (MODALITY_BRANCH_REGISTER.has(full)) continue
          violations.push(`${rel}: ${key} — a consumer must not branch on the dispatch modality; read the names/counts (skillReadNameOf / countDispatches) or register the branch in MODALITY_BRANCH_REGISTER with its reason: ${full}`)
        }
      }
      // N18 (0.3.77): the session-scoped stream is opt-in gated — see docblock.
      if (rel.includes('/src/')) {
        for (const key of ungatedSessionStreamKeys(text)) {
          const full = `${rel} :: ${key}`
          if (SESSION_GATE_REGISTER.has(full)) continue
          violations.push(`${rel}: ${key} — a session/event consumer must consult the opt-in gate; call sessionAudited(ctx, session.id, config.sessionScoped) at the top of the listener, or register the deliberate exception in SESSION_GATE_REGISTER: ${full}`)
        }
      }
      // N21 (C2, 0.8.0): error codes are spelled once — see the docblock.
      if (rel !== ERROR_TABLE_OWNER && rel.includes('/src/')) {
        for (const code of errorCodeLiterals(text)) {
          violations.push(`${rel}: the message for ${code} is spelled here — the family's error-code table owns it (rule N21); render it with errorText(...)`)
        }
      }
      // N22 (C3, 0.8.0): the namespace comes from the registry — see the docblock.
      if (rel.includes('/src/')) {
        for (const split of namespaceSplits(text)) {
          violations.push(`${rel}: settings namespace spelled here (${split}) — the owner → namespace map in evolution-core owns it (rule N22); read the live row id with paramRowId(owner)`)
        }
      }
      // N34 (S2.9/T3-10): the settings user layer has ONE reader — see the docblock.
      if (rel.includes('/src/') && rel !== `${CORE_SRC}/params.ts`) {
        for (const read of settingsUserLayerReads(text)) {
          violations.push(`${rel}: reads the settings user layer here (${read}) — evolution-core's params.ts owns that read (rule N34); call userSetKeys(ctx, paramRowId(<owner>))`)
        }
      }
      // N35 (S2.9, T2-08/A23 follow-up): platform line-cites are frozen — see the docblock.
      if (!rel.startsWith('docs/')) {
        const cites = platformCiteSites(root, text)
        const allowed = PLATFORM_CITE_BASELINE.get(rel) ?? 0
        if (cites.length > allowed) {
          violations.push(`${rel}: ${cites.length - allowed} NEW platform file:line citation(s) (${cites.slice(0, 3).join(', ')}) — another repository's line numbers rot at every bump and nothing here can re-derive them (rule N35); cite the symbol instead. Frozen baseline for this file: ${allowed}`)
        }
      }
      // N36 (S3.2, audit 1-2/A101): the expression form of the N14 swallow — see the docblock.
      {
        const swallowed = swallowedReadSites(text)
        const allowedSwallows = SWALLOWED_READ_BASELINE.get(rel) ?? 0
        if (swallowed.length > allowedSwallows) {
          violations.push(`${rel}: ${swallowed.length - allowedSwallows} NEW read failure(s) served as absent (line ${swallowed.join(', ')}) — a durable read's failure is not "absent" (rule N36); read it with probeText/probeList/probeMtime. Frozen baseline for this file: ${allowedSwallows}`)
        }
      }
      // N37 (6-2/A69): deprecated platform session-log accessors — see the docblock. PRODUCTION only:
      // the specs build Session-shaped stubs on purpose (they exercise the projection the platform
      // registry drives), so a test file naming the accessors is a fixture, not a family read.
      if (rel.includes('/src/')) {
        const accessors = deprecatedLogAccessorLines(text)
        const allowedAccessors = DEPRECATED_LOG_ACCESSOR_REGISTER.get(rel) ?? 0
        if (accessors.length > allowedAccessors) {
          violations.push(`${rel}: ${accessors.length - allowedAccessors} deprecated session-log accessor read(s) (line ${accessors.join(', ')}) — the platform deprecates the synchronous log reads; take the family structural view (readEvents) or the projection instead (rule N37). Registered capability probes for this file: ${allowedAccessors}`)
        }
      }
      // N23 (C5/B13, 0.8.0): raw durable-file writes live in the IO seam — see docblock.
      if (rel.includes('/src/') && !IO_SEAM_WRITERS.has(rel) && !RAW_WRITE_REGISTER.has(rel)) {
        for (const api of fsWriteImports(text)) {
          violations.push(`${rel}: imports \`${api}\` — a durable-file write outside the IO seam skips the lock/transaction protocol (rule N23); route it through ctx.evolutionIo, or register the writer with its reason`)
        }
      }
      // N9 (v39, S0.4 invariant): splitter ⊇ finding — see docblock.
      if (rel === `${CORE_SRC}/threats.ts`) {
        for (const match of text.matchAll(REGEXP_CLASS_RE)) {
          const body = match[1] ?? ''
          if (!FORMAT_CLASS_TOKEN_RE.test(body)) continue
          if (body.includes('FORMAT_CONTROL_CLASS')) continue
          violations.push(`${rel}: character class [${body}] hardcodes format-control code points — build it from FORMAT_CONTROL_CLASS so the obfuscation splitter stays a superset of the detector (S0.4 invariant)`)
        }
      }
    }
  }
}

// N31 (G3/3.2): bounded stores live in ONE ledger — judged ONCE after the file
// walk (GAP-10: this used to rerun the whole ledger scan for every src file).
// Both directions live in the pure helper so the startup self-test can prove it
// bites (a re-spelled check witnesses nothing).
{
  const reader = (relPath) => {
    // The ledger writes repo-friendly paths (packages/...), while this guard resolves against the
    // packages root: normalize once here instead of forcing the ledger to know the guard's root.
    const normalized = relPath.startsWith("packages/") ? relPath.slice("packages/".length) : relPath
    const full = join(root, normalized)
    return existsSync(full) ? readFileSync(full, "utf8") : null
  }
  for (const message of storeLedgerViolations(reader)) violations.push(message)
}

// N38 / N39 predicates live HERE (top level) so the rule, its detector and its probe all read the
// same pattern — a detector that re-spells the regex witnesses nothing (review P1-1, 0.22.0).
// G1.2: filled by the detector block below, read by the --arming-json report at the end.
let armedDetectorIds = []

const CONFIG_READ_PATTERN = /(?<![A-Za-z0-9_$.])(?:rawConfig|this\.config|config)\s*(?:\[\s*[^\]]{1,80}\s*\]|\.[A-Za-z_$][\w$]*)\s*\??\.\s*get\s*\(/
const PROFILES_READDIR_RE = /readdirSync\s*\(/
const PROFILES_JOIN_RE = /join\s*\([^)]*['"]profiles['"]/
/** The whole N39 predicate: the line has to mention the surface AND read it one of three ways. */
const profilesLineOffends = (line) => line.includes('profiles') && (PROFILES_READDIR_RE.test(line) || PROFILES_JOIN_RE.test(line) || PROFILES_LITERAL_RE.test(line))
const PROFILES_LITERAL_RE = /['"]profiles[\\/]/

/** Startup self-checks (P5): the registry, its docblock inventory, and every
 * detector must prove themselves before the tree is judged. A rule whose
 * detector silently matches nothing is worse than no rule: it reports a pass
 * (the F-103 vacant-guard class, one level up). */
{
  const incomplete = []
  for (const rule of RULES) {
    for (const field of ['title', 'incident', 'canonicalForm', 'vacuity']) {
      if (typeof rule[field] !== 'string' || rule[field].trim() === '') incomplete.push(`${rule.id}.${field}`)
    }
    if (rule.sample === 'detector') continue
    if (rule.sample !== 'pending') incomplete.push(`${rule.id}.sample`)
    else if (typeof rule.sampleExpiry !== 'string' || rule.sampleExpiry.trim() === '') incomplete.push(`${rule.id}.sampleExpiry`)
  }
  if (incomplete.length > 0) {
    console.error(`verify-arch-guards: rule metadata incomplete — [${incomplete.join(', ')}] (a rule without an incident, a canonical form and a stated proof of non-vacuity is not a rule)`)
    process.exit(1)
  }
  const incompleteRegister = GUARD_VACUITY.flatMap(entry => ['guard', 'emptyInput', 'expiry', 'evidence']
    .filter(field => typeof entry[field] !== 'string' || entry[field].trim() === '')
    .map(field => `${entry.guard ?? '?'}.${field}`))
  if (incompleteRegister.length > 0) {
    console.error(`verify-arch-guards: guard-vacuity register incomplete — [${incompleteRegister.join(', ')}] (name the guard, the empty input, the expiry step and the evidence)`)
    process.exit(1)
  }
  const selfText = readFileSync(new URL(import.meta.url), 'utf8')
  const documented = new Set([...selfText.matchAll(/^ \*   (N\d+[a-z]?|H2)\./gm)].map(match => match[1]))
  const undocumented = RULES.filter(rule => !documented.has(rule.id)).map(rule => rule.id)
  const unregistered = [...documented].filter(id => !RULES.some(rule => rule.id === id))
  if (undocumented.length > 0 || unregistered.length > 0) {
    console.error(`verify-arch-guards: rule inventory mismatch — undocumented: [${undocumented.join(', ')}], unregistered: [${unregistered.join(', ')}] (the docblock and RULES must list the same ids)`)
    process.exit(1)
  }

  const detectors = [
    // F1 discipline: every sample asserts the INCIDENT shape(s) the rule exists for
    // AND at least one clean shape it must not bite (see the N13b note below).
    ['N1', () => DSH_HOME_RE.test('const home = process.env.DSH_HOME')
      && DSH_HOME_RE.test('const home = process.env[\'DSH_HOME\']')
      && !DSH_HOME_RE.test('const home = resolveDshHome(options)')],
    ['N2', () => COPY_RE.test('interface ApprovalPolicyLike {')
      && COPY_RE.test('function effectiveSessionPolicy(config) {')
      && !COPY_RE.test('import type { ApprovalPolicyLike } from \'@deepseek-ai/dsh-evolution-approval\'')],
    ['N3', () => unclampedNumericFieldLines('const a = z.number()').length === 1
      && unclampedNumericFieldLines('const b = z.number().min(1).max(9)').length === 0
      && unclampedNumericFieldLines('// prose: z.number() with no bound').length === 0],
    ['H2', () => ghostServiceKeys(['evolutionReview'], new Set()).length === 1
      && ghostServiceKeys(['evolutionIo'], new Set(['evolutionIo'])).length === 0],
    ['N5', () => [...'import x from \'@deepseek-ai/dsh-evolution-review\''.matchAll(FAMILY_IMPORT_RE)].filter(m => !CORE_ALLOWED_FAMILY.has(m[1])).length === 1
      && [...'import x from \'@deepseek-ai/dsh-evolution-core/state\''.matchAll(FAMILY_IMPORT_RE)].filter(m => !CORE_ALLOWED_FAMILY.has(m[1])).length === 0],
    ['N6', () => bundleRuntimeResidue('import x from \'y\'\nexport {}') === ''
      && bundleRuntimeResidue('export const LOADER = 1') !== ''
      && bundleRuntimeResidue('// prose only\nexport * from \'y\'') === ''],
    ['N7', () => SKILL_LIBRARY_RE.test('const lib = new SkillLibrary({ root })')
      && !SKILL_LIBRARY_RE.test('const lib = newSkillLibrary({ root })')],
    ['N8', () => isInvariantCompanion(true, false) && isInvariantCompanion(false, true) && !isInvariantCompanion(false, false)],
    ['N9', () => [...'new RegExp(`[\\p{Cf}]`)'.matchAll(REGEXP_CLASS_RE)].length === 1
      && FORMAT_CLASS_TOKEN_RE.test('\\p{Cf}')
      && !FORMAT_CLASS_TOKEN_RE.test('a-z0-9')
      && [...'new RegExp(`[FORMAT_CONTROL_CLASS]`)'.matchAll(REGEXP_CLASS_RE)].length === 1],
    ['N10', () => unanchoredPlatformProbes('ctx.get(\'tools\')', 'pkg/src/a.ts', 0, false) === 1
      && unanchoredPlatformProbes('ctx.get(\'tools\')', 'pkg/src/a.ts', 0, true) === 0
      && unanchoredPlatformProbes('ctx.get(\'tools\')', 'pkg/src/a.ts', 1, false) === 0
      && unanchoredPlatformProbes('ctx.get(\'tools\')', 'pkg/tests/a.ts', 0, false) === 0
      && unanchoredPlatformProbes('// the platform layer\nctx.get(\'tools\')', 'pkg/src/a.ts', 0, PLATFORM_DECLARATION_RE.test('// the platform layer')) === 1
      && probedServiceKeysIn("const t = ctx.get('tools')").join() === 'tools'
      && probedServiceKeysIn('const w = ctx.get("webServer")').join() === 'webServer'
      && probedServiceKeysIn('// prose: ctx.get(\'tools\') is named but not called').length === 1
      && declaredServiceKeysIn("{ service: 'tools', feature: 'x', side: 'host' },").join() === 'tools'
      && declaredServiceKeysIn('const services = new Set()').length === 0],
    ['N11', () => dispatchVocabularySites('if (event.type === \'tool/call\') return').length === 1
      && dispatchVocabularySites('// prose: tool/call is the dispatch type').length === 0
      && dispatchVocabularySites('const label = \'a long prose string that happens to mention tool/call inside it\'').length === 0
      && dispatchVocabularySites('if (kind === NATIVE_CALL_EVENT) return').length === 1],
    ['N16', () => scopeLessReadKeys("const r = ctx.get('tools')\nr.get(name)").length === 1
      && scopeLessReadKeys("const r = ctx.get('tools')\nr.get(name, scope)").length === 0
      && scopeLessReadKeys("const c = ctx.get('skills')\nc.list({ scope })").length === 0
      && scopeLessReadKeys("const c = ctx.get('skills')\nc.list()").length === 1],
    ['N17', () => modalityBranchKeys("if (dispatch.kind === 'program') return").length === 1
      && modalityBranchKeys("if (signal.kind !== 'native') return").length === 1
      && modalityBranchKeys("if ('program-root' === record.kind) return").length === 1
      && modalityBranchKeys("const route = dispatch.kind === 'program' ? 'program' : 'direct'").length === 1
      && modalityBranchKeys("if (dispatch.name === 'skill') return").length === 0
      && modalityBranchKeys("// a PTC session logs dispatch.kind === 'program' in prose only").length === 0],
    ['N18', () => ungatedSessionStreamKeys("ctx.on('session/event', (session, event) => {})").length === 1
      && ungatedSessionStreamKeys("ioCtx.on('session/event', () => {})").length === 1
      && ungatedSessionStreamKeys("ctx.on('session/event', (session) => {\n  if (!sessionAudited(ctx, session.id, config.sessionScoped)) return\n})").length === 0
      && ungatedSessionStreamKeys("// prose only: ctx.on('session/event' is the platform's stream").length === 0
      && ungatedSessionStreamKeys("ctx.on('tool/result', () => {})").length === 0],
    ['N15', () => [...'see evolution-core/src/x.ts:42'.matchAll(FAMILY_ANCHOR_RE)].length === 1 && staleAnchor({ line: 42 }, 10) && !staleAnchor({ line: 9 }, 10)],
    ['N12', () => mutableStateBindings('const bad = new Set()\nbad.add(1)\n').length > 0],
    ['N13a', () => [...'agent.inject(message)'.matchAll(AGENT_INJECT_RE)].length > 0],
    // F1 discipline (v41 phase-1 review): a self-test sample must be an
    // INCIDENT shape, never the simplest spelling the detector happens to
    // match — the bare `const wake = agent.followup` sample passed while the
    // asserted and destructured forms (the ones that actually shipped) were
    // missed. Every rule's probe therefore asserts every known-bad shape AND
    // one clean shape.
    ['N13b', () => wakeLocalKeys('const followup = (agent as { followup?: (m: unknown) => void }).followup').length > 0
      && wakeLocalKeys('const { inject } = invocation.agent').length > 0
      && wakeLocalKeys('const wake = await runtime.steer as unknown as (m: string) => void').length > 0
      && wakeLocalKeys('wake.followup(message)').length === 0
      && wakeLocalKeys('agent.followup(message)').length === 0
      && wakeLocalKeys('const ok = await agent.followup(message)').length === 0
      && wakeLocalKeys("const woke = typeof (invocation.agent as { followup?: unknown }).followup === 'function'").length === 0
      && wakeLocalKeys("const bad = typeof agent.followup === 'function' ? agent.followup : null").length > 0],
    ['N14', () => swallowCatchKeys('try {\n  const x = await readFile(p)\n} catch {\n  return []\n}\n').length > 0],
    ['N32', () => serviceReadViolationsFrom("{ service: 'tools', feature: 'x', side: 'host' }", [{ rel: 'a/src/x.ts', text: "const t = ctx.tools" }]).some(message => message.includes('ctx.tools'))
      && serviceReadViolationsFrom("{ service: 'tools', feature: 'x', side: 'host' }", [{ rel: 'a/src/x.ts', text: "export const inject = ['tools']\nconst t = ctx.tools" }]).length === 0
      && serviceReadViolationsFrom("{ service: 'tools', feature: 'x', side: 'host' }", [{ rel: 'a/src/x.ts', text: "static inject = ['tools']\nconst t = ctx.tools" }]).length === 0
      && serviceReadViolationsFrom("{ service: 'tools', feature: 'x', side: 'host' }", [{ rel: 'a/src/x.ts', text: "const seat = ctx.get('tools')\n// ctx.tools in prose only" }]).length === 0
      && serviceReadViolationsFrom("{ service: 'fs', feature: 'x', side: 'host' }", [{ rel: 'a/src/x.ts', text: "const seat = (ctx as Context & { fs?: Seat }).fs" }]).some(message => message.includes('ctx.fs'))
  && serviceReadViolationsFrom("{ service: 'tools', feature: 'x', side: 'host' }", [{ rel: 'a/src/x.ts', text: "const t = agent.ctx.tools" }]).some(message => message.includes('ctx.tools'))
  && serviceReadViolationsFrom("{ service: 'tools', feature: 'x', side: 'host' }", [{ rel: 'a/src/x.ts', text: "const t = (agent.ctx as Context).tools" }]).some(message => message.includes('ctx.tools'))
  && serviceReadViolationsFrom("{ service: 'tools', feature: 'x', side: 'host' }", [{ rel: 'a/src/x.ts', text: "export const inject = ['tools']\nconst t = agent.ctx.tools" }]).length === 0
      && serviceReadViolationsFrom("{ service: 'fs', feature: 'x', side: 'host' }", [{ rel: 'a/src/x.ts', text: "const seat = ctx['fs']" }]).some(message => message.includes('ctx.fs'))
      && serviceReadViolationsFrom("{ service: 'fs', feature: 'x', side: 'host' }", [{ rel: 'a/src/x.ts', text: "export const inject = ['fs']\nconst seat = (ctx as Context & { fs?: Seat }).fs" }]).length === 0
      && serviceReadViolationsFrom('// no table rows', []).length === 1],
    ['N33', () => eventModeViolationsFrom('| `evolution/x` | emit (notification) | p |', [{ rel: 'a/src/x.ts', text: "'evolution/x'(event: E): void" }]).some(message => message.includes('carries no @mode'))
      && eventModeViolationsFrom('| `evolution/x` | emit (notification) | p |', [{ rel: 'a/src/x.ts', text: "/**\n * @mode emit\n */\n'evolution/x'(event: E): void" }, { rel: 'b/src/y.ts', text: "ctx.emit('evolution/x', e)" }]).length === 0
      && eventModeViolationsFrom('| `evolution/x` | emit (notification) | p |', [{ rel: 'a/src/x.ts', text: "/**\n * @mode waterfall\n */\n'evolution/x'(event: E): void" }, { rel: 'b/src/y.ts', text: "ctx.emit('evolution/x', e)" }]).some(message => message.includes('declares @mode waterfall'))
      && eventModeViolationsFrom('| `evolution/x` | emit (notification) | p |', [{ rel: 'a/src/x.ts', text: "/**\n * @mode emit\n */\n'evolution/x'(event: E): void" }]).length === 1
      && eventModeViolationsFrom('| event | mode today | by |', []).length === 1],
    ['N37', () => deprecatedLogAccessorLines('const events = session.snapshotEvents?.()').length === 1
      && deprecatedLogAccessorLines('  const at = session.eventAt(seq)').length === 1
      && deprecatedLogAccessorLines('const own = candidate.ownEvents()').length === 1
      && deprecatedLogAccessorLines('const events = session.readEvents?.()').length === 0
      && deprecatedLogAccessorLines(' * 0.2.x deprecates the synchronous `Session.snapshotEvents` reads').length === 0
      && deprecatedLogAccessorLines("  // (`snapshotEvents()` from 0.1.5 on), so the SESSION rides the request.").length === 0],

    // Each sample is the incident shape the rule exists for: an empty table, an
    // unnamed fact, a fact with no home, a fact with nothing to check.
    ['N19', () => factTableProblems({ facts: [] }).length > 0
      && factTableProblems({ facts: [{ id: 'x', home: 'README.md', must: [{ text: 't' }] }] }).length === 0
      && factTableProblems({ facts: [{ id: 'x', must: [{ text: 't' }] }] }).length > 0
      && factTableProblems({ facts: [{ id: 'x', home: 'README.md' }] }).length > 0
      && factTableProblems({ facts: [{ home: 'README.md', must: [{ text: 't' }] }] }).length > 0],
    // N20 follows the same discipline: every shape the rule must bite (a writer
    // with the wrong serialization, a claim nobody makes, a dangling N12 key, a
    // writer that is gone, an empty table) AND one shape it must pass.
    ['N20', () => inventoryViolations([{ id: 'x', writer: 'a.ts', serializedBy: 'transact', marker: 'transactIo(' }], () => 'const plain = 1').length === 1
      && inventoryViolations([{ id: 'x', writer: 'a.ts', serializedBy: 'transact', marker: 'transactIo(' }], () => 'await transactIo(io, p, task)').length === 0
      && inventoryViolations([], () => '').length === 1
      && inventoryViolations([{ id: 'c', writer: 'a.ts', serializedBy: 'instance-claim', instance: 'k' }], () => 'claimInstance(home, key, owner)').length === 0
      && inventoryViolations([{ id: 'c', writer: 'a.ts', serializedBy: 'instance-claim', instance: 'k' }], () => 'no claim here').length === 1
      && inventoryViolations([{ id: 'c', writer: 'a.ts', serializedBy: 'instance-claim' }], () => 'claimInstance(').length === 1
      && inventoryViolations([{ id: 's', writer: 'a.ts', serializedBy: 'transact', marker: 'transactIo(', state: ['a.ts :: ghost'] }], () => 'transactIo(').length === 1
      && inventoryViolations([{ id: 's', writer: 'gone.ts', serializedBy: 'transact', marker: 'x' }], () => null).length === 1
// G2: a path naming a root the legend does not declare is the one violation.
&& inventoryViolations([{ id: 'p', path: '<ghost>/x.json', writer: 'a.ts', serializedBy: 'transact', marker: 'transactIo(' }], () => 'await transactIo(io, p, task)', { '<dshHome>': { resolver: 'evolutionRoot' } }).length === 1
&& inventoryViolations([{ id: 'p', path: '<dshHome>/x.json', writer: 'a.ts', serializedBy: 'transact', marker: 'transactIo(' }], () => 'await transactIo(io, p, task)', { '<dshHome>': { resolver: 'evolutionRoot' } }).length === 0
// G2: a path with no leading symbol is unauditable (the second fixture).
&& inventoryViolations([{ id: 'p', path: 'logs/x.json', writer: 'a.ts', serializedBy: 'transact', marker: 'transactIo(' }], () => 'await transactIo(io, p, task)', { '<dshHome>': { resolver: 'evolutionRoot' } }).length === 1],
    ['N21', () => errorCodeLiterals("return err('E-305: nope')").length === 1
      && errorCodeLiterals("throw new Error(\"E-301: approval service not mounted\")").length === 1
      && errorCodeLiterals('// prose: this branch answers E-305 the same way').length === 0
      && errorCodeLiterals("const ok = errorText('e-305-this-invocation-carries-no')").length === 0],
    ['N36', () => swallowedReadSites('const x = await io.readText(p).catch(() => null)').length === 1
      && swallowedReadSites('const y = await this.io.readText(full).catch(() => undefined)').length === 1
      && swallowedReadSites('await io.remove(p).catch(() => {})').length === 0
      && swallowedReadSites('const z = await io.readText(p)').length === 0
      // Text-level by design (same posture as N14/N35): prose that merely NAMES the shape is not a
      // hit (no dotted call), while a commented-out call IS one — the rule cannot tell it from code.
      && swallowedReadSites('// prose only: readText(p).catch(() => null) is the shape this rule names').length === 0
      && swallowedReadSites('// io.readText(p).catch(() => null) is commented out here').length === 1],
    ['N35', () => platformCiteSites('/nonexistent-root', '// see core/io.ts:475 for the protocol').length === 1
      && platformCiteSites('/nonexistent-root', '// prose without a citation').length === 0
      // No third sample: whether a FAMILY anchor resolves depends on the root under test (the
      // sentry spec runs this against a sandbox copy), so that property is proven by the real-tree
      // run instead — the register only stays quiet when every family path in it resolves.
      && platformCiteSites('/nonexistent-root', '// the protocol lives in core, no path cited').length === 0],
    ['N34', () => settingsUserLayerReads('return new Set(Object.keys(entry?.user ?? {}))').length === 1
      && settingsUserLayerReads("const entry = settings?.describe?.({ redactSecrets: false }).find(item => item.ns === paramRowId('x'))").length === 0
      && settingsUserLayerReads('// prose: the user layer is read once, in core').length === 0],
    ['N22', () => namespaceSplits("export const CURATOR_SETTINGS_NAMESPACE = 'evolution-curator'").length === 1
      && namespaceSplits("PARAM_NAMESPACES['evolution-curator'] ?? CURATOR_SETTINGS_NAMESPACE").length === 1
      && namespaceSplits("const ns = paramRowId('evolution-curator')").length === 0
      && namespaceSplits("  'evolution-curator': 'evolution-curator',").length === 0],
    // The four SHAPES the first version of this rule missed (0.8.0 review): an API that
    // writes only when called a certain way, the promise face under an alias, the same
    // module without the `node:` prefix, and the dynamic forms.
    ['N23', () => fsWriteImports("import { readFileSync, writeFileSync } from 'node:fs'").join() === 'writeFileSync'
      && fsWriteImports("import { rename } from 'node:fs/promises'").length === 1
      && fsWriteImports("import * as fs from 'node:fs'").join().includes('(namespace)')
      && fsWriteImports("import { existsSync, readdirSync, lstat } from 'node:fs'").length === 0
      && fsWriteImports("import type { Dirent } from 'node:fs'").length === 0
      && fsWriteImports("import { type Dirent, readdirSync } from 'node:fs'").length === 0
      && fsWriteImports("import { open } from 'node:fs/promises'").join() === 'open'
      && fsWriteImports("import { promises as fsp } from 'node:fs'").join() === 'promises'
      && fsWriteImports("import { writeFileSync } from 'fs'").join() === 'writeFileSync'
      && fsWriteImports("import { openSync, writeSync } from 'node:fs'").join() === 'openSync,writeSync'
      && fsWriteImports("const fs = await import('node:fs')").join() === '<dynamic> node:fs'
      && fsWriteImports("const fs = require('fs')").join() === '<dynamic> fs'
      && fsWriteImports("import { readFileSync } from 'fs'").length === 0
      && fsWriteImports("import { readFile } from './io.ts'").length === 0],
    ['N24', () => clientStyleLiterals("'.x{font-size:13px}'").length === 1
      && clientStyleLiterals("'.x{font-size:var(--dsh-content-font-size-secondary,13px)}'").length === 0
      && clientStyleLiterals("'.x{font-size:calc(1em - 1px)}'").length === 0
      && clientStyleLiterals("'.x{font-family:monospace}'").length === 1
      && clientStyleLiterals("'.x{color:#ff0000}'").length === 1
      && clientStyleLiterals("'.x{color:rgb(1,2,3)}'").length === 1
      && clientStyleLiterals("'.x{font:inherit;color:var(--dsw-alias-label-primary)}'").length === 0
      && clientStyleLiterals('// no font-size here\nconst x = 1').length === 0],
    ['N25', () => clientScaleLiterals("'.x{border-radius:6px}'").length === 1
      && clientScaleLiterals("'.x{border-radius:var(--evo-radius-control)}'").length === 0
      && clientScaleLiterals("'.x{border-radius:50%}'").length === 0
      && clientScaleLiterals("'.x{border:0}'").length === 0
      && clientScaleLiterals("'.x{border:var(--evo-hairline-width) solid var(--dsw-alias-border-l2)}'").length === 0
      && clientScaleLiterals("'.x{border-top:.5px solid var(--dsw-alias-border-l2)}'").length === 1
      && clientScaleLiterals("'.x{border-color:var(--dsw-alias-border-l2)}'").length === 0
      && clientScaleLiterals("'.x{border-left-width:var(--evo-hairline-marker)}'").length === 0],
    ['N26', () => interactionColourOffenders("'.chip{background:var(--dsw-alias-interactive-bg-active)}'").length === 1
      && interactionColourOffenders("'.x:hover{background:var(--dsw-alias-interactive-bg-hover)}'").length === 0
      && interactionColourOffenders("'.x[aria-current=true]{background:var(--dsw-alias-interactive-bg-active)}'").length === 0
      && interactionColourOffenders("'.card-button[data-primary=true]{background:var(--dsw-alias-button-primary-fill)}'").length === 0
      && interactionColourOffenders("'.x{background:var(--dsw-alias-bg-layer-2)}'").length === 0],
    ['N41', () => bareFocusSelectors("'.x:focus{outline:2px solid var(--dsw-alias-border-l2)}'").length === 1
      && bareFocusSelectors("'.x:focus-visible{outline:2px solid var(--dsw-alias-border-l2)}'").length === 0
      && bareFocusSelectors("'.x:focus-within{background:var(--dsw-alias-bg-layer-2)}'").length === 0
      && bareFocusSelectors('// :focus belongs to the keyboard, never to a click\\nconst x = 1').length === 0
      && bareFocusSelectors("'.x:hover{background:var(--dsw-alias-interactive-bg-hover)}'").length === 0],
    ['N27', () => clientGeometryLiterals("'.x{padding:7px 8px}'").length === 1
      && clientGeometryLiterals("'.x{padding:var(--evo-space-6) var(--evo-space-8)}'").length === 0
      && clientGeometryLiterals("'.x{max-width:calc(var(--evo-measure-read) * 1.5)}'").length === 0
      && clientGeometryLiterals("'.x{margin:0 0 var(--evo-space-2)}'").length === 0
      && clientGeometryLiterals("'.x{margin-top:.15em}'").length === 0
      && clientGeometryLiterals("'.x{height:var(--evo-space-20)}'").length === 0],
    ['N28', () => clientHostOffenders("import { readFileSync } from 'node:fs'").length === 1
      && clientHostOffenders("import { join } from 'node:path'").length === 1
      && clientHostOffenders("import { createElement } from 'react'").length === 0
      && clientHostOffenders("import { renderMarkdown } from './markdown.ts'").length === 0
      && clientHostOffenders("await writeFile(target, bytes)").length === 1
      && clientHostOffenders('const text = readFile(path)').length === 0],
    // N29: the INCIDENT shape (a seat captured in the apply body) AND the two shapes that must pass —
    // the callable probe that replaced it, and a per-call read inside a callback body.
    ['N29', () => platformServiceCaptures("  const scope = ctx.get('settingsScope') as SettingsScope | undefined").length === 1
      && platformServiceCaptures("  const probe: SeatProbe = (): SettingsScope | undefined => ctx.get('settingsScope') as SettingsScope | undefined").length === 0
      && platformServiceCaptures("    const scope = ctx.get('settingsScope')\n    if (scope === undefined) return").length === 0
      && platformServiceCaptures("//  const scope = ctx.get('settingsScope') in prose only").length === 0
      && platformServiceCaptures("const seam = ctx as unknown as ClientSeam").length === 0],
    // N30: the incident shape (a source object built inline), the reference form that must pass, and
    // the same mistake written as a call inside the compartment.
    ['N30', () => handRolledSources("const source = { getSnapshot: () => ({ value: 1 }), subscribe: () => () => {} }").length > 0
      && handRolledSources("hooks: { paramSection: source }").length === 0
      && handRolledSources("hooks: { paramSection: sources.sourceFor('memory') }").length > 0
      && handRolledSources('hooks: { ...spread }').length > 0
      && handRolledSources('// hooks: { paramSection: buildOne() } in prose only').length === 0],
    // N38: the INCIDENT shape (a raw ?.get() on a config member) plus the clean shapes that must pass —
    // a platform SERVICE accessor and a plain field read with no .get(). The predicate is the top-level
    // CONFIG_READ_PATTERN, i.e. the same one the probe runs (review P1-1: a re-spelled regex witnesses nothing).
    ['N38', () => CONFIG_READ_PATTERN.test('rawConfig.entryPreviewChars?.get()')
      && CONFIG_READ_PATTERN.test('this.config[key]?.get()')
      && CONFIG_READ_PATTERN.test('config.reviewSkillInterval?.get()')
      && !CONFIG_READ_PATTERN.test("ctx.get('configForms')")
      && !CONFIG_READ_PATTERN.test('const rows = config.values')
      && !CONFIG_READ_PATTERN.test('policy?.get()')],
    // N39: the three shapes the rule exists for (a direct readdirSync, a join(..., 'profiles') segment, a
    // 'profiles/...' literal) plus two clean shapes it must not bite.
    ['N39', () => profilesLineOffends("const names = readdirSync(join(home, 'profiles'))")
      && profilesLineOffends("const text = readFileSync(join(home, 'profiles/x/package.json'))")
      && !profilesLineOffends('const files = readdirSync(skillsRoot)')
      && !profilesLineOffends("const root = join(home, 'agents')")
      && !profilesLineOffends("console.log('profiles-foreign: ' + name)")],
    // N31: the incident (a cap constant no ledger entry names), the clean tree (every cap named), and
    // the two forward shapes the ledger can lie with (a missing export, a vanished snippet).
    ['N31', () => {
      const clean = sampleReader({
        "evolution-core/src/store-ledger.ts": "id: 'a', declare: [{ kind: 'named', module: 'evolution-core/src/constants.ts', name: 'SOME_CAP', value: 1 }]",
        "evolution-core/src/constants.ts": "export const SOME_CAP = 1",
      })
      const unregistered = sampleReader({
        "evolution-core/src/store-ledger.ts": "id: 'a', declare: [{ kind: 'named', module: 'evolution-core/src/constants.ts', name: 'SOME_CAP', value: 1 }]",
        "evolution-core/src/constants.ts": "export const SOME_CAP = 1\nexport const NEWER_CAP = 2",
      })
      const missing = sampleReader({
        "evolution-core/src/store-ledger.ts": "id: 'a', declare: [{ kind: 'named', module: 'evolution-core/src/constants.ts', name: 'GONE_CAP', value: 1 }]",
        "evolution-core/src/constants.ts": "export const SOME_CAP = 1",
      })
      const unarmed = sampleReader({})
      return storeLedgerViolations(clean).length === 0
        && storeLedgerViolations(unregistered).length === 1
        && storeLedgerViolations(missing).length >= 1
        // NOT ARMED is a note, never a violation (see the N10b/N19/N20 convention): a synthetic tree
        // without the shipped ledger is not the family tree, so the armed-failure signal is length 0 here.
        && storeLedgerViolations(unarmed).length === 0
    }],
    // N42–N44: the forbidden shape must be detected; the clean empty text must not.
    ['N42', () => constructsSkillTargetLocks('const a = new SkillTargetLocks()') && !constructsSkillTargetLocks('const a = 1')],
    ['N43', () => spellsTargetKeyLiteral("return { targetKey: 'skill::x' }") && !spellsTargetKeyLiteral("return { targetKey: value }")],
    ['N44', () => directContentMutators('await library.update(name, plan)').length === 1 && directContentMutators('await service.apply(plan)').length === 0],
  ]
  const broken = detectors.filter(([, probe]) => !probe()).map(([id]) => id)
  if (broken.length > 0) {
    console.error(`verify-arch-guards: detector self-test failed for [${broken.join(', ')}] — the rule would pass vacuously; fix the detector before trusting this run`)
    process.exit(1)
  }
  // A rule that CLAIMS a detector must HAVE one: the completeness count used to read the declaration
  // field only, so a rule could claim `sample: 'detector'` with no row in the table and the summary
  // still printed a full count (review P1-1). Count the intersection, and print the list from here.
  const detectorIds = new Set(detectors.map(([id]) => id))
  armedDetectorIds = [...detectorIds]
  const undetected = RULES.filter(rule => rule.sample === 'detector' && !detectorIds.has(rule.id)).map(rule => rule.id)
  if (undetected.length > 0) {
    console.error(`verify-arch-guards: rule(s) declare a detector sample with no detector in the table — [${undetected.join(', ')}]`)
    process.exit(1)
  }
  if (process.argv.includes('--list-rules')) {
    for (const rule of RULES) {
      const sample = rule.sample === 'detector' ? 'sample' : `PENDING ${rule.sampleExpiry}`
      console.log(`${rule.id}: [${sample}] ${rule.title}`)
    }
    const pending = RULES.filter(rule => rule.sample !== 'detector').map(rule => rule.id)
    const armed = RULES.length - pending.length
    console.log(`verify-arch-guards: ${armed}/${RULES.length} rule(s) carry a detector sample, and every one of them has an entry in the detector table` + (pending.length > 0 ? ` — pending: [${pending.join(', ')}]` : ''))
    process.exit(0)
  }
}
walk(root)
// N35's script half (v46 review follow-up): the walk above only enters `.ts` files, yet scripts are
// where family prose cites the platform most. Same baseline, same message, one more extension set.
{
  const scanScripts = (dir) => {
    let entries = []
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { if (!SKIP.has(entry.name)) scanScripts(path); continue }
      if (!/\.(mjs|cjs)$/.test(entry.name)) continue
      const rel = relative(root, path).split('\\').join('/')
      if (rel === SELF_REL || rel.startsWith('docs/')) continue
      const cites = platformCiteSites(root, readFileSync(path, 'utf8'))
      const allowed = PLATFORM_CITE_BASELINE.get(rel) ?? 0
      if (cites.length > allowed) {
        violations.push(`${rel}: ${cites.length - allowed} NEW platform file:line citation(s) (${cites.slice(0, 3).join(', ')}) — another repository's line numbers rot at every bump and nothing here can re-derive them (rule N35, script half); cite the symbol instead. Frozen baseline for this file: ${allowed}`)
      }
    }
  }
  scanScripts(root)
}
// N15 runs as a whole-tree pass (Markdown, not the per-.ts detectors above).
violations.push(...docAnchorViolations(root, new Set(readdirSync(root, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && existsSync(join(root, entry.name, 'package.json')))
  .map(entry => entry.name))))

// N19 runs as a whole-tree pass as well (Markdown + the single-source table).
violations.push(...serviceReadViolations(root).map(message => `rule N32: ${message}`))
violations.push(...eventModeViolations(root).map(message => `rule N33: ${message}`))
const docFacts = docFactViolations(root)
violations.push(...docFacts.violations)
const docFactSummary = formatDocFacts(docFacts, root)
console.log(`verify-arch-guards: ${docFactSummary}`)

// N20 runs as a whole-tree pass as well (the inventory table + its writers).
// It arms on the TABLE's presence: a malformed or empty table is a violation,
// while a tree without one gets a note (the guard-scripts fixtures build
// synthetic trees). A DELETED table is not left to this note — the table is
// load-bearing: evolution-core/src/write-inventory.ts reads it at import and
// throws, and write-inventory.spec.ts pins it non-empty, so removing it fails
// the family's own suite before any gate runs.
let writeInventoryCount = 0
{
  const inventoryFile = join(root, WRITE_INVENTORY_PATH)
  let sites = null
  let symbols = null
  try {
    const parsed = JSON.parse(readFileSync(inventoryFile, 'utf8'))
    // G2: the asset is an envelope { symbols, sites }; the legend is what makes a path auditable.
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.sites)) {
      sites = parsed.sites
      symbols = parsed.symbols ?? null
    } else {
      violations.push(`${WRITE_INVENTORY_PATH}: the table is not an { symbols, sites } envelope (G2: sites alone cannot be audited against a root)`)
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    if (existsSync(inventoryFile)) violations.push(`${WRITE_INVENTORY_PATH}: unreadable (${reason}) — N20 cannot decide for this tree`)
    else console.log(`verify-arch-guards: N20 not armed: no ${WRITE_INVENTORY_PATH} under ${root}`)
  }
  if (sites !== null) {
    writeInventoryCount = sites.length
    violations.push(...inventoryViolations(sites, (file) => {
      if (typeof file !== 'string') return null
      const path = join(root, file)
      return existsSync(path) ? readFileSync(path, 'utf8') : null
    }, symbols))
    // Reverse direction (v46 S1.12, finding 1-7 / fixture A10): the forward check proves every
    // DECLARED site's marker still exists; nothing proved the converse, so a file that gained a
    // second transactional write stayed green while the inventory vouched for one of them.
    const markersByWriter = new Map()
    for (const site of sites) {
      if (typeof site?.writer !== 'string' || typeof site?.marker !== 'string') continue
      markersByWriter.set(site.writer, [...(markersByWriter.get(site.writer) ?? []), site.marker])
    }
    for (const { rel, fragment } of transactSites) {
      if (rel === `${CORE_SRC}/io.ts`) continue // the seam itself defines and wraps transactIo
      if (/^\s*(?:async\s+)?function\s+transactIo|transactIo\s*[:=]/.test(fragment)) continue // a definition or an alias, not a write
      const declared = markersByWriter.get(rel) ?? []
      if (declared.some((marker) => fragment.startsWith(marker))) continue
      violations.push(`${rel}: transactIo( call site not declared in ${WRITE_INVENTORY_PATH} — a persisted write that no inventory row vouches for (N20 reverse)`)
    }
  }
}

// H-6 (v18; GAP-05): a source-tree copy of a script is never legitimate. The
// runtime is TypeScript under `src/`; the ONE recorded exception is the
// merge-engine's JS glue, which is upstream-shaped and type-checked through
// `tsconfig.json` (`allowJs` + `// @ts-check`). Everything else under src/
// that is not `.ts` fails loud.
{
  const MERGE_ENGINE_JS = new Set([
    'evolution-merge-engine/src/engine.js',
    'evolution-merge-engine/src/index.js',
    'evolution-merge-engine/src/report-map.js',
    // Generated at build time and gitignored; the gate itself may materialize it.
    'evolution-merge-engine/src/index.bundle.js',
    'evolution-merge-engine/src/index.bundle.manifest.json',
  ])
  const srcForeign = []
  const scanSrc = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { scanSrc(path); continue }
      if (!entry.isFile() || entry.name.endsWith('.ts')) continue
      const rel = relative(root, path).replace(/\\/g, '/')
      if (!MERGE_ENGINE_JS.has(rel)) srcForeign.push(rel)
    }
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const src = join(root, entry.name, 'src')
    if (existsSync(src)) scanSrc(src)
  }
  if (srcForeign.length > 0) {
    violations.push(`source-tree non-.ts file(s) (H-6/GAP-05: only the recorded merge-engine JS glue may live under package src/): ${srcForeign.join(', ')}`)
  }
}

// N8 (v37 S2.1 / I-3): a published `./invariant` companion is unreachable — the
// platform auto-assembles nothing and the family mounts no `<pkg>/invariant` cordis
// row, so the v37 batch removed all 29. Re-adding one means adding its row.
{
  const companionPackages = []
  let manifestsRead = 0
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP.has(entry.name)) continue
    const dir = join(root, entry.name)
    const manifestPath = join(dir, 'package.json')
    const hasManifest = existsSync(manifestPath)
    if (isInvariantCompanion(
      existsSync(join(dir, 'src', 'invariant.ts')),
      hasManifest && manifestPublishesInvariant(manifestPath, entry.name),
    )) {
      companionPackages.push(entry.name)
    }
    if (hasManifest) manifestsRead += 1
  }
  if (manifestsRead === 0) {
    violations.push(`no package manifest read under ${root} — the N8 companion scan cannot decide (a vacuum pass is not a pass)`)
  }
  if (companionPackages.length > 0) {
    violations.push(`published ./invariant companion(s) that no cordis row mounts (v37 S2.1): ${companionPackages.join(', ')} — the platform auto-assembles nothing; mount it with an explicit row or drop the companion`)
  }
}

// H2 (v11): a probed evolution service key without ANY provider is the
// P0-1 class (doctor's evolutionReview ghost) — fail the gate.
const orphanKeys = ghostServiceKeys(probedEvolutionKeys, providedEvolutionKeys)
  // N10b (S3.4/A99): the probe set has a SHIPPED home — core's PLATFORM_SERVICE_PROBES, the table
  // /evolution doctor judges capability absence from (O-2). Every probe in the tree must be
  // declared there and every declared entry must still be probed; without this cross-check a new
  // `ctx.get` would be invisible to the doctor section (the "6 of 26" gap, one release later).
  {
    const tablePath = join(root, CORE_SRC, 'platform-services.generated.ts')
    if (!existsSync(tablePath)) {
      // NOT ARMED, never a violation: a tree without the shipped table is not the family tree
      // (the guard runs against fixture trees in its own sentry spec), exactly like N20 when the
      // write inventory is absent. The real tree carries both sides, and there the check bites.
      console.log(`verify-arch-guards: N10b not armed: no ${CORE_SRC}/platform-services.generated.ts under ${root}`)
    } else {
      const declared = declaredServiceKeysIn(readFileSync(tablePath, 'utf8'))
      const declaredSet = new Set(declared)
      for (const key of [...probedServiceKeys].sort()) {
        if (!declaredSet.has(key)) violations.push(`${CORE_SRC}: ctx.get('${key}') is probed in the tree but not declared in platform-services.generated.ts — declare it (service, feature, side) so capability absence stays reportable (rule N10b)`)
      }
      for (const key of declared) {
        if (!probedServiceKeys.has(key)) violations.push(`${CORE_SRC}/platform-services.generated.ts: declares '${key}' but no source probes it — drop the entry (rule N10b)`)
      }
    }
  }
if (orphanKeys.length > 0) {
  violations.push(`ghost service key(s) probed but never provided: ${orphanKeys.join(', ')} (an evolution service key with zero providers makes a diagnosis silently lie)` )
}

// G1.2 (0.22.x): the three scan counters are reported instead of discarded, so the arming
// audit can tell "this rule family scanned the real tree" from "it silently scanned nothing".
const scanCounts = { client: 0, live: 0, profiles: 0 }

// N24 (0.14): the client halves draw with tokens, not literals. The rule exists because the
// panel's stylesheet is a plain string in the bundle: no build step can typecheck it.
{
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP.has(entry.name)) continue
    const clientRoot = join(root, entry.name, 'src', 'client')
    if (!existsSync(clientRoot)) continue
    const walk = (dir) => {
      for (const child of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, child.name)
        if (child.isDirectory()) { walk(full); continue }
        if (!/\.(ts|tsx)$/.test(child.name)) continue
        scanCounts.client += 1
        const findings = clientStyleLiterals(readFileSync(full, 'utf8'))
        if (findings.length > 0) {
          violations.push(`literal type/colour in a client half (N24): ${relative(root, full)} — ${findings.slice(0, 4).join(' | ')} (use a --dsh-/--dsw- token or a calc() over one)`)
        }
      }
    }
    walk(clientRoot)
  }
  // No vacuum violation here on purpose: a tree may legitimately have no client half (the guard
  // specs scan synthetic fixtures). The EXPECTATION side lives in the arming audit (G1.2): it runs
  // this guard on the real tree and fails when a family scanned zero files.
}
// N25/N26/N27/E1/N29/N30 (0.15, 0.18): six more answers about the same client halves N24 walks. They
// are one block on purpose — the rule family is "a browser half can only use what the platform gives
// it", and splitting the walk six ways would scan the same files six times for one verdict each.
{
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP.has(entry.name)) continue
    const clientRoot = join(root, entry.name, 'src', 'client')
    if (!existsSync(clientRoot)) continue
    const walk = (dir) => {
      for (const child of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, child.name)
        if (child.isDirectory()) { walk(full); continue }
        if (!/\.(ts|tsx)$/.test(child.name)) continue
        const text = readFileSync(full, 'utf8')
        const file = relative(root, full)
        const scale = clientScaleLiterals(text)
        if (scale.length > 0) {
          violations.push(`client half draws a radius or a hairline it did not take from the scale (N25): ${file} — ${scale.slice(0, 4).join(' | ')} (use var(--evo-radius-*) / var(--evo-hairline-width))`)
        }
        const colour = interactionColourOffenders(text)
        if (colour.length > 0) {
          violations.push(`static rule borrows an interaction colour (N26): ${file} — ${colour.slice(0, 4).join(' | ')} (a state takes a layer or a label token)`)
        }
        const bareFocus = bareFocusSelectors(text)
        if (bareFocus.length > 0) {
          violations.push(`client half styles focus with a bare :focus (N41): ${file} — ${bareFocus.slice(0, 4).join(' | ')} (use :focus-visible, or :focus-within where the container owns the ring)`)
        }
        const geometry = clientGeometryLiterals(text)
        if (geometry.length > 0) {
          violations.push(`client half writes geometry as a pixel literal (N27): ${file} — ${geometry.slice(0, 4).join(' | ')} (use var(--evo-space-*) / var(--evo-cap-*) / var(--evo-measure-read))`)
        }
        const host = clientHostOffenders(text)
        if (host.length > 0) {
          violations.push(`browser half reaches for the host runtime (N28/E1): ${file} — ${host.slice(0, 4).join(' | ')}`)
        }
        const fileKey = file.split('\\').join('/')
        // N29 is scoped to the client ENTRY (the apply body): a platform seat read there can land
        // before the plugin that provides it, while the same read inside a helper the entry calls
        // per event is a deliberate per-call read. Documented false negative: a capture inside a
        // helper the entry calls AT APPLY time.
        if (/(^|\/)src\/client\/index\.ts$/.test(fileKey)) {
          const captures = platformServiceCaptures(text)
          if (captures.length > 0) {
            violations.push(`client entry captures a platform service in a binding (N29): ${file} — ${captures.join(', ')} (read it through a callable probe: the settings shell that provides the seat may activate after this row)`)
          }
        }
        if (fileKey !== OBSERVABLE_OWNER) {
          const sources = handRolledSources(text)
          if (sources.length > 0) {
            violations.push(`client half hand-rolls an observable source (N30): ${file} — ${sources.slice(0, 3).join(' | ')} (one owner: ${OBSERVABLE_OWNER}; the renderer caches one hook binding per source object and compares the snapshot by reference)`)
          }
        }
      }
    }
    walk(clientRoot)
  }
}

// N38 (0.22 G1): a config field can arrive as a live reference ({ get() }) or a plain value, and the
// ONE place allowed to decide which is core's `unwrapLive` (evolution-core/src/live.ts). A raw
// `?.get()` on a config member elsewhere is the silent-failure class: `=== true` is never true for a
// reference, and `?.get()` throws on a plain object field. Anchored on the RECEIVER
// (rawConfig. / config. / this.config[...]) so platform SERVICE accessors (ctx.get('x'), policy?.get())
// never match — they read a snapshot, not a volatile field.
{
  const LIVE_OWNER = CORE_SRC + '/live.ts'
  const CONFIG_READ_RE = new RegExp(CONFIG_READ_PATTERN.source, 'g')
  const offenders = []
  // scans are reported through scanCounts (see the arming audit)
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP.has(entry.name)) continue
    const srcDir = join(root, entry.name, 'src')
    if (!existsSync(srcDir)) continue
    const walk = (dir) => {
      for (const child of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, child.name)
        if (child.isDirectory()) { walk(full); continue }
        if (!child.name.endsWith('.ts')) continue
        const rel = relative(root, full).split('\\').join('/')
        if (rel === LIVE_OWNER) continue
        scanCounts.live += 1
        const code = stripComments(readFileSync(full, 'utf8'))
        for (const match of code.matchAll(CONFIG_READ_RE)) {
          offenders.push(rel + ' — ' + match[0].replace(/\s+/g, ' '))
        }
      }
    }
    walk(srcDir)
  }
  if (scanCounts.live === 0) {
    violations.push('no package source scanned under ' + root + ' — the N38 config-read scan cannot decide (a vacuum pass is not a pass)')
  }
  if (offenders.length > 0) {
    violations.push('config field read with a raw .get() outside ' + LIVE_OWNER + ' (N38: read it with core live*/unwrapLive): ' + offenders.slice(0, 6).join(' | ') + (offenders.length > 6 ? ' (+' + (offenders.length - 6) + ' more)' : ''))
  }
}

// N39 (0.22 G3): ONE owner for the `<home>/profiles` surface. Two questions used to share one bare
// helper — "every profile under this home" (diagnostics) and "is THIS plane double-mounting" (the
// preset-install exclusion) — and the two-plane split made the difference load-bearing: a leftover
// profile from the other plane's home made the exclusion refuse a legitimate install. The directory
// is read in `evolution-commands/src/profiles.ts` and nowhere else. Comment-stripped; the predicate is the
// direct readdirSync, a `join(..., 'profiles')` segment, or a `'profiles/...'` literal.
{
  const PROFILES_OWNER = 'evolution-commands/src/profiles.ts'
  // The three predicates are the top-level PROFILES_* consts (shared with the N39 detector).
  const offenders = []
  // scans are reported through scanCounts (see the arming audit)
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || SKIP.has(entry.name)) continue
    const srcDir = join(root, entry.name, 'src')
    if (!existsSync(srcDir)) continue
    const walk = (dir) => {
      for (const child of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, child.name)
        if (child.isDirectory()) { walk(full); continue }
        if (!child.name.endsWith('.ts')) continue
        const rel = relative(root, full).split('\\').join('/')
        if (rel === PROFILES_OWNER) continue
        scanCounts.profiles += 1
        const code = stripComments(readFileSync(full, 'utf8'))
        for (const line of code.split('\n')) {
          if (profilesLineOffends(line)) offenders.push(rel + ' — ' + line.trim())
        }
      }
    }
    walk(srcDir)
  }
  if (scanCounts.profiles === 0) {
    violations.push('no package source scanned under ' + root + ' — the N39 profile-surface scan cannot decide (a vacuum pass is not a pass)')
  }
  if (offenders.length > 0) {
    violations.push('<home>/profiles is read outside ' + PROFILES_OWNER + ' (N39: the profile surface has ONE owner — ask profiles.ts): ' + offenders.slice(0, 5).join(' | ') + (offenders.length > 5 ? ' (+' + (offenders.length - 5) + ' more)' : ''))
  }
}

// G1.2: the machine-readable arming report. It answers, for the run that just happened, which
// rule families actually scanned the tree — the fact the summary line alone cannot convey, and the
// one the arming audit asserts against the REAL tree (a family that scanned 0 files is unarmed).
if (process.argv.includes('--arming-json')) {
  const detectorRows = armedDetectorIds
  console.log(JSON.stringify({
    rules: RULES.length,
    declaredDetectors: RULES.filter((rule) => rule.sample === 'detector').map((rule) => rule.id),
    detectors: detectorRows,
    scanned: scanCounts,
    violations: violations.length,
    // G0-3: rules whose control depends on a concrete FILE being present. The arming audit
    // re-checks these paths itself (existsSync) instead of trusting this report's counters —
    // deleting the subject used to leave the family count > 0, i.e. the rule went silently unarmed.
    armedRules: [
      { id: 'N9', armedWhen: 'path-exists', subjects: [CORE_SRC + '/threats.ts'] },
    ],
  }))
}

if (checkedCount === 0) {
  // V4-30 (0.3.26): the guard must never pass on an unscanned tree (the F-103
  // vacant-guard class) — a wrong root or an empty overlay fails loud.
  const message = `verify-arch-guards: no .ts file(s) scanned under ${root} — check the packages root (a vacuum pass is not a pass)`
  if (strict) {
    // Exit codes are family-wide: 1 = the guard ran and the tree failed it,
    // 2 = the guard could not run (usage/missing root, see the guard-scripts
    // sentry). An empty-but-present root is the first case, like
    // verify-dependency-closure's V4-29 vacuum.
    console.error(`verify-arch-guards [strict]: ${message}`)
    process.exit(1)
  }
  console.warn(`verify-arch-guards [warn]: ${message}`)
}

if (violations.length > 0) {
  const summary = `${violations.length} architecture guard violation(s)`
  if (strict) {
    console.error(`verify-arch-guards [strict]: ${summary}:`)
    console.error(violations.join('\n'))
    console.error('verify-arch-guards: these are the G3/G4 convergence TODO list — do not add new copies; single-source the symbol instead.')
    process.exit(1)
  }
  console.warn(`verify-arch-guards [warn]: ${summary} (convergence TODO — G3.2/G4.8):`)
  console.warn(violations.join('\n'))
} else {
  if (PLATFORM_CITE_BASELINE.size > 0) console.log(`verify-arch-guards: N35 debt — ${[...PLATFORM_CITE_BASELINE.values()].reduce((sum, n) => sum + n, 0)} frozen platform line-cite(s) in ${PLATFORM_CITE_BASELINE.size} file(s); convert them to symbol citations as those files are touched (expires: group 6, the documentation pass)`)
if (SWALLOWED_READ_BASELINE.size > 0) console.log(`verify-arch-guards: N36 debt — ${[...SWALLOWED_READ_BASELINE.values()].reduce((sum, n) => sum + n, 0)} reviewed read-swallow(s) in ${SWALLOWED_READ_BASELINE.size} file(s); migrate them to the three-state probe as those files are touched (the class is scheduled for the group-5 three-state sweep)`)
if (GUARD_VACUITY.length > 0) console.log(`verify-arch-guards: ${GUARD_VACUITY.length} registered guard-vacuity debt(s) — ${GUARD_VACUITY.map(entry => `${entry.guard} (empty input: ${entry.emptyInput.split(':')[0]}; expires ${entry.expiry})`).join('; ')}`)
const uncovered = RULES.filter(entry => entry.sample !== 'detector').map(entry => entry.id)
if (uncovered.length > 0) {
  console.error(`verify-arch-guards: ${uncovered.length} rule(s) still owe a detector sample: [${uncovered.join(', ')}] — a rule whose detector is never proven is worse than no rule`)
  process.exit(1)
}
console.log(`verify-arch-guards: OK — ${RULES.length} rule(s) clean (--list-rules prints the registry): no DSH_HOME reads outside ${CORE_SRC} (N1), single-source contracts intact (N2), all numeric fields clamped (N3), no ghost evolution* service keys (H2), no ApprovalPolicyLike/effectiveSessionPolicy copies outside ${APPROVAL_SRC} (N2), kernel imports only L0 seams (N5), composition bundles carry no runtime code (N6), every SkillLibrary built through core's helper (N7 — ${SKILL_LIBRARY_TODO.size} exception(s)), no published ./invariant companion (N8), no literal type/colour in the client halves (N24), format-control classes single-sourced (N9), no undocumented platform service probe (N10), ONE reader for the platform dispatch vocabulary (N11), every module-scope mutable store registered (N12 — ${MUTABLE_STATE.size} entries), no must-execute payload on the non-waking primitive outside the register (N13a — ${INJECT_SITES.size} debts), no wake primitive read into a local (N13b), every durable-read-failure swallow registered (N14 — ${SWALLOW_CATCH.size} entries), every family Markdown code anchor resolves (N15), every platform registry read asks in the calling scope (N16 — ${SCOPE_READ_REGISTER.size} registered global read(s)), every dispatch-modality branch registered (N17 — ${MODALITY_BRANCH_REGISTER.size} branch(es)), every session/event consumer consults the opt-in gate (N18 — ${SESSION_GATE_REGISTER.size} exception(s)), every declared persisted write site matches its writer's serialization (N20 — ${writeInventoryCount} site(s)), every client entry reads its platform seats through a callable probe (N29) and builds its observable source in the one owner module (N30), ${docFactSummary})`)
}
// P3-2 (v14): the N4 "dead-fallback return" listing was REMOVED. Its heuristic
// matched `?? ''` / `?? <id>Id` textually with no type information, so all 78
// reported lines were idiomatic `noUncheckedIndexedAccess`/optional-field
// guards (`regex[1] ?? ''`, `lines[i] ?? ''`, `config.root ?? ''`) — a signal
// with zero true positives that printed on every run and trained reviewers to
// ignore the section. A type-aware equivalent belongs to oxlint, not here.
