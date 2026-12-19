---
'svelte-vitals': patch
---

`performance/sequential-awaits` now also reads the top level of a component's `<script>`: an `await` there that uses nothing from the awaits before it is reported, `await import(…)` included. `$derived(await …)` and `await untrack(() => query)` are left out. An await that calls a function declared next to it now depends on what that function reads, in a `load` too, so `await loadUser(); await loadPosts()` is not reported when `loadPosts` uses the user.
