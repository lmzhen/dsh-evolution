# `@lmzhen/dsh-evolution` refactor skeleton

> **2026-11-30：实验终止，不发布、不 cutover。** 该包功能覆盖不完整，不能替代旧 family；旧 family 继续作为生产路径。回退决定与后续原则见 `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/20-rollback-decision-and-new-plan.md`。此包保留为实验证据，直到另行确认是否物理删除。

This directory is the long-term single product package from the DCR-85 refactor. It is **not published or wired into the platform build yet**; the current released family still lives in the legacy packages.

Compatibility and installation:

- DSH line: `>=0.2.2-rc.5 <0.3.0` (`engines.dsh`); the package has no tested compatibility outside that line.
- Install one fixed version (npm version or versioned tarball/commit); do **not** use a rolling `latest` URL in a profile dependency.
- Do **not** mount this package and the legacy `@lmzhen/dsh-evolution-*` family in the same profile: both register the `evolution` command/tools/routes, so duplicate loader entries fail. Remove the old bundles first.
- Surface disclosure: this package registers one `evolution` command, 20 model tools (skills, merge, curation, activity.list, memory, usage.list, discovery) and 22 HTTP routes under `/api/dsh-evolution/*`; it writes plugin-owned state under `<profileContext.home>/dsh-evolution` and never writes the legacy `evolution/` state. The client half only reads the skills route and renders one Settings section.
- Tool surface mode: current implementation has `surface: "off" | "read-only" | "core" | "full" | "custom"` (default `core`). `core` registers 7 skills/memory tools, `read-only` the 10 read-classified tools, `full` all 20, `off` none; `custom` reads `groups: { core, maintenance, telemetry, discovery }`. Command, routes and the client settings page keep working in every mode. Design rationale: `18-surface-capability-grouping.md`.

Design and execution plan:

- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/09-optimal-refactor-blueprint.md`
- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/10-refactor-execution-plan.md`
- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/14-pure-plugin-side-architecture.md`
- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/17-github-all-bundle-research.md`
- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/18-surface-capability-grouping.md`
- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/19-tool-inventory-review.md`

Current slice:

- `src/index.ts` single public entry; package main/types/exports point at `lib/types/` (tsc output); `pnpm run build` runs `tsc -p` and then `scripts/build-client.mjs`; the source compiles as one package with the committed `tsconfig.json`;
- `src/kernel/`: typed errors, commit/head/domain codecs, canonical hashing, commit/head/domain-root parsing, FsPort/MemoryFs, storage backends, backend-independent transaction kernel, text-envelope objects (base64 JSON, 8 MiB cap), durable idempotency results (bounded to the latest 4096 operations), GC, fault hooks, MemoryKernel/FileKernel, TreeManifest/materialize/converge primitives, PlatformFsPort/PlatformFence structural adapters; domain services register their codecs so GC traces live blobs after reopen; object writes use only `writeTextAtomic`; platform reads may use read-only `readBytes`;
- `src/domains/skills/`: SkillService create/update/delete/list/get/history/undo/materialize over the kernel;
- `src/domains/merge/`: MergeService run/progress/terminal/report plus candidate queue/decision/failure in one domain commit;
- `src/domains/curation/`: CurationService pending → approved/rejected/expired → applied state machine;
- `src/domains/activity/`: ActivityService durable event append/list;
- `src/domains/memory/`: MemoryService document metadata/body blob create/update/list/delete;
- `src/domains/usage/`: UsageService counters and quality scores;
- `src/domains/discovery/`: DiscoveryService scan sessions and candidate records;
- `src/surface/`: operation table, command/route routers, JSON-object mutation command parsing, and skill/merge/curation/activity/memory/usage/discovery descriptors;
- `src/runtime/`: one runtime root, bootstrap/converge, operation dispatch, command group dispatch, route dispatch, and `createFileEvolutionRuntime(fs, root, fence)`;
- `src/migrate/legacy-skills.ts`: read-only import of legacy `<home>/skills` trees into the store; UTF-8 text only; any binary asset fails the whole skill with a reason;
- `src/migrate/legacy-merge.ts`: read-only import of legacy merge runs/reports and queue rows;
- `src/migrate/legacy-curation.ts`: read-only import of legacy pending review items;
- `src/migrate/legacy-home.ts`: one idempotent read-only import entry for skills/merge/queue/curation; records a `legacy.import` activity marker with checksum after successful import;
- `src/host/commands.ts`: registers the single platform `evolution` command over the operation router;
- `src/host/render.ts`: human-readable command result text with en/zh dictionary; configured locale is the default; an optional invocation locale overrides it when the host supplies one (current platform CommandInvocation does not);
- `src/host/tools.ts`: registers operation tools; every tool has a parameters schema and a top-level output schema;
- `src/host/routes.ts`: registers operation routes over the connection route seam;
- `src/host/start.ts`: one host composition wiring file runtime + command/tool/route registration + disposal;
- `src/host/platform-plugin.ts`: real host plugin over public platform services (`commands`, `tools`, `connection`, `profileContext`); store uses the plugin-owned `NodeFsPort` under `<profileContext.home>/dsh-evolution` because `ctx.fs` is sandboxed read-only, and fences with platform `withFileLock`; `cordis.patch.yml` mounts one row;
- `src/client/view-model.ts`: serializable panel/action table derived from operation UI descriptors;
- `src/client/index.ts`: browser settings section via the public `slots` service; reads `/api/dsh-evolution/skills` and lists name/revision with a refresh action; `dsh.client` declares platform `web`; `scripts/build-client.mjs` wraps the CJS body into the loader artifact `lib/client.js` (tsdown from the build tree);
- `tests/`: kernel, file-level fault injection, skills, merge, curation, activity, memory, usage, discovery, legacy import, platform, surface, command-router, route-router, runtime, host command/tool/route, host render, host start, file-runtime, client view-model, and real temp-directory acceptance (104 tests).

Host mount is implemented in `src/host/platform-plugin.ts`; `npm pack` includes the host entry and `cordis.patch.yml`, and a lab profile install resolves the package. A copied web profile with the new package booted on port 64001, served GET/POST `/api/dsh-evolution/skills` over the real connection route, created a skill through the real operation table; a second boot on port 64002 rendered the client settings section and listed a skill created through the real API (screenshot in the audit evidence directory), then was stopped and removed. Model-issued tool calls and fresh-registry installation remain unverified. Power-loss durability is explicitly out of scope; only process-crash recovery is claimed.
