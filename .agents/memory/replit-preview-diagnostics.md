---
name: Replit preview diagnostics
description: Distinguish Replit-injected preview warnings from actual app hydration and server failures.
---

Hydration warnings that point to `/__replco/static/devtools/injected.js` come from Replit's preview-injected script, not from the app's rendered route. SSR `Error: aborted` traces with Node's `abortIncoming` stack can also be caused by preview/screenshot clients canceling requests. Confirm whether these appear in the deployed app or installed APK before changing the app to hide or suppress them.

**Why:** A preview screenshot reproduced both warnings while the page still rendered; attempts to suppress `<head>` hydration warnings did not remove the injected-script mismatch, and abort logs continued around preview navigation.

**How to apply:** Inspect the mismatch trace for `__replco` and correlate abort timestamps with preview navigation/capture. Treat them as environment diagnostics unless reproduced in a real app session; do not mask server errors or alter the theme bootstrap to silence preview-only logs.
