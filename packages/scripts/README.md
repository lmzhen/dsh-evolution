# Evolution 1.0 scripts: gates G01–G04 + build/gen scaffolding

Gate implementation for `10 §5.5/§11`, `12 §6`, `18 §3.1`, the G1a exit prerequisites in
`32 §7.3/§7.4` (R23), the 33 independent review findings **F1–F4**, and the G4 build/gen/overlay
scaffolding: `gen` (24 locale + 2 bundle patches + registry), `build-lib`, `build-client`,
`ci-overlay`, `inject-evolution-paths`, `prepare-release`, plus gates **G03** `verify-generated` and
**G04** `verify-expiry`. The verify/gate scripts are read-only over the measured tree; the build/gen
scripts write only generated artifacts, the overlay copy and `dist/` (never git/home).

- Zero third-party **runtime** dependencies for the scripts themselves; Node >= 24.
- `verify-budget` **requires** `typescript` for the function-budget AST scan (F2); no resolvable
  TS => `CANNOT-DECIDE` exit 2 (the former lexical fallback was removed; it missed object-property
  arrows, class-field arrows and regex `/}`). `verify-structure` uses its own strict lexical
  import parser and does not require TS.
- Implemented gate rows: **G01** `verify-budget`, **G02** `verify-structure`, **G03** `verify-generated`,
  **G04** `verify-expiry`; G05–G12 stay PENDING until their runners exist.

## Commands

```powershell
# gates (read-only)
node packages/scripts/verify-budget.mjs [--root <flat|overlay|snapshot>] [--typescript <path>] [--json] [--json-out <path>]
node packages/scripts/verify-structure.mjs [--root <...>] [--json] [--json-out <path>] [--list]
node packages/scripts/verify-generated.mjs [--root <...>] [--json] [--json-out <path>]
node packages/scripts/verify-expiry.mjs [--root <...>] [--version <x.y.z>] [--json] [--json-out <path>]
node packages/scripts/run-gates.mjs [--root <...>] [--typescript <path>] [--json] [--json-out <path>]
     [--lane local] [--only G01,G02,G03,G04] [--allow-pending] [--skip-tests] [--skip-doc-links]
pnpm gates            # = node packages/scripts/run-gates.mjs (from the repo root)
pnpm verify:budget
pnpm verify:structure

# build / generate (gen works in the flat repo and the overlay; build-* + prepare-release run in the overlay)
node packages/scripts/gen.mjs [--family <dir>] [--root <tree>] [--check] [--json]
node packages/scripts/ci-overlay.mjs --upstream <rc2-checkout> [--family packages] [--no-clean]
node packages/scripts/inject-evolution-paths.mjs <upstream-tsconfig.base.json> [mirror-tsconfig]
# in the overlay root (below): build-lib = gen -> tsc -b (3 projects) -> tsdown -> build-client
node <overlay>/packages/evolution/scripts/build-lib.mjs [--root <overlay>] [--force]
node <overlay>/packages/evolution/scripts/build-client.mjs [--root <overlay>] [package ...]
node <overlay>/packages/evolution/scripts/prepare-release.mjs --scope @lmzhen --version 1.0.0 [--root <overlay>]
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
must pass e.g. `--typescript D:/dsh/_lab/evolution-1.0/build-env2/upstream/rc2/node_modules/typescript`.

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
  5 kinds, migrator sunset 1.2.0, legacy window 1.1.0 reminder, PTC review exception 1.2.0,
  zero waivers).
- PENDING (runner not built yet; see `pendingReason`): G05 platform contract, G06 parity,
  G07 mutations, G08–G11 release artifacts/published/tag/evidence, G12 review.
- Lane steps (not gate rows): `tests` (`node --test` over `tests/**/*.test.ts`, reports real pass/fail)
  and `doc-links` (active docs relative Markdown links; PENDING while no docs exist). A failing
  step fails `run-gates`; PENDING steps keep the overall verdict incomplete.

## G01 verify-budget (the one counting authority)

Definition: **non-empty physical lines** (CRLF/LF split, at least one non-whitespace char).

| item | limit | notes |
|---|---:|---|
| kernel / shared / domain / platform | 4,000 / 1,000 / 30,000 / 2,500 | recursive over `src`; `src/generated/**` is counted as generated, never handwritten |
| rows / client / migrate | 1,200 / 7,500 / 2,500 | runtime = kernel+platform+domain+rows+shared+root |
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
1.2.0), `legacy-0.69-readonly` (legacy-data-window, expires/sunset 1.1.0 → next-minor REMINDER, not a
failure), `ptc-review-sanctioned-view` (platform-exception, expires 1.2.0; G3 pending, registered so
the exception has one owner/expiry); zero waivers, zero compat packages. Rules: required
id/kind/owner/reason/expires; `expires <= current` => `EXPIRED`; waiver at >=1.0.0 => `WAIVER_AT_1_0`;
migrator sunset must be 1.2.0 and `expires >= sunset` else `MIGRATOR_SUNSET`; legacy window needs
`sunset`; compat needs evidence; an `expiry`/`expires`/`sunset` key outside the registry (scripts/ or
`packages/evolution/src/`, comments stripped) => `EXPIRY_SECOND_REGISTRY`; duplicate id. `--version`
is a preview/test override only. Absent registry => CANNOT-DECIDE exit 2.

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
  access checks live in G02 R08 (all src layers), not a separate G05 row yet.
- G02 implements 9 rules, not 18's 10: single-writer "only kernel writes" is not enforced because
  `shared/materialize.ts` legitimately uses node fs after DCR-G1a-18 (`shared -> node` is allowed);
  private fields/ctx cache/second-state/old-residue/dead-export checks belong to pending G05 / later
  G02 extensions; declared cross-domain edges are enforced as an acyclic DAG (fixed one-way allowlist
  not frozen yet); policy leaf is enforced per DCR-G1b-12.
- `verify-structure.mjs` is 710 non-empty lines (<=800 rule+runner); shared lexer/common live in
  `_lib/` (18 counts a shared lexer outside the runner, as with its `lib/count.mjs`). The directory is
  named `_lib` (not `lib`) because the repo root `.gitignore` ignores any `lib/` directory; keeping
  the helpers under `_lib/` makes them trackable without touching `.gitignore`.
- Full 1.0 evidence and negative fixtures live in `D:\dsh\_lab\evolution-1.0\gates2\` (`notes.md`,
  `run-negatives.mjs`, `fixtures/`, `out-*.txt`).
