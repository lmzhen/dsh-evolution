---
name: db-schema-migrate
description: Migrate database schemas between versions using SQL migration files.
whenToUse: Use when upgrading a database schema from one recorded version to another.
metadata:
  hermes:
    tags: [SQL, Schema, Migration, Database]
---

# DB Schema Migrate

Upgrade a database schema from one recorded version to another using SQL migration files.

## Workflow

1. Read the current schema version.
2. List the pending SQL migration files.
3. Apply each migration in order inside a transaction.
4. Record the new schema version.

See references/sql-migrations.md for the migration file format.
