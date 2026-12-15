---
name: memory-dedupe
description: Find and merge duplicate memory entries by semantic similarity.
whenToUse: Use when the same preference was recorded several times in memory.
metadata:
  hermes:
    tags: [Memory, Dedupe, Cleanup]
---

# Memory Dedupe

Find and merge duplicate long-term memory entries by semantic similarity.

## Workflow

1. Embed the memory entries.
2. Group entries above the similarity threshold.
3. Merge each group into one durable fact.
4. Drop the duplicate lines.

See references/memory-rules.md for the merge rules.
