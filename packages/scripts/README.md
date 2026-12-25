# Evolution 1.0 scripts: gates G01–G12 + build/gen scaffolding

Gate implementation for `10 §5.5/§11/§6.12`, `12 §6`, `18 §3.1`, the G1a exit prerequisites in
`32 §7.3/§7.4` (R23), the 33 independent review findings **F1–F4**, the G4 build/gen/overlay
scaffolding: `gen` (24 locale + 2 bundle patches + registry), `build-lib`, `build-client`,
`ci-overlay`, `inject-evolution-paths`, `prepare-release`, and gates **G01** `verify-budget`,
**G02** `verify-structure`, **G03** `verify-generated`, **G04** `verify-expiry`,
  **G05** `verify-platform-contract`, **G06** `verify-parity`, **G07** `verify-mutations`,
  **G08** `verify-release-artifacts`, **G09** `verify-published`, **G10** `verify-tag-evidence`,
  **G11** `verify-release-evidence`, **G12** `verify-review`.
The verify/gate scripts are read-only over the measured tree; the build/gen scripts write only
generated artifacts, the overlay copy and `dist/` (never git/home); G07 mutates only a throw-away
copy under the OS temp dir (`--work`) and never the repo tree.

- Zero third-party **runtime** dependencies for the scripts themselves; Node >= 24.
- `verify-budget` **requires** `typescript` for the function-budget AST scan (F2); no resolvable
  TS => `CANNOT-DECIDE` exit 2 (the former lexical fallback was removed; it missed object-property
  arrows, class-field arrows and regex `/}`). `verify-structure` uses its own strict lexical
  import parser and does not require TS.
- Implemented gate rows: **G01** `verify-budget`, **G02** `verify-structure`, **G03** `verify-generated`,
  **G04** `verify-expiry`, **G05** `verify-platform-contract`, **G06** `verify-parity`,
  **G07** `verify-mutations`, **G08** `verify-release-artifacts`, **G09** `verify-published`,
  **G10** `verify-tag-evidence`, **G11** `verify-release-evidence`, **G12** `verify-review`
  (the release rows are implemented runners but pre-release have no inputs => exit 2 CANNOT-DECIDE,
  never PASS; see "G08–G12 release gates").

## Commands

```powershell
# gates (read-only over the tree; G07 writes only its temp work copy)
node packages/scripts/verify-budget.mjs [--root <flat|overlay|snapshot>] [--typescript <path>] [--json] [--json-out <path>]
node packages/scripts/verify-structure.mjs [--root <...>] [--json] [--json-out <path>] [--list]
node packages/scripts/verify-generated.mjs [--root <...>] [--json] [--json-out <path>]
node packages/scripts/verify-expiry.mjs [--root <...>] [--version <x.y.z>] [--json] [--json-out <path>]
node packages/scripts/verify-platform-contract.mjs [--root <...>] [--platform <upstream-packages-dir>] [--json] [--json-out <path>]
node packages/scripts/verify-parity.mjs [--root <...>] [--json] [--json-out <path>]
node packages/scripts/verify-mutations.mjs [--root <...>] [--work <dir>] [--typescript <path>] [--anchors <json>] [--self-test] [--keep] [--list] [--json] [--json-out <path>]
node packages/scripts/verify-release-artifacts.mjs [--root <...>] [--dist <dir>] [--evidence <json>] [--json] [--json-out <path>]
node packages/scripts/verify-published.mjs [--root <...>] [--dist <dir>] [--version 0.70.1] [--registry-url <url> | --registry-dir <dir>] [--fresh-evidence <json>] [--json] [--json-out <path>]
node packages/scripts/verify-tag-evidence.mjs [--root <...>] [--repo <dir>] [--tag v0.70.1] [--receipt <json>] [--readings <json>] [--dist <dir>] [--json] [--json-out <path>]
node packages/scripts/verify-release-evidence.mjs [--root <...>] [--evidence <json>] [--dist <dir>] [--tag v0.70.1] [--json] [--json-out <path>]
node packages/scripts/verify-review.mjs [--root <...>] [--receipt <json>] [--authors a,b] [--dist <dir>] [--json] [--json-out <path>]
node packages/scripts/run-gates.mjs [--root <...>] [--typescript <path>] [--json] [--json-out <path>]
     [--lane local] [--only G01,G02,G03,G04] [--allow-pending] [--skip-tests] [--skip-doc-links]
     [--dist <dir>] [--evidence <json>] [--receipt <json>] [--tag-receipt <json>] [--readings <json>]
     [--tag <tag>] [--repo <dir>] [--registry-url <url> | --registry-dir <dir>]
     [--fresh-evidence <json>] [--version <ver>] [--authors a,b]
pnpm gates            # = node packages/scripts/run-gates.mjs (from the repo root)
pnpm verify:budget
pnpm verify:structure

# overlay root (gates-scripts layout: packages/evolution/{evolution,evolution-all,evolution-host,scripts}):
# the same runners work with --root <overlay> (G05–G07 are layout-aware; overlay needs platform-line.json)
node packages/scripts/run-gates.mjs --root <overlay> --only G05,G06,G07
node packages/scripts/verify-parity.mjs --root <overlay> --json
node packages/scripts/verify-mutations.mjs --root <overlay> --work <lab>\work

# build / generate (gen works in the flat repo and the overlay; build-* + prepare-release run in the overlay)
node packages/scripts/gen.mjs [--family <dir>] [--root <tree>] [--check] [--json]
node packages/scripts/ci-overlay.mjs --upstream <upstream-checkout> [--family packages] [--no-clean]
node packages/scripts/inject-evolution-paths.mjs <upstream-tsconfig.base.json> [mirror-tsconfig]
# in the overlay root (below): build-lib = gen -> tsc -b (3 projects) -> tsdown -> build-client
node <overlay>/packages/evolution/scripts/build-lib.mjs [--root <overlay>] [--force]
node <overlay>/packages/evolution/scripts/build-client.mjs [--root <overlay>] [package ...]
node <overlay>/packages/evolution/scripts/prepare-release.mjs --scope @lmzhen --version 0.70.1 [--root <overlay>]
```

### G4 build/gen (overlay)

- `gen.mjs` reads `packages/evolution/src/shared/capabilities.ts` (runtime data, erasable TS; no
  package-scope literal in `shared/`), derives the module names (`ui` → bare family root, `runtime` →
  `/runtime`, else `/rows/<id>`), and writes 24 locale (`3 packages × 8 locales`), 2 bundle patches
  (`evolution-all/cordis.patch.yml` 12 rows, `evolution-host/cordis.patch.yml` 8 rows) and the
  registry `scripts/gen-registry.json` (family-relative paths, source/artifact sha256, `locCap`,
  generator lines). `gen --check` re-renders artifacts + registry and compares bytes (exit 1 stale).
  No TS/commands/tools/routes/DTO/docs code is generated.
