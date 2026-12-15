---
name: deploy-beta
description: Deploy the beta worker service with docker compose in staging and production.
whenToUse: Use when deploying the beta worker service.
metadata:
  hermes:
    tags: [Deploy, Beta, Docker]
---

# Deploy Beta

Part of the deploy-service umbrella. Use docker compose up for the beta worker service.

## Steps

1. Build the beta image.
2. Run docker compose up -d beta.
3. Verify the beta health endpoint.

## Rollback

Run docker compose down beta and restore the previous image. See references/deploy-common.md and references/beta-runbook.md.
