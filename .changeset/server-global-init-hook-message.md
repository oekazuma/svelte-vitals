---
'svelte-vitals': patch
---

`correctness/server-browser-global` no longer reports a browser global read inside the `init` hook of `hooks.server.ts` as a module-scope read that "crashes SSR" on import. `init` runs once on the server at startup, so the finding now reads "is accessed in the init hook — it runs on the server at startup". Suppression entries are keyed by rule, route and file, so recorded entries still match.