- `build-lib.mjs` runs in the overlay only (flat trees are refused with the overlay commands):
  fresh `lib/`, `gen`, `tsc -b` on the 3 package projects, `tsdown` per package with entries derived
  from `package.json#exports` (skips non-code + `./client`; missing not-yet-built sources are skipped
  with a warning), then `build-client.mjs` wrapping `src/client/index.ts` into
  `window.__ModuleLoader__.load({ id, factory })` at `lib/client.js` (loader externalizes react,
  `@deepseek-ai/*`, zod, tanstack). `--force`/`EVOLUTION_BUILD_FORCE=1` forces tsc.
- `ci-overlay.mjs` copies `packages/**` → `<upstream>/packages/evolution/{evolution,evolution-all,
  evolution-host,scripts}`, injects the family alias block derived from package exports into the
  upstream `tsconfig.base.json` (16 aliases with migrate; bare + runtime + 10 rows + client + migrate
  + all + host), and ships `platform-line.json` to the upstream root.
- `prepare-release.mjs` stages exactly the manifest `files` payload, rewrites the family scope
  (`@deepseek-ai/dsh-evolution*` → `@lmzhen/dsh-evolution*`) and version (names, exact family pins,
  `engines.dsh`, platform cohort range, `repository.directory`, patches, client wrapper id, lib text),
  `npm pack`s 3 tarballs into `<family>/dist/` with `manifest.json` + `publish-order.json`, and audits
  payload/exports/client/rows/locales/scope literals.
- Local 1.0 evidence: overlay in `D:\dsh\_lab\evolution-1.0\g4-build\overlay`; build-lib exit 0
  (`evolution/lib/{index,runtime,migrate,client,rows/*}.js` + chunks, all/host `lib/index.js`),
  prepare-release audit 0 violations, and fresh isolated profiles install the real tarballs:
  `--dump-config` composes all = 12 rows (incl. 1 bare root UI row), host = 8 rows (0 bare roots).

`--root` accepts a flat worktree (`<root>/packages/evolution/{package.json,src,tests}`,
`<root>/packages/scripts`) or an overlay (`<root>/packages/evolution/evolution/...`,
`<root>/packages/evolution/scripts`). `--root` defaults to the nearest repo/upstream root above
the script. If `--root` has no scripts dir, the scripts budget measures the running script tree
and says so under PENDING.

### TypeScript resolution (F2)

`verify-budget` resolves TS in this order; an explicit path that is missing/broken is **fail-closed**
(no fallback to other locations):

1. `--typescript <path>` (typescript package dir, `lib/typescript.js`, or the JS entry);
2. `DSH_EVOLUTION_TYPESCRIPT=<path>`;
3. `<packageRoot>/node_modules/typescript` (`packages/evolution/node_modules/typescript`);
4. `<root>/node_modules/typescript`;
5. `<root>/packages/evolution/node_modules/typescript` (overlay upstream layout).

If none resolves, `verify-budget` exits **2** (`CANNOT-DECIDE`, `scanner=unavailable`) with install
guidance; G01 can never PASS without TS. `run-gates` forwards `--typescript <path>` to every runner
and inherits `DSH_EVOLUTION_TYPESCRIPT`; a G01 `CANNOT-DECIDE` makes the row `CANNOT-DECIDE` and the
overall exit **2** — `--allow-pending` never relaxes it. Archive-only evidence (no `node_modules`)
must pass e.g. `--typescript <upstream>/node_modules/typescript`.

## Exit contract (DCR-GATE-02 / 18 §3.3)

`0` pass · `1` violation · `2` cannot-decide / incomplete · `3` contract or harness error.
PENDING is **not** PASS: generated artifacts not produced, docs not written, `evolution-all`/`-host`
and rows/client/migrate not built, and patch rows absent are reported as PENDING and item counts
show `PENDING`. A PENDING section does not fail `verify-budget`/`verify-structure` by itself, but
`run-gates` exits `2` (incomplete) whenever any row or step is PENDING. `--allow-pending` is for
local development only: it relaxes exit 2 for PENDING (never for FAIL or CANNOT-DECIDE) and still
prints the verdict as `INCOMPLETE`, never `PASS`.

## Registry

`packages/scripts/gates.json` is the single registry: 12 rows `G01`–`G12` (fixed ids, `<=12`).
- Implemented now: **G01** `verify-budget`, **G02** `verify-structure` (both `initial-green (G1a)`;
  mandatory after F1/F2 fixes — 33 review), **G03** `verify-generated` (G4: single generator,
  registry, 24 locale + 2 patches, freshness), **G04** `verify-expiry` (G4: single expiry registry,
  5 kinds, migrator sunset 0.72.0, legacy window 0.71.0 reminder, PTC review exception 0.72.0,
  zero waivers).
- Implemented with the G5 gate work: **G05** `verify-platform-contract` (public platform contract +
  frozen 0.3.0-rc.5 anchors, optional live `--platform` re-verification, G3/G4-UI surfaces reported
  DEFERRED), **G06** `verify-parity` (auditable C1/C2 requirement registry against the live tree;
  PENDING requirements keep it exit 2, partial surfaces / registry mismatches FAIL exit 1 — never a
  fake PASS), **G07** `verify-mutations` (25 invariant anchors on a temp copy, each must kill its
  anchored test/gate; no-op/bad anchors fail).
- Implemented with the G08–G12 release-gate work (18 §10; pre-release runtime state is
  `CANNOT-DECIDE`/PENDING by input, **not** a fake PASS): **G08** `verify-release-artifacts`
  (3-tarball artifact closure), **G09** `verify-published` (registry bytes + fresh registry
  profile), **G10** `verify-tag-evidence` (tag↔measured commit↔evidence-only diff), **G11**
  `verify-release-evidence` (schema v2 evidence, 12-row ledger, bound to dist), **G12**
  `verify-review` (independent 7-axis review receipt). `pendingReason` documents what G6 must
  supply. `run-gates --only G08..G12` with no inputs => 5×CANNOT-DECIDE, exit 2 (also with
  `--allow-pending`).
