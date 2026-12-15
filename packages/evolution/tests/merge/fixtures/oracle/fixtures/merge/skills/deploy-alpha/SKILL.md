---
name: deploy-alpha
description: Deploy the alpha API service with docker compose in staging and production.
whenToUse: Use when deploying the alpha API service.
metadata:
  hermes:
    tags: [Deploy, Alpha, Docker]
---

# Deploy Alpha

Part of the deploy-service umbrella. Use docker compose up for the alpha API service.

## Steps

1. Build the alpha image.
2. Run docker compose up -d alpha.
3. Verify the alpha health endpoint.

## Rollback

Run docker compose down alpha and restore the previous image. See references/deploy-common.md and references/alpha-runbook.md.
