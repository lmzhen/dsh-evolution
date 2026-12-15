---
name: browser-login
description: Handle browser login flows and session cookies for test automation.
whenToUse: Use when a browser test needs to log in and keep session cookies.
metadata:
  hermes:
    tags: [Browser, Login, Cookies, Automation]
---

# Browser Login

Handle browser login flows and session cookies for test automation.

## Workflow

1. Open the login page.
2. Fill credentials from the test fixture.
3. Save the session cookies for later tabs.
4. Verify the authenticated landing page.

See references/session-state.md for the cookie storage format.