- Lane steps (not gate rows): `tests` (`node --test` over `tests/**/*.test.ts`, reports real pass/fail)
  and `doc-links` (active docs relative Markdown links; PENDING while no docs exist). A failing
  step fails `run-gates`; PENDING steps keep the overall verdict incomplete.

## G01 verify-budget (the one counting authority)

Definition: **non-empty physical lines** (CRLF/LF split, at least one non-whitespace char).

| item | limit | notes |
|---|---:|---|
| kernel / shared / domain / platform | 4,000 / 1,000 / 30,000 / 2,500 | recursive over `src`; `src/generated/**` is counted as generated, never handwritten |
| rows / client / migrate | 1,200 / 10,000 / 2,500 | runtime = kernel+platform+domain+rows+shared+root; client 10,000 per DCR-REQ-01 (0.74.0), function gates unchanged |
| runtime / handwritten total / files | 43,000 / 50,000 / 380 | root entries (`index.ts`, `runtime.ts`) count toward runtime/total |
| single handwritten file | 600 | generated file / spec limits are 1,000 each |
| functions | <=100; `apply*`/`rows/**` <=200; >=200 = 0; >=80 count <=30 | **TS AST only**; no TS => cannot-decide exit 2. Counts FunctionDeclaration, Method, Constructor, get/set, ArrowFunction, FunctionExpression (incl. object-property/class-field arrows). Name-based `apply*`/`rows/**` bucket. |
| tests | 55,000 lines / 450 specs / spec <=1,000 / meta-gate tests 0 | `tests/**/*.ts`; actual spec/line/declared-test counts are always measured, never hardcoded; runtime pass/fail comes from `run-gates` |
| generated | 30 files / 3,000 lines / file <=1,000 | **non-code only (F1)**: `src/generated/locale/<lang>.json`, `src/generated/**/*.patch.yml|yaml`, package `locale/<lang>.json`, `cordis.patch.yml`; any code/unknown extension => `GENERATED_CODE` (still counted in files/lines, never hidden by PENDING); absent => PENDING; completeness owned by G03 |
| scripts | 30 files / 8,000 lines | files = all regular files under scripts root; lines = code + JSON non-empty lines |
| gates | 12 rows | `gates.json`; >12 is red; missing => cannot-decide |
| docs | 80 md / 10,000 lines | active `docs/**/*.md` (archive excluded); absent => PENDING |
| packages | <=3 | expected evolution, evolution-all, evolution-host; fewer => PENDING (G4) |

## G02 verify-structure (recursive; import type vs value at symbol level)

Recursive over every `src` file, including nested `domain/skills|memory|policy` (and future
`rows/`, `client/`, `migrate/`). Imports come from a strict lexical parser
(`_lib/import-lexer.mjs`): comments/strings/templates are not edges; double quotes, multi-line
clauses and arbitrary whitespace cannot hide an edge; non-literal `import()`/`require()` are red;
`import type`, `export type ... from` and inline `type X` are type-only, mixed clauses are value
edges with per-symbol `valueSymbols`/`typeSymbols`.

| layer | allowed targets | allowed external |
|---|---|---|
| shared | shared | `node:*` only (not `node:module`; no dynamic access) |
| kernel | kernel, shared | `node:*` only (not `node:module`; no dynamic access) |
| domain | domain, shared, kernel **type-only** from public modules (`plan/read/home/lock/retention/state`) + explicit value allowlist `{kernel/plan.ts: [validatePlanShape]}` (28 §5.2; DCR-G1b-11); `node:*` except fs/sqlite/IO/`node:module` | `yaml`, `minisearch` only |
| platform | platform, shared, kernel **only** `kernel/lock.ts`: value `LockContentionError`/`LockReleaseError`, type `LockPort`/`LockWaitOptions` | `node:*` (not `node:module`); `@deepseek-ai/*` allowlist = `@deepseek-ai/dsh-atomic-write`; no dynamic access |
| rows | rows, kernel, domain, platform, shared | none (no node/bare/@deepseek-ai/platform direct) |
| client | client, shared | `react`, `react-dom`, `react/jsx-runtime`, `react-dom/client`; `@deepseek-ai/dsh-client-*` |
| migrate | migrate, kernel, platform, domain, shared | `node:*` (not `node:module`); never imported by root/rows/client |
| root (`index.ts`/`runtime.ts`) | root, shared, rows | none |

Rules (9):
- **R01 import-matrix** — layer matrix; recursive; unresolved/outside-src imports red; migrate isolation.
- **R02 platform-boundary** — only platform value-imports `@deepseek-ai/*` (allowlist = atomic-write);
  no deep/old-family imports; client only `@deepseek-ai/dsh-client-*`; platform->kernel only `lock.ts`
  symbols (`LockContentionError`/`LockReleaseError` values, `LockPort`/`LockWaitOptions` types).
- **R03 domain-purity** — no node fs/sqlite/IO; kernel `import type` public + `validatePlanShape`
  allowlist; no kernel internals/other value imports; bare only yaml/minisearch; domain cross-edges DAG.
- **R04 export-whitelist** — `package.json#exports` exactly 16 keys (DCR-BUILD-08: `.`, `./runtime`,
  10 explicit `./rows/<name>`, `./client`, `./migrate`, `./locale/*.json`, `./package.json`);
  `./rows/ui` and `./rows/*` forbidden; entry source coverage PENDING until built.
- **R05 no-barrel** — no `export *` / `export * as` / `export type *`.
- **R06 row-plan** — all=12 / host=8 plan constants; patch rows parsed when present (`all` exactly 1
  bare root UI row, `host` none; `@deepseek-ai/...` and release `@lmzhen/...` prefixes accepted,
  never mixed); absent patch => PENDING.
- **R07 generated-artifacts (F1)** — `src/generated/**` non-code only (`locale/<lang>.json`,
  `*.patch.yml|yaml`); code/unknown extension => `GENERATED_CODE`; handwritten src must not import
  generated paths => `GENERATED_IMPORT` (positive: locale JSON => PENDING, not FAIL).
- **R08 dynamic-access (F3)** — `node:module` imports and `createRequire(...)` => `NODE_MODULE_FORBIDDEN`
  (product src only; gate scripts may use node:module); `process.getBuiltinModule` incl.
  `process['getBuiltinModule']` => `DYNAMIC_BUILTIN_ACCESS`; `eval` and `Function(...)`/`new Function`
  => `DYNAMIC_CODE_EXEC`; applies to **all** src layers.
- **R09 policy-leaf (F4, DCR-G1b-12)** — `domain/policy/**` only policy self, shared (values/types),
  and kernel public types via `import type` (`plan/read/home/lock/retention/state`); skills/memory/other
  domain, node builtins, bare packages, platform/rows/client/migrate and kernel value imports =>
  `POLICY_LEAF_IMPORT`.

