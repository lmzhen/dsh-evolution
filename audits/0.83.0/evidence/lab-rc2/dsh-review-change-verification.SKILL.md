---
name: dsh-review-change-verification
description: Use after modifying review-related code in a DSH plugin; verify the targeted review test and freeze-ledger hashes before calling the change complete.
---

# DSH Review Change Verification

Apply when a DSH plugin change touches review-related code.

1. From the DSH implementation checkout, run the targeted test:
   `node --test packages/evolution/tests/review/review-executor.test.ts`
   Require it to pass; do not rely only on a broader suite.
2. Inspect `packages/scripts/freeze/ledgers.json` and check the recorded hash for every changed file.
3. If a recorded hash is stale for the final file content, rebaseline that entry using the repository's established freeze workflow before finishing. Do not guess a rebaseline command; locate the repo's supported mechanism.

Verification: the targeted review test passes and the freeze ledger's hashes reflect the final changed files. Skipping either step can fail the CI freeze gate.
