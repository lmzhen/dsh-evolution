# Evolution 1.0 gate scripts (G1a minimal set)

Gate implementation for `10 §5.5/§11`, `12 §6`, `18 §3.1` and the G1a exit prerequisites in
`32 §7.3/§7.4` (R23). Zero third-party dependencies; Node >= 24 (flat) and Node 24/26 + overlay
`typescript` (AST path). Read-only over the measured tree: these scripts never edit source, home or git.

## Commands

```powershell
node packages/scripts/verify-budget.mjs [--root <flat|overlay|snapshot>] [--json] [--json-out <path>]
node packages/scripts/verify-structure.mjs [--root <...>] [--json] [--json-out <path>] [--list]
node packages/scripts/run-gates.mjs [--root <...>] [--json] [--json-out <path>] [--lane local]
     [--only G01,G02] [--allow-pending] [--skip-tests] [--skip-doc-links]
pnpm gates            # = node packages/scripts/run-gates.mjs (from the repo root)
pnpm verify:budget
pnpm verify:structure
```

`--root` accepts a flat worktree (`<root>/packages/evolution/{package.json,src,tests}`,
`<root>/packages/scripts`) or an overlay (`<root>/packages/evolution/evolution/...`,
`<root>/packages/evolution/scripts`). `--root` defaults to the nearest repo/upstream root above
the script. If `--root` has no scripts dir, the scripts budget measures the running script tree
and says so under PENDING.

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
- Implemented now: **G01** `verify-budget`, **G02** `verify-structure`.
- PENDING (runner not built yet; see `pendingReason`): G03 generated, G04 expiry, G05 platform
  contract, G06 parity, G07 mutations, G08–G11 release artifacts/published/tag/evidence, G12 review.
- Lane steps (not gate rows): `tests` (`node --test` over `tests/**/*.test.ts`, reports real pass/fail)
  and `doc-links` (active docs relative Markdown links; PENDING while no docs exist). A failing
  step fails `run-gates`; PENDING steps keep the overall verdict incomplete.

## G01 verify-budget (the one counting authority)

Definition: **non-empty physical lines** (CRLF/LF split, at least one non-whitespace char).

| item | limit | notes |
|---|---:|---|
| kernel / shared / domain / platform | 4,000 / 1,000 /30,000 / 2,500 | recursive over `src`; `src/generated/**` counted as generated, not handwritten |
| rows / client / migrate | 1,200 / 7,500 / 2,500 | runtime = kernel+platform+domain+rows+shared+root |
| runtime / handwritten total / files | 43,000 / 50,000 / 380 | root entries (`index.ts`, `runtime.ts`) count toward runtime/total |
| single handwritten file | 600 | generated file / spec limits are 1,000 each |
| functions | <=100; `apply*`/`rows/**` <=200; >=200 = 0; >=80 count <=30 | TS AST when `typescript` is resolvable (overlay/CI); otherwise `lexical-brace-fallback` (documented heuristic: declarations, assigned arrows, methods; comments/strings stripped). Both paths produced identical gating metrics on the 95d313904 snapshot (>=80: 8; >100: 0; >=200: 0; apply/row max: 131). |
| tests | 55,000 lines / 450 specs / spec <=1,000 / meta-gate tests 0 | `tests/**/*.ts`; actual spec/line/declared-test counts are always measured, never hardcoded; runtime pass/fail comes from `run-gates` |
| generated | 30 files / 3,000 lines / file <=1,000 | expected 3x8 locale + 2 patches (+ optional schema const); absent => PENDING; completeness owned by pending G03 |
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
| shared | shared | `node:*` only |
| kernel | kernel, shared | `node:*` only |
| domain | domain, shared, kernel **type-only** from public modules (`plan/read/home/lock/retention/state`) + explicit value allowlist `{kernel/plan.ts: [validatePlanShape]}` (28 §5.2 WritePolicy structural validator); `node:*` except fs/sqlite/IO | `yaml`, `minisearch` only |
| platform | platform, shared, kernel **only** `kernel/lock.ts`: value `LockContentionError`/`LockReleaseError`, type `LockPort`/`LockWaitOptions` | `node:*`; `@deepseek-ai/*` allowlist = `@deepseek-ai/dsh-atomic-write` |
| rows | rows, kernel, domain, platform, shared | none (no node/bare/@deepseek-ai/platform direct) |
| client | client, shared | `react`, `react-dom`, `react/jsx-runtime`, `react-dom/client`; `@deepseek-ai/dsh-client-*` |
| migrate | migrate, kernel, platform, domain, shared | `node:*`; never imported by root/rows/client |
| root (`index.ts`/`runtime.ts`) | root, shared, rows | none |

Rules: R01 import-matrix · R02 platform-boundary · R03 domain-purity (node IO ban, kernel
type/value split + `validatePlanShape` allowlist, bare allowlist, domain cross-edge DAG) · R04 export-whitelist (`package.json#exports`
exactly 16 keys per DCR-BUILD-08: `.`, `./runtime`, 10 explicit `./rows/<name>`, `./client`,
`./migrate`, `./locale/*.json`, `./package.json`; `./rows/ui` and `./rows/*` forbidden; entry source
coverage reported PENDING until built) · R05 no-barrel (`export *`/`export * as`/`export type *`) ·
R06 row-plan (plan constants all=12 / host=8; patch rows parsed and checked when present;
`all` has exactly 1 bare root UI row, `host` none; `@deepseek-ai/...` and release `@lmzhen/...`
family prefixes accepted, never mixed in one patch).

Extending for G4: add platform adapters' allowed `@deepseek-ai/*` packages to `PLATFORM_PACKAGES`
and any new kernel public type modules to `DOMAIN_KERNEL_PUBLIC_TYPES` in `verify-structure.mjs`
(deliberate, reviewable one-line changes); do not loosen the layer matrix.

## Deliberate differences from 18's prototype / full 1.0 scope

- Registry file is `gates.json` (task-34 naming) rather than `gate-registry.json`; rows G01–G12
  and the exit contract are unchanged.
- G01 does not yet enforce 18's state/events/tables/projections/waiver/`0.69.1` baseline report or
  export count (exports are enforced by G02). It adds docs/package/generated caps and a strict
  `meta-gate tests = 0` check. `fn > 100` is a hard violation (no warning mode): commit `95d313904`
  split the five over-100 functions; if one reappears the gate must go red.
- G02 implements 6 rules, not 18's 10: single-writer "only kernel writes" is not enforced because
  `shared/materialize.ts` legitimately uses node fs after DCR-G1a-18 (`shared -> node` is allowed);
  private fields/ctx cache/second-state/old-residue/dead-export checks belong to pending G05 / later
  G02 extensions; declared cross-domain edges are enforced as an acyclic DAG (the fixed one-way
  allowlist from 18/28 is not frozen yet while G1b services are being built).
- `verify-structure.mjs` is 604 non-empty lines (<=800 rule+runner); shared lexer/common live in
`_lib/` (18 counts a shared lexer outside the runner, as with its `lib/count.mjs`). The directory is
named `_lib` (not `lib`) because the repo root `.gitignore` ignores any `lib/` directory; keeping
the helpers under `_lib/` makes them trackable without touching `.gitignore`.
- Full 1.0 evidence and negative fixtures live in `D:\dsh\_lab\evolution-1.0\gates2\` (`notes.md`,
  `run-negatives.mjs`, `fixtures/`, `out-*.txt`).
