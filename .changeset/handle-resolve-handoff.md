---
'svelte-vitals': patch
---

A path test in the `handle` of `src/hooks.server.ts` is no longer read as answering the request when its branch, or an earlier statement, hands `resolve` on instead of calling it: `return api({ event, resolve })`, `const r = resolve`. So a route that counted as never rendering only through such a test is analysed again, and its findings can be new in your project. A `resolve` that a nested function binds for itself, such as the one `new Promise((resolve) => …)` passes, no longer ends the reading, so a path test after it can now count as answering and drop that route's findings.
