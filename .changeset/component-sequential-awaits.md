---
'svelte-vitals': patch
---

`performance/sequential-awaits` now also reads the top level of a component's `<script>`: an `await` there that uses nothing from the awaits before it is reported, `await import(…)` included. `$derived(await …)`, `await untrack(() => query)`, `await tick()` and `await settled()` are left out.

In a `load` too, an await is no longer reported when it may depend on an earlier one through a function, a callback or a `$derived` next to it. An example is `await loadUser(); await loadPosts()`, where `loadPosts` reads the user that `loadUser` assigned. The same goes for an await that reads an object after a method of it was awaited for its effect alone (`await session.load()`), or uses one that was given an earlier result (`api.setToken(token)`). `await untrack(() => query)`, `await tick()` and `await settled()` are no longer reported there either.

Its advice now also says to keep the order when a later request relies on something an earlier one sets up, which the rule cannot see.
