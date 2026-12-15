---
name: api-testing
description: Write and run API tests against REST endpoints with request fixtures.
whenToUse: Use when adding or running tests for REST API endpoints.
metadata:
  hermes:
    tags: [API, Testing, REST]
---

# API Testing

Write and run API tests against REST endpoints with reusable request fixtures.

## Workflow

1. Start the local API server.
2. Load a request fixture from references/api-fixtures.md.
3. Assert status code and response body fields.

Keep assertions in the test file, not in the fixture.
