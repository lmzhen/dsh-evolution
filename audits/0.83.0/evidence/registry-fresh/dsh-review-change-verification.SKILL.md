---
name: dsh-review-change-verification
description: Verify DSH plugin changes touching review-related code by running the targeted review-executor test and checking freeze ledger hashes before claiming completion.
---

# DSH review-code change verification

## When to use

After modifying review-related code in a DSH plugin (for example the review executor or review flow) in the DSH implementation checkout.

## Procedure

1. From the checkout root, run the targeted test:
   `node --test packages/evolution/tests/review/review-executor.test.ts`
2. Check `packages/scripts/freeze/ledgers.json` for entries covering each changed file. If a recorded hash no longer matches the changed file, rebaseline the freeze ledger per the project's freeze workflow.
3. Do not report the change complete until the targeted test passes and the ledger hash state is correct; otherwise CI's freeze gate will fail.

## Verification

- The targeted review-executor test exits successfully.
- Every changed file covered by the freeze ledger has a matching hash entry, or the ledger has been properly rebaselined.
