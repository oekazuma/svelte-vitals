---
'svelte-vitals': patch
---

A path test in the `handle` of `src/hooks.server.ts` is no longer read as answering the request when an earlier statement hands `event` or `event.url` to something else that may rewrite the path: an alias (`const e = event`, `const { url } = event`), a call (`normalize(event)`), or a `throw`. So a route that counted as never rendering only through such a test is analysed again, and its findings can be new in your project.
