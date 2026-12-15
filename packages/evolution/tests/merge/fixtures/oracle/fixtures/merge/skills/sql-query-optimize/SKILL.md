---
name: sql-query-optimize
description: Analyze slow SQL queries and propose index and query-plan improvements.
whenToUse: Use when a SQL query is slow and needs an index or plan rewrite.
metadata:
  hermes:
    tags: [SQL, Query, Performance]
---

# SQL Query Optimize

Analyze slow SQL queries, inspect the query plan and propose index or rewrite improvements.

## Workflow

1. Capture the slow query and its parameters.
2. Run EXPLAIN and read the plan.
3. Propose a covering index or a rewritten query.
4. Re-measure the query latency.

See references/sql-plan.md for the plan checklist.