Extending for G4: add platform adapters' allowed `@deepseek-ai/*` packages to `PLATFORM_PACKAGES`
and any new kernel public type modules to `DOMAIN_KERNEL_PUBLIC_TYPES` in `verify-structure.mjs`
(deliberate, reviewable one-line changes); do not loosen the layer matrix.

## G03 verify-generated

Single generator `scripts/gen.mjs` (<=1,000 lines) + registry `scripts/gen-registry.json`. The
generated set is exactly 24 locale (`evolution`, `evolution-all`, `evolution-host` × 8 locales
`zh/en/ja/es/fr/de/ru/pt`) + 2 bundle patches (`evolution-all/cordis.patch.yml`,
`evolution-host/cordis.patch.yml`); optional `schema-const` <=1. Registry paths are family-relative
(layout-independent: `evolution/locale/<lang>.json`, `evolution-all/cordis.patch.yml`, ...); allowed
kinds are `locale`, `bundle-patch`, `schema-const` (commands/tools/routes/docs/capability/tests are
`GENERATED_KIND_FORBIDDEN`). Checks: single generator + line cap, registry field/shape validation,
exactly 24 locale + 2 patches, artifact/source sha256 freshness, `gen.mjs --check` byte comparison
(registry included), caps (<=30 files / <=3,000 lines / file <=1,000 / `locCap`), unregistered files
on disk (`GENERATED_UNREGISTERED`), old `gen-*` gate rows/scripts (`OLD_GEN_GATE`/`GENERATOR_MULTIPLE`).
Absent registry => CANNOT-DECIDE exit 2 (never PASS).

## G04 verify-expiry

Single registry `scripts/expiry-registry.json` (5 kinds: `waiver`, `compat-package`, `migrator`,
`legacy-data-window`, `platform-exception`). Current entries: `migrate-home` (migrator, sunset/expires
0.72.0), `legacy-0.69-readonly` (legacy-data-window, expires/sunset 0.71.0 → next-minor REMINDER, not a
failure), `ptc-review-sanctioned-view` (platform-exception, expires 0.72.0; G3 pending, registered so
the exception has one owner/expiry); zero waivers, zero compat packages. Rules: required
id/kind/owner/reason/expires; `expires <= current` => `EXPIRED`; waiver at >=0.70.1 => `WAIVER_AT_1_0`;
migrator sunset must be 0.72.0 and `expires >= sunset` else `MIGRATOR_SUNSET`; legacy window needs
`sunset`; compat needs evidence; an `expiry`/`expires`/`sunset` key outside the registry (scripts/ or
`packages/evolution/src/`, comments stripped) => `EXPIRY_SECOND_REGISTRY`; duplicate id. `--version`
is a preview/test override only. Absent registry => CANNOT-DECIDE exit 2.

## G05 verify-platform-contract

Read-only contract gate for the 3-package 1.0 tree (18 §9, 10 §6.9/§6.10, 07-platform-interface,
DCR-7 / DCR-G1b-16 / DCR-BUILD-08). `--json` report: `anchors`, `platformLine`, `manifests`, `rows`,
`client`, `static`, `deferred`, `violations`, `cannotDecide`, `exit`.

- **manifests**: 3 packages (`@deepseek-ai/dsh-evolution`/`-all`/`-host`): name, family version
  (0.70.1 on all 3, root `package.json` when it is the family root), `private`/`publishConfig`/`type`/
  `license`/`main`, `engines.node` = `^24.22.3 || >=26.13.1` (DCR-8), `engines.dsh` =
  `platform-line.json#version`, platform-line `version`/`floor` ∈ `cohort` and `contract = 1`,
  `dsh.bundle.patch = ./cordis.patch.yml` on -all/-host only, `dsh.client` on the runtime package only
  (`platform: web`, non-empty unique `inject` from the 5 shipped client packages), exports whitelist
  (16 keys runtime / 4 keys bundles) + target shapes, `files[]` covering every shipped target,
  dependency cohort (`@deepseek-ai/dsh-evolution*` family refs `workspace:^`; platform deps
  `workspace:^` or pinned 0.3.0-rc.5; no old `@lmzhen/*`/old family; bundles depend on the runtime).
- **rows**: `shared/capabilities.ts` imported as erasable TS: 12 rows in order, install forms,
  per-install config, the 5 tool↔row mappings; row modules (`rows/*.ts`, root `index.ts`) export
  `name`/`inject`/`apply` (`evolution-<id>`; capability rows inject `evolution`, runtime injects
  `configEditor`, UI root injects `[]`); both bundle patches: row set/order, row names (bare family
  root only for `ui` in all, exactly once; `runtime` + `rows/<id>` subpaths; export-backed),
  disabled guard (`!ctx.get('profileContext')`, except shipped-disabled `skill-health: true`), and
  effective config == capabilities `config` + `allConfig`/`hostConfig` overrides.
- **client**: `src/client/index.ts` module shape, `dsh.client` only on the runtime package,
  `build-client.mjs` wraps `lib/client.js` in `window.__ModuleLoader__.load({ id, factory })`, client
  imports only client-local/`shared/`/shipped client packages, no raw `fetch`/`XMLHttpRequest`.
