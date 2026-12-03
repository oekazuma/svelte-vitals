---
'svelte-vitals': patch
---

In `export const handle = sequence(…)`, with `sequence` from `@sveltejs/kit/hooks`, the functions `sequence` runs are now read as hooks handlers: one written in the call or declared at the top level of the same file, in a nested `sequence(…)` too. Inside them, `correctness/server-browser-global` now reports a browser global, `correctness/orphan-lifecycle` a lifecycle or context call, and `security/handler-state-write` a write to imported state, all critical. `security/shared-state-import` no longer reports a binding `security/handler-state-write` now reports, and `security/server-module-state`, which already reported a reassignment there, says it happens in a request handler. The findings can be new in your project. Suppression entries are keyed by rule, route and file, so a file that already has recorded entries for one of these rules has the new findings suppressed too.
