---
'svelte-vitals': patch
---

Read `*.remote.ts` files as server code: `security/server-module-state`, `security/handler-state-write` and `security/shared-state-import` now cover remote functions, and so do `correctness/server-browser-global`, `correctness/orphan-lifecycle` and, for `redirect()`, `correctness/base-path-navigation`. SvelteKit 3's `QUERY` endpoint is read as a handler too.

A suppressions entry already recorded for one of these rules in a `+server.ts` file also matches what is now reported in its `QUERY` handler.
