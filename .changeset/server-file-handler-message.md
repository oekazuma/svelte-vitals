---
'svelte-vitals': patch
---

`correctness/server-browser-global` no longer says a browser global read in a server file's `load` or handler runs "during SSR". A server file (`+page.server.ts`, `+layout.server.ts`, `+server.ts`, `hooks.server.ts`) always runs on the server, endpoints and actions included, so its finding now reads "server files always run on the server". A universal `+page.ts`/`+layout.ts` `load` keeps the SSR wording. Suppression entries are keyed by rule, route and file, so recorded entries still match.
