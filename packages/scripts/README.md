# Evolution 1.0 gate scripts (G1a minimal set)

Gate implementation for `10 §5.5/§11`, `12 §6`, `18 §3.1`, the G1a exit prerequisites in
`32 §7.3/§7.4` (R23), and the fixes for the 33 independent review findings **F1–F4**.
Read-only over the measured tree: these scripts never edit source, home or git.

- Zero third-party **runtime** dependencies for the scripts themselves; Node >= 24.
- `verify-budget` **requires** `typescript` for the function-budget AST scan (F2); no resolvable
  TS => `CANNOT-DECIDE` exit 2 (the former lexical fallback was removed; it missed object-property
  arrows, class-field arrows and regex `/}`). `verify-structure` uses its own strict lexical
  import parser and does not require TS.
- G01/G02 are **initial-green (G1a)**; they become mandatory gates after the F1/F2 fixes land
  (see `gates.json` `maturity` / purpose).

## Commands

```powershell
node packages/scripts/verify-budget.mjs [--root <flat|overlay|snapshot>] [--typescript <path>] [--json] [--json-out <path>]
node packages/scripts/verify-structure.mjs [--root <...>] [--json] [--json-out <path>] [--list]
node packages/scripts/run-gates.mjs [--root <...>] [--typescript <path>] [--json] [--json-out <path>]
     [--lane local] [--only G01,G02] [--allow-pending] [--skip-tests] [--skip-doc-links]
pnpm gates            # = node packages/scripts/run-gates.mjs (from the repo root)
pnpm verify:budget
pnpm verify:structure
```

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
  mandatory after F1/F2 fixes — 33 review).
- PENDING (runner not built yet; see `pendingReason`): G03 generated, G04 expiry, G05 platform
  contract, G06 parity, G07 mutations, G08–G11 release artifacts/published/tag/evidence, G12 review.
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
| generated | 30 files / 3,000 lines / file <=1,000 | **non-code only (F1)**: `src/generated/locale/<lang>.json`, `src/generated/**/*.patch.yml|yaml`, package `locale/<lang>.json`, `cordis.patch.yml`; any code/unknown extension => `GENERATED_CODE` (still counted in files/lines, never hidden by PENDING); absent => PENDING; completeness owned by pending G03 |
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
