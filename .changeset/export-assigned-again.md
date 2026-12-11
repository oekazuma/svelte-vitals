---
'svelte-vitals': patch
---

A `load`, request handler, `actions` object, `init` hook or hooks `handle` exported inline under a name the file assigns again (`export let load = …; load = …`, or `export function GET` followed by `GET = …`) is no longer read from its initializer or declaration, as an export of a name bound elsewhere and assigned again already was not. So such a `load` no longer counts as never rendering or as gated and `performance/load-waterfall` no longer reads it, the paths such a `handle` answers before `resolve` are no longer read, and such a handler or `init` hook is no longer read as one by `correctness/server-browser-global`, `correctness/orphan-lifecycle`, `security/handler-state-write` and `security/server-module-state`. A factory module that exports its factory this way (`export let createRedirect = …; createRedirect = …`) no longer has the `load` it builds read as always exiting.
