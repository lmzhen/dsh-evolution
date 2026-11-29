# `@lmzhen/dsh-evolution` refactor skeleton

This directory is the long-term single product package from the DCR-85 refactor. It is **not published or wired into the platform build yet**; the current released family still lives in the legacy packages.

Design and execution plan:

- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/09-optimal-refactor-blueprint.md`
- `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/10-refactor-execution-plan.md`

Current slice:

- `src/kernel/`: typed errors, commit/head/domain codecs, canonical hashing, in-memory transaction kernel, GC, fault hooks;
- `tests/kernel.spec.ts`: 11 contract/fault/GC tests.

Next: file-backed kernel over the platform fs port, materialize/converge, then domains/surface/runtime.
