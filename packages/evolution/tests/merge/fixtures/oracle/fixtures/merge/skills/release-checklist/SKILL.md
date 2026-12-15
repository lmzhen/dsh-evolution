---
name: release-checklist
description: Run the pre-release QA checklist before tagging a release.
whenToUse: Use before tagging a release to verify tests, docs and rollback steps.
metadata:
  hermes:
    tags: [Release, QA, Checklist]
---

# Release Checklist

Pre-release QA checklist that is run before tagging a release.

## Checks

- [ ] The full test suite passes in CI.
- [ ] The migration guide is updated.
- [ ] The rollback command was rehearsed.
- [ ] The on-call engineer signed off.

Follow references/release-process.md for the tagging steps and references/qa-checklist.md for the full list.
