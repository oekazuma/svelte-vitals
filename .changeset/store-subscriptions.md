---
'svelte-vitals': minor
---

`correctness/missing-cleanup` also reports a store subscription that nothing ends: `store.subscribe(…)` on an imported store whose return value is thrown away. The function stays in the store after the component is gone, and each new mount adds another. Read the store as `$store`, or return what `subscribe` gives you from `onMount` or `$effect`. A suppression already recorded for this rule in a component covers these findings too. A type import, or an import of names that `<script module>` exports, no longer counts as a use of a component, so one that only the root layout renders is left out in that case too. A timer or a page-wide listener is also found when the block of a function returns the call, like `onMount(() => { return setInterval(…); })`, where nothing uses the id. The message about a timer now speaks of the server only when a page that the server renders uses the component.
