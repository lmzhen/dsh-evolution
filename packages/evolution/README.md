# `@lmzhen/dsh-evolution` refactor skeleton

This directory is the long-term single product package from the DCR-85 refactor. It is **not published or wired into the platform build yet**; the current released family still lives in the legacy packages.

Design and execution plan:

- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/09-optimal-refactor-blueprint.md`
- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/10-refactor-execution-plan.md`

Current slice:

- `src/kernel/`: typed errors, commit/head/domain codecs, canonical hashing, commit/head/domain-root parsing, FsPort/MemoryFs, storage backends, backend-independent transaction kernel, GC, fault hooks, MemoryKernel/FileKernel, TreeManifest/materialize/converge primitives;
- `src/domains/skills/`: SkillService create/update/delete/list/get/history/undo/materialize over the kernel;
- `tests/kernel.spec.ts`: 17 contract/fault/GC/persistence/tree/converge tests;
- `tests/skills.spec.ts`: 4 skill-domain tests;
- `tests/node-fs.spec.ts`: real temp-directory FileKernel/materialize acceptance via test-only NodeFsPort.

Next: platform FsPort + HomeFence adapter, then broader domains/surface/runtime.
