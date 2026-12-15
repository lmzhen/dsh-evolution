---
name: sql-migration
description: Write and apply SQL schema migrations safely with rollback scripts.
whenToUse: Use when changing a relational database schema with versioned SQL migrations.
metadata:
  hermes:
    tags: [SQL, Migration, Database]
---

# SQL Migration

Write and apply versioned SQL schema migrations with rollback scripts.

## Workflow

1. Create the next numbered migration file.
2. Write forward and rollback SQL.
3. Run the migration against a scratch database.
4. Apply to production inside a transaction.

See references/sql-migrations.md for the naming rules.
