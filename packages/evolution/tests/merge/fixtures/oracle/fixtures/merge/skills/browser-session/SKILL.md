---
name: browser-session
description: Automate browser sessions with login state and tab workflows.
whenToUse: Use when a browser automation task must keep login state across tabs.
metadata:
  hermes:
    tags: [Browser, Session, Automation]
---

# Browser Session

Automate browser sessions while keeping login state and tabs together.

## Workflow

1. Open a browser profile with saved cookies.
2. Create tabs for the task pages.
3. Restore the session after a restart.

See references/session-state.md for the state file format.
