---
name: memory-curation
description: Curate long-term agent memory: dedupe entries and prune stale notes.
whenToUse: Use when the long-term memory file has grown noisy or duplicated.
metadata:
  hermes:
    tags: [Memory, Curation, Cleanup]
---

# Memory Curation

Curate the long-term agent memory file: remove duplicate entries, prune stale notes and keep durable preferences.

## Workflow

1. Read the memory entries.
2. Find duplicate or overlapping entries.
3. Merge duplicates and drop stale notes.
4. Keep one durable fact per line.

See references/memory-rules.md for the retention rules.
