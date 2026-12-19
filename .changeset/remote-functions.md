---
'svelte-vitals': patch
---

Read `*.remote.ts` files as server code: `security/server-module-state`, `security/handler-state-write` and `security/shared-state-import` now cover remote functions, and so do `correctness/server-browser-global` and `correctness/orphan-lifecycle`. SvelteKit 3's `QUERY` endpoint is read as a handler too. `security/shared-state-import` no longer reports an import of nothing but names that never touch the module's `$state`, such as a pure function.

A suppressions entry already recorded for one of these rules in a `+server.ts` file also matches what is now reported in its `QUERY` handler.
