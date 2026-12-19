---
'svelte-vitals': patch
---

`performance/sequential-awaits` now also reads the top level of a component's `<script>`: an `await` there that uses nothing from the awaits before it is reported, `await import(…)` included. `$derived(await …)` and `await untrack(() => query)` are left out.
