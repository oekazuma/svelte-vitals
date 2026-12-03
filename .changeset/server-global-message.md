---
'svelte-vitals': patch
---

`correctness/server-browser-global`'s messages no longer claim outcomes that do not happen. A module-scope read in a `+page.server`, `+layout.server` or `+server` file says server files always run on the server, and one in `hooks.server` says it runs at server startup, instead of "importing this file crashes SSR". Only `window` and `document` are called undefined on the server; every other global, such as `navigator`, `localStorage` and `sessionStorage`, is said to be missing or to behave differently there, since a server runtime may define it. The rationale and the rule page say which of these reads fail the build, a request or server startup. No finding or suppression key changes.