- **static** (G05's own lens, deliberately overlapping G02): only `platform/` value-imports
  `@deepseek-ai/*`; only platform packages from the contract registry; no deep/old-family imports; no
  private fields (`registrations`, `importLegacyDocument`, `snapshotEvents`/`eventAt`/`ownEvents`,
  `afterResult`, `agents.get(`, `autoGenerate`); no ctx cache; no module-scope registration; no
  `approval.ask`/`approval.request`; `userQuestions.ask`/`startActivation` only in `platform/`;
  `Object.create(parentAgent)` only `platform/ptc-review.ts`; provider registration only through the
  public `ctx.inject(['skills'])` scope in `rows/skills.ts`/`platform/`; no `connection.fetch.register`
  outside `platform/`; raw dispatch vocabulary only in the single file exporting the normalizer
  (`normalizeToolEvent` or `ToolDispatchNormalizer`); `configForms` only in `platform/` or the client
  seat; `settings.yaml` + `PARAM_EXPOSURE/NAMESPACES/ALIASES` only in `migrate/`; host bundle never
  leaks a client.
- **anchors**: the 0.3.0-rc.5 public contract is frozen as anchors (`dsh-atomic-write.withFileLock`,
  `dsh-app-boot` `dsh.bundle.patch`, `dsh-client-modules` `parseDshClient`/`exactPackageSpecifier`/
  `__ModuleLoader__.load`, `dsh-skill.registerProvider`, the 5 client packages). Frozen mode is the
  default (PASS means "the tree conforms to the 0.3.0-rc.5 contract registry"); with
  `--platform <upstream packages dir>` or `DSH_EVOLUTION_PLATFORM` the anchors are re-verified against the
  live upstream source tree (missing package/version drift/path drift/marker drift = red; next-rc
  rehearsal behavior).
- **deferred**: G3/G4-UI surfaces are never claimed green by G05. The report lists each surface as
  `absent — G3/G4-UI pending; NOT verified here` (e.g. approval/userQuestions/subagent platform
  ports, HTTP route registration) or `present (…; checked)`; static rules apply automatically as soon
  as the file exists. A missing tool-event normalizer is not a violation until one appears; a second
  normalizer is `NORMALIZER_MULTIPLE`.

## G06 verify-parity

The requirement registry is frozen in `verify-parity.mjs` (360 checkable items) with its authority
per item: C1 `13 §A` 29 `/evolution` commands (`migrate.state`: DCR-G3-5 keeps the 29 declarations
with a NOT_SUPPORTED shim → `migrate home` CLI as the accepted equivalent; a table without the
declaration is `deleted`; a revived implementation is still red), `13 §B` `/graph` + `/skill-domain`,
`13 §C.1` 5 model tools, `13 §C.2` 13 `skill_manage` actions; `13 §D` 2 exact v1 routes
(`/api/evolution/v1/query` + `/command`) and the 20 old `/api/dsh-evolution/*` routes → v1 op map
(D13 probe-only route explicitly dropped as `null`; DCR-G3-4 accepts old D12
`skill-history/stats` → `overview` as an explicit equivalent — see `ROUTE_EQUIV`, the old full
usage/feedback aggregate gap is recorded for G4/G5, not silently dropped); `13 §G`/`15 §6.2` 32 old
loader rows → target row map and 12 old settings namespaces (+3 migration aliases); `13 §G.1` 41 old
row/config switches → target config keys + shipped defaults; `14 §4` 99 registry params (legacy id +
tier) → `PARAM_CATALOG`; `14 §6.2` 36 extra row Config fields → `EXTRA_CONFIG_META`/`RETIRED_CONFIG`;
`13 §E` 26 legacy E-3xx error codes → `LEGACY_ERROR_MAP` + the single `ERROR_CODES` authority;
`13 §F15`/`14 §5` 3×8 locale meta, 8-language UI copy (every row × all 8 languages non-empty), 44 E3
label/hint copy (`PARAM_COPY.fields`), 8→7 settings cards (`PARAM_CARDS[].oldNamespaces` or
`OLD_CARDS`+`CARDS[7]`), the 5 old workbench tabs → 1.0 view equivalents; `10 §5.2` 12 target rows /
install forms / shipped defaults; `gen-registry.json` 24 locale + 2 patches.

Surface extraction is live: the capability manifest (`ROWS`/`COMMANDS`/`TOP_LEVEL_COMMANDS`/`TOOLS`/
`ACTIONS`/`CARDS`) or the equivalent implementation table (`EVOLUTION_COMMANDS`+`def('<id>')`,
`SKILL_ACTIONS`), `shared/contract.ts` (`API_ROUTES`/`QUERY_OPS`/`COMMAND_OPS`/`LEGACY_ROUTE_MAP`/
`PARAM_CATALOG`/`EXTRA_CONFIG_META`/`RETIRED_CONFIG`/`LEGACY_ERROR_MAP`), `shared/errors.ts`,
`migrate/profile.ts` (or `migrate/row-map.ts`) `ROW_TARGETS`/`NAMESPACE_TARGETS`, the generated
locale/patch files, `client/i18n/catalog/*.ts`, `client/models/params.ts`+`client/i18n/param-copy.ts`, the
client view surface and the tool/route/action/runtime surfaces.

Verdicts: `implemented` | `equivalent` (explicit mapping/DCR recorded, e.g. old workbench tabs → 1.0
views, 8 skill roots → `skills.root`, 5 threatExemptLabels → one, DCR-G3-4 D12 stats → `overview`,
DCR-G3-5 `migrate.state` shim) | `deleted` (replacement evidence required, e.g. `evolution-state.provider`,
D13, retired params/extras) | `pending`. Rules: a target surface that **exists but is incomplete** is
a violation (`PARITY_*`, exit 1); a declared-later item whose surface is absent is PENDING (exit 2).
A PENDING requirement alone keeps the runner at exit 2 (CANNOT-DECIDE); `--allow-pending` does not
apply inside the runner. A C1→1.0 mapping deviation is only accepted through a recorded
`ROUTE_EQUIV`/equivalent entry whose target exists; anything else is `PARITY_ROUTE`. UI layout
restructure is recorded as `equivalent` with the mapping and must still be confirmed by UI/behaviour
evidence. On the G5 snapshot: **PASS exit 0 — 337 implemented + 7 equivalent + 16 deleted + 0
pending + 0 violations**.

**Frozen registry identity (35/G8-1)** — the registry is pinned by `EXPECTED_REQUIREMENTS = 360` and
`EXPECTED_IDS_SHA256` (sha256 of the sorted requirement ids; `registryIdentity()` derives them from
the frozen tables and the report carries `registry:{expected,expectedSha256,actual,actualSha256,drift}`).
Deleting, adding, renaming or duplicating a requirement without updating both constants is
`PARITY_REGISTRY_DRIFT` (FAIL exit 1), never a silent 359-item PASS; a frozen id that is never
evaluated is also `PARITY_REGISTRY_DRIFT`. Lab negatives: `g06-registry-delete-requirement` (drop
`merge` → 359, drift, exit 1) and `g06-registry-rename-requirement` (rename an id → digest drift,
exit 1) run a lab copy of the runner so the repo script stays untouched.

**Layouts**: G06 is layout-aware through `gate-common.locateLayout` — flat
(`<root>/packages/evolution`) and overlay (`<root>/packages/evolution/evolution`; siblings under
`<root>/packages/evolution/{evolution-all,evolution-host,scripts}`; locale under family root;
`scriptsRoot` for `gen-registry.json`). `--root <overlay>` works unchanged.

## G07 verify-mutations

≤30 anchors (29 today: 19 behaviour/invariant + 10 gate; frozen by `EXPECTED_ANCHORS = 29` — a
deleted/added/duplicate anchor without updating the constant is `ANCHOR_REGISTRY_DRIFT`, exit 1;
`--anchors <json>` override mode is exempt). Each anchor copies the family tree to
`--work` (default `<os.tmpdir()>/dsh-evolution-mutations-<pid>`, `node_modules` linked read-only),
applies one targeted mutation, runs the anchored `node --test` spec (`--test-name-pattern`) or the
real gate script, then restores the file and hash-checks it. The repository tree is never modified.

**Layouts + early JSON**: G07 locates the tree via `locateLayout` (flat or overlay: copies
`packageRoot` + family siblings + scripts + `platform-line.json`/`package.json` into a flat
`<work>/gate` copy; `node_modules` linked from the root/family/package root; behaviour tests run in
that copy; the overlay source tree is never written). Any early cannot-decide/contract result
(not a 1.0 tree, unreadable `--anchors`, anchor budget, work-copy failure) is emitted as JSON on
stdout (+ `--json-out`) with `{verdict:'cannot-decide'|'contract', exit:2|3, reason, cannotDecide,
summary, violations}` so `run-gates` can parse it; `--root <overlay>` runs the 29 anchors like
flat.

- **behaviour anchors** (19): kernel CAS/STALE, dirty-blocks-apply, reopen-heal (dirty cleared),
  external-edit import, symlink escape, run claim single-flight; platform own-PID lock repair;
  read-evidence READ_REQUIRED/STALE; protection (bundled/hub-installed); threat block; extract
  approval; extract CS-11 support baseline; archive markers round-trip; provider publish filter;
  search default limit; SkillDoc BOM repair; memory noop; migrate backup-manifest allowlist;
  migrate ACTIVATE allowlist. Baseline must pass (`pass >= 1`, `fail = 0`); mutation must fail the
  anchored test.
- **gate anchors** (10): F1 generated-code (`GENERATED_CODE`), F3 dynamic eval
  (`DYNAMIC_CODE_EXEC`), F4 policy leaf (`POLICY_LEAF_IMPORT`), import matrix (`IMPORT_EDGE`),
  F2 AST function budget (`FN_OVER_100`), file budget (`FILE_OVER_600`), generated stale artifact
  (`GENERATED_STALE`), stale source (`GENERATED_SOURCE_STALE`), expiry second registry
  (`EXPIRY_SECOND_REGISTRY`), platform client declaration (`DSH_CLIENT_MISSING`). A gate anchor is
  killed when the expected violation-code count **increases** and the gate exits 1, so unrelated
  baseline violations (e.g. an unrelated over-budget file) never mask or fake a kill.
- `--self-test`: synthetic fixture proves the engine flags a no-op mutation, a mutation whose `find`
  text is absent and an unmatched test pattern as anchor failures, while a real mutated line is
  killed. `--anchors <json>` overrides the behaviour anchors for the lab's bad-anchor / no-op
  negatives (`_lab/evolution-1.0/g5-gates/run-negatives.mjs`).
- Timeout: `run-gates` row timeout is 360 s (observed ≈55–61 s on the G5 snapshot; up to ~115 s
  under heavy concurrent load); 19 behaviour anchors are targeted with `--test-name-pattern`
  (a full-spec run would be ~90 s for the test suite alone).

## G08–G12 release gates (18 §10; schema v2; never a fake PASS)

Common contract (`_lib/release-common.mjs` + the 5 runners): **no input => exit 2** (tag/registry/
receipt/evidence/dist absent = pre-release PENDING); **present but wrong => exit 1**; unreadable
JSON / bad harness invocation => exit 3. With no release inputs `run-gates --only G08..G12` reports
5×`CANNOT-DECIDE`, exit 2; `--allow-pending` never relaxes it. Lab fixtures marked `rehearsal: true`
are echoed as `[REHEARSAL FIXTURE — not a release record]`; they prove the validators are armed, not
that 1.0 is released. Row plan/names come from `gate-common.ROW_NAMES`/`ALL_ROWS`/`HOST_ROWS` and
`EXPORTS_WHITELIST` (DCR-G5-1: family approval row = `evolution-approval`; all 12 / host 8 unchanged).

- **G08 `verify-release-artifacts`** — inputs `--dist <dir>` (default discovery `<root>/packages/
  evolution/dist`, `<root>/packages/dist`, `<root>/dist`) + optional `--evidence <json>`. Verifies
  exactly 3 tarballs (`@lmzhen/dsh-evolution`, `-all`, `-host` 0.70.1; no extra/old 19-package
  tarballs), `manifest.json` (schema/scope/version/platformLine vs `platform-line.json`/audit.
  violations===0/publishOrder), `publish-order.json`, per-tarball sha256+size, tar listing (no dirs/
  dupes/forbidden payload; all/host exactly 12 files), extracted `package.json` (name/version/
  `engines.dsh`/`engines.node`/`repository.directory`/16-key exports/`files` patterns/8 locales valid
  JSON/no `workspace:`/no old `@deepseek-ai` or `@lmzhen/dsh-evolution-*` family names), base
  `dsh.client` + `lib/client.js` `window.__ModuleLoader__.load(` envelope + export targets, all=12
  rows (1 bare root) vs host=8 rows (0 bare root) from `cordis.patch.yml`; `--evidence` binds the
  release-evidence package sha/bytes to the manifest. No dist/manifest => exit 2.
- **G09 `verify-published`** — inputs `--dist`, `--version 0.70.1`, `--registry-dir <dir>` (local
  npm-layout fixture: `<dir>/<@scope/name>/<version>.json` + `dist.tarball`) **or** `--registry-url
  <url>` (live: `<url>/<encoded-name>/<version>` + `dist.tarball`, 10 s timeout), `--fresh-evidence
  <json>` (default `<dist>/fresh-profile.json`). Neither registry input => exit 2 (no publish is
  attempted by this gate). All 3 absent => exit 2 (unpublished); some published + some absent =>
  FAIL; registry tarball sha256/bytes != packed dist tarball or `dist.integrity`/`dist.shasum`
  mismatch => FAIL. Fresh profile shape: `{source:'registry', freshHome:true, version, packages:[3],
  all:{boot:'pass',rows:12,bareRoots:1,loadsClient:true,rowIds?}, host:{boot:'pass',rows:8,
  bareRoots:0,loadsClient:false,rowIds?}}`; missing evidence => exit 2; old home/source, missing
  rows, wrong rowIds or host `loadsClient:true` => FAIL. `--registry-url http://127.0.0.1:9` is the
  unreachable => exit 2 control.
- **G10 `verify-tag-evidence`** — inputs `--repo` (default root), `--tag v0.70.1`, `--receipt <json>`
  (default `<dist>/review-receipt.json`, `<root>/dist|evidence|<root>/`), `--readings <json>` (same
  lookup for `host-readings.json`), `--dist`. Missing tag/receipt/readings or non-git tree => exit 2.
  Peel tag → commit (annotated/lightweight recorded); `readings.commit` = measured commit (40-hex,
  in repo); `receipt.tree` = `measured^{tree}`; measured is an ancestor of the tag commit and the
  tag commit is not the measured commit (tag = measured + evidence commit); `git diff --name-only
  measured..tag` may touch only `review-receipt.json`/`host-readings.json`/
  `release-evidence-rehearsal.json` at repo root or under `dist/`, `evidence/`, `.release-evidence/`,
  `release-evidence/`; receipt/readings `tag` fields (when present) must equal `--tag`.
- **G11 `verify-release-evidence`** — inputs `--evidence <json>` + `--dist <dir>` + `--tag v0.70.1`.
  The evidence is not its own witness: the 3 package `tarballSha256`/`tarballBytes` are compared to
  the **recomputed** sha/bytes of the actual `--dist` tarballs and to `manifest.json`; missing
  evidence or missing dist binding => exit 2 (never PASS). Schema v2: `schemaVersion:2, version:
  '0.70.1', tag, measuredCommit, tagCommit(!= measured), evidenceOnlyDiff:true, engines (must equal
  source `engines.node`, DCR-BUILD-10 `^24.22.3 || >=26.13.1`), authors[], packages[3],
  gateLedger (12 rows: array of `{id:'G01'..'G12'|name, verdict:'pass', exit:0, evidence}` or an
  object keyed by gate id/name; missing/extra/duplicate/failed => FAIL), parity `{assertionsSha,
  total, passed==total, blocked:0, deletionsUnmapped:0}` (+ `implemented+equivalent+deleted==total`
  when present), migration `{dryRun,commit,rollback,reportPath,countsMatch,hashMatch,
  unresolvedExplicit}` all true, freshProfile `{source:'registry', freshHome:true, packages[3],
  allBoot:'pass', hostBoot:'pass', hostLoadsClient:false}` (+ optional rows 12/8, bare roots 1/0),
  realMachine: `web` is mandatory `{nodeVersion, result:'pass', artifacts[]}` with nodeVersion
  satisfying engines; `desktop` is accepted as `result:'pass'` (same checks) OR an explicit
  `result:'waived'` entry with non-empty `reason` and `scope`/reason pointing at the user Web-only
  criterion (DCR-G6-1, user 2026-11-18 acceptance; e.g. `scope:"web-only"`) — reported as
  `desktop: waived`; `result:'fail'`/other or a missing desktop entry is FAIL (a waiver must be
  registered explicitly, never silently omitted, and no desktop pass is invented), review
  `{reviewer, independent:true, verdict:'pass', covers[7 axes]}` with reviewer ∉ authors.
  `rehearsal:true` fixtures are labelled in the report.
- **G12 `verify-review`** — inputs `--receipt <json>` (default discovery `<dist>/review-record.json`,
  `<root>/dist|evidence|<root>/`), optional `--authors a,b`. The existing Round 8 report is **not**
  accepted (markdown => contract exit 3; no default receipt => exit 2). Receipt: `{reviewer,
  authors[], independent:true, date, verdict:'pass', covers[7], items[{axis, criterion,
  verdict:'pass', evidence}]}`; reviewer ∉ authors/`--authors`, all 7 axes (budget/structure/parity/
  platform-contract/migration/real-machine/release) in `covers` and each with ≥1 item; every item
  has criterion + pass + non-empty evidence ref. Missing/author/failed/evidence-less => FAIL.

**run-gates forwarding** (also env): `--dist`→G08/G09/G10/G11 (env `DSH_EVOLUTION_DIST`);
`--evidence`→G08/G11 (`DSH_EVOLUTION_RELEASE_EVIDENCE`); `--receipt`→**G12** review record
(`DSH_EVOLUTION_REVIEW_RECEIPT`); `--tag-receipt`→**G10** `review-receipt.json`
(`DSH_EVOLUTION_TAG_RECEIPT`); `--readings`→G10 (`DSH_EVOLUTION_HOST_READINGS`); `--tag`→G10/G11
(`DSH_EVOLUTION_RELEASE_TAG`); `--repo`→G10; `--registry-url`/`--registry-dir` + `--fresh-evidence`
(`DSH_EVOLUTION_REGISTRY_URL`/`DSH_EVOLUTION_FRESH_EVIDENCE`) + `--version`→G09; `--authors`→G12.
The report echoes the forwarded `releaseArgs`; the per-row `summary.release` is a short line.

**Pre-release state & how G6 flips it green**: with no inputs G08–G12 are CANNOT-DECIDE (exit 2);
`gates.json` `pendingReason` lists the missing release inputs. G6 sequence: rebuild overlay + run
`prepare-release` (post-DCR-G5-1 dist) → G08 PASS; tag `v0.70.1` on the evidence commit with
`review-receipt.json`+`host-readings.json` → G10 PASS; publish 3 packages (user approval) + fresh
registry profile install → G09 PASS; assemble schema-v2 `release-evidence.json` from the 12-row
`run-gates` output + migration/fresh/desktop+Web logs + independent review → G11 PASS; write the
real independent `review-record.json` → G12 PASS. **DCR-G5-1 note**: the existing d648 dist is
pre-rename (`approval` row) and G08 now rejects it (`TARBALL_EXPORTS`/`TARBALL_PATCH_ROWS`); lab
positive fixtures use a row-renamed rehearsal dist (`dist-dcr`, manifest sha recomputed) and a
rehearsal evidence/review set; see `D:\dsh\_lab\evolution-1.0\g8-gates\notes.md` and
`out-fixtures.txt` (52/52 cases), `out-g08-*`, `out-g09-*`, `out-g10-*`, `out-g11-*`, `out-g12-*`,
`out-rg-g08-g12-*`.

## 33-review fixes (F1–F4) and evidence

- **F1** generated-hidden code: `structure-generated-hidden-ts` / `budget-generated-hidden-ts` exit 1
  (`GENERATED_CODE`; structure also `GENERATED_IMPORT`); controls `*-generated-locale-json` exit 0;
  unknown extension `structure-generated-unknown-ext` exit 1.
- **F2** AST-only functions: `budget-arrow-object-property-120`, `budget-arrow-class-field-120`,
  `budget-regex-brace-120` => `FN_OVER_100`; `budget-ts-unavailable-default`, `budget-ts-missing-explicit`,
  `budget-ts-missing-env` => exit 2; `--only G01,G02` => exit 0 with TS; full `run-gates` => exit 2
  (PENDING only).
- **F3** `structure-dynamic-create-require`, `structure-dynamic-get-builtin-module`,
  `structure-dynamic-eval-function` => exit 1.
- **F4** `structure-policy-to-skills` => `POLICY_LEAF_IMPORT`; `structure-policy-leaf-control` => exit 0.
- Harness: `D:\dsh\_lab\evolution-1.0\gates2\run-negatives.mjs` (53 cases: structure 34 =
  27 negative + 7 controls incl. patch good; budget 19 = 13 negative + 3 controls + 3 cannot-decide);
  outputs `out-negatives.txt/.json`; full evidence in `gates2/notes.md`.
- Before F1–F4: 37/37; after: 53/53. Evidence snapshot: see `gates2/notes.md` + `current-evidence.json`.

## Deliberate differences from 18's prototype / full 1.0 scope

- Registry file is `gates.json` (task-34 naming) rather than `gate-registry.json`; rows G01–G12
  and the exit contract are unchanged.
- G01 does not yet enforce 18's state/events/tables/projections/waiver/`0.69.1` baseline report or
  export count (exports are enforced by G02). It adds docs/package/generated caps and a strict
  `meta-gate tests = 0` check. `fn > 100` is a hard violation (no warning mode): commit `95d313904`
  split the five over-100 functions; if one reappears the gate must go red. `node:module`/dynamic
  access checks live in G02 R08 (all src layers); G05's own static lens covers private fields/ctx
  cache/registration/approval/raw-event/provider/configForms/client-fetch discipline.
- G02 implements 9 rules, not 18's 10: single-writer "only kernel writes" is not enforced because
  `shared/materialize.ts` legitimately uses node fs after DCR-G1a-18 (`shared -> node` is allowed);
  private fields/ctx cache/second-state/old-residue/dead-export checks: private fields, ctx cache,
  module-scope registration and the platform API surface are enforced in **G05** (with its own lens);
  second-state/old-residue/dead-export remain later G02 extensions; declared cross-domain edges are
  enforced as an acyclic DAG (fixed one-way allowlist not frozen yet); policy leaf is enforced per
  DCR-G1b-12.
- G05 replaces 18's stage-0 `--mode probe` (16a/16b prototype logs) with the live family tree +
  frozen 0.3.0-rc.5 anchors (+ optional `--platform` live verification); G3/G4-UI surfaces not yet present
  are listed as DEFERRED instead of being required today. The provider rule follows the 1.0 design
  (DCR-G1b-16): registration through the public `ctx.inject(['skills'])` scope in `rows/skills.ts`
  (or a `platform/` port), not a `platform/skills.ts`-only rule; the single normalizer is identified
  by its export (`normalizeToolEvent` or `ToolDispatchNormalizer`) rather than a fixed filename.
- G06 uses a 360-item C1/C2 requirement registry (commands/tools/actions/routes/rows/namespaces/
  switches/params/extras/errors/locale/cards/UI) instead of 18's 58 inventory + 19 target assertions;
  the stage-0 inventory/evidence/deletion manifests (`assertionsSha`, `blocked`, deletion gate) are
  release-evidence work (G11/G12) and are not duplicated here. On the G5 snapshot (see
  `g5-gates/notes.md`) the registry is **337 implemented + 7 equivalent + 16 deleted + 0 PENDING +
  0 violations → PASS exit 0**: two deviations were closed by Lead decision as explicit equivalents
  (DCR-G3-4 old D12 `skill-history/stats` → `overview`; DCR-G3-5 `migrate.state` kept among the 29
  declarations as a NOT_SUPPORTED shim → `migrate home`), and the earlier gaps were fixed in source
  (`ROW_TARGETS` + `evolution-activity`, `NAMESPACE_TARGETS` + `memory`, `EXTRA_CONFIG_META`,
  `RETIRED_CONFIG`, `LEGACY_ERROR_MAP`). With 0 violations and only PENDING requirements left the
  runner still exits 2 (CANNOT-DECIDE; `--allow-pending` does not relax it) — proven by the lab
  case `g06-pending-only-cannot-decide`. Old workbench tabs are recorded as `equivalent` to the 1.0
  views (10-view layout restructure), not as literal tab names; `C2.locale.e3` is verified against
  `PARAM_COPY.fields` (44 ids × 8 languages).
- G07 has 29 anchors, not the old 60 anchors + 44 exemptions; anchors target `node --test` specs and
  the real G01–G05 gates on a temp copy (no gate is its own anchor; G06 parity is not used as an
  anchor — its evidence is the registry evaluation + lab fixtures). The anchor table is frozen by
  `EXPECTED_ANCHORS = 29`.
- 35/G8-1 (P2 from the independent review): G06's registry is frozen by count+digest
  (`EXPECTED_REQUIREMENTS`/`EXPECTED_IDS_SHA256`) and G07's anchor table by `EXPECTED_ANCHORS`;
  drift is a FAIL, not a smaller PASS.
- Overlay compatibility (G5 gate scripts): G05/G06/G07 accept the gates-scripts overlay root
  (`<root>/packages/evolution/{evolution,evolution-all,evolution-host,scripts}` + root
  `platform-line.json`); G06/G07 use `locateLayout` for `packageRoot`/`srcRoot`/`testsRoot`/
  `scriptsRoot`/family siblings, and G07 builds its flat gate copy under `--work`.
- `verify-structure.mjs` is 710 non-empty lines (<=800 rule+runner); shared lexer/common live in
  `_lib/` (18 counts a shared lexer outside the runner, as with its `lib/count.mjs`). The directory is
  named `_lib` (not `lib`) because the repo root `.gitignore` ignores any `lib/` directory; keeping
  the helpers under `_lib/` makes them trackable without touching `.gitignore`.
- Full 1.0 evidence and negative fixtures live in `D:\dsh\_lab\evolution-1.0\gates2\` (`notes.md`,
  `run-negatives.mjs`, `fixtures/`, `out-*.txt`); G05–G07 evidence (positive + negative fixtures,
  self-test, no-op/bad-anchor negatives, `--platform` anchor run, outputs) lives in
  `D:\dsh\_lab\evolution-1.0\g5-gates\` (`notes.md`, `run-negatives.mjs`, `out-*.txt/.json`).
