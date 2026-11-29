# `@lmzhen/dsh-evolution` refactor skeleton

This directory is the long-term single product package from the DCR-85 refactor. It is **not published or wired into the platform build yet**; the current released family still lives in the legacy packages.

Design and execution plan:

- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/09-optimal-refactor-blueprint.md`
- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/10-refactor-execution-plan.md`

Current slice:

- `src/kernel/`: typed errors, commit/head/domain codecs, canonical hashing, commit/head/domain-root parsing, FsPort/MemoryFs, storage backends, backend-independent transaction kernel, GC, fault hooks, MemoryKernel/FileKernel, TreeManifest/materialize/converge primitives, PlatformFsPort/PlatformFence structural adapters;
- `src/domains/skills/`: SkillService create/update/delete/list/get/history/undo/materialize over the kernel;
- `src/surface/registry.ts`: operation table with unique command/tool/route/UI/fallback projection;
- `tests/`: kernel, skills, platform, surface, and real temp-directory acceptance (29 tests).

Next: real platform fs/HomeFence wiring, operation handlers/runtime, then broader domains.
