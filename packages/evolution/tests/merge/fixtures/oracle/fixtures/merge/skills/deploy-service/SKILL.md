---
name: deploy-service
description: Deploy and roll back services with docker compose and the shared release pipeline.
whenToUse: Use when deploying or rolling back any service in this repository.
metadata:
  hermes:
    tags: [Deploy, Docker, Release]
---

# Deploy Service

Umbrella for deploying and rolling back repository services with docker compose.

## Services

- deploy-alpha: the alpha API service.
- deploy-beta: the beta worker service.

Both children follow references/deploy-common.md and the shared release pipeline.

## Target-only: rollout freeze

Never deploy on Fridays without an approved change ticket. This section exists only in deploy-service and must survive any merge.

## Rollback

1. Run docker compose down for the affected service.
2. Restore the previous image tag.
3. Verify the health endpoint with references/rollback.md.
