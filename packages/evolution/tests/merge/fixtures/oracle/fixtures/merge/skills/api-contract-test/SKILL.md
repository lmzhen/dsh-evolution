---
name: api-contract-test
description: Validate API contracts and response schemas in integration tests.
whenToUse: Use when checking that REST responses still match the documented API contract.
metadata:
  hermes:
    tags: [API, Contract, Testing]
---

# API Contract Test

Validate that REST API responses match the documented contract and JSON schemas.

## Workflow

1. Start the local API server.
2. Load the documented response schema.
3. Assert every response field and its type against the schema.
4. Fail the build when a documented field disappears.

This complements api-testing: api-testing covers behaviour, this skill covers the response contract.
